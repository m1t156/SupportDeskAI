import { Router, type NextFunction, type Request, type Response } from 'express';
import { LoginInputSchema, type MeDto } from '@supportdesk/contracts';
import type { AuthRepository, AuthSessionRecord } from '@supportdesk/db';
import { AppError, hashPassword, verifyPassword, type Clock } from '@supportdesk/domain';
import type { InMemoryLoginRateLimiter } from '../rate-limit.js';
import {
  PRE_CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  assertAllowedOrigin,
  clearCookie,
  parseCookies,
  randomOpaqueToken,
  setCookie,
  sha256Hex,
  signPreAuthCsrfToken,
  timingSafeEqualStrings,
  verifySignedPreAuthCsrfCookie,
} from '../security.js';

export interface AuthConfig {
  sessionSecret: string;
  cookieSecure: boolean;
  idleTtlMs: number;
  absoluteTtlMs: number;
  allowedOrigins: string[];
}

declare module 'express-serve-static-core' {
  interface Locals {
    requestId: string;
    auth?: AuthSessionRecord;
  }
}

// Precomputed dummy scrypt hash to equalize timing when email does not exist
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('dummy-timing-equalizer-password');
  }
  return dummyHashPromise;
}

export function createAuthMiddleware(
  authRepo: AuthRepository,
  config: AuthConfig,
  clock: Clock,
) {
  async function requireAuth(req: Request, res: Response, next: NextFunction) {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken) {
      next(
        new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        }),
      );
      return;
    }

    const now = clock.now();
    const session = await authRepo.findValidSessionByTokenHash(sha256Hex(rawToken), now);
    if (!session) {
      next(
        new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Session is invalid or expired.',
        }),
      );
      return;
    }

    const nextIdle = new Date(
      Math.min(now.getTime() + config.idleTtlMs, session.absoluteExpiresAt.getTime()),
    );
    await authRepo.extendSessionIdleExpiry(session.sessionId, nextIdle);
    res.locals.auth = { ...session, idleExpiresAt: nextIdle };
    next();
  }

  function requireCsrf(req: Request, res: Response, next: NextFunction) {
    assertAllowedOrigin(req, config.allowedOrigins);
    const session = res.locals.auth;
    if (!session) {
      next(
        new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        }),
      );
      return;
    }
    const headerToken = req.header('x-csrf-token');
    if (!headerToken || !timingSafeEqualStrings(headerToken, session.csrfToken)) {
      next(
        new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Invalid or missing CSRF token.',
        }),
      );
      return;
    }
    next();
  }

  return { requireAuth, requireCsrf };
}

export function createAuthRouter(deps: {
  authRepo: AuthRepository;
  config: AuthConfig;
  clock: Clock;
  rateLimiter: InMemoryLoginRateLimiter;
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  requireCsrf: (req: Request, res: Response, next: NextFunction) => void;
}) {
  const router = Router();

  router.get('/csrf', async (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const rawSessionToken = cookies[SESSION_COOKIE_NAME];
    if (rawSessionToken) {
      const session = await deps.authRepo.findValidSessionByTokenHash(
        sha256Hex(rawSessionToken),
        deps.clock.now(),
      );
      if (session) {
        res.status(200).json({
          data: { csrfToken: session.csrfToken },
          requestId: res.locals.requestId,
        });
        return;
      }
    }

    const preToken = randomOpaqueToken(24);
    const signedCookie = signPreAuthCsrfToken(preToken, deps.config.sessionSecret);
    setCookie(res, PRE_CSRF_COOKIE_NAME, signedCookie, {
      maxAgeSeconds: 3600,
      secure: deps.config.cookieSecure,
    });
    res.status(200).json({
      data: { csrfToken: preToken },
      requestId: res.locals.requestId,
    });
  });

  router.post('/login', async (req: Request, res: Response) => {
    assertAllowedOrigin(req, deps.config.allowedOrigins);

    const cookies = parseCookies(req.headers.cookie);
    const preCookie = cookies[PRE_CSRF_COOKIE_NAME];
    const headerCsrf = req.header('x-csrf-token') ?? '';
    if (
      !preCookie ||
      !headerCsrf ||
      !verifySignedPreAuthCsrfCookie(preCookie, headerCsrf, deps.config.sessionSecret)
    ) {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Invalid or missing CSRF token.',
      });
    }

    const parsed = LoginInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid login payload.',
        fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
      });
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = deps.rateLimiter.check(clientIp, emailNormalized);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      throw new AppError({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many failed login attempts. Please try again later.',
      });
    }

    const account = await deps.authRepo.findActiveUserMembershipByEmail(emailNormalized);
    let passwordValid = false;
    if (account) {
      passwordValid = await verifyPassword(parsed.data.password, account.passwordHash);
    } else {
      await verifyPassword(parsed.data.password, await getDummyHash());
    }

    if (!account || !passwordValid) {
      deps.rateLimiter.recordFailure(clientIp, emailNormalized);
      throw new AppError({
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password.',
      });
    }

    deps.rateLimiter.resetAccount(clientIp, emailNormalized);

    const now = deps.clock.now();
    const rawSessionToken = randomOpaqueToken(32);
    const rotatedCsrfToken = randomOpaqueToken(24);
    const idleExpiresAt = new Date(now.getTime() + deps.config.idleTtlMs);
    const absoluteExpiresAt = new Date(now.getTime() + deps.config.absoluteTtlMs);

    await deps.authRepo.createSession({
      tokenHash: sha256Hex(rawSessionToken),
      userId: account.userId,
      workspaceId: account.workspaceId,
      csrfToken: rotatedCsrfToken,
      idleExpiresAt,
      absoluteExpiresAt,
    });

    clearCookie(res, PRE_CSRF_COOKIE_NAME, deps.config.cookieSecure);
    setCookie(res, SESSION_COOKIE_NAME, rawSessionToken, {
      maxAgeSeconds: Math.floor(deps.config.absoluteTtlMs / 1000),
      secure: deps.config.cookieSecure,
    });

    const data: MeDto & { csrfToken: string } = {
      user: {
        id: account.userId,
        email: account.email,
        displayName: account.displayName,
      },
      workspace: {
        id: account.workspaceId,
        code: account.workspaceCode,
        name: account.workspaceName,
      },
      role: account.role,
      csrfToken: rotatedCsrfToken,
    };

    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.post(
    '/logout',
    deps.requireAuth,
    deps.requireCsrf,
    async (_req: Request, res: Response) => {
      const session = res.locals.auth!;
      await deps.authRepo.revokeSession(session.sessionId, deps.clock.now());
      clearCookie(res, SESSION_COOKIE_NAME, deps.config.cookieSecure);
      res.status(204).send();
    },
  );

  return router;
}

export function createMeHandler() {
  return (_req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const data: MeDto = {
      user: {
        id: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
      },
      workspace: {
        id: auth.workspaceId,
        code: auth.workspaceCode,
        name: auth.workspaceName,
      },
      role: auth.role,
    };
    res.status(200).json({ data, requestId: res.locals.requestId });
  };
}

