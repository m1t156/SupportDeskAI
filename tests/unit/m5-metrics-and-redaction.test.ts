import { describe, expect, it } from 'vitest';
import { AiMetricsModeFilterSchema } from '@supportdesk/contracts';
import { formatRedactedHttpLog, redactSensitiveText } from '@supportdesk/domain';

describe('M5 Unit: Redacted structured logging & metrics query contracts', () => {
  it('redacts bearer tokens, API keys, DB connection strings, and secret JSON fields', () => {
    const raw =
      'Authorization: Bearer my.secret.jwt AQ.Abcdefghijklmnop123456 sk-proj1234567890abcdef ' +
      'AIzaSyDummyKey123456789012345 postgresql://supportdesk:supersecret@db:5432/supportdesk ' +
      '{"password":"hunter2","apiKey":"secret-val","ok":"keep-me"}';

    const cleaned = redactSensitiveText(raw);
    expect(cleaned).not.toContain('my.secret.jwt');
    expect(cleaned).not.toContain('AQ.Abcdefghijklmnop123456');
    expect(cleaned).not.toContain('sk-proj1234567890abcdef');
    expect(cleaned).not.toContain('AIzaSyDummyKey123456789012345');
    expect(cleaned).not.toContain('supersecret');
    expect(cleaned).not.toContain('hunter2');
    expect(cleaned).not.toContain('secret-val');
    expect(cleaned).toContain('"ok":"keep-me"');
    expect(cleaned).toContain('[REDACTED]');
  });

  it('formats HTTP logs without query strings and validates metrics mode enum', () => {
    const logLine = formatRedactedHttpLog({
      requestId: 'req-12345678',
      method: 'GET',
      path: '/api/v1/metrics/ai?token=secret-value&mode=live',
      statusCode: 200,
      durationMs: 14,
      workspaceId: 'ws-a',
      actorId: 'admin-a',
    });

    const parsed = JSON.parse(logLine) as Record<string, unknown>;
    expect(parsed.event).toBe('http.request');
    expect(parsed.path).toBe('/api/v1/metrics/ai');
    expect(logLine).not.toContain('secret-value');
    expect(AiMetricsModeFilterSchema.parse('mock')).toBe('mock');
    expect(() => AiMetricsModeFilterSchema.parse('invalid')).toThrow();
  });
});

