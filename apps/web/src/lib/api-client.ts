import type { ApiErrorBody } from '@supportdesk/contracts';

export type ApiResult<T> =
  | { ok: true; data: T; meta?: { nextCursor?: string | null }; requestId: string }
  | {
      ok: false;
      status: number;
      error: ApiErrorBody['error'];
      requestId: string;
    };

let cachedCsrfToken: string | null = null;

export function setCsrfToken(token: string | null) {
  cachedCsrfToken = token;
}

export async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) {
    return cachedCsrfToken;
  }
  const res = await fetch('/api/v1/auth/csrf', {
    method: 'GET',
    credentials: 'include',
  });
  const json = (await res.json()) as { data?: { csrfToken?: string } };
  const token = json.data?.csrfToken ?? '';
  cachedCsrfToken = token;
  return token;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResult<T>> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-CSRF-Token'] = await ensureCsrfToken();
  }

  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'include',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  if (res.status === 204) {
    return {
      ok: true,
      data: undefined as T,
      requestId: res.headers.get('x-request-id') ?? '',
    };
  }

  let json: Record<string, unknown>;
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }

  const requestId =
    (typeof json.requestId === 'string' && json.requestId) ||
    res.headers.get('x-request-id') ||
    '';

  if (res.ok) {
    return {
      ok: true,
      data: json.data as T,
      meta: json.meta as { nextCursor?: string | null } | undefined,
      requestId,
    };
  }

  const errObj = (json.error as ApiErrorBody['error'] | undefined) ?? {
    code: 'INTERNAL_ERROR',
    message: `HTTP ${res.status}`,
  };

  return {
    ok: false,
    status: res.status,
    error: errObj,
    requestId,
  };
}

export async function apiUploadForm<T>(
  path: string,
  formData: FormData,
): Promise<ApiResult<T>> {
  const csrfToken = await ensureCsrfToken();
  const res = await fetch(`/api/v1${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-CSRF-Token': csrfToken,
    },
    body: formData,
  });

  let json: Record<string, unknown>;
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }

  const requestId =
    (typeof json.requestId === 'string' && json.requestId) ||
    res.headers.get('x-request-id') ||
    '';

  if (res.ok) {
    return {
      ok: true,
      data: json.data as T,
      meta: json.meta as { nextCursor?: string | null } | undefined,
      requestId,
    };
  }

  const errObj = (json.error as ApiErrorBody['error'] | undefined) ?? {
    code: 'INTERNAL_ERROR',
    message: `HTTP ${res.status}`,
  };

  return {
    ok: false,
    status: res.status,
    error: errObj,
    requestId,
  };
}

export function formatVietnamTime(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function formatMinorMoney(amountMinor: number, currency: string): string {
  return `${amountMinor.toLocaleString('vi-VN')} ${currency}`;
}
