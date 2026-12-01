import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { HealthLive, HealthReady } from '@supportdesk/contracts';
import { AppError } from '@supportdesk/domain';

export interface ReadinessDeps {
  checkDb(): Promise<{ postgres: boolean; pgvector: boolean }>;
  checkRedis(): Promise<boolean>;
}

declare module 'express-serve-static-core' {
  interface Locals {
    requestId: string;
  }
}

export function createApp(deps: ReadinessDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.header('x-request-id');
    const requestId =
      incomingId && /^[A-Za-z0-9_-]{8,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  app.get('/api/v1/health/live', (_req: Request, res: Response) => {
    const data: HealthLive = {
      status: 'ok',
      service: 'api',
      timestamp: new Date().toISOString(),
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
      timestamp: new Date().toISOString(),
    };

    res.status(allReady ? 200 : 503).json({
      data,
      requestId: res.locals.requestId,
    });
  });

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

