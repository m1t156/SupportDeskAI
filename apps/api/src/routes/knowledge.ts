import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  AiMetricsModeFilterSchema,
  ArchiveDocumentInputSchema,
  CreateGenerationInputSchema,
  PublishDocumentInputSchema,
} from '@supportdesk/contracts';
import {
  MAX_UPLOAD_BYTES,
  buildStorageKey,
  computeContentHash,
  sanitizeDisplayFilename,
  validateUploadFile,
  type PrivateStorage,
} from '@supportdesk/ai';
import type { KnowledgeRepository } from '@supportdesk/db';
import { AppError, type Clock } from '@supportdesk/domain';
import { parseBody, parseUuidParam } from '../http-validation.js';
import type { InMemoryGenerationRateLimiter } from '../rate-limit.js';

function createSingleFileUploadMiddleware() {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
    },
  }).single('file');

  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(
            new AppError({
              statusCode: 413,
              code: 'PAYLOAD_TOO_LARGE',
              message: `Uploaded file exceeds the ${MAX_UPLOAD_BYTES} byte limit.`,
            }),
          );
          return;
        }
        next(
          new AppError({
            statusCode: 422,
            code: 'VALIDATION_ERROR',
            message: err.message,
          }),
        );
        return;
      }
      next(err);
    });
  };
}

function parseUploadTitle(rawTitle: unknown, fallbackFilename: string): string {
  if (rawTitle === undefined) {
    const fallback = sanitizeDisplayFilename(fallbackFilename).trim();
    return Array.from(fallback).slice(0, 200).join('') || 'Untitled Policy';
  }
  if (typeof rawTitle !== 'string') {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Document title must be a string.',
      fieldErrors: { title: ['Must be a string.'] },
    });
  }
  const trimmed = rawTitle.trim();
  const len = Array.from(trimmed).length;
  if (len < 1 || len > 200) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Document title must be between 1 and 200 characters.',
      fieldErrors: { title: ['Must be 1 to 200 characters.'] },
    });
  }
  return trimmed;
}

function parseOptionalIdempotencyKey(req: Request): string | undefined {
  const raw = req.header('idempotency-key');
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Idempotency-Key header must be 1-128 non-empty characters when provided.',
      fieldErrors: { 'Idempotency-Key': ['Must be 1-128 characters.'] },
    });
  }
  return trimmed;
}

export function createKnowledgeRouter(deps: {
  knowledgeRepo: KnowledgeRepository;
  storage: PrivateStorage;
  clock: Clock;
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  requireCsrf: (req: Request, res: Response, next: NextFunction) => void;
  generationLimiter?: InMemoryGenerationRateLimiter;
  onOutboxCreated?: () => Promise<void> | void;
}) {
  const router = Router();
  router.use(deps.requireAuth);

  const requireAdmin = (_req: Request, res: Response, next: NextFunction) => {
    if (res.locals.auth?.role !== 'ADMIN') {
      next(
        new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Only ADMIN users can manage policy documents.',
        }),
      );
      return;
    }
    next();
  };

  const uploadSingleFile = createSingleFileUploadMiddleware();

  router.post(
    '/documents',
    deps.requireCsrf,
    requireAdmin,
    uploadSingleFile,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      if (!req.file) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'A file upload in field "file" is required.',
          fieldErrors: { file: ['File is required.'] },
        });
      }

      const bodyObj = (req.body ?? {}) as Record<string, unknown>;
      const rawDocId =
        typeof bodyObj.documentId === 'string' && bodyObj.documentId.trim().length > 0
          ? parseUuidParam(bodyObj.documentId.trim(), 'document')
          : undefined;

      const validated = validateUploadFile({
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
      });

      const title = parseUploadTitle(bodyObj.title, validated.safeDisplayFilename);
      const documentIdToCreate = crypto.randomUUID();
      const targetDocIdForKey = rawDocId ?? documentIdToCreate;
      const versionId = crypto.randomUUID();
      const fileKey = buildStorageKey(auth.workspaceId, targetDocIdForKey, versionId);
      const contentHash = computeContentHash(req.file.buffer);

      await deps.storage.putObject(fileKey, req.file.buffer);

      let result;
      try {
        result = await deps.knowledgeRepo.createDocumentUpload(
          auth.workspaceId,
          auth.userId,
          {
            documentId: rawDocId,
            title,
            originalFilename: validated.safeDisplayFilename,
            mimeType: validated.mimeType,
            sizeBytes: validated.sizeBytes,
            contentHash,
            kind: validated.kind,
            versionId,
            documentIdToCreate,
            fileKey,
          },
          res.locals.requestId,
        );
      } catch (err) {
        await deps.storage.deleteObject(fileKey).catch(() => {});
        throw err;
      }

      await deps.onOutboxCreated?.();

      res.status(202).json({
        data: {
          documentId: result.documentId,
          versionId: result.versionId,
          ingestionRunId: result.ingestionRunId,
          processingStatus: result.processingStatus,
        },
        requestId: res.locals.requestId,
      });
    },
  );

  router.get('/documents', async (_req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const data = await deps.knowledgeRepo.listDocuments(auth.workspaceId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/document-versions/:id', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const versionId = parseUuidParam(req.params.id, 'document version');
    const data = await deps.knowledgeRepo.getDocumentVersionDetail(auth.workspaceId, versionId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/document-versions/:id/source', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const versionId = parseUuidParam(req.params.id, 'document version');
    const info = await deps.knowledgeRepo.getDocumentVersionSourceInfo(
      auth.workspaceId,
      versionId,
    );
    const buffer = await deps.storage.getObject(info.fileKey);
    const safeName = sanitizeDisplayFilename(info.originalFilename).replace(/"/g, '_');

    res.setHeader('Content-Type', info.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  });

  router.get('/ingestion-runs/:id', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const runId = parseUuidParam(req.params.id, 'ingestion run');
    const data = await deps.knowledgeRepo.getIngestionRun(auth.workspaceId, runId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.post(
    '/documents/:id/publish',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const documentId = parseUuidParam(req.params.id, 'document');
      const input = parseBody(PublishDocumentInputSchema, req.body);
      const data = await deps.knowledgeRepo.publishDocumentVersion(
        auth.workspaceId,
        auth.userId,
        auth.role,
        documentId,
        input,
        res.locals.requestId,
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  router.post(
    '/documents/:id/archive',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const documentId = parseUuidParam(req.params.id, 'document');
      const input = parseBody(ArchiveDocumentInputSchema, req.body);
      const data = await deps.knowledgeRepo.archiveDocument(
        auth.workspaceId,
        auth.userId,
        auth.role,
        documentId,
        input,
        res.locals.requestId,
        deps.clock.now(),
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  router.post(
    '/tickets/:id/generations',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const idempotencyKey = parseOptionalIdempotencyKey(req);
      const input = parseBody(CreateGenerationInputSchema, req.body);

      if (deps.generationLimiter) {
        const limitCheck = deps.generationLimiter.checkAndConsume(auth.workspaceId, auth.userId);
        if (!limitCheck.allowed) {
          throw new AppError({
            statusCode: 429,
            code: 'RATE_LIMITED',
            message: `AI generation rate limit exceeded (${limitCheck.scope} limit).`,
          });
        }
      }

      const result = await deps.knowledgeRepo.requestGeneration(
        auth.workspaceId,
        auth.userId,
        ticketId,
        input,
        idempotencyKey,
        res.locals.requestId,
        deps.clock.now(),
      );

      if (!result.replayed && result.outboxId) {
        await deps.onOutboxCreated?.();
      }
      if (result.replayed) {
        res.setHeader('X-Idempotent-Replay', 'true');
      }

      res.status(result.status).json({
        data: result.data,
        requestId: res.locals.requestId,
      });
    },
  );

  router.get('/usage/summary', async (_req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const data = await deps.knowledgeRepo.getWorkspaceUsageSummary(
      auth.workspaceId,
      deps.clock.now(),
    );
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/metrics/ai', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const rawFrom = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const rawTo = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const rawMode = typeof req.query.mode === 'string' ? req.query.mode.trim() : 'all';
    const rawModelId = typeof req.query.modelId === 'string' ? req.query.modelId.trim() : '';

    const modeParsed = AiMetricsModeFilterSchema.safeParse(rawMode || 'all');
    if (!modeParsed.success) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid mode filter. Expected all, mock, or live.',
      });
    }

    const fromDate = rawFrom ? new Date(rawFrom) : null;
    if (fromDate && Number.isNaN(fromDate.getTime())) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid from date filter.',
      });
    }

    const toDate = rawTo ? new Date(rawTo) : null;
    if (toDate && Number.isNaN(toDate.getTime())) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid to date filter.',
      });
    }

    const data = await deps.knowledgeRepo.getAiMetricsSummary(auth.workspaceId, auth.role, {
      from: fromDate,
      to: toDate,
      mode: modeParsed.data,
      modelId: rawModelId || null,
    });
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/generation-runs/:id', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const runId = parseUuidParam(req.params.id, 'generation run');
    const data = await deps.knowledgeRepo.getGenerationRun(auth.workspaceId, runId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  return router;
}
