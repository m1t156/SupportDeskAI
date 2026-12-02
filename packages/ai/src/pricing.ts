export const PRICING_SNAPSHOT_VERSION = '2026-12-01';

export interface ModelPricing {
  promptMicrosPer1M: number;
  completionMicrosPer1M: number;
}

// Micro-USD per 1,000,000 tokens (1 USD = 1_000_000 micros)
const MODEL_PRICING_TABLE: Record<string, ModelPricing> = {
  'gpt-4.1-mini': {
    promptMicrosPer1M: 400_000, // $0.40 / 1M
    completionMicrosPer1M: 1_600_000, // $1.60 / 1M
  },
  'gemini-2.5-flash': {
    promptMicrosPer1M: 150_000, // $0.15 / 1M
    completionMicrosPer1M: 600_000, // $0.60 / 1M
  },
  'text-embedding-3-small': {
    promptMicrosPer1M: 20_000, // $0.02 / 1M
    completionMicrosPer1M: 0,
  },
  'gemini-embedding-001': {
    promptMicrosPer1M: 10_000, // $0.01 / 1M
    completionMicrosPer1M: 0,
  },
  'mock-fixture-v1': {
    promptMicrosPer1M: 0,
    completionMicrosPer1M: 0,
  },
  'mock-embed-v1': {
    promptMicrosPer1M: 0,
    completionMicrosPer1M: 0,
  },
};

export const DEFAULT_ATTEMPT_RESERVE_TOKENS = Number(
  process.env.AI_ATTEMPT_RESERVE_TOKENS ?? 2500,
);

/**
 * Estimates USD cost in integer micros. Returns null when model pricing or token counts are unknown
 * (never reports unknown cost as 0 per Blueprint section 9.4).
 */
export function estimateCostMicros(input: {
  modelId: string;
  promptTokens: number | null;
  completionTokens: number | null;
}): number | null {
  const pricing = MODEL_PRICING_TABLE[input.modelId];
  if (!pricing) {
    return null;
  }
  if (input.promptTokens === null || input.completionTokens === null) {
    return null;
  }
  const promptCost = (input.promptTokens * pricing.promptMicrosPer1M) / 1_000_000;
  const completionCost = (input.completionTokens * pricing.completionMicrosPer1M) / 1_000_000;
  return Math.round(promptCost + completionCost);
}

