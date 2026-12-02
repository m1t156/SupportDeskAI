const REDACTED = '[REDACTED]';

/**
 * Redacts API keys, bearer/session tokens, database URLs, and passwords before writing logs.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, `Bearer ${REDACTED}`)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{16,})\b/g, REDACTED)
    .replace(/\b(?:postgres(?:ql)?|redis):\/\/[^\s"'`]+/gi, REDACTED)
    .replace(
      /("(?:password|passwordHash|apiKey|token|sessionToken|csrfToken|cookie|authorization|x-goog-api-key|secret)"\s*:\s*)"[^"]*"/gi,
      `$1"${REDACTED}"`,
    );
}

export function formatRedactedHttpLog(entry: {
  requestId: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  errorCode?: string | null;
  workspaceId?: string | null;
  actorId?: string | null;
}): string {
  const safePath = redactSensitiveText(entry.path.split('?')[0] ?? '/');
  return JSON.stringify({
    event: 'http.request',
    requestId: entry.requestId,
    method: entry.method,
    path: safePath,
    statusCode: entry.statusCode,
    durationMs: entry.durationMs,
    ...(entry.errorCode ? { errorCode: entry.errorCode } : {}),
    ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
    ...(entry.actorId ? { actorId: entry.actorId } : {}),
  });
}

