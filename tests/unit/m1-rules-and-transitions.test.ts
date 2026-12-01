import { describe, expect, it } from 'vitest';
import { CreateTicketInputSchema, codePointLength } from '@supportdesk/contracts';
import {
  AppError,
  assertCanClaim,
  assertCanClose,
  assertCanResolve,
  assertTicketMutable,
  calculateMissingQuantity,
  evaluatePolicyWindows,
  nextStatusOnMessage,
} from '@supportdesk/domain';
import { assertSafeSeedEnvironment } from '../../prisma/seed.js';

describe('M1 policy window rule engine (TC-025..TC-027)', () => {
  const reportedAt = new Date('2026-12-01T03:00:00Z');

  it('evaluates 48h inclusive boundary accurately', () => {
    const at47h59m59s = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-29T03:00:01Z') },
      firstIssueReportedAt: reportedAt,
    });
    expect(at47h59m59s.missingOrDamaged48h).toBe('WITHIN_WINDOW');

    const atExact48h = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-29T03:00:00Z') },
      firstIssueReportedAt: reportedAt,
    });
    expect(atExact48h.missingOrDamaged48h).toBe('WITHIN_WINDOW');
    expect(atExact48h.elapsedHours).toBe(48);

    const at48h00m01s = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-29T02:59:59Z') },
      firstIssueReportedAt: reportedAt,
    });
    expect(at48h00m01s.missingOrDamaged48h).toBe('OUTSIDE_WINDOW');
  });

  it('evaluates 7-day inclusive change-of-mind boundary and unopened state', () => {
    const withinUnopened = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-24T03:00:00Z') },
      firstIssueReportedAt: reportedAt,
      itemConditionUnopened: true,
    });
    expect(withinUnopened.changeOfMind7d).toBe('WITHIN_WINDOW');

    const withinMinus1s = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-24T03:00:01Z') },
      firstIssueReportedAt: reportedAt,
      itemConditionUnopened: true,
    });
    expect(withinMinus1s.changeOfMind7d).toBe('WITHIN_WINDOW');

    const over7d = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-24T02:59:59Z') },
      firstIssueReportedAt: reportedAt,
      itemConditionUnopened: true,
    });
    expect(over7d.changeOfMind7d).toBe('OUTSIDE_WINDOW');

    const openedItem = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-24T03:00:00Z') },
      firstIssueReportedAt: reportedAt,
      itemConditionUnopened: false,
    });
    expect(openedItem.changeOfMind7d).toBe('OUTSIDE_WINDOW');

    const unknownCondition = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-11-24T03:00:00Z') },
      firstIssueReportedAt: reportedAt,
      itemConditionUnopened: null,
    });
    expect(unknownCondition.changeOfMind7d).toBe('NEEDS_FACTS');
    expect(unknownCondition.missingFacts).toContain('itemConditionUnopened');
  });

  it('returns NEEDS_FACTS for undelivered or contradictory timestamps', () => {
    const shipped = evaluatePolicyWindows({
      order: { status: 'SHIPPED', deliveredAt: null },
      firstIssueReportedAt: reportedAt,
    });
    expect(shipped.missingOrDamaged48h).toBe('NEEDS_FACTS');
    expect(shipped.changeOfMind7d).toBe('NEEDS_FACTS');

    const futureDelivered = evaluatePolicyWindows({
      order: { status: 'DELIVERED', deliveredAt: new Date('2026-12-01T04:00:00Z') },
      firstIssueReportedAt: reportedAt,
    });
    expect(futureDelivered.missingOrDamaged48h).toBe('NEEDS_FACTS');
    expect(futureDelivered.contradiction).toBe('DELIVERED_AFTER_REPORTED');
    expect(futureDelivered.elapsedHours).toBeNull();
  });

  it('validates missing quantity bounds strictly (TC-028)', () => {
    expect(calculateMissingQuantity(3, 1)).toEqual({
      orderedQuantity: 3,
      receivedQuantity: 1,
      missingQuantity: 2,
    });
    expect(calculateMissingQuantity(3, 0)).toEqual({
      orderedQuantity: 3,
      receivedQuantity: 0,
      missingQuantity: 3,
    });
    expect(() => calculateMissingQuantity(3, -1)).toThrow(AppError);
    expect(() => calculateMissingQuantity(3, 4)).toThrow(AppError);
    expect(() => calculateMissingQuantity(3, 1.5)).toThrow(AppError);
  });
});

describe('M1 validation and state transition invariants', () => {
  it('enforces Unicode code-point bounds on ticket subject/body (TC-012, TC-013)', () => {
    const base = {
      customerId: '11111111-1111-4111-8111-111111111111',
      receivedAt: '2026-12-01T03:00:00Z',
      language: 'vi' as const,
    };

    // 4 code points (including emoji whose UTF-16 length is 2) -> fail
    expect(
      CreateTicketInputSchema.safeParse({ ...base, subject: '  abc😀  ', body: 'ok' }).success,
    ).toBe(false);
    // 5 code points -> pass
    expect(
      CreateTicketInputSchema.safeParse({ ...base, subject: '  abcd😀  ', body: 'ok' }).success,
    ).toBe(true);

    const subj150 = '😀'.repeat(150);
    const subj151 = '😀'.repeat(151);
    expect(codePointLength(subj150)).toBe(150);
    expect(CreateTicketInputSchema.safeParse({ ...base, subject: subj150, body: 'ok' }).success).toBe(
      true,
    );
    expect(CreateTicketInputSchema.safeParse({ ...base, subject: subj151, body: 'ok' }).success).toBe(
      false,
    );

    // Spaces-only body or > 10,000 code points -> fail
    expect(
      CreateTicketInputSchema.safeParse({ ...base, subject: 'Valid subject', body: '   ' }).success,
    ).toBe(false);
    expect(
      CreateTicketInputSchema.safeParse({
        ...base,
        subject: 'Valid subject',
        body: 'a'.repeat(10001),
      }).success,
    ).toBe(false);
  });

  it('enforces ticket state transition rules', () => {
    expect(() => assertCanClaim('IN_PROGRESS', null)).toThrow(AppError);
    expect(() => assertCanClaim('OPEN', 'user-1')).toThrow(AppError);
    expect(() => assertCanClaim('OPEN', null)).not.toThrow();

    expect(nextStatusOnMessage('RESOLVED', 'INBOUND')).toBe('IN_PROGRESS');
    expect(nextStatusOnMessage('WAITING_CUSTOMER', 'INBOUND')).toBe('IN_PROGRESS');
    expect(nextStatusOnMessage('RESOLVED', 'INTERNAL_NOTE')).toBe('RESOLVED');

    expect(() => assertCanResolve('IN_PROGRESS', [{ type: 'INBOUND' }])).toThrow(AppError);
    expect(() =>
      assertCanResolve('IN_PROGRESS', [{ type: 'OUTBOUND' }, { type: 'INBOUND' }]),
    ).toThrow(AppError);
    expect(() =>
      assertCanResolve('IN_PROGRESS', [{ type: 'OUTBOUND' }, { type: 'INTERNAL_NOTE' }]),
    ).not.toThrow();

    expect(() => assertCanClose('AGENT', 'RESOLVED')).toThrow(AppError);
    expect(() => assertCanClose('ADMIN', 'IN_PROGRESS')).toThrow(AppError);
    expect(() => assertCanClose('ADMIN', 'RESOLVED')).not.toThrow();
    expect(() => assertTicketMutable('CLOSED')).toThrow(AppError);
  });

  it('refuses demo seed in production environment', () => {
    expect(() => assertSafeSeedEnvironment({ NODE_ENV: 'production' })).toThrow();
    expect(() => assertSafeSeedEnvironment({ APP_ENV: 'production' })).toThrow();
    expect(() =>
      assertSafeSeedEnvironment({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk',
      }),
    ).not.toThrow();
  });
});

