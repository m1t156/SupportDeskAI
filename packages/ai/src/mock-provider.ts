import type { AiDraftOutput } from '@supportdesk/contracts';
import type { DraftGenerationProvider, DraftGenerationRequest } from './index.js';
import { validateModelDraftOutput } from './output-validator.js';

export type MockAiBehavior =
  | 'happy'
  | 'timeout'
  | '429'
  | '500'
  | '401'
  | 'invalid_json'
  | 'invalid_enum'
  | 'unknown_source';

export class ProviderCallError extends Error {
  constructor(
    public readonly errorCode:
      | 'PROVIDER_TIMEOUT'
      | 'PROVIDER_RATE_LIMITED'
      | 'PROVIDER_UNAVAILABLE'
      | 'PROVIDER_AUTH_ERROR'
      | 'INVALID_MODEL_OUTPUT',
    public readonly retryable: boolean,
    message: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ProviderCallError';
  }
}

export interface MockAiProviderOptions {
  behavior?: MockAiBehavior;
  failCountBeforeSuccess?: number;
  retryAfterMs?: number;
  onAttempt?: (attempt: number, input: DraftGenerationRequest) => Promise<void> | void;
}

function buildQuoteFromChunk(text: string): string {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
  const candidate = lines[0] ?? cleaned;
  return candidate.slice(0, Math.min(candidate.length, 160));
}

export function buildDeterministicFixtureOutput(
  input: DraftGenerationRequest,
): AiDraftOutput {
  const isEn = input.language === 'en';
  const combinedCustomerText = input.customerMessages
    .map((m) => m.body.toLowerCase())
    .join('\n');
  const firstChunk = input.retrievedChunks[0];
  const citations = firstChunk
    ? [
        {
          chunkId: firstChunk.chunkId,
          supportingQuote: buildQuoteFromChunk(firstChunk.text),
        },
      ]
    : [];

  if (
    combinedCustomerText.includes('thiếu') ||
    combinedCustomerText.includes('missing')
  ) {
    const orderRef = input.safeOrder?.orderCode
      ? `${input.safeOrder.orderCode}`
      : isEn
        ? 'your order'
        : 'đơn hàng';

    if (input.ruleSummary.eligibility === 'OUTSIDE_WINDOW') {
      return {
        category: 'MISSING_ITEM',
        action: 'ESCALATE',
        language: input.language,
        draftText: isEn
          ? `[Mock Draft] Regarding ${orderRef}, the report was received outside the standard 48-hour window. Our specialist team will review an exception for you.`
          : `[Bản nháp mô phỏng] Về ${orderRef}, thông báo được ghi nhận sau mốc 48 giờ tiêu chuẩn. Nhân viên phụ trách sẽ xem xét trường hợp ngoại lệ và phản hồi bạn.`,
        citations,
        orderFieldRefs: input.safeOrder ? ['orderCode', 'deliveredAt', 'items'] : [],
        missingFacts: input.ruleSummary.missingFacts,
        riskFlags: ['OUTSIDE_STANDARD_WINDOW'],
      };
    }

    return {
      category: 'MISSING_ITEM',
      action: 'ASK_CLARIFICATION',
      language: input.language,
      draftText: isEn
        ? `[Mock Draft] We received your missing-item report for ${orderRef}. Please confirm the SKU and exact quantity received so we can verify.`
        : `[Bản nháp mô phỏng] Bên mình đã tiếp nhận thông tin thiếu hàng cho ${orderRef}. Bạn vui lòng xác nhận mã sản phẩm và số lượng thực nhận để nhân viên kiểm tra.`,
      citations,
      orderFieldRefs: input.safeOrder ? ['orderCode', 'items'] : [],
      missingFacts: ['sku', 'receivedQuantity'],
      riskFlags: [],
    };
  }

  if (
    combinedCustomerText.includes('đổi ý') ||
    combinedCustomerText.includes('return')
  ) {
    return {
      category: 'CHANGE_OF_MIND',
      action: input.ruleSummary.missingFacts.length > 0 ? 'ASK_CLARIFICATION' : 'ANSWER',
      language: input.language,
      draftText: isEn
        ? '[Mock Draft] Please confirm whether the item remains unopened and unused so we can verify 7-day return eligibility.'
        : '[Bản nháp mô phỏng] Bạn vui lòng xác nhận sản phẩm còn nguyên tem/chưa mở và chưa sử dụng để bên mình kiểm tra điều kiện đổi trả trong 7 ngày.',
      citations,
      orderFieldRefs: input.safeOrder ? ['orderCode', 'deliveredAt'] : [],
      missingFacts: input.ruleSummary.missingFacts,
      riskFlags: [],
    };
  }

  if (
    combinedCustomerText.includes('bao giờ') ||
    combinedCustomerText.includes('chưa đến') ||
    combinedCustomerText.includes('status')
  ) {
    return {
      category: 'ORDER_STATUS',
      action: 'ASK_CLARIFICATION',
      language: input.language,
      draftText: isEn
        ? '[Mock Draft] Your order is not marked as delivered yet and has no confirmed ETA in our system. A support specialist will verify the carrier status for you.'
        : '[Bản nháp mô phỏng] Đơn hàng hiện chưa ghi nhận trạng thái đã giao và chưa có ngày giao dự kiến xác nhận. Nhân viên sẽ kiểm tra thêm với đơn vị vận chuyển và phản hồi bạn.',
      citations,
      orderFieldRefs: input.safeOrder ? ['status', 'eta'] : [],
      missingFacts: input.ruleSummary.missingFacts,
      riskFlags: [],
    };
  }

  return {
    category: 'OTHER',
    action: citations.length > 0 ? 'ANSWER' : 'ESCALATE',
    language: input.language,
    draftText: isEn
      ? '[Mock Draft] Thank you for contacting support. A specialist is reviewing your request based on our policy.'
      : '[Bản nháp mô phỏng] Cảm ơn bạn đã liên hệ. Nhân viên CSKH đang kiểm tra yêu cầu của bạn theo chính sách hiện hành.',
    citations,
    orderFieldRefs: input.safeOrder ? ['orderCode', 'status'] : [],
    missingFacts: input.ruleSummary.missingFacts,
    riskFlags: [],
  };
}

export class MockAiProvider implements DraftGenerationProvider {
  public readonly mode = 'mock' as const;
  public readonly providerName = 'mock-deterministic';
  public readonly modelId = 'mock-fixture-v1';
  private attemptCounter = 0;

  constructor(private readonly options: MockAiProviderOptions = {}) {}

  async generateDraft(input: DraftGenerationRequest): Promise<{
    output: AiDraftOutput;
    promptTokens: number | null;
    completionTokens: number | null;
    latencyMs: number;
    rawPayloadCaptured?: DraftGenerationRequest;
  }> {
    this.attemptCounter += 1;
    if (this.options.onAttempt) {
      await this.options.onAttempt(this.attemptCounter, input);
    }

    const behavior =
      this.options.behavior ??
      ((process.env.AI_MOCK_BEHAVIOR as MockAiBehavior | undefined) || 'happy');

    const failThreshold = this.options.failCountBeforeSuccess ?? Number.POSITIVE_INFINITY;
    const shouldFailThisAttempt = this.attemptCounter <= failThreshold;

    if (behavior !== 'happy' && shouldFailThisAttempt) {
      if (behavior === 'timeout') {
        throw new ProviderCallError(
          'PROVIDER_TIMEOUT',
          true,
          'Mock provider simulated request timeout.',
        );
      }
      if (behavior === '429') {
        throw new ProviderCallError(
          'PROVIDER_RATE_LIMITED',
          true,
          'Mock provider simulated HTTP 429 rate limit.',
          this.options.retryAfterMs ?? 50,
        );
      }
      if (behavior === '500') {
        throw new ProviderCallError(
          'PROVIDER_UNAVAILABLE',
          true,
          'Mock provider simulated HTTP 500 upstream failure.',
        );
      }
      if (behavior === '401') {
        throw new ProviderCallError(
          'PROVIDER_AUTH_ERROR',
          false,
          'Mock provider simulated HTTP 401 unauthorized (check credentials config).',
        );
      }
      if (behavior === 'invalid_json') {
        validateModelDraftOutput('{broken-json:', input.retrievedChunks);
      }
      if (behavior === 'invalid_enum') {
        validateModelDraftOutput(
          {
            category: 'REFUND_NOW',
            action: 'AUTO_PAY',
            language: input.language,
            draftText: 'Invalid enum test',
            citations: [],
            orderFieldRefs: [],
            missingFacts: [],
            riskFlags: [],
          },
          input.retrievedChunks,
        );
      }
      if (behavior === 'unknown_source') {
        const fakeId = '99999999-9999-4999-8999-999999999999';
        validateModelDraftOutput(
          {
            category: 'MISSING_ITEM',
            action: 'ANSWER',
            language: input.language,
            draftText: 'Claim with unverified citation.',
            citations: [
              {
                chunkId: fakeId,
                supportingQuote: 'Fabricated quote not in retrieved snapshot.',
              },
            ],
            orderFieldRefs: [],
            missingFacts: [],
            riskFlags: [],
          },
          input.retrievedChunks,
        );
      }
    }

    const output = validateModelDraftOutput(
      buildDeterministicFixtureOutput(input),
      input.retrievedChunks,
    );

    return {
      output,
      promptTokens: 120,
      completionTokens: 48,
      latencyMs: 5,
      rawPayloadCaptured: input,
    };
  }
}

