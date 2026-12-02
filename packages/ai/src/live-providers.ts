import type { AiDraftOutput } from '@supportdesk/contracts';
import { postJsonWithTimeout } from './http-client.js';
import type { DraftGenerationProvider, DraftGenerationRequest } from './index.js';
import { ProviderCallError } from './mock-provider.js';
import { validateModelDraftOutput } from './output-validator.js';
import { buildGenerationPrompt } from './prompt-builder.js';

const DRAFT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'category',
    'action',
    'language',
    'draftText',
    'citations',
    'orderFieldRefs',
    'missingFacts',
    'riskFlags',
  ],
  properties: {
    category: {
      type: 'string',
      enum: ['MISSING_ITEM', 'DAMAGED_ITEM', 'CHANGE_OF_MIND', 'ORDER_STATUS', 'OTHER'],
    },
    action: {
      type: 'string',
      enum: ['ANSWER', 'ASK_CLARIFICATION', 'ESCALATE'],
    },
    language: { type: 'string', enum: ['vi', 'en'] },
    draftText: { type: 'string' },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['chunkId', 'supportingQuote'],
        properties: {
          chunkId: { type: 'string' },
          supportingQuote: { type: 'string' },
        },
      },
    },
    orderFieldRefs: { type: 'array', items: { type: 'string' } },
    missingFacts: { type: 'array', items: { type: 'string' } },
    riskFlags: { type: 'array', items: { type: 'string' } },
  },
} as const;

export class OpenAiDraftProvider implements DraftGenerationProvider {
  public readonly mode = 'live' as const;
  public readonly providerName = 'openai';
  public readonly modelId: string;

  constructor(
    private readonly apiKey: string,
    options: { modelId?: string; timeoutMs?: number; baseUrl?: string } = {},
  ) {
    if (!apiKey.trim()) {
      throw new ProviderCallError(
        'PROVIDER_AUTH_ERROR',
        false,
        'OPENAI_API_KEY is required for OpenAiDraftProvider.',
      );
    }
    this.modelId = options.modelId ?? 'gpt-4.1-mini';
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.baseUrl = options.baseUrl ?? 'https://api.openai.com/v1';
  }

  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  async generateDraft(input: DraftGenerationRequest): Promise<{
    output: AiDraftOutput;
    promptTokens: number | null;
    completionTokens: number | null;
    latencyMs: number;
  }> {
    const prompt = buildGenerationPrompt(input);
    const started = Date.now();

    const { json } = await postJsonWithTimeout(
      `${this.baseUrl}/chat/completions`,
      { Authorization: `Bearer ${this.apiKey}` },
      {
        model: this.modelId,
        temperature: 0,
        max_tokens: 800,
        messages: [
          { role: 'system', content: prompt.systemPrompt },
          { role: 'user', content: prompt.userPrompt },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'support_draft_output',
            strict: true,
            schema: DRAFT_JSON_SCHEMA,
          },
        },
      },
      this.timeoutMs,
      'OpenAI',
    );

    const parsed = json as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const rawContent = parsed.choices?.[0]?.message?.content;
    if (typeof rawContent !== 'string') {
      throw new ProviderCallError('INVALID_MODEL_OUTPUT', false, 'OpenAI returned empty content.');
    }

    const output = validateModelDraftOutput(rawContent, input.retrievedChunks);
    return {
      output,
      promptTokens: parsed.usage?.prompt_tokens ?? null,
      completionTokens: parsed.usage?.completion_tokens ?? null,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }
}

export class GeminiDraftProvider implements DraftGenerationProvider {
  public readonly mode = 'live' as const;
  public readonly providerName = 'gemini';
  public readonly modelId: string;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    options: { modelId?: string; timeoutMs?: number; baseUrl?: string } = {},
  ) {
    if (!apiKey.trim()) {
      throw new ProviderCallError(
        'PROVIDER_AUTH_ERROR',
        false,
        'GEMINI_API_KEY is required for GeminiDraftProvider.',
      );
    }
    this.modelId = options.modelId ?? 'gemini-3.5-flash-lite';
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.baseUrl = options.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta';
  }

  async generateDraft(input: DraftGenerationRequest): Promise<{
    output: AiDraftOutput;
    promptTokens: number | null;
    completionTokens: number | null;
    latencyMs: number;
  }> {
    const prompt = buildGenerationPrompt(input);
    const started = Date.now();

    const { json } = await postJsonWithTimeout(
      `${this.baseUrl}/models/${this.modelId}:generateContent`,
      { 'x-goog-api-key': this.apiKey },
      {
        systemInstruction: {
          parts: [{ text: prompt.systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt.userPrompt }],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 1200,
          responseMimeType: 'application/json',
          responseJsonSchema: DRAFT_JSON_SCHEMA,
          ...(this.modelId.startsWith('gemini-3')
            ? { thinkingConfig: { thinkingLevel: 'minimal' } }
            : {}),
        },
      },
      this.timeoutMs,
      'Gemini',
    );

    const parsed = json as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const rawContent = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawContent !== 'string') {
      throw new ProviderCallError('INVALID_MODEL_OUTPUT', false, 'Gemini returned empty content.');
    }

    const output = validateModelDraftOutput(rawContent, input.retrievedChunks);
    return {
      output,
      promptTokens: parsed.usageMetadata?.promptTokenCount ?? null,
      completionTokens: parsed.usageMetadata?.candidatesTokenCount ?? null,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }
}
