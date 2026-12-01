import { Buffer } from 'node:buffer';
import type {
  ClaimTicketInput,
  CloseTicketInput,
  CreateMessageInput,
  CreateTicketInput,
  CustomerSummaryDto,
  Language,
  LinkOrderInput,
  ListTicketsQuery,
  OrderDetailDto,
  ResolveTicketInput,
  Role,
  TicketDetailDto,
  TicketSummaryDto,
  UpdateTicketInput,
  WorkspaceMemberDto,
} from '@supportdesk/contracts';
import {
  AppError,
  assertCanClaim,
  assertCanClose,
  assertCanResolve,
  assertTicketMutable,
  calculateLineSubtotalMinor,
  evaluatePolicyWindows,
  nextStatusOnMessage,
  nextStatusOnReassign,
} from '@supportdesk/domain';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { mapDraftDto } from './draft-repository.js';

interface TicketCursorPayload {
  updatedAt: string;
  id: string;
}

function encodeCursor(payload: TicketCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): TicketCursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      updatedAt?: unknown;
      id?: unknown;
    };
    if (
      typeof parsed.updatedAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      Number.isNaN(Date.parse(parsed.updatedAt))
    ) {
      throw new Error('Invalid cursor');
    }
    return { updatedAt: parsed.updatedAt, id: parsed.id };
  } catch {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Invalid pagination cursor.',
    });
  }
}

function mapOrderDetail(
  order: {
    id: string;
    code: string | null;
    customerId: string;
    status: OrderDetailDto['status'];
    deliveredAt: Date | null;
    eta: Date | null;
    version: number;
    currency: string;
    items: Array<{
      id: string;
      sku: string;
      name: string;
      quantity: number;
      unitPriceMinor: number;
    }>;
  },
): OrderDetailDto {
  let totalMinor = 0;
  const items = order.items.map((item) => {
    const subtotalMinor = calculateLineSubtotalMinor(item.quantity, item.unitPriceMinor);
    totalMinor += subtotalMinor;
    return {
      id: item.id,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
      subtotalMinor,
    };
  });

  return {
    id: order.id,
    code: order.code,
    customerId: order.customerId,
    status: order.status,
    deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
    eta: order.eta ? order.eta.toISOString() : null,
    version: order.version,
    currency: order.currency,
    totalMinor,
    items,
  };
}

export class TicketRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listCustomers(workspaceId: string): Promise<CustomerSummaryDto[]> {
    const rows = await this.prisma.customer.findMany({
      where: { workspaceId },
      orderBy: [{ code: 'asc' }, { displayName: 'asc' }],
    });
    return rows.map((c) => ({
      id: c.id,
      code: c.code,
      displayName: c.displayName,
      syntheticEmail: c.syntheticEmail,
    }));
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberDto[]> {
    const rows = await this.prisma.membership.findMany({
      where: { workspaceId, user: { isActive: true } },
      include: { user: true },
      orderBy: [{ role: 'asc' }, { user: { displayName: 'asc' } }],
    });
    return rows.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      displayName: m.user.displayName,
      role: m.role,
    }));
  }

  async listOrders(workspaceId: string, customerId?: string): Promise<OrderDetailDto[]> {
    const rows = await this.prisma.order.findMany({
      where: {
        workspaceId,
        ...(customerId ? { customerId } : {}),
      },
      include: { items: true },
      orderBy: [{ code: 'asc' }, { createdAt: 'desc' }],
    });
    return rows.map(mapOrderDetail);
  }

  async findOrderById(workspaceId: string, orderId: string): Promise<OrderDetailDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, workspaceId },
      include: { items: true },
    });
    if (!order) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Order not found.',
      });
    }
    return mapOrderDetail(order);
  }

  async listTickets(
    workspaceId: string,
    query: ListTicketsQuery,
  ): Promise<{ items: TicketSummaryDto[]; nextCursor: string | null }> {
    const where: Prisma.TicketWhereInput = { workspaceId };
    if (query.status) {
      where.status = query.status;
    }
    if (query.assigneeId) {
      where.assigneeId = query.assigneeId;
    }
    if (query.q && query.q.length > 0) {
      where.OR = [
        { subject: { contains: query.q, mode: 'insensitive' } },
        { code: { contains: query.q, mode: 'insensitive' } },
      ];
    }

    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      const cursorDate = new Date(decoded.updatedAt);
      const cursorFilter: Prisma.TicketWhereInput = {
        OR: [
          { updatedAt: { lt: cursorDate } },
          { updatedAt: cursorDate, id: { lt: decoded.id } },
        ],
      };
      where.AND = [...(Array.isArray(where.AND) ? where.AND : []), cursorFilter];
    }

    const rows = await this.prisma.ticket.findMany({
      where,
      include: {
        customer: true,
        assignee: { select: { id: true, displayName: true, email: true } },
        order: { select: { id: true, code: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const last = slice[slice.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({ updatedAt: last.updatedAt.toISOString(), id: last.id })
        : null;

    const items: TicketSummaryDto[] = slice.map((t) => ({
      id: t.id,
      code: t.code,
      subject: t.subject,
      status: t.status,
      language: (t.language === 'en' ? 'en' : 'vi') as Language,
      version: t.version,
      firstIssueReportedAt: t.firstIssueReportedAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
      customer: {
        id: t.customer.id,
        code: t.customer.code,
        displayName: t.customer.displayName,
        syntheticEmail: t.customer.syntheticEmail,
      },
      assignee: t.assignee,
      orderId: t.order?.id ?? null,
      orderCode: t.order?.code ?? null,
    }));

    return { items, nextCursor };
  }

  async findTicketDetailById(workspaceId: string, ticketId: string): Promise<TicketDetailDto> {
    const t = await this.prisma.ticket.findFirst({
      where: { id: ticketId, workspaceId },
      include: {
        customer: true,
        assignee: { select: { id: true, displayName: true, email: true } },
        order: { include: { items: true } },
        workspace: { select: { kbRevision: true } },
        messages: {
          include: { author: { select: { displayName: true } } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        drafts: {
          include: {
            approvedBy: { select: { displayName: true } },
            citations: {
              include: {
                documentVersion: {
                  select: {
                    versionNo: true,
                    document: { select: { id: true, title: true } },
                  },
                },
                chunk: { select: { page: true, section: true, text: true } },
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        },
      },
    });

    if (!t) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Ticket not found.',
      });
    }

    const orderDto = t.order ? mapOrderDetail(t.order) : null;
    const ruleEvaluation = evaluatePolicyWindows({
      order: t.order ? { status: t.order.status, deliveredAt: t.order.deliveredAt } : null,
      firstIssueReportedAt: t.firstIssueReportedAt,
    });
    const currentDraftContext = {
      ticketStatus: t.status,
      ticketVersion: t.version,
      kbRevision: t.workspace.kbRevision,
      orderVersion: t.order?.version ?? null,
    };

    return {
      id: t.id,
      code: t.code,
      subject: t.subject,
      status: t.status,
      language: (t.language === 'en' ? 'en' : 'vi') as Language,
      version: t.version,
      firstIssueReportedAt: t.firstIssueReportedAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
      resolvedReason: t.resolvedReason,
      closedReason: t.closedReason,
      customer: {
        id: t.customer.id,
        code: t.customer.code,
        displayName: t.customer.displayName,
        syntheticEmail: t.customer.syntheticEmail,
      },
      assignee: t.assignee,
      orderId: t.order?.id ?? null,
      orderCode: t.order?.code ?? null,
      order: orderDto,
      ruleEvaluation,
      messages: t.messages.map((m) => ({
        id: m.id,
        type: m.type,
        body: m.body,
        authorId: m.authorId,
        authorName: m.author?.displayName ?? null,
        receivedAt: m.receivedAt.toISOString(),
        createdAt: m.createdAt.toISOString(),
      })),
      drafts: t.drafts.map((d) => mapDraftDto(d, currentDraftContext)),
    };
  }

  async createTicket(
    workspaceId: string,
    actorId: string,
    input: CreateTicketInput,
    requestId: string,
    now: Date,
  ): Promise<TicketDetailDto> {
    const receivedAt = new Date(input.receivedAt);
    if (receivedAt.getTime() > now.getTime()) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'receivedAt cannot be in the future.',
        fieldErrors: { receivedAt: ['receivedAt cannot be in the future.'] },
      });
    }

    const createdId = await this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { id: input.customerId, workspaceId },
      });
      if (!customer) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Customer not found in active workspace.',
        });
      }

      const ticket = await tx.ticket.create({
        data: {
          workspaceId,
          customerId: customer.id,
          subject: input.subject,
          status: 'OPEN',
          language: input.language,
          firstIssueReportedAt: receivedAt,
          version: 1,
        },
      });

      await tx.message.create({
        data: {
          workspaceId,
          ticketId: ticket.id,
          type: 'INBOUND',
          body: input.body,
          receivedAt,
        },
      });

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.created',
          entityType: 'Ticket',
          entityId: ticket.id,
          requestId,
          metadata: {
            customerId: customer.id,
            status: 'OPEN',
            version: 1,
          },
        },
      });

      return ticket.id;
    });

    return this.findTicketDetailById(workspaceId, createdId);
  }

  async claimTicket(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: ClaimTicketInput,
    requestId: string,
  ): Promise<TicketDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketMutable(ticket.status);
      if (ticket.version !== input.expectedVersion) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }
      assertCanClaim(ticket.status, ticket.assigneeId);

      const updated = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          workspaceId,
          version: input.expectedVersion,
          status: 'OPEN',
          assigneeId: null,
        },
        data: {
          status: 'IN_PROGRESS',
          assigneeId: actorId,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.claimed',
          entityType: 'Ticket',
          entityId: ticketId,
          requestId,
          metadata: {
            previousVersion: input.expectedVersion,
            newVersion: input.expectedVersion + 1,
            fromStatus: ticket.status,
            toStatus: 'IN_PROGRESS',
            assigneeId: actorId,
          },
        },
      });
    });

    return this.findTicketDetailById(workspaceId, ticketId);
  }

  async updateTicket(
    workspaceId: string,
    actorId: string,
    role: Role,
    ticketId: string,
    input: UpdateTicketInput,
    requestId: string,
  ): Promise<TicketDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketMutable(ticket.status);

      if (input.assigneeId !== undefined) {
        if (role !== 'ADMIN') {
          throw new AppError({
            statusCode: 403,
            code: 'FORBIDDEN',
            message: 'Only ADMIN users can reassign tickets.',
          });
        }
        if (input.assigneeId !== null) {
          const member = await tx.membership.findUnique({
            where: {
              userId_workspaceId: {
                userId: input.assigneeId,
                workspaceId,
              },
            },
            include: { user: { select: { isActive: true } } },
          });
          if (!member || !member.user.isActive) {
            throw new AppError({
              statusCode: 422,
              code: 'VALIDATION_ERROR',
              message: 'Assignee must be an active member of the same workspace.',
              fieldErrors: { assigneeId: ['Invalid workspace assignee.'] },
            });
          }
        }
      }

      const nextStatus = nextStatusOnReassign(ticket.status, input.assigneeId);

      const updated = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          workspaceId,
          version: input.expectedVersion,
        },
        data: {
          ...(input.subject !== undefined ? { subject: input.subject } : {}),
          ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
          status: nextStatus,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.updated',
          entityType: 'Ticket',
          entityId: ticketId,
          requestId,
          metadata: {
            previousVersion: input.expectedVersion,
            newVersion: input.expectedVersion + 1,
            fromStatus: ticket.status,
            toStatus: nextStatus,
            updatedSubject: input.subject !== undefined,
            updatedAssignee: input.assigneeId !== undefined,
          },
        },
      });
    });

    return this.findTicketDetailById(workspaceId, ticketId);
  }

  async linkOrder(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: LinkOrderInput,
    requestId: string,
  ): Promise<TicketDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketMutable(ticket.status);

      const order = await tx.order.findFirst({
        where: { id: input.orderId, workspaceId },
      });
      if (!order) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Order not found.',
        });
      }

      if (order.customerId !== ticket.customerId) {
        throw new AppError({
          statusCode: 422,
          code: 'ORDER_CUSTOMER_MISMATCH',
          message: 'Order belongs to a different customer than the ticket.',
        });
      }

      const updated = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          workspaceId,
          version: input.expectedVersion,
        },
        data: {
          orderId: order.id,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.order_linked',
          entityType: 'Ticket',
          entityId: ticketId,
          requestId,
          metadata: {
            orderId: order.id,
            previousVersion: input.expectedVersion,
            newVersion: input.expectedVersion + 1,
          },
        },
      });
    });

    return this.findTicketDetailById(workspaceId, ticketId);
  }

  async addMessage(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: CreateMessageInput,
    requestId: string,
    now: Date,
  ): Promise<TicketDetailDto> {
    const receivedAt =
      input.type === 'INBOUND' && input.receivedAt ? new Date(input.receivedAt) : now;
    if (receivedAt.getTime() > now.getTime()) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'receivedAt cannot be in the future.',
        fieldErrors: { receivedAt: ['receivedAt cannot be in the future.'] },
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketMutable(ticket.status);

      const nextStatus = nextStatusOnMessage(ticket.status, input.type);

      const updated = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          workspaceId,
          version: input.expectedVersion,
        },
        data: {
          status: nextStatus,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }

      const msg = await tx.message.create({
        data: {
          workspaceId,
          ticketId,
          type: input.type,
          body: input.body,
          authorId: input.type === 'INTERNAL_NOTE' ? actorId : null,
          receivedAt,
        },
      });

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.message_added',
          entityType: 'Ticket',
          entityId: ticketId,
          requestId,
          metadata: {
            messageId: msg.id,
            messageType: input.type,
            fromStatus: ticket.status,
            toStatus: nextStatus,
            previousVersion: input.expectedVersion,
            newVersion: input.expectedVersion + 1,
          },
        },
      });
    });

    return this.findTicketDetailById(workspaceId, ticketId);
  }

  async resolveTicket(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: ResolveTicketInput,
    requestId: string,
  ): Promise<TicketDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
        include: {
          messages: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { type: true },
          },
        },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketMutable(ticket.status);
      if (ticket.version !== input.expectedVersion) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }
      assertCanResolve(ticket.status, ticket.messages);

      const updated = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          workspaceId,
          version: input.expectedVersion,
        },
        data: {
          status: 'RESOLVED',
          resolvedReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.resolved',
          entityType: 'Ticket',
          entityId: ticketId,
          requestId,
          metadata: {
            fromStatus: ticket.status,
            toStatus: 'RESOLVED',
            previousVersion: input.expectedVersion,
            newVersion: input.expectedVersion + 1,
          },
        },
      });
    });

    return this.findTicketDetailById(workspaceId, ticketId);
  }

  async closeTicket(
    workspaceId: string,
    actorId: string,
    role: Role,
    ticketId: string,
    input: CloseTicketInput,
    requestId: string,
  ): Promise<TicketDetailDto> {
    if (role !== 'ADMIN') {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Only ADMIN users can close tickets.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketMutable(ticket.status);
      if (ticket.version !== input.expectedVersion) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }
      assertCanClose(role, ticket.status);

      const updated = await tx.ticket.updateMany({
        where: {
          id: ticketId,
          workspaceId,
          version: input.expectedVersion,
        },
        data: {
          status: 'CLOSED',
          closedReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'ticket.closed',
          entityType: 'Ticket',
          entityId: ticketId,
          requestId,
          metadata: {
            fromStatus: ticket.status,
            toStatus: 'CLOSED',
            previousVersion: input.expectedVersion,
            newVersion: input.expectedVersion + 1,
          },
        },
      });
    });

    return this.findTicketDetailById(workspaceId, ticketId);
  }
}
