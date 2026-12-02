import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { LocalPrivateStorage, type PrivateStorage } from '@supportdesk/ai';
import type { HealthLive, HealthReady } from '@supportdesk/contracts';
import {
  AuthRepository,
  DraftRepository,
  KnowledgeRepository,
  TicketRepository,
  type PrismaClient,
} from '@supportdesk/db';
import {
  AppError,
  formatRedactedHttpLog,
  redactSensitiveText,
  systemClock,
  type Clock,
} from '@supportdesk/domain';
import {
  InMemoryGenerationRateLimiter,
  InMemoryLoginRateLimiter,
} from './rate-limit.js';
import {
  createAuthMiddleware,
  createAuthRouter,
  createMeHandler,
  type AuthConfig,
} from './routes/auth.js';
import { createDraftsRouter } from './routes/drafts.js';
import { createKnowledgeRouter } from './routes/knowledge.js';
import { createDeskRouter } from './routes/tickets.js';

export interface ReadinessDeps {
  checkDb(): Promise<{ postgres: boolean; pgvector: boolean }>;
  checkRedis(): Promise<boolean>;
}

export interface CreateAppOptions extends ReadinessDeps {
  prisma?: PrismaClient;
  clock?: Clock;
  authConfig?: Partial<AuthConfig>;
  rateLimiter?: InMemoryLoginRateLimiter;
  generationLimiter?: InMemoryGenerationRateLimiter;
  storage?: PrivateStorage;
  onOutboxCreated?: () => Promise<void> | void;
}

export function createApp(deps: CreateAppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const clock = deps.clock ?? systemClock;
  const allowedOrigins = deps.authConfig?.allowedOrigins ?? [
    process.env.APP_ORIGIN ?? 'http://localhost:3000',
  ];

  // Strict CORS allowlist when Origin is present
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.header('origin');
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, X-CSRF-Token, X-Request-Id, Idempotency-Key',
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).send();
      return;
    }
    next();
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.header('x-request-id');
    const requestId =
      incomingId && /^[A-Za-z0-9_-]{8,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = Date.now();
    const shouldLog =
      process.env.LOG_HTTP_REQUESTS === 'true' || process.env.NODE_ENV !== 'test';
    if (shouldLog) {
      res.on('finish', () => {
        const auth = res.locals.auth as { workspaceId?: string; userId?: string } | undefined;
        console.log(
          formatRedactedHttpLog({
            requestId,
            method: req.method,
            path: req.originalUrl || req.url,
            statusCode: res.statusCode,
            durationMs: Math.max(0, Date.now() - startedAt),
            errorCode: (res.locals.errorCode as string | undefined) ?? null,
            workspaceId: auth?.workspaceId ?? null,
            actorId: auth?.userId ?? null,
          }),
        );
      });
    }
    next();
  });

  app.get('/api/v1/health/live', (_req: Request, res: Response) => {
    const data: HealthLive = {
      status: 'ok',
      service: 'api',
      timestamp: clock.now().toISOString(),
    };
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  app.get('/api/v1/health/ready', async (_req: Request, res: Response) => {
    const [dbStatus, redisOk] = await Promise.all([
      deps.checkDb().catch(() => ({ postgres: false, pgvector: false })),
      deps.checkRedis().catch(() => false),
    ]);

    const allReady = dbStatus.postgres && dbStatus.pgvector && redisOk;
    const data: HealthReady = {
      status: allReady ? 'ok' : 'unavailable',
      dependencies: {
        postgres: dbStatus.postgres ? 'ok' : 'unavailable',
        pgvector: dbStatus.pgvector ? 'ok' : 'unavailable',
        redis: redisOk ? 'ok' : 'unavailable',
      },
      timestamp: clock.now().toISOString(),
    };

    res.status(allReady ? 200 : 503).json({
      data,
      requestId: res.locals.requestId,
    });
  });

  if (deps.prisma) {
    const authConfig: AuthConfig = {
      sessionSecret:
        deps.authConfig?.sessionSecret ??
        process.env.SESSION_SECRET ??
        'dev-only-session-secret-change-me-32chars',
      cookieSecure:
        deps.authConfig?.cookieSecure ??
        (process.env.COOKIE_SECURE !== undefined
          ? process.env.COOKIE_SECURE === 'true'
          : process.env.NODE_ENV === 'production'),
      idleTtlMs:
        deps.authConfig?.idleTtlMs ??
        Number(process.env.SESSION_IDLE_TTL_MINUTES ?? 30) * 60 * 1000,
      absoluteTtlMs:
        deps.authConfig?.absoluteTtlMs ??
        Number(process.env.SESSION_ABSOLUTE_TTL_HOURS ?? 8) * 60 * 60 * 1000,
      allowedOrigins,
    };

    const rateLimiter =
      deps.rateLimiter ??
      new InMemoryLoginRateLimiter(
        {
          maxFailures: Number(process.env.LOGIN_MAX_FAILURES ?? 5),
          windowMs: Number(process.env.LOGIN_WINDOW_MINUTES ?? 15) * 60 * 1000,
        },
        clock,
      );

    const authRepo = new AuthRepository(deps.prisma);
    const ticketRepo = new TicketRepository(deps.prisma);
    const draftRepo = new DraftRepository(deps.prisma);
    const knowledgeRepo = new KnowledgeRepository(deps.prisma);
    const storage = deps.storage ?? new LocalPrivateStorage();
    const { requireAuth, requireCsrf } = createAuthMiddleware(authRepo, authConfig, clock);

    app.use(
      '/api/v1/auth',
      createAuthRouter({
        authRepo,
        config: authConfig,
        clock,
        rateLimiter,
        requireAuth,
        requireCsrf,
      }),
    );
    app.get('/api/v1/me', requireAuth, createMeHandler());
    app.use(
      '/api/v1',
      createDeskRouter({
        ticketRepo,
        clock,
        requireAuth,
        requireCsrf,
      }),
    );
    app.use(
      '/api/v1',
      createDraftsRouter({
        draftRepo,
        clock,
        requireAuth,
        requireCsrf,
      }),
    );
    const generationLimiter =
      deps.generationLimiter ??
      new InMemoryGenerationRateLimiter(
        {
          maxPerUserPerMin: Number(
            process.env.GEN_MAX_PER_USER_PER_MIN ?? (process.env.NODE_ENV === 'test' ? 100 : 5),
          ),
          maxPerWorkspacePerMin: Number(
            process.env.GEN_MAX_PER_WORKSPACE_PER_MIN ??
              (process.env.NODE_ENV === 'test' ? 200 : 20),
          ),
        },
        clock,
      );

    app.use(
      '/api/v1',
      createKnowledgeRouter({
        knowledgeRepo,
        storage,
        clock,
        requireAuth,
        requireCsrf,
        generationLimiter,
        onOutboxCreated: deps.onOutboxCreated,
      }),
    );
  }

  app.use((_req: Request, _res: Response, next: NextFunction) => {
    next(
      new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Route not found.',
      }),
    );
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId ?? crypto.randomUUID();
    if (err instanceof AppError) {
      res.locals.errorCode = err.code;
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
        },
        requestId,
      });
      return;
    }

    if (
      typeof err === 'object' &&
      err !== null &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.parse.failed'
    ) {
      res.locals.errorCode = 'VALIDATION_ERROR';
      res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Malformed JSON body.',
        },
        requestId,
      });
      return;
    }

    res.locals.errorCode = 'INTERNAL_ERROR';
    if (process.env.LOG_HTTP_REQUESTS === 'true' || process.env.NODE_ENV !== 'test') {
      console.error(
        JSON.stringify({
          event: 'api.internal_error',
          requestId,
          errorCode: 'INTERNAL_ERROR',
          message: redactSensitiveText(err instanceof Error ? err.message : 'Unexpected error'),
        }),
      );
    }
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred.',
      },
      requestId,
    });
  });

  return app;
}
