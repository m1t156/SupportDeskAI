import crypto from 'node:crypto';
import type { DraftState, TicketStatus } from '@supportdesk/contracts';
import { AppError } from './errors.js';

export function computeDraftApprovalHash(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function assertTicketAllowsDraftWorkflow(status: TicketStatus): void {
  if (status === 'CLOSED') {
    throw new AppError({
      statusCode: 409,
      code: 'TICKET_CLOSED',
      message: 'Closed tickets are read-only. Create a new ticket for new issues.',
    });
  }
  if (status !== 'IN_PROGRESS' && status !== 'WAITING_CUSTOMER') {
    throw new AppError({
      statusCode: 409,
      code: 'INVALID_STATE_TRANSITION',
      message: 'Drafts can only be created, edited, approved, or sent when ticket is IN_PROGRESS or WAITING_CUSTOMER.',
    });
  }
}

export interface DraftContextSnapshot {
  state: DraftState;
  ticketVersion: number;
  kbRevision: number;
  orderVersion: number | null;
}

export interface CurrentContextSnapshot {
  ticketStatus: TicketStatus;
  ticketVersion: number;
  kbRevision: number;
  orderVersion: number | null;
}

export function computeDraftStaleness(
  draft: DraftContextSnapshot,
  current: CurrentContextSnapshot,
): { isStale: boolean; staleReasons: string[] } {
  if (draft.state === 'SENT' || draft.state === 'DISCARDED') {
    return { isStale: false, staleReasons: [] };
  }

  const reasons: string[] = [];
  if (current.ticketStatus !== 'IN_PROGRESS' && current.ticketStatus !== 'WAITING_CUSTOMER') {
    reasons.push(`TICKET_STATUS_${current.ticketStatus}`);
  }
  if (draft.ticketVersion !== current.ticketVersion) {
    reasons.push('TICKET_VERSION_CHANGED');
  }
  if (draft.kbRevision !== current.kbRevision) {
    reasons.push('KB_REVISION_CHANGED');
  }
  if (draft.orderVersion !== current.orderVersion) {
    reasons.push('ORDER_VERSION_CHANGED');
  }

  return { isStale: reasons.length > 0, staleReasons: reasons };
}

