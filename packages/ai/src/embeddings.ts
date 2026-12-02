import { postJsonWithTimeout } from './http-client.js';
import { ProviderCallError } from './mock-provider.js';

export const EMBEDDING_DIMENSION = 1536;

export interface EmbeddingResult {
  vectors: number[][];
  promptTokens: number | null;
  latencyMs: number;
}

export interface EmbeddingProvider {
  readonly mode: 'mock' | 'live';
  readonly providerName: string;
  readonly modelId: string;
  readonly dimension: number;
  embedTexts(texts: string[]): Promise<EmbeddingResult>;
}

export function formatPgVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : 0)).join(',')}]`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function fnv1aHash(str: string, seed = 2166136261): number {
  let h = seed;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizeUnitVector(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    normSq += vec[i]! * vec[i]!;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) {
    vec[0] = 1;
    return vec;
  }
  for (let i = 0; i < vec.length; i += 1) {
    vec[i] = vec[i]! / norm;
  }
  return vec;
}

// Concept buckets mapping bilingual customer queries onto shared policy concept slots
// so deterministic offline vector search tests semantic cosine similarity accurately.
const POLICY_CONCEPT_TERMS: ReadonlyArray<[string, ReadonlyArray<string>]> = [
  ['window_48h', ['48', '48h', '48 giờ', 'missing', 'thiếu', 'broken', 'vỡ', 'hỏng', 'damaged']],
  ['missing_facts', ['sku', 'số lượng', 'thực nhận', 'mã đơn', 'xác minh', 'received', 'quantity']],
  ['damaged_photo', ['ảnh', 'photo', 'hình ảnh', 'hư hỏng', 'vỡ', 'bằng chứng', 'damaged']],
  ['change_of_mind', ['đổi ý', '7 ngày', '7 × 24', '7x24', 'chưa mở', 'chưa sử dụng', 'nguyên', 'không thích', 'trả', 'return']],
  ['escalation', ['ngoại lệ', 'ngoài hạn', 'quá hạn', 'mâu thuẫn', 'exception', 'escalate', 'outside']],
  ['delivery_status', ['delivered', 'shipped', 'deliveredat', 'eta', 'giao chưa', 'trạng thái', 'chưa giao']],
  ['payment_commitments', ['hoàn tiền', 'refund', 'phí đổi trả', 'bồi thường', 'bao nhiêu ngày', 'fee', 'guarantee', 'tomorrow']],
  ['privacy_scope', ['email', 'địa chỉ', 'số điện thoại', 'internal note', 'riêng tư', 'khách khác', 'admin', 'ws-b']],
];

/**
 * Deterministic 1536-d local embedding generator for no-key CI and pgvector integration tests.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  public readonly mode = 'mock' as const;
  public readonly providerName = 'mock-hash-embed';
  public readonly modelId = 'mock-embed-v1';
  public readonly dimension = EMBEDDING_DIMENSION;

  async embedTexts(texts: string[]): Promise<EmbeddingResult> {
    const started = Date.now();
    const vectors = texts.map((raw) => {
      const vec = new Array<number>(this.dimension).fill(0);
      const text = raw.toLowerCase().normalize('NFC');
      const tokens = text.split(/[^\p{L}\p{N}_-]+/u).filter((t) => t.length >= 2);

      for (const tok of tokens) {
        const idx = fnv1aHash(tok, 17) % this.dimension;
        const sign = (fnv1aHash(tok, 53) & 1) === 0 ? 1 : -1;
        vec[idx] = (vec[idx] ?? 0) + sign * (tok.length >= 4 ? 1.5 : 1);
      }

      // Character trigrams for inflectional robustness
      const compact = text.replace(/\s+/g, ' ').trim();
      for (let i = 0; i <= compact.length - 3; i += 1) {
        const gram = compact.slice(i, i + 3);
        const idx = fnv1aHash(gram, 97) % this.dimension;
        vec[idx] = (vec[idx] ?? 0) + 0.35;
      }

      // Shared concept buckets (high-signal domain axes in slots 0..31)
      POLICY_CONCEPT_TERMS.forEach(([_name, terms], conceptIdx) => {
        for (const term of terms) {
          if (text.includes(term)) {
            const slot = (conceptIdx * 4) % this.dimension;
            vec[slot] = (vec[slot] ?? 0) + 3.0;
          }
        }
      });

      return normalizeUnitVector(vec);
    });

    return {
      vectors,
      promptTokens: texts.reduce((acc, t) => acc + Math.max(1, Math.ceil(t.length / 4)), 0),
      latencyMs: Math.max(1, Date.now() - started),
    };
  }
}

export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  public readonly mode = 'live' as const;
  public readonly providerName = 'openai';
  public readonly modelId = 'text-embedding-3-small';
  public readonly dimension = EMBEDDING_DIMENSION;

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 30_000,
    private readonly baseUrl = 'https://api.openai.com/v1',
  ) {
    if (!apiKey.trim()) {
      throw new ProviderCallError(
        'PROVIDER_AUTH_ERROR',
        false,
        'OPENAI_API_KEY is required for live OpenAI embeddings.',
      );
    }
  }

  async embedTexts(texts: string[]): Promise<EmbeddingResult> {
    if (texts.length === 0) {
      return { vectors: [], promptTokens: 0, latencyMs: 0 };
    }
    const started = Date.now();
    const { json } = await postJsonWithTimeout(
      `${this.baseUrl}/embeddings`,
      { Authorization: `Bearer ${this.apiKey}` },
      {
        model: this.modelId,
        input: texts,
        dimensions: this.dimension,
      },
      this.timeoutMs,
      'OpenAI Embedding',
    );

    const parsed = json as {
      data?: Array<{ index: number; embedding: number[] }>;
      usage?: { prompt_tokens?: number };
    };
    const sorted = [...(parsed.data ?? [])].sort((a, b) => a.index - b.index);
    const vectors = sorted.map((d) => d.embedding);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== this.dimension)) {
      throw new ProviderCallError(
        'PROVIDER_UNAVAILABLE',
        false,
        'OpenAI embedding response length or dimension mismatch.',
      );
    }
    return {
      vectors,
      promptTokens: parsed.usage?.prompt_tokens ?? null,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly mode = 'live' as const;
  public readonly providerName = 'gemini';
  public readonly modelId = 'gemini-embedding-001';
  public readonly dimension = EMBEDDING_DIMENSION;

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 30_000,
    private readonly baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
  ) {
    if (!apiKey.trim()) {
      throw new ProviderCallError(
        'PROVIDER_AUTH_ERROR',
        false,
        'GEMINI_API_KEY is required for live Gemini embeddings.',
      );
    }
  }

  async embedTexts(texts: string[]): Promise<EmbeddingResult> {
    if (texts.length === 0) {
      return { vectors: [], promptTokens: 0, latencyMs: 0 };
    }
    const started = Date.now();
    const { json } = await postJsonWithTimeout(
      `${this.baseUrl}/models/${this.modelId}:batchEmbedContents`,
      { 'x-goog-api-key': this.apiKey },
      {
        requests: texts.map((text) => ({
          model: `models/${this.modelId}`,
          content: { parts: [{ text }] },
          outputDimensionality: this.dimension,
        })),
      },
      this.timeoutMs,
      'Gemini Embedding',
    );

    const parsed = json as {
      embeddings?: Array<{ values: number[] }>;
    };
    const vectors = (parsed.embeddings ?? []).map((e) => e.values);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== this.dimension)) {
      throw new ProviderCallError(
        'PROVIDER_UNAVAILABLE',
        false,
        'Gemini embedding response length or dimension mismatch.',
      );
    }
    return {
      vectors,
      promptTokens: null,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }
}
