import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  ApproveDraftInputSchema,
  CreateDraftInputSchema,
  ListAuditEventsQuerySchema,
  SendDraftInputSchema,
  UpdateDraftInputSchema,
} from '@supportdesk/contracts';
import type { DraftRepository } from '@supportdesk/db';
import { AppError, type Clock } from '@supportdesk/domain';
import { parseBody, parseUuidParam } from '../http-validation.js';

export function createDraftsRouter(deps: {
  draftRepo: DraftRepository;
  clock: Clock;
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  requireCsrf: (req: Request, res: Response, next: NextFunction) => void;
}) {
  const router = Router();
  router.use(deps.requireAuth);

  router.get('/tickets/:id/drafts', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const ticketId = parseUuidParam(req.params.id, 'ticket');
    const data = await deps.draftRepo.listDraftsForTicket(auth.workspaceId, ticketId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.post(
    '/tickets/:id/drafts',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const input = parseBody(CreateDraftInputSchema, req.body);
      const data = await deps.draftRepo.createManualDraft(
        auth.workspaceId,
        auth.userId,
        ticketId,
        input,
        res.locals.requestId,
      );
      res.status(201).json({ data, requestId: res.locals.requestId });
    },
  );

  router.patch('/drafts/:id', deps.requireCsrf, async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const draftId = parseUuidParam(req.params.id, 'draft');
    const input = parseBody(UpdateDraftInputSchema, req.body);
    const data = await deps.draftRepo.editDraft(
      auth.workspaceId,
      auth.userId,
      draftId,
      input,
      res.locals.requestId,
    );
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.post(
    '/drafts/:id/approve',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const draftId = parseUuidParam(req.params.id, 'draft');
      const input = parseBody(ApproveDraftInputSchema, req.body);
      const data = await deps.draftRepo.approveDraft(
        auth.workspaceId,
        auth.userId,
        draftId,
        input,
        res.locals.requestId,
        deps.clock.now(),
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  router.post(
    '/drafts/:id/send',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const draftId = parseUuidParam(req.params.id, 'draft');
      const rawIdemKey = req.header('idempotency-key')?.trim() ?? '';
      if (!rawIdemKey || rawIdemKey.length > 128) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Idempotency-Key header is required (1-128 characters).',
          fieldErrors: { 'Idempotency-Key': ['Required non-empty header.'] },
        });
      }
      const input = parseBody(SendDraftInputSchema, req.body);
      const result = await deps.draftRepo.sendDraft(
        auth.workspaceId,
        auth.userId,
        draftId,
        input,
        rawIdemKey,
        res.locals.requestId,
        deps.clock.now(),
      );
      if (result.replayed) {
        res.setHeader('X-Idempotent-Replay', 'true');
      }
      res.status(result.status).json({
        data: result.data,
        requestId: res.locals.requestId,
      });
    },
  );

  router.get('/audit-events', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const parsed = ListAuditEventsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid audit query parameters.',
        fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
      });
    }
    const result = await deps.draftRepo.listAuditEvents(auth.workspaceId, parsed.data);
    res.status(200).json({
      data: result.items,
      meta: { nextCursor: result.nextCursor },
      requestId: res.locals.requestId,
    });
  });

  return router;
}

