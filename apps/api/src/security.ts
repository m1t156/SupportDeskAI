import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { AppError } from '@supportdesk/domain';

export const SESSION_COOKIE_NAME = 'sd_session';
export const PRE_CSRF_COOKIE_NAME = 'sd_pre_csrf';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function randomOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signPreAuthCsrfToken(token: string, secret: string): string {
  const sig = crypto.createHmac('sha256', secret).update(token, 'utf8').digest('base64url');
  return `${token}.${sig}`;
}

export function verifySignedPreAuthCsrfCookie(
  cookieValue: string,
  headerToken: string,
  secret: string,
): boolean {
  const parts = cookieValue.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [token, sig] = parts;
  if (!token || !sig) {
    return false;
  }
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(token, 'utf8')
    .digest('base64url');
  return (
    timingSafeEqualStrings(sig, expectedSig) && timingSafeEqualStrings(token, headerToken)
  );
}

export function parseCookies(headerValue: string | undefined): Record<string, string> {
  if (!headerValue) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) {
      continue;
    }
    const name = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawVal);
    } catch {
      cookies[name] = rawVal;
    }
  }
  return cookies;
}

export function assertAllowedOrigin(req: Request, allowedOrigins: string[]): void {
  const origin = req.header('origin');
  if (origin) {
    if (!allowedOrigins.includes(origin)) {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Origin not allowed.',
      });
    }
    return;
  }

  const referer = req.header('referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!allowedOrigins.includes(refOrigin)) {
        throw new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Referer origin not allowed.',
        });
      }
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Invalid referer header.',
      });
    }
  }
}

export function setCookie(
  res: Response,
  name: string,
  value: string,
  options: { maxAgeSeconds?: number; secure: boolean },
): void {
  res.cookie(name, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: options.secure,
    path: '/',
    ...(options.maxAgeSeconds !== undefined
      ? { maxAge: options.maxAgeSeconds * 1000 }
      : {}),
  });
}

export function clearCookie(res: Response, name: string, secure: boolean): void {
  res.clearCookie(name, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
  });
}

