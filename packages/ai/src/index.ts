import type { AiDraftOutput, Language } from '@supportdesk/contracts';

export * from './chunker.js';
export * from './file-validation.js';
export * from './storage.js';
export * from './extractor.js';
export * from './output-validator.js';
export * from './mock-provider.js';
export * from './pricing.js';
export * from './embeddings.js';
export * from './prompt-builder.js';
export * from './live-providers.js';
export * from './provider-factory.js';

export type AiProviderMode = 'mock' | 'live';

export interface SafeOrderContext {
  orderCode: string | null;
  status: string;
  deliveredAtIso: string | null;
  etaIso: string | null;
  currency: string;
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    unitPriceMinor: number;
  }>;
}

export interface RetrievedChunkSnapshot {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  versionNo: number;
  page: number | null;
  section: string | null;
  text: string;
}

export interface DraftGenerationRequest {
  language: Language;
  ticketSubject: string;
  customerMessages: Array<{ body: string; receivedAtIso: string }>;
  safeOrder: SafeOrderContext | null;
  retrievedChunks: RetrievedChunkSnapshot[];
  ruleSummary: {
    eligibility: 'WITHIN_WINDOW' | 'OUTSIDE_WINDOW' | 'NEEDS_FACTS';
    missingFacts: string[];
    changeOfMind7d?: 'WITHIN_WINDOW' | 'OUTSIDE_WINDOW' | 'NEEDS_FACTS';
    elapsedHours?: number | null;
    contradiction?: string | null;
    claimType?: 'MISSING' | 'DAMAGED' | 'CHANGE_OF_MIND' | 'ORDER_STATUS' | 'OTHER';
    statedReceivedQuantity?: number | null;
    computedMissingQuantity?: number | null;
  };
}

export interface DraftGenerationProvider {
  readonly mode: AiProviderMode;
  readonly providerName: string;
  readonly modelId: string;
  generateDraft(input: DraftGenerationRequest): Promise<{
    output: AiDraftOutput;
    promptTokens: number | null;
    completionTokens: number | null;
    latencyMs: number;
  }>;
}
