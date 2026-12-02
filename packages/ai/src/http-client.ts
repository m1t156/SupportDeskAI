import { ProviderCallError } from './mock-provider.js';

export async function postJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  providerLabel: string,
): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new ProviderCallError(
        'PROVIDER_AUTH_ERROR',
        false,
        `${providerLabel} request rejected with HTTP ${res.status}.`,
      );
    }
    if (res.status === 429) {
      const retryAfterRaw = Number(res.headers.get('retry-after') ?? 1);
      throw new ProviderCallError(
        'PROVIDER_RATE_LIMITED',
        true,
        `${providerLabel} rate limited (HTTP 429).`,
        Number.isFinite(retryAfterRaw)
          ? Math.min(Math.max(100, retryAfterRaw * 1000), 10_000)
          : 1000,
      );
    }
    if (res.status === 400) {
      const detail = (await res.text().catch(() => '')).slice(0, 240);
      throw new ProviderCallError(
        'INVALID_MODEL_OUTPUT',
        false,
        `${providerLabel} rejected payload (HTTP 400)${detail ? `: ${detail}` : '.'}`,
      );
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 240);
      throw new ProviderCallError(
        'PROVIDER_UNAVAILABLE',
        res.status >= 500,
        `${providerLabel} upstream error (HTTP ${res.status})${detail ? `: ${detail}` : '.'}`,
      );
    }

    const json = await res.json();
    return { status: res.status, json };
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ProviderCallError('PROVIDER_TIMEOUT', true, `${providerLabel} request timed out.`);
    }
    throw new ProviderCallError('PROVIDER_UNAVAILABLE', true, `${providerLabel} network failure.`);
  } finally {
    clearTimeout(timer);
  }
}

