import type { MessageType, Role, TicketStatus } from '@supportdesk/contracts';
import { AppError } from './errors.js';

export function assertTicketMutable(status: TicketStatus): void {
  if (status === 'CLOSED') {
    throw new AppError({
      statusCode: 409,
      code: 'TICKET_CLOSED',
      message: 'Closed tickets are read-only. Create a new ticket for new issues.',
    });
  }
}

export function assertCanClaim(status: TicketStatus, assigneeId: string | null): void {
  assertTicketMutable(status);
  if (status !== 'OPEN' || assigneeId !== null) {
    throw new AppError({
      statusCode: 409,
      code: 'INVALID_STATE_TRANSITION',
      message: 'Only unassigned OPEN tickets can be claimed.',
    });
  }
}

export function nextStatusOnReassign(
  currentStatus: TicketStatus,
  assigneeId: string | null | undefined,
): TicketStatus {
  assertTicketMutable(currentStatus);
  if (assigneeId !== undefined && assigneeId !== null && currentStatus === 'OPEN') {
    return 'IN_PROGRESS';
  }
  return currentStatus;
}

export function nextStatusOnMessage(
  currentStatus: TicketStatus,
  messageType: Exclude<MessageType, 'OUTBOUND'>,
): TicketStatus {
  assertTicketMutable(currentStatus);
  if (messageType === 'INTERNAL_NOTE') {
    return currentStatus;
  }
  if (currentStatus === 'WAITING_CUSTOMER' || currentStatus === 'RESOLVED') {
    return 'IN_PROGRESS';
  }
  return currentStatus;
}

export function assertCanResolve(
  currentStatus: TicketStatus,
  messages: Array<{ type: MessageType }>,
): void {
  assertTicketMutable(currentStatus);
  if (currentStatus === 'WAITING_CUSTOMER') {
    return;
  }
  if (currentStatus === 'IN_PROGRESS') {
    const publicMessages = messages.filter((m) => m.type !== 'INTERNAL_NOTE');
    const hasOutbound = publicMessages.some((m) => m.type === 'OUTBOUND');
    const latestPublic = publicMessages[publicMessages.length - 1];
    if (!hasOutbound || latestPublic?.type !== 'OUTBOUND') {
      throw new AppError({
        statusCode: 409,
        code: 'INVALID_STATE_TRANSITION',
        message:
          'Resolving an IN_PROGRESS ticket requires at least one outbound reply and the latest customer-facing message must be outbound.',
      });
    }
    return;
  }
  throw new AppError({
    statusCode: 409,
    code: 'INVALID_STATE_TRANSITION',
    message: `Cannot resolve ticket from ${currentStatus} status.`,
  });
}

export function assertCanClose(role: Role, currentStatus: TicketStatus): void {
  if (role !== 'ADMIN') {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'Only ADMIN users can close tickets.',
    });
  }
  assertTicketMutable(currentStatus);
  if (currentStatus !== 'RESOLVED') {
    throw new AppError({
      statusCode: 409,
      code: 'INVALID_STATE_TRANSITION',
      message: 'Only RESOLVED tickets can be closed.',
    });
  }
}

