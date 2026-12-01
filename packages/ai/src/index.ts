import type { AiDraftOutput, Language } from '@supportdesk/contracts';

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

