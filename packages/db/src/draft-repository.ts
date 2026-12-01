import crypto from 'node:crypto';
import type {
  ApproveDraftInput,
  AuditEventDto,
  CreateDraftInput,
  DraftCitationDto,
  DraftDto,
  ListAuditEventsQuery,
  SendDraftInput,
  SendDraftResponseDto,
  TicketStatus,
  UpdateDraftInput,
} from '@supportdesk/contracts';
import {
  AppError,
  assertTicketAllowsDraftWorkflow,
  computeDraftApprovalHash,
  computeDraftStaleness,
} from '@supportdesk/domain';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';

const SEND_IDEMPOTENCY_ROUTE = 'POST:/drafts/:id/send';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function sha256Json(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

export function mapDraftDto(
  draft: {
    id: string;
    ticketId: string;
    runId: string | null;
    origin: DraftDto['origin'];
    text: string;
    revision: number;
    state: DraftDto['state'];
    ticketVersion: number;
    kbRevision: number;
    orderVersion: number | null;
    approvalHash: string | null;
    approvedById: string | null;
    approvedAt: Date | null;
    approvedRevision: number | null;
    snapshot?: Prisma.JsonValue | null;
    createdAt: Date;
    updatedAt: Date;
    approvedBy?: { displayName: string } | null;
    citations?: Array<{
      id: string;
      chunkId: string;
      documentVersionId: string;
      supportingQuote: string;
      documentVersion: {
        versionNo: number;
        document: { id: string; title: string };
      };
      chunk: {
        page: number | null;
        section: string | null;
        text: string;
      };
    }>;
  },
  current: {
    ticketStatus: TicketStatus;
    ticketVersion: number;
    kbRevision: number;
    orderVersion: number | null;
  },
): DraftDto {
  const staleness = computeDraftStaleness(
    {
      state: draft.state,
      ticketVersion: draft.ticketVersion,
      kbRevision: draft.kbRevision,
      orderVersion: draft.orderVersion,
    },
    current,
  );

  return {
    id: draft.id,
    ticketId: draft.ticketId,
    runId: draft.runId,
    origin: draft.origin,
    text: draft.text,
    revision: draft.revision,
    state: draft.state,
    ticketVersion: draft.ticketVersion,
    kbRevision: draft.kbRevision,
    orderVersion: draft.orderVersion,
    approvalHash: draft.approvalHash,
    approvedById: draft.approvedById,
    approvedByName: draft.approvedBy?.displayName ?? null,
    approvedAt: draft.approvedAt ? draft.approvedAt.toISOString() : null,
    approvedRevision: draft.approvedRevision,
    isStale: staleness.isStale,
    staleReasons: staleness.staleReasons,
    citations: (draft.citations ?? []).map(
      (c): DraftCitationDto => ({
        id: c.id,
        chunkId: c.chunkId,
        documentId: c.documentVersion.document.id,
        documentTitle: c.documentVersion.document.title,
        documentVersionId: c.documentVersionId,
        versionNo: c.documentVersion.versionNo,
        page: c.chunk.page,
        section: c.chunk.section,
        supportingQuote: c.supportingQuote,
        chunkText: c.chunk.text,
      }),
    ),
    snapshot:
      typeof draft.snapshot === 'object' &&
      draft.snapshot !== null &&
      !Array.isArray(draft.snapshot)
        ? (draft.snapshot as Record<string, unknown>)
        : null,
    createdAt: draft.createdAt.toISOString(),
    updatedAt: draft.updatedAt.toISOString(),
  };
}

const draftCitationsInclude = {
  approvedBy: { select: { displayName: true } },
  citations: {
    include: {
      documentVersion: {
        select: {
          versionNo: true,
          document: { select: { id: true, title: true } },
        },
      },
      chunk: {
        select: { page: true, section: true, text: true },
      },
    },
  },
} as const;

function getPrismaUniqueTargets(err: unknown): string[] {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return [];
  }
  const target = err.meta?.target;
  if (Array.isArray(target)) {
    return target.map(String);
  }
  if (typeof target === 'string') {
    return [target];
  }
  return [];
}

interface AuditCursorPayload {
  createdAt: string;
  id: string;
}

function encodeAuditCursor(payload: AuditCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeAuditCursor(cursor: string): AuditCursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      createdAt?: unknown;
      id?: unknown;
    };
    if (
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      Number.isNaN(Date.parse(parsed.createdAt))
    ) {
      throw new Error('Invalid cursor');
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Invalid audit pagination cursor.',
    });
  }
}

export class DraftRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listDraftsForTicket(workspaceId: string, ticketId: string): Promise<DraftDto[]> {
    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, workspaceId },
      include: {
        workspace: { select: { kbRevision: true } },
        order: { select: { version: true } },
        drafts: {
          include: draftCitationsInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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

    const current = {
      ticketStatus: ticket.status,
      ticketVersion: ticket.version,
      kbRevision: ticket.workspace.kbRevision,
      orderVersion: ticket.order?.version ?? null,
    };

    return ticket.drafts.map((d) => mapDraftDto(d, current));
  }

  async createManualDraft(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: CreateDraftInput,
    requestId: string,
  ): Promise<DraftDto> {
    return this.prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, workspaceId },
        include: {
          workspace: { select: { kbRevision: true } },
          order: { select: { version: true } },
        },
      });
      if (!ticket) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Ticket not found.',
        });
      }
      assertTicketAllowsDraftWorkflow(ticket.status);

      if (ticket.version !== input.expectedVersion) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Ticket changed since loaded. Please reload before creating a draft.',
        });
      }

      const orderVersion = ticket.order?.version ?? null;
      const kbRevision = ticket.workspace.kbRevision;

      const draft = await tx.draft.create({
        data: {
          workspaceId,
          ticketId: ticket.id,
          origin: input.origin,
          text: input.text,
          revision: 1,
          state: 'DRAFT',
          ticketVersion: ticket.version,
          kbRevision,
          orderVersion,
          snapshot: {
            ticketVersion: ticket.version,
            kbRevision,
            orderVersion,
            orderId: ticket.orderId,
            customerId: ticket.customerId,
          },
        },
        include: draftCitationsInclude,
      });

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'draft.created',
          entityType: 'Draft',
          entityId: draft.id,
          requestId,
          metadata: {
            ticketId: ticket.id,
            origin: input.origin,
            revision: 1,
            ticketVersion: ticket.version,
            kbRevision,
            orderVersion,
          },
        },
      });

      return mapDraftDto(draft, {
        ticketStatus: ticket.status,
        ticketVersion: ticket.version,
        kbRevision,
        orderVersion,
      });
    });
  }

  async editDraft(
    workspaceId: string,
    actorId: string,
    draftId: string,
    input: UpdateDraftInput,
    requestId: string,
  ): Promise<DraftDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.draft.findFirst({
        where: { id: draftId, workspaceId },
        include: {
          ticket: {
            include: {
              workspace: { select: { kbRevision: true } },
              order: { select: { version: true } },
            },
          },
        },
      });
      if (!existing) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Draft not found.',
        });
      }

      assertTicketAllowsDraftWorkflow(existing.ticket.status);

      if (existing.state === 'SENT') {
        throw new AppError({
          statusCode: 409,
          code: 'ALREADY_SENT',
          message: 'Sent drafts cannot be edited.',
        });
      }
      if (existing.state === 'DISCARDED') {
        throw new AppError({
          statusCode: 409,
          code: 'INVALID_DRAFT_STATE',
          message: 'Discarded drafts cannot be edited.',
        });
      }
      if (existing.revision !== input.expectedRevision) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Draft revision conflict. Please reload before editing.',
        });
      }

      const updated = await tx.draft.updateMany({
        where: {
          id: draftId,
          workspaceId,
          revision: input.expectedRevision,
          state: { in: ['DRAFT', 'APPROVED'] },
        },
        data: {
          text: input.text,
          revision: { increment: 1 },
          state: 'DRAFT',
          approvalHash: null,
          approvedById: null,
          approvedAt: null,
          approvedRevision: null,
        },
      });

      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Draft was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'draft.edited',
          entityType: 'Draft',
          entityId: draftId,
          requestId,
          metadata: {
            ticketId: existing.ticketId,
            previousState: existing.state,
            approvalCleared: existing.state === 'APPROVED',
            previousRevision: input.expectedRevision,
            newRevision: input.expectedRevision + 1,
          },
        },
      });

      const reloaded = await tx.draft.findFirstOrThrow({
        where: { id: draftId, workspaceId },
        include: draftCitationsInclude,
      });

      return mapDraftDto(reloaded, {
        ticketStatus: existing.ticket.status,
        ticketVersion: existing.ticket.version,
        kbRevision: existing.ticket.workspace.kbRevision,
        orderVersion: existing.ticket.order?.version ?? null,
      });
    });
  }

  async approveDraft(
    workspaceId: string,
    actorId: string,
    draftId: string,
    input: ApproveDraftInput,
    requestId: string,
    now: Date,
  ): Promise<DraftDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.draft.findFirst({
        where: { id: draftId, workspaceId },
        include: {
          ticket: {
            include: {
              workspace: { select: { kbRevision: true } },
              order: { select: { version: true } },
            },
          },
        },
      });
      if (!existing) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Draft not found.',
        });
      }

      assertTicketAllowsDraftWorkflow(existing.ticket.status);

      if (existing.state === 'SENT') {
        throw new AppError({
          statusCode: 409,
          code: 'ALREADY_SENT',
          message: 'Sent drafts cannot be approved again.',
        });
      }
      if (existing.state === 'DISCARDED') {
        throw new AppError({
          statusCode: 409,
          code: 'INVALID_DRAFT_STATE',
          message: 'Discarded drafts cannot be approved.',
        });
      }
      if (existing.revision !== input.expectedRevision) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Draft revision conflict. Please reload before approving.',
        });
      }

      const currentContext = {
        ticketStatus: existing.ticket.status,
        ticketVersion: existing.ticket.version,
        kbRevision: existing.ticket.workspace.kbRevision,
        orderVersion: existing.ticket.order?.version ?? null,
      };
      const staleness = computeDraftStaleness(
        {
          state: existing.state,
          ticketVersion: existing.ticketVersion,
          kbRevision: existing.kbRevision,
          orderVersion: existing.orderVersion,
        },
        currentContext,
      );
      if (staleness.isStale) {
        throw new AppError({
          statusCode: 409,
          code: 'STALE_CONTEXT',
          message: `Draft context is stale (${staleness.staleReasons.join(', ')}). Create a new draft for the latest ticket/order/policy context.`,
        });
      }

      const approvalHash = computeDraftApprovalHash(existing.text);
      const updated = await tx.draft.updateMany({
        where: {
          id: draftId,
          workspaceId,
          revision: input.expectedRevision,
          state: { in: ['DRAFT', 'APPROVED'] },
        },
        data: {
          state: 'APPROVED',
          approvalHash,
          approvedById: actorId,
          approvedAt: now,
          approvedRevision: input.expectedRevision,
        },
      });

      if (updated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Draft was modified concurrently. Please reload and retry.',
        });
      }

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'draft.approved',
          entityType: 'Draft',
          entityId: draftId,
          requestId,
          metadata: {
            ticketId: existing.ticketId,
            approvedRevision: input.expectedRevision,
            approvalHash,
          },
        },
      });

      const reloaded = await tx.draft.findFirstOrThrow({
        where: { id: draftId, workspaceId },
        include: draftCitationsInclude,
      });

      return mapDraftDto(reloaded, currentContext);
    });
  }

  async sendDraft(
    workspaceId: string,
    actorId: string,
    draftId: string,
    input: SendDraftInput,
    idempotencyKey: string,
    requestId: string,
    now: Date,
  ): Promise<{ status: number; data: SendDraftResponseDto; replayed: boolean }> {
    const scopedDraft = await this.prisma.draft.findFirst({
      where: { id: draftId, workspaceId },
      select: { id: true },
    });
    if (!scopedDraft) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Draft not found.',
      });
    }

    const requestHash = sha256Json({
      draftId,
      expectedRevision: input.expectedRevision,
    });

    const existingIdem = await this.prisma.idempotencyRecord.findUnique({
      where: {
        workspaceId_actorId_route_key: {
          workspaceId,
          actorId,
          route: SEND_IDEMPOTENCY_ROUTE,
          key: idempotencyKey,
        },
      },
    });

    if (existingIdem && existingIdem.expiresAt > now) {
      if (existingIdem.requestHash !== requestHash) {
        throw new AppError({
          statusCode: 409,
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Idempotency-Key was already used with a different request payload.',
        });
      }
      return {
        status: existingIdem.responseStatus,
        data: existingIdem.responseBody as unknown as SendDraftResponseDto,
        replayed: true,
      };
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Lock the Draft row first so concurrent sends on the same draft serialize
        // cleanly and see committed IdempotencyRecord / SENT state immediately.
        await tx.$queryRaw`
          SELECT "id" FROM "Draft"
          WHERE "id" = ${draftId}::uuid AND "workspaceId" = ${workspaceId}::uuid
          FOR UPDATE
        `;

        const idemInTx = await tx.idempotencyRecord.findUnique({
          where: {
            workspaceId_actorId_route_key: {
              workspaceId,
              actorId,
              route: SEND_IDEMPOTENCY_ROUTE,
              key: idempotencyKey,
            },
          },
        });
        if (idemInTx && idemInTx.expiresAt > now) {
          if (idemInTx.requestHash !== requestHash) {
            throw new AppError({
              statusCode: 409,
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Idempotency-Key was already used with a different request payload.',
            });
          }
          return {
            status: idemInTx.responseStatus,
            data: idemInTx.responseBody as unknown as SendDraftResponseDto,
            replayed: true,
          };
        }

        const draft = await tx.draft.findFirst({
          where: { id: draftId, workspaceId },
          include: {
            approvedBy: { select: { displayName: true } },
            ticket: {
              include: {
                workspace: { select: { kbRevision: true } },
                order: { select: { version: true } },
              },
            },
          },
        });
        if (!draft) {
          throw new AppError({
            statusCode: 404,
            code: 'NOT_FOUND',
            message: 'Draft not found.',
          });
        }

        if (draft.state === 'SENT') {
          throw new AppError({
            statusCode: 409,
            code: 'ALREADY_SENT',
            message: 'This draft has already been sent.',
          });
        }
        if (draft.state === 'DISCARDED') {
          throw new AppError({
            statusCode: 409,
            code: 'INVALID_DRAFT_STATE',
            message: 'Discarded drafts cannot be sent.',
          });
        }
        if (draft.state !== 'APPROVED') {
          throw new AppError({
            statusCode: 409,
            code: 'APPROVAL_REQUIRED',
            message: 'Draft must be approved before sending.',
          });
        }

        assertTicketAllowsDraftWorkflow(draft.ticket.status);

        const expectedHash = computeDraftApprovalHash(draft.text);
        if (
          draft.revision !== input.expectedRevision ||
          draft.approvedRevision !== draft.revision ||
          draft.approvalHash !== expectedHash
        ) {
          throw new AppError({
            statusCode: 409,
            code: 'VERSION_CONFLICT',
            message: 'Draft revision or approval hash does not match. Please reload and approve again.',
          });
        }

        const currentContext = {
          ticketStatus: draft.ticket.status,
          ticketVersion: draft.ticket.version,
          kbRevision: draft.ticket.workspace.kbRevision,
          orderVersion: draft.ticket.order?.version ?? null,
        };
        const staleness = computeDraftStaleness(
          {
            state: draft.state,
            ticketVersion: draft.ticketVersion,
            kbRevision: draft.kbRevision,
            orderVersion: draft.orderVersion,
          },
          currentContext,
        );
        if (staleness.isStale) {
          throw new AppError({
            statusCode: 409,
            code: 'STALE_CONTEXT',
            message: `Draft context is stale (${staleness.staleReasons.join(', ')}). Create and approve a new draft.`,
          });
        }

        const draftUpdated = await tx.draft.updateMany({
          where: {
            id: draftId,
            workspaceId,
            revision: input.expectedRevision,
            state: 'APPROVED',
            approvalHash: expectedHash,
          },
          data: {
            state: 'SENT',
          },
        });
        if (draftUpdated.count === 0) {
          const fresh = await tx.draft.findFirst({
            where: { id: draftId, workspaceId },
            select: { state: true },
          });
          if (fresh?.state === 'SENT') {
            throw new AppError({
              statusCode: 409,
              code: 'ALREADY_SENT',
              message: 'This draft has already been sent.',
            });
          }
          throw new AppError({
            statusCode: 409,
            code: 'VERSION_CONFLICT',
            message: 'Draft changed concurrently. Please reload.',
          });
        }

        const ticketUpdated = await tx.ticket.updateMany({
          where: {
            id: draft.ticketId,
            workspaceId,
            version: draft.ticketVersion,
            status: { in: ['IN_PROGRESS', 'WAITING_CUSTOMER'] },
          },
          data: {
            status: 'WAITING_CUSTOMER',
            version: { increment: 1 },
          },
        });
        if (ticketUpdated.count === 0) {
          throw new AppError({
            statusCode: 409,
            code: 'STALE_CONTEXT',
            message: 'Ticket changed concurrently during send. Please reload and review.',
          });
        }

        // Simulated send: persists an OUTBOUND message in PostgreSQL only (no external email)
        const outbound = await tx.message.create({
          data: {
            workspaceId,
            ticketId: draft.ticketId,
            type: 'OUTBOUND',
            body: draft.text,
            authorId: actorId,
            outboundDraftId: draft.id,
            receivedAt: now,
          },
          include: { author: { select: { displayName: true } } },
        });

        const newTicketVersion = draft.ticket.version + 1;

        await tx.auditEvent.create({
          data: {
            workspaceId,
            actorId,
            actorType: 'USER',
            action: 'draft.sent',
            entityType: 'Draft',
            entityId: draft.id,
            requestId,
            metadata: {
              ticketId: draft.ticketId,
              outboundMessageId: outbound.id,
              approvedRevision: draft.approvedRevision,
              approvalHash: draft.approvalHash,
              fromStatus: draft.ticket.status,
              toStatus: 'WAITING_CUSTOMER',
              previousTicketVersion: draft.ticket.version,
              newTicketVersion,
              simulated: true,
            },
          },
        });

        const sentDraft = await tx.draft.findFirstOrThrow({
          where: { id: draftId, workspaceId },
          include: draftCitationsInclude,
        });

        const responsePayload: SendDraftResponseDto = {
          draft: mapDraftDto(sentDraft, {
            ticketStatus: 'WAITING_CUSTOMER',
            ticketVersion: newTicketVersion,
            kbRevision: draft.ticket.workspace.kbRevision,
            orderVersion: draft.ticket.order?.version ?? null,
          }),
          outboundMessage: {
            id: outbound.id,
            type: outbound.type,
            body: outbound.body,
            authorId: outbound.authorId,
            authorName: outbound.author?.displayName ?? null,
            receivedAt: outbound.receivedAt.toISOString(),
            createdAt: outbound.createdAt.toISOString(),
          },
          ticketVersion: newTicketVersion,
          ticketStatus: 'WAITING_CUSTOMER',
        };

        const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);
        if (idemInTx) {
          // Expired record overwrite
          await tx.idempotencyRecord.update({
            where: { id: idemInTx.id },
            data: {
              requestHash,
              responseStatus: 201,
              responseBody: responsePayload as unknown as Prisma.InputJsonValue,
              expiresAt,
            },
          });
        } else {
          await tx.idempotencyRecord.create({
            data: {
              workspaceId,
              actorId,
              route: SEND_IDEMPOTENCY_ROUTE,
              key: idempotencyKey,
              requestHash,
              responseStatus: 201,
              responseBody: responsePayload as unknown as Prisma.InputJsonValue,
              expiresAt,
            },
          });
        }

        return { status: 201, data: responsePayload, replayed: false };
      });

      return result;
    } catch (err) {
      const targets = getPrismaUniqueTargets(err);
      if (targets.some((t) => t.includes('outboundDraftId'))) {
        throw new AppError({
          statusCode: 409,
          code: 'ALREADY_SENT',
          message: 'This draft has already been sent.',
        });
      }
      if (
        targets.some((t) => t.includes('key') || t.includes('IdempotencyRecord')) ||
        (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
      ) {
        const raced = await this.prisma.idempotencyRecord.findUnique({
          where: {
            workspaceId_actorId_route_key: {
              workspaceId,
              actorId,
              route: SEND_IDEMPOTENCY_ROUTE,
              key: idempotencyKey,
            },
          },
        });
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new AppError({
              statusCode: 409,
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Idempotency-Key was already used with a different request payload.',
            });
          }
          return {
            status: raced.responseStatus,
            data: raced.responseBody as unknown as SendDraftResponseDto,
            replayed: true,
          };
        }
      }
      throw err;
    }
  }

  async listAuditEvents(
    workspaceId: string,
    query: ListAuditEventsQuery,
  ): Promise<{ items: AuditEventDto[]; nextCursor: string | null }> {
    const where: Prisma.AuditEventWhereInput = { workspaceId };
    if (query.entityId) {
      where.entityId = query.entityId;
    }
    if (query.cursor) {
      const decoded = decodeAuditCursor(query.cursor);
      const cursorDate = new Date(decoded.createdAt);
      where.OR = [
        { createdAt: { lt: cursorDate } },
        { createdAt: cursorDate, id: { lt: decoded.id } },
      ];
    }

    const rows = await this.prisma.auditEvent.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const last = slice[slice.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeAuditCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
        : null;

    return {
      items: slice.map((e) => ({
        id: e.id,
        actorId: e.actorId,
        actorType: e.actorType,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
        requestId: e.requestId,
        metadata:
          typeof e.metadata === 'object' && e.metadata !== null && !Array.isArray(e.metadata)
            ? (e.metadata as Record<string, unknown>)
            : {},
        createdAt: e.createdAt.toISOString(),
      })),
      nextCursor,
    };
  }
}

