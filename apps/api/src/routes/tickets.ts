import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ClaimTicketInputSchema,
  CloseTicketInputSchema,
  CreateMessageInputSchema,
  CreateTicketInputSchema,
  LinkOrderInputSchema,
  ListTicketsQuerySchema,
  ResolveTicketInputSchema,
  UpdateTicketInputSchema,
} from '@supportdesk/contracts';
import type { TicketRepository } from '@supportdesk/db';
import { AppError, type Clock } from '@supportdesk/domain';

const UuidParamSchema = z.string().uuid();

function parseUuidParam(raw: unknown, label: string): string {
  const parsed = UuidParamSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `Invalid ${label} id.`,
    });
  }
  return parsed.data;
}

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed.',
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    });
  }
  return parsed.data;
}

export function createDeskRouter(deps: {
  ticketRepo: TicketRepository;
  clock: Clock;
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  requireCsrf: (req: Request, res: Response, next: NextFunction) => void;
}) {
  const router = Router();
  router.use(deps.requireAuth);

  router.get('/customers', async (_req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const data = await deps.ticketRepo.listCustomers(auth.workspaceId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/members', async (_req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const data = await deps.ticketRepo.listWorkspaceMembers(auth.workspaceId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/orders', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const customerIdRaw = req.query.customerId;
    const customerId =
      typeof customerIdRaw === 'string' && customerIdRaw.length > 0
        ? parseUuidParam(customerIdRaw, 'customer')
        : undefined;
    const data = await deps.ticketRepo.listOrders(auth.workspaceId, customerId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/orders/:id', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const orderId = parseUuidParam(req.params.id, 'order');
    const data = await deps.ticketRepo.findOrderById(auth.workspaceId, orderId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.get('/tickets', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const parsed = ListTicketsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Invalid query parameters.',
        fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
      });
    }
    const result = await deps.ticketRepo.listTickets(auth.workspaceId, parsed.data);
    res.status(200).json({
      data: result.items,
      meta: { nextCursor: result.nextCursor },
      requestId: res.locals.requestId,
    });
  });

  router.post('/tickets', deps.requireCsrf, async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const input = parseBody(CreateTicketInputSchema, req.body);
    const data = await deps.ticketRepo.createTicket(
      auth.workspaceId,
      auth.userId,
      input,
      res.locals.requestId,
      deps.clock.now(),
    );
    res.status(201).json({ data, requestId: res.locals.requestId });
  });

  router.get('/tickets/:id', async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const ticketId = parseUuidParam(req.params.id, 'ticket');
    const data = await deps.ticketRepo.findTicketDetailById(auth.workspaceId, ticketId);
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.post(
    '/tickets/:id/claim',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const input = parseBody(ClaimTicketInputSchema, req.body);
      const data = await deps.ticketRepo.claimTicket(
        auth.workspaceId,
        auth.userId,
        ticketId,
        input,
        res.locals.requestId,
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  router.patch('/tickets/:id', deps.requireCsrf, async (req: Request, res: Response) => {
    const auth = res.locals.auth!;
    const ticketId = parseUuidParam(req.params.id, 'ticket');
    const input = parseBody(UpdateTicketInputSchema, req.body);
    const data = await deps.ticketRepo.updateTicket(
      auth.workspaceId,
      auth.userId,
      auth.role,
      ticketId,
      input,
      res.locals.requestId,
    );
    res.status(200).json({ data, requestId: res.locals.requestId });
  });

  router.patch(
    '/tickets/:id/order',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const input = parseBody(LinkOrderInputSchema, req.body);
      const data = await deps.ticketRepo.linkOrder(
        auth.workspaceId,
        auth.userId,
        ticketId,
        input,
        res.locals.requestId,
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  router.post(
    '/tickets/:id/messages',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const input = parseBody(CreateMessageInputSchema, req.body);
      const data = await deps.ticketRepo.addMessage(
        auth.workspaceId,
        auth.userId,
        ticketId,
        input,
        res.locals.requestId,
        deps.clock.now(),
      );
      res.status(201).json({ data, requestId: res.locals.requestId });
    },
  );

  router.post(
    '/tickets/:id/resolve',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const input = parseBody(ResolveTicketInputSchema, req.body);
      const data = await deps.ticketRepo.resolveTicket(
        auth.workspaceId,
        auth.userId,
        ticketId,
        input,
        res.locals.requestId,
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  router.post(
    '/tickets/:id/close',
    deps.requireCsrf,
    async (req: Request, res: Response) => {
      const auth = res.locals.auth!;
      const ticketId = parseUuidParam(req.params.id, 'ticket');
      const input = parseBody(CloseTicketInputSchema, req.body);
      const data = await deps.ticketRepo.closeTicket(
        auth.workspaceId,
        auth.userId,
        auth.role,
        ticketId,
        input,
        res.locals.requestId,
      );
      res.status(200).json({ data, requestId: res.locals.requestId });
    },
  );

  return router;
}

