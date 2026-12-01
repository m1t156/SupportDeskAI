import {
  ExtractionError,
  ModelOutputValidationError,
  ProviderCallError,
  extractAndChunkDocument,
  validateModelDraftOutput,
  type DraftGenerationProvider,
  type DraftGenerationRequest,
  type PrivateStorage,
  type SupportedDocumentKind,
} from '@supportdesk/ai';
import {
  KnowledgeRepository,
  Prisma,
  type PrismaClient,
} from '@supportdesk/db';
import { evaluatePolicyWindows, type Clock } from '@supportdesk/domain';

export const INGESTION_QUEUE_NAME = 'supportdesk-ingestion';
export const GENERATION_QUEUE_NAME = 'supportdesk-generation';

export async function processIngestionRun(deps: {
  prisma: PrismaClient;
  storage: PrivateStorage;
  ingestionRunId: string;
  clock: Clock;
}): Promise<{ status: 'SUCCEEDED' | 'FAILED' | 'ALREADY_TERMINAL' | 'NOT_FOUND'; errorCode?: string }> {
  const { prisma, storage, ingestionRunId, clock } = deps;

  const run = await prisma.ingestionRun.findUnique({
    where: { id: ingestionRunId },
    include: { documentVersion: true },
  });
  if (!run) {
    return { status: 'NOT_FOUND' };
  }

  if (
    run.status === 'SUCCEEDED' ||
    run.status === 'FAILED' ||
    run.documentVersion.processingStatus !== 'PROCESSING'
  ) {
    return { status: 'ALREADY_TERMINAL' };
  }

  const now = clock.now();
  await prisma.ingestionRun.update({
    where: { id: run.id },
    data: {
      status: 'RUNNING',
      attempts: { increment: 1 },
      startedAt: run.startedAt ?? now,
    },
  });

  try {
    const buffer = await storage.getObject(run.documentVersion.fileKey);
    const mime = run.documentVersion.mimeType;
    const kind: SupportedDocumentKind =
      mime === 'application/pdf'
        ? 'pdf'
        : mime === 'text/markdown' || run.documentVersion.originalFilename.toLowerCase().endsWith('.md')
          ? 'md'
          : 'txt';

    const chunks = await extractAndChunkDocument({ kind, buffer });
    const finishedAt = clock.now();

    await prisma.$transaction(async (tx) => {
      const freshVersion = await tx.documentVersion.findFirst({
        where: { id: run.documentVersionId, workspaceId: run.workspaceId },
      });
      if (!freshVersion || freshVersion.processingStatus !== 'PROCESSING') {
        return;
      }

      // Clean any partial chunks before inserting for crash idempotency
      await tx.chunk.deleteMany({
        where: { documentVersionId: run.documentVersionId },
      });

      await tx.chunk.createMany({
        data: chunks.map((c) => ({
          workspaceId: run.workspaceId,
          documentVersionId: run.documentVersionId,
          ordinal: c.ordinal,
          text: c.text,
          page: c.page,
          section: c.section,
        })),
      });

      // Set READY only — never auto-publish! Admin must explicitly publish.
      await tx.documentVersion.update({
        where: { id: run.documentVersionId },
        data: { processingStatus: 'READY', errorCode: null },
      });

      await tx.ingestionRun.update({
        where: { id: run.id },
        data: { status: 'SUCCEEDED', errorCode: null, finishedAt },
      });

      await tx.auditEvent.create({
        data: {
          workspaceId: run.workspaceId,
          actorId: null,
          actorType: 'SYSTEM',
          action: 'document.ingested',
          entityType: 'DocumentVersion',
          entityId: run.documentVersionId,
          requestId: run.id,
          metadata: {
            ingestionRunId: run.id,
            chunkCount: chunks.length,
          },
        },
      });
    });

    return { status: 'SUCCEEDED' };
  } catch (err) {
    const errorCode =
      err instanceof ExtractionError ? err.errorCode : 'INGESTION_FAILED';
    const finishedAt = clock.now();

    await prisma.$transaction(async (tx) => {
      await tx.chunk.deleteMany({
        where: { documentVersionId: run.documentVersionId },
      });
      await tx.documentVersion.updateMany({
        where: { id: run.documentVersionId, workspaceId: run.workspaceId },
        data: { processingStatus: 'FAILED', errorCode },
      });
      await tx.ingestionRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', errorCode, finishedAt },
      });
      await tx.auditEvent.create({
        data: {
          workspaceId: run.workspaceId,
          actorId: null,
          actorType: 'SYSTEM',
          action: 'document.ingestion_failed',
          entityType: 'DocumentVersion',
          entityId: run.documentVersionId,
          requestId: run.id,
          metadata: {
            ingestionRunId: run.id,
            errorCode,
          },
        },
      });
    });

    return { status: 'FAILED', errorCode };
  }
}

export async function processGenerationRun(deps: {
  prisma: PrismaClient;
  provider: DraftGenerationProvider;
  generationRunId: string;
  clock: Clock;
  sleepMs?: (ms: number) => Promise<void>;
  baseBackoffMs?: number;
  maxRetryDelayMs?: number;
  crashBeforeCommit?: () => void;
}): Promise<{
  status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'ALREADY_TERMINAL' | 'NOT_FOUND';
  draftId?: string;
  errorCode?: string;
}> {
  const {
    prisma,
    provider,
    generationRunId,
    clock,
    sleepMs = (ms) => new Promise((r) => setTimeout(r, ms)),
    baseBackoffMs = 50,
    maxRetryDelayMs = 2000,
  } = deps;

  const knowledgeRepo = new KnowledgeRepository(prisma);

  const run = await prisma.generationRun.findUnique({
    where: { id: generationRunId },
    include: {
      draft: { select: { id: true } },
      ticket: {
        include: {
          workspace: { select: { kbRevision: true } },
          order: { include: { items: true } },
          messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        },
      },
    },
  });
  if (!run) {
    return { status: 'NOT_FOUND' };
  }

  if (
    run.status === 'SUCCEEDED' ||
    run.status === 'FAILED' ||
    run.status === 'CANCELLED' ||
    run.draft !== null
  ) {
    return { status: 'ALREADY_TERMINAL', draftId: run.draft?.id };
  }

  const contextValidAtStart =
    (run.ticket.status === 'IN_PROGRESS' || run.ticket.status === 'WAITING_CUSTOMER') &&
    run.ticket.version === run.ticketVersion &&
    run.ticket.workspace.kbRevision === run.kbRevision &&
    (run.ticket.order?.version ?? null) === run.orderVersion;

  if (!contextValidAtStart) {
    await prisma.generationRun.update({
      where: { id: run.id },
      data: { status: 'CANCELLED', cancelReason: 'CONTEXT_INVALIDATED' },
    });
    return { status: 'CANCELLED' };
  }

  await prisma.generationRun.update({
    where: { id: run.id },
    data: { status: 'RUNNING' },
  });

  // Redact PII & strictly exclude INTERNAL_NOTE from provider input (R05/R06)
  const customerMessages = run.ticket.messages
    .filter((m) => m.type === 'INBOUND')
    .map((m) => ({
      body: m.body,
      receivedAtIso: m.receivedAt.toISOString(),
    }));

  const queryText = [run.ticket.subject, ...customerMessages.map((m) => m.body)].join(' ');
  const retrievedChunks = await knowledgeRepo.retrieveActiveChunksKeyword(
    run.workspaceId,
    queryText,
    5,
  );

  const ruleEval = evaluatePolicyWindows({
    order: run.ticket.order
      ? { status: run.ticket.order.status, deliveredAt: run.ticket.order.deliveredAt }
      : null,
    firstIssueReportedAt: run.ticket.firstIssueReportedAt,
  });

  const generationRequest: DraftGenerationRequest = {
    language: run.language === 'en' ? 'en' : 'vi',
    ticketSubject: run.ticket.subject,
    customerMessages,
    safeOrder: run.ticket.order
      ? {
          orderCode: run.ticket.order.code,
          status: run.ticket.order.status,
          deliveredAtIso: run.ticket.order.deliveredAt
            ? run.ticket.order.deliveredAt.toISOString()
            : null,
          etaIso: run.ticket.order.eta ? run.ticket.order.eta.toISOString() : null,
          currency: run.ticket.order.currency,
          items: run.ticket.order.items.map((item) => ({
            sku: item.sku,
            name: item.name,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
          })),
        }
      : null,
    retrievedChunks,
    ruleSummary: {
      eligibility: ruleEval.missingOrDamaged48h,
      missingFacts: ruleEval.missingFacts,
    },
  };

  let validatedOutput: ReturnType<typeof validateModelDraftOutput> | null = null;
  let lastErrorCode: string = 'PROVIDER_UNAVAILABLE';

  const startAttempt = Math.max(1, run.attempts + 1);
  const maxAttempts = 3;

  for (let attemptNo = startAttempt; attemptNo <= maxAttempts; attemptNo += 1) {
    await prisma.generationRun.update({
      where: { id: run.id },
      data: { attempts: attemptNo },
    });

    await prisma.usageLedger.upsert({
      where: { runId_attemptNo: { runId: run.id, attemptNo } },
      update: { status: 'RESERVED' },
      create: {
        workspaceId: run.workspaceId,
        runId: run.id,
        attemptNo,
        provider: provider.providerName,
        modelId: provider.modelId,
        reservedTokens: 500,
        isMock: provider.mode === 'mock',
        status: 'RESERVED',
      },
    });

    const startedMs = Date.now();
    try {
      const providerRes = await provider.generateDraft(generationRequest);
      validatedOutput = validateModelDraftOutput(providerRes.output, retrievedChunks);

      const totalTokens =
        providerRes.promptTokens !== null && providerRes.completionTokens !== null
          ? providerRes.promptTokens + providerRes.completionTokens
          : null;

      await prisma.usageLedger.update({
        where: { runId_attemptNo: { runId: run.id, attemptNo } },
        data: {
          promptTokens: providerRes.promptTokens,
          completionTokens: providerRes.completionTokens,
          totalTokens,
          latencyMs: providerRes.latencyMs || Math.max(1, Date.now() - startedMs),
          status: 'SETTLED',
        },
      });
      break;
    } catch (err) {
      let retryable: boolean;
      let retryAfterMs: number | undefined;

      if (err instanceof ModelOutputValidationError) {
        lastErrorCode = err.errorCode;
        retryable = false;
      } else if (err instanceof ProviderCallError) {
        lastErrorCode = err.errorCode;
        retryable = err.retryable;
        retryAfterMs = err.retryAfterMs;
      } else {
        lastErrorCode = 'PROVIDER_UNAVAILABLE';
        retryable = true;
      }

      await prisma.usageLedger.update({
        where: { runId_attemptNo: { runId: run.id, attemptNo } },
        data: {
          latencyMs: Math.max(1, Date.now() - startedMs),
          status: 'FAILED',
        },
      });

      if (!retryable || attemptNo >= maxAttempts) {
        await prisma.$transaction(async (tx) => {
          await tx.generationRun.update({
            where: { id: run.id },
            data: { status: 'FAILED', errorCode: lastErrorCode },
          });
          await tx.auditEvent.create({
            data: {
              workspaceId: run.workspaceId,
              actorId: null,
              actorType: 'SYSTEM',
              action: 'generation.failed',
              entityType: 'GenerationRun',
              entityId: run.id,
              requestId: run.id,
              metadata: {
                ticketId: run.ticketId,
                attempts: attemptNo,
                errorCode: lastErrorCode,
              },
            },
          });
        });
        return { status: 'FAILED', errorCode: lastErrorCode };
      }

      const expDelay = baseBackoffMs * Math.pow(2, attemptNo - 1);
      const jitter = Math.floor(Math.random() * Math.min(25, expDelay));
      const delay = Math.min(retryAfterMs ?? expDelay + jitter, maxRetryDelayMs);
      await sleepMs(delay);
    }
  }

  if (!validatedOutput) {
    return { status: 'FAILED', errorCode: lastErrorCode };
  }

  // Test hook to simulate worker crash after provider returned, before DB commit
  if (deps.crashBeforeCommit) {
    deps.crashBeforeCommit();
  }

  const chunkLookup = new Map(retrievedChunks.map((c) => [c.chunkId, c]));

  try {
    const commitOutcome = await prisma.$transaction(async (tx) => {
      const freshRun = await tx.generationRun.findUnique({
        where: { id: run.id },
        include: { draft: { select: { id: true } } },
      });
      if (!freshRun || freshRun.draft !== null || freshRun.status === 'SUCCEEDED') {
        return { status: 'ALREADY_TERMINAL' as const, draftId: freshRun?.draft?.id };
      }

      const freshTicket = await tx.ticket.findFirst({
        where: { id: run.ticketId, workspaceId: run.workspaceId },
        include: {
          workspace: { select: { kbRevision: true } },
          order: { select: { version: true } },
        },
      });

      const contextStillValid =
        freshTicket !== null &&
        (freshTicket.status === 'IN_PROGRESS' ||
          freshTicket.status === 'WAITING_CUSTOMER') &&
        freshTicket.version === run.ticketVersion &&
        freshTicket.workspace.kbRevision === run.kbRevision &&
        (freshTicket.order?.version ?? null) === run.orderVersion;

      if (!contextStillValid) {
        await tx.generationRun.update({
          where: { id: run.id },
          data: { status: 'CANCELLED', cancelReason: 'CONTEXT_INVALIDATED' },
        });
        await tx.auditEvent.create({
          data: {
            workspaceId: run.workspaceId,
            actorId: null,
            actorType: 'SYSTEM',
            action: 'generation.cancelled',
            entityType: 'GenerationRun',
            entityId: run.id,
            requestId: run.id,
            metadata: {
              ticketId: run.ticketId,
              reason: 'CONTEXT_INVALIDATED',
            },
          },
        });
        return { status: 'CANCELLED' as const };
      }

      const createdDraft = await tx.draft.create({
        data: {
          workspaceId: run.workspaceId,
          runId: run.id,
          ticketId: run.ticketId,
          origin: 'AI',
          text: validatedOutput.draftText,
          revision: 1,
          state: 'DRAFT',
          ticketVersion: run.ticketVersion,
          kbRevision: run.kbRevision,
          orderVersion: run.orderVersion,
          snapshot: {
            category: validatedOutput.category,
            action: validatedOutput.action,
            language: validatedOutput.language,
            orderFieldRefs: validatedOutput.orderFieldRefs,
            missingFacts: validatedOutput.missingFacts,
            riskFlags: validatedOutput.riskFlags,
            retrievedChunkIds: retrievedChunks.map((c) => c.chunkId),
            generatedAt: clock.now().toISOString(),
          },
        },
      });

      for (const citation of validatedOutput.citations) {
        const chunk = chunkLookup.get(citation.chunkId);
        if (!chunk) continue;
        await tx.draftCitation.create({
          data: {
            workspaceId: run.workspaceId,
            draftId: createdDraft.id,
            documentVersionId: chunk.documentVersionId,
            chunkId: chunk.chunkId,
            supportingQuote: citation.supportingQuote,
          },
        });
      }

      await tx.generationRun.update({
        where: { id: run.id },
        data: { status: 'SUCCEEDED', errorCode: null },
      });

      await tx.auditEvent.create({
        data: {
          workspaceId: run.workspaceId,
          actorId: null,
          actorType: 'SYSTEM',
          action: 'generation.succeeded',
          entityType: 'GenerationRun',
          entityId: run.id,
          requestId: run.id,
          metadata: {
            ticketId: run.ticketId,
            draftId: createdDraft.id,
            citationCount: validatedOutput.citations.length,
          },
        },
      });

      return { status: 'SUCCEEDED' as const, draftId: createdDraft.id };
    });

    return commitOutcome;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existingDraft = await prisma.draft.findUnique({
        where: { runId: run.id },
        select: { id: true },
      });
      return { status: 'ALREADY_TERMINAL', draftId: existingDraft?.id };
    }
    throw err;
  }
}

