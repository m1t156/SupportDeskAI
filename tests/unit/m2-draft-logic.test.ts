import { describe, expect, it } from 'vitest';
import {
  CreateDraftInputSchema,
  UpdateDraftInputSchema,
  codePointLength,
} from '@supportdesk/contracts';
import {
  AppError,
  assertTicketAllowsDraftWorkflow,
  computeDraftApprovalHash,
  computeDraftStaleness,
} from '@supportdesk/domain';

describe('M2 draft validation and hashing (TC-044)', () => {
  it('enforces 1..4000 Unicode code points after trim on create and edit', () => {
    expect(
      CreateDraftInputSchema.safeParse({
        expectedVersion: 1,
        text: '   ',
        origin: 'MANUAL',
      }).success,
    ).toBe(false);

    expect(
      CreateDraftInputSchema.safeParse({
        expectedVersion: 1,
        text: '  😀  ',
        origin: 'MANUAL',
      }).success,
    ).toBe(true);

    const exact4000 = '😀'.repeat(4000);
    const over4001 = '😀'.repeat(4001);
    expect(codePointLength(exact4000)).toBe(4000);
    expect(
      UpdateDraftInputSchema.safeParse({ expectedRevision: 1, text: exact4000 }).success,
    ).toBe(true);
    expect(
      UpdateDraftInputSchema.safeParse({ expectedRevision: 1, text: over4001 }).success,
    ).toBe(false);
  });

  it('computes deterministic SHA-256 approval hash', () => {
    const h1 = computeDraftApprovalHash('Xin chào quý khách.');
    const h2 = computeDraftApprovalHash('Xin chào quý khách.');
    const h3 = computeDraftApprovalHash('Xin chào quý khách!');
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('computes dynamic draft staleness from current ticket, order, and kb revisions', () => {
    const fresh = computeDraftStaleness(
      { state: 'APPROVED', ticketVersion: 2, kbRevision: 1, orderVersion: 1 },
      { ticketStatus: 'IN_PROGRESS', ticketVersion: 2, kbRevision: 1, orderVersion: 1 },
    );
    expect(fresh).toEqual({ isStale: false, staleReasons: [] });

    const staleAll = computeDraftStaleness(
      { state: 'APPROVED', ticketVersion: 2, kbRevision: 1, orderVersion: 1 },
      { ticketStatus: 'RESOLVED', ticketVersion: 3, kbRevision: 2, orderVersion: 2 },
    );
    expect(staleAll.isStale).toBe(true);
    expect(staleAll.staleReasons).toEqual([
      'TICKET_STATUS_RESOLVED',
      'TICKET_VERSION_CHANGED',
      'KB_REVISION_CHANGED',
      'ORDER_VERSION_CHANGED',
    ]);

    const sent = computeDraftStaleness(
      { state: 'SENT', ticketVersion: 2, kbRevision: 1, orderVersion: 1 },
      { ticketStatus: 'CLOSED', ticketVersion: 9, kbRevision: 5, orderVersion: 3 },
    );
    expect(sent).toEqual({ isStale: false, staleReasons: [] });
  });

  it('restricts draft workflow to IN_PROGRESS and WAITING_CUSTOMER', () => {
    expect(() => assertTicketAllowsDraftWorkflow('OPEN')).toThrow(AppError);
    expect(() => assertTicketAllowsDraftWorkflow('RESOLVED')).toThrow(AppError);
    expect(() => assertTicketAllowsDraftWorkflow('CLOSED')).toThrow(AppError);
    expect(() => assertTicketAllowsDraftWorkflow('IN_PROGRESS')).not.toThrow();
    expect(() => assertTicketAllowsDraftWorkflow('WAITING_CUSTOMER')).not.toThrow();
  });
});

