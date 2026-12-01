import { describe, expect, it } from 'vitest';
import {
  AiDraftOutputSchema,
  ApiErrorBodySchema,
  HealthLiveSchema,
  HealthReadySchema,
  apiSuccessSchema,
} from '@supportdesk/contracts';
import {
  AppError,
  calculateLineSubtotalMinor,
  codePointLength,
  trimAndCountCodePoints,
} from '@supportdesk/domain';

describe('domain helpers', () => {
  it('counts Unicode code points accurately for emoji and combining-free BMP/astral chars', () => {
    const text = '  Xin chào 😀🚀  ';
    expect(text.trim().length).toBe(13);
    expect(codePointLength(text.trim())).toBe(11);
    expect(trimAndCountCodePoints(text)).toEqual({
      trimmed: 'Xin chào 😀🚀',
      length: 11,
    });
  });

  it('computes integer money subtotals and rejects negative/non-integer values', () => {
    expect(calculateLineSubtotalMinor(3, 25000)).toBe(75000);
    expect(() => calculateLineSubtotalMinor(0, 25000)).toThrow(AppError);
    expect(() => calculateLineSubtotalMinor(1.5, 25000)).toThrow(AppError);
    expect(() => calculateLineSubtotalMinor(1, -1)).toThrow(AppError);
  });
});

describe('contracts schemas', () => {
  it('validates standard success and error envelopes', () => {
    const liveEnvelope = apiSuccessSchema(HealthLiveSchema).parse({
      data: {
        status: 'ok',
        service: 'api',
        timestamp: '2026-12-01T03:00:00.000Z',
      },
      requestId: 'req-12345678',
    });
    expect(liveEnvelope.data.status).toBe('ok');

    const ready = HealthReadySchema.parse({
      status: 'unavailable',
      dependencies: {
        postgres: 'ok',
        pgvector: 'ok',
        redis: 'unavailable',
      },
      timestamp: '2026-12-01T03:00:00.000Z',
    });
    expect(ready.dependencies.redis).toBe('unavailable');

    const err = ApiErrorBodySchema.parse({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
      },
      requestId: 'req-12345678',
    });
    expect(err.error.code).toBe('NOT_FOUND');
  });

  it('validates AI draft structured output contract', () => {
    const parsed = AiDraftOutputSchema.parse({
      category: 'MISSING_ITEM',
      action: 'ASK_CLARIFICATION',
      language: 'vi',
      draftText: 'Vui lòng cung cấp mã sản phẩm và số lượng thực nhận.',
      citations: [
        {
          chunkId: '11111111-1111-4111-8111-111111111111',
          supportingQuote: 'Cần mã đơn, mã mặt hàng bị thiếu và số lượng thực nhận.',
        },
      ],
      orderFieldRefs: ['items'],
      missingFacts: ['sku', 'receivedQuantity'],
      riskFlags: [],
    });
    expect(parsed.action).toBe('ASK_CLARIFICATION');
  });
});

