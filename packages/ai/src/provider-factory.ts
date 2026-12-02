import {
  GeminiEmbeddingProvider,
  MockEmbeddingProvider,
  OpenAiEmbeddingProvider,
  type EmbeddingProvider,
} from './embeddings.js';
import type { DraftGenerationProvider } from './index.js';
import { GeminiDraftProvider, OpenAiDraftProvider } from './live-providers.js';
import { MockAiProvider, ProviderCallError } from './mock-provider.js';

export type LiveProviderKind = 'openai' | 'gemini';

export function resolveLiveProviderKind(env: NodeJS.ProcessEnv = process.env): LiveProviderKind {
  const configured = (env.AI_LIVE_PROVIDER ?? '').trim().toLowerCase();
  if (configured === 'openai' || configured === 'gemini') {
    return configured;
  }
  if (env.OPENAI_API_KEY?.trim()) return 'openai';
  if (env.GEMINI_API_KEY?.trim()) return 'gemini';
  throw new ProviderCallError(
    'PROVIDER_AUTH_ERROR',
    false,
    'AI_PROVIDER_MODE=live requires AI_LIVE_PROVIDER (openai|gemini) and its matching server API key env var.',
  );
}

export function createDraftProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): DraftGenerationProvider {
  const mode = (env.AI_PROVIDER_MODE ?? 'mock').trim().toLowerCase();
  if (mode !== 'live') {
    return new MockAiProvider();
  }
  const kind = resolveLiveProviderKind(env);
  const modelId = env.AI_LIVE_MODEL?.trim() || undefined;
  if (kind === 'openai') {
    return new OpenAiDraftProvider(env.OPENAI_API_KEY ?? '', { modelId });
  }
  return new GeminiDraftProvider(env.GEMINI_API_KEY ?? '', { modelId });
}

export function createEmbeddingProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): EmbeddingProvider {
  const mode = (env.AI_PROVIDER_MODE ?? 'mock').trim().toLowerCase();
  if (mode !== 'live') {
    return new MockEmbeddingProvider();
  }
  const kind = resolveLiveProviderKind(env);
  if (kind === 'openai') {
    return new OpenAiEmbeddingProvider(env.OPENAI_API_KEY ?? '');
  }
  return new GeminiEmbeddingProvider(env.GEMINI_API_KEY ?? '');
}

