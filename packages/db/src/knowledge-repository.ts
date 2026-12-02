import crypto from 'node:crypto';
import type {
  AiMetricsModeFilter,
  AiMetricsResponseDto,
  ArchiveDocumentInput,
  CreateGenerationInput,
  DocumentDto,
  DocumentVersionDetailDto,
  GenerationRunDto,
  IngestionRunDto,
  Language,
  PublishDocumentInput,
  Role,
} from '@supportdesk/contracts';
import {
  DEFAULT_ATTEMPT_RESERVE_TOKENS,
  EMBEDDING_DIMENSION,
  PRICING_SNAPSHOT_VERSION,
  PROMPT_HASH,
  PROMPT_VERSION,
  estimateCostMicros,
  formatPgVectorLiteral,
  type RetrievedChunkSnapshot,
} from '@supportdesk/ai';
import { AppError, assertTicketAllowsDraftWorkflow } from '@supportdesk/domain';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';

const GENERATION_IDEMPOTENCY_ROUTE = 'POST:/tickets/:id/generations';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function sha256Json(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

function tokenizeKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\p{N}_-]+/u)
    .filter((w) => w.length >= 2);
}

export interface OutboxJobRow {
  id: string;
  eventType: string;
  resourceId: string;
  workspaceId: string;
  payload: unknown;
  attempts: number;
}

export class KnowledgeRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createDocumentUpload(
    workspaceId: string,
    actorId: string,
    input: {
      documentId?: string;
      title: string;
      originalFilename: string;
      mimeType: string;
      sizeBytes: number;
      contentHash: string;
      kind: 'txt' | 'md' | 'pdf';
      versionId: string;
      documentIdToCreate: string;
      fileKey: string;
    },
    requestId: string,
  ): Promise<{
    documentId: string;
    versionId: string;
    ingestionRunId: string;
    outboxId: string;
    processingStatus: 'PROCESSING';
  }> {
    return this.prisma.$transaction(async (tx) => {
      let targetDocumentId = input.documentIdToCreate;
      let nextVersionNo = 1;

      if (input.documentId) {
        const doc = await tx.document.findFirst({
          where: { id: input.documentId, workspaceId },
          include: {
            versions: {
              orderBy: { versionNo: 'desc' },
              take: 1,
              select: { versionNo: true },
            },
          },
        });
        if (!doc) {
          throw new AppError({
            statusCode: 404,
            code: 'NOT_FOUND',
            message: 'Document not found.',
          });
        }
        if (doc.archivedAt !== null) {
          throw new AppError({
            statusCode: 409,
            code: 'INVALID_STATE_TRANSITION',
            message: 'Cannot upload a new version to an archived document.',
          });
        }
        targetDocumentId = doc.id;
        nextVersionNo = (doc.versions[0]?.versionNo ?? 0) + 1;
      } else {
        await tx.document.create({
          data: {
            id: targetDocumentId,
            workspaceId,
            title: input.title,
          },
        });
      }

      const version = await tx.documentVersion.create({
        data: {
          id: input.versionId,
          documentId: targetDocumentId,
          workspaceId,
          versionNo: nextVersionNo,
          fileKey: input.fileKey,
          originalFilename: input.originalFilename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          contentHash: input.contentHash,
          processingStatus: 'PROCESSING',
        },
      });

      const ingestionRun = await tx.ingestionRun.create({
        data: {
          workspaceId,
          documentVersionId: version.id,
          status: 'QUEUED',
        },
      });

      const outbox = await tx.outbox.create({
        data: {
          workspaceId,
          eventType: 'INGESTION_REQUESTED',
          resourceId: ingestionRun.id,
          payload: {
            documentVersionId: version.id,
            kind: input.kind,
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'document.uploaded',
          entityType: 'DocumentVersion',
          entityId: version.id,
          requestId,
          metadata: {
            documentId: targetDocumentId,
            versionNo: nextVersionNo,
            mimeType: input.mimeType,
            sizeBytes: input.sizeBytes,
            ingestionRunId: ingestionRun.id,
          },
        },
      });

      return {
        documentId: targetDocumentId,
        versionId: version.id,
        ingestionRunId: ingestionRun.id,
        outboxId: outbox.id,
        processingStatus: 'PROCESSING',
      };
    });
  }

  async listDocuments(workspaceId: string): Promise<DocumentDto[]> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { kbRevision: true },
    });

    const docs = await this.prisma.document.findMany({
      where: { workspaceId },
      include: {
        versions: {
          orderBy: { versionNo: 'desc' },
          include: { _count: { select: { chunks: true } } },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });

    return docs.map((d) => ({
      id: d.id,
      code: d.code,
      title: d.title,
      activeVersionId: d.activeVersionId,
      archivedAt: d.archivedAt ? d.archivedAt.toISOString() : null,
      kbRevision: workspace.kbRevision,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
      versions: d.versions.map((v) => ({
        id: v.id,
        documentId: v.documentId,
        versionNo: v.versionNo,
        originalFilename: v.originalFilename,
        mimeType: v.mimeType,
        sizeBytes: v.sizeBytes,
        contentHash: v.contentHash,
        processingStatus: v.processingStatus,
        errorCode: v.errorCode,
        chunkCount: v._count.chunks,
        createdAt: v.createdAt.toISOString(),
        updatedAt: v.updatedAt.toISOString(),
      })),
    }));
  }

  async getDocumentVersionDetail(
    workspaceId: string,
    versionId: string,
  ): Promise<DocumentVersionDetailDto> {
    const v = await this.prisma.documentVersion.findFirst({
      where: { id: versionId, workspaceId },
      include: {
        document: { select: { title: true } },
        chunks: { orderBy: { ordinal: 'asc' } },
      },
    });
    if (!v) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Document version not found.',
      });
    }

    return {
      id: v.id,
      documentId: v.documentId,
      documentTitle: v.document.title,
      versionNo: v.versionNo,
      originalFilename: v.originalFilename,
      mimeType: v.mimeType,
      sizeBytes: v.sizeBytes,
      contentHash: v.contentHash,
      processingStatus: v.processingStatus,
      errorCode: v.errorCode,
      chunkCount: v.chunks.length,
      chunks: v.chunks.map((c) => ({
        id: c.id,
        ordinal: c.ordinal,
        page: c.page,
        section: c.section,
        text: c.text,
      })),
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    };
  }

  async getDocumentVersionSourceInfo(
    workspaceId: string,
    versionId: string,
  ): Promise<{
    fileKey: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: number;
  }> {
    const v = await this.prisma.documentVersion.findFirst({
      where: { id: versionId, workspaceId },
      select: {
        fileKey: true,
        originalFilename: true,
        mimeType: true,
        sizeBytes: true,
      },
    });
    if (!v) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Document version not found.',
      });
    }
    return v;
  }

  async getIngestionRun(workspaceId: string, runId: string): Promise<IngestionRunDto> {
    const run = await this.prisma.ingestionRun.findFirst({
      where: { id: runId, workspaceId },
    });
    if (!run) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Ingestion run not found.',
      });
    }
    return {
      id: run.id,
      documentVersionId: run.documentVersionId,
      status: run.status,
      attempts: run.attempts,
      errorCode: run.errorCode,
      startedAt: run.startedAt ? run.startedAt.toISOString() : null,
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
    };
  }

  async publishDocumentVersion(
    workspaceId: string,
    actorId: string,
    role: Role,
    documentId: string,
    input: PublishDocumentInput,
    requestId: string,
  ): Promise<{ documentId: string; activeVersionId: string; kbRevision: number }> {
    if (role !== 'ADMIN') {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Only ADMIN users can publish policy document versions.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const doc = await tx.document.findFirst({
        where: { id: documentId, workspaceId },
      });
      if (!doc) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Document not found.',
        });
      }
      if (doc.archivedAt !== null) {
        throw new AppError({
          statusCode: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: 'Archived documents cannot be published.',
        });
      }

      const version = await tx.documentVersion.findFirst({
        where: { id: input.versionId, documentId, workspaceId },
      });
      if (!version) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Document version not found.',
        });
      }
      if (version.processingStatus !== 'READY') {
        throw new AppError({
          statusCode: 422,
          code: 'DOCUMENT_NOT_READY',
          message: `Cannot publish version in ${version.processingStatus} status.`,
        });
      }

      const wsUpdated = await tx.workspace.updateMany({
        where: { id: workspaceId, kbRevision: input.expectedKbRevision },
        data: { kbRevision: { increment: 1 } },
      });
      if (wsUpdated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Workspace kbRevision changed concurrently. Please reload and retry publish.',
        });
      }

      await tx.document.update({
        where: { id: doc.id },
        data: { activeVersionId: version.id },
      });

      const newKbRevision = input.expectedKbRevision + 1;

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'document.published',
          entityType: 'Document',
          entityId: doc.id,
          requestId,
          metadata: {
            previousActiveVersionId: doc.activeVersionId,
            activeVersionId: version.id,
            versionNo: version.versionNo,
            previousKbRevision: input.expectedKbRevision,
            newKbRevision,
          },
        },
      });

      return {
        documentId: doc.id,
        activeVersionId: version.id,
        kbRevision: newKbRevision,
      };
    });
  }

  async archiveDocument(
    workspaceId: string,
    actorId: string,
    role: Role,
    documentId: string,
    input: ArchiveDocumentInput,
    requestId: string,
    now: Date,
  ): Promise<{ documentId: string; archivedAt: string; kbRevision: number }> {
    if (role !== 'ADMIN') {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Only ADMIN users can archive policy documents.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const doc = await tx.document.findFirst({
        where: { id: documentId, workspaceId },
      });
      if (!doc) {
        throw new AppError({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Document not found.',
        });
      }
      if (doc.archivedAt !== null) {
        throw new AppError({
          statusCode: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: 'Document is already archived.',
        });
      }

      const wsUpdated = await tx.workspace.updateMany({
        where: { id: workspaceId, kbRevision: input.expectedKbRevision },
        data: { kbRevision: { increment: 1 } },
      });
      if (wsUpdated.count === 0) {
        throw new AppError({
          statusCode: 409,
          code: 'VERSION_CONFLICT',
          message: 'Workspace kbRevision changed concurrently. Please reload and retry archive.',
        });
      }

      await tx.document.update({
        where: { id: doc.id },
        data: { archivedAt: now },
      });

      const newKbRevision = input.expectedKbRevision + 1;

      await tx.auditEvent.create({
        data: {
          workspaceId,
          actorId,
          actorType: 'USER',
          action: 'document.archived',
          entityType: 'Document',
          entityId: doc.id,
          requestId,
          metadata: {
            previousKbRevision: input.expectedKbRevision,
            newKbRevision,
          },
        },
      });

      return {
        documentId: doc.id,
        archivedAt: now.toISOString(),
        kbRevision: newKbRevision,
      };
    });
  }

  async retrieveActiveChunksKeyword(
    workspaceId: string,
    queryText: string,
    topK = 5,
  ): Promise<RetrievedChunkSnapshot[]> {
    const activeDocs = await this.prisma.document.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        activeVersionId: { not: null },
      },
      include: {
        activeVersion: {
          include: {
            chunks: { orderBy: { ordinal: 'asc' } },
          },
        },
      },
    });

    const candidates: RetrievedChunkSnapshot[] = [];
    for (const doc of activeDocs) {
      if (!doc.activeVersion) continue;
      for (const c of doc.activeVersion.chunks) {
        candidates.push({
          chunkId: c.id,
          documentId: doc.id,
          documentVersionId: doc.activeVersion.id,
          documentTitle: doc.title,
          versionNo: doc.activeVersion.versionNo,
          page: c.page,
          section: c.section,
          text: c.text,
        });
      }
    }

    if (candidates.length === 0) {
      return [];
    }

    const queryTokens = Array.from(new Set(tokenizeKeywords(queryText)));
    const scored = candidates.map((chunk, idx) => {
      const haystack = `${chunk.section ?? ''} ${chunk.text}`.toLowerCase().normalize('NFC');
      let score = 0;
      for (const tok of queryTokens) {
        if (haystack.includes(tok)) {
          score += tok.length >= 4 ? 2 : 1;
        }
      }
      return { chunk, score, idx };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.idx - b.idx;
    });

    return scored.slice(0, topK).map((s) => s.chunk);
  }

  async retrieveActiveChunksVector(
    workspaceId: string,
    queryVector: number[],
    embeddingModelId: string,
    embeddingDimension = EMBEDDING_DIMENSION,
    topK = 5,
  ): Promise<Array<RetrievedChunkSnapshot & { similarity: number }>> {
    if (queryVector.length !== embeddingDimension) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: `Query vector dimension (${queryVector.length}) does not match configured dimension (${embeddingDimension}).`,
      });
    }

    const vectorLiteral = formatPgVectorLiteral(queryVector);
    const rows = await this.prisma.$queryRaw<
      Array<{
        chunkId: string;
        documentId: string;
        documentVersionId: string;
        documentTitle: string;
        versionNo: number;
        page: number | null;
        section: string | null;
        text: string;
        similarity: number;
      }>
    >`
      SELECT
        c."id" AS "chunkId",
        d."id" AS "documentId",
        dv."id" AS "documentVersionId",
        d."title" AS "documentTitle",
        dv."versionNo" AS "versionNo",
        c."page" AS "page",
        c."section" AS "section",
        c."text" AS "text",
        (1.0 - (c."embedding" <=> ${vectorLiteral}::vector))::double precision AS "similarity"
      FROM "Chunk" c
      INNER JOIN "DocumentVersion" dv
        ON dv."id" = c."documentVersionId" AND dv."workspaceId" = c."workspaceId"
      INNER JOIN "Document" d
        ON d."id" = dv."documentId" AND d."workspaceId" = dv."workspaceId"
      WHERE c."workspaceId" = ${workspaceId}::uuid
        AND d."workspaceId" = ${workspaceId}::uuid
        AND d."archivedAt" IS NULL
        AND d."activeVersionId" = dv."id"
        AND dv."processingStatus" = 'READY'
        AND dv."embeddingModelId" = ${embeddingModelId}
        AND dv."embeddingDimension" = ${embeddingDimension}
        AND c."embedding" IS NOT NULL
      ORDER BY (c."embedding" <=> ${vectorLiteral}::vector) ASC, d."id" ASC, c."ordinal" ASC
      LIMIT ${topK}
    `;

    return rows;
  }

  async storeChunkEmbeddingsInTx(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    documentVersionId: string,
    chunkIds: string[],
    vectors: number[][],
    embeddingModelId: string,
    embeddingDimension: number,
  ): Promise<void> {
    if (chunkIds.length !== vectors.length) {
      throw new Error('Chunk count and embedding vector count mismatch.');
    }
    for (let i = 0; i < chunkIds.length; i += 1) {
      const literal = formatPgVectorLiteral(vectors[i]!);
      await tx.$executeRaw`
        UPDATE "Chunk"
        SET "embedding" = ${literal}::vector
        WHERE "id" = ${chunkIds[i]!}::uuid
          AND "workspaceId" = ${workspaceId}::uuid
          AND "documentVersionId" = ${documentVersionId}::uuid
      `;
    }
    await tx.documentVersion.updateMany({
      where: { id: documentVersionId, workspaceId },
      data: { embeddingModelId, embeddingDimension },
    });
  }

  private async getUtcDailySpendTx(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    now: Date,
  ): Promise<{
    dailyTokenBudget: number;
    usedLiveTokens: number;
    reservedLiveTokens: number;
    committedPlusReservedLiveTokens: number;
    totalEstimatedCostMicrosToday: number;
    mockTokensToday: number;
  }> {
    const wsRows = await tx.$queryRaw<Array<{ dailyTokenBudget: number }>>`
      SELECT "dailyTokenBudget"
      FROM "Workspace"
      WHERE "id" = ${workspaceId}::uuid
      FOR UPDATE
    `;
    const workspace = wsRows[0];
    if (!workspace) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Workspace not found.',
      });
    }

    const startOfUtcDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
    );
    const endOfUtcDay = new Date(startOfUtcDay.getTime() + 24 * 60 * 60 * 1000);

    const rows = await tx.usageLedger.findMany({
      where: {
        workspaceId,
        createdAt: { gte: startOfUtcDay, lt: endOfUtcDay },
      },
      select: {
        isMock: true,
        status: true,
        totalTokens: true,
        reservedTokens: true,
        estimatedCostMicros: true,
      },
    });

    let usedLiveTokens = 0;
    let reservedLiveTokens = 0;
    let totalEstimatedCostMicrosToday = 0;
    let mockTokensToday = 0;

    for (const r of rows) {
      if (r.isMock) {
        mockTokensToday += r.totalTokens ?? r.reservedTokens;
        continue;
      }
      if (r.status === 'RESERVED') {
        reservedLiveTokens += r.reservedTokens;
      } else {
        // SETTLED or FAILED retains conservative usage (actual total or upper-bound reserve)
        usedLiveTokens += r.totalTokens ?? r.reservedTokens;
      }
      if (r.estimatedCostMicros !== null) {
        totalEstimatedCostMicrosToday += r.estimatedCostMicros;
      }
    }

    return {
      dailyTokenBudget: workspace.dailyTokenBudget,
      usedLiveTokens,
      reservedLiveTokens,
      committedPlusReservedLiveTokens: usedLiveTokens + reservedLiveTokens,
      totalEstimatedCostMicrosToday,
      mockTokensToday,
    };
  }

  async getWorkspaceUsageSummary(workspaceId: string, now = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      const spend = await this.getUtcDailySpendTx(tx, workspaceId, now);
      return {
        dailyTokenBudget: spend.dailyTokenBudget,
        usedLiveTokensToday: spend.usedLiveTokens,
        reservedLiveTokensToday: spend.reservedLiveTokens,
        remainingLiveTokensToday: Math.max(
          0,
          spend.dailyTokenBudget - spend.committedPlusReservedLiveTokens,
        ),
        totalEstimatedCostMicrosToday: spend.totalEstimatedCostMicrosToday,
        mockTokensToday: spend.mockTokensToday,
        pricingVersion: PRICING_SNAPSHOT_VERSION,
      };
    });
  }

  async reserveGenerationAttemptBudget(input: {
    workspaceId: string;
    runId: string;
    attemptNo: number;
    provider: string;
    modelId: string;
    reservedTokens: number;
    isMock: boolean;
    enforceBudget: boolean;
    now: Date;
  }): Promise<{ allowed: boolean; dailyTokenBudget: number; committedPlusReserved: number }> {
    return this.prisma.$transaction(async (tx) => {
      const spend = await this.getUtcDailySpendTx(tx, input.workspaceId, input.now);
      if (
        input.enforceBudget &&
        !input.isMock &&
        spend.committedPlusReservedLiveTokens + input.reservedTokens > spend.dailyTokenBudget
      ) {
        return {
          allowed: false,
          dailyTokenBudget: spend.dailyTokenBudget,
          committedPlusReserved: spend.committedPlusReservedLiveTokens,
        };
      }

      await tx.usageLedger.upsert({
        where: { runId_attemptNo: { runId: input.runId, attemptNo: input.attemptNo } },
        update: { status: 'RESERVED', reservedTokens: input.reservedTokens },
        create: {
          workspaceId: input.workspaceId,
          runId: input.runId,
          attemptNo: input.attemptNo,
          provider: input.provider,
          modelId: input.modelId,
          reservedTokens: input.reservedTokens,
          isMock: input.isMock,
          status: 'RESERVED',
          createdAt: input.now,
        },
      });

      return {
        allowed: true,
        dailyTokenBudget: spend.dailyTokenBudget,
        committedPlusReserved:
          spend.committedPlusReservedLiveTokens + (input.isMock ? 0 : input.reservedTokens),
      };
    });
  }

  async settleGenerationAttemptBudget(input: {
    runId: string;
    attemptNo: number;
    modelId: string;
    isMock: boolean;
    promptTokens: number | null;
    completionTokens: number | null;
    latencyMs: number;
  }): Promise<void> {
    const totalTokens =
      input.promptTokens !== null && input.completionTokens !== null
        ? input.promptTokens + input.completionTokens
        : null;
    const isEstimated = totalTokens === null;
    const estimatedCostMicros = input.isMock
      ? 0
      : estimateCostMicros({
          modelId: input.modelId,
          promptTokens: input.promptTokens,
          completionTokens: input.completionTokens,
        });

    await this.prisma.usageLedger.update({
      where: { runId_attemptNo: { runId: input.runId, attemptNo: input.attemptNo } },
      data: {
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        totalTokens,
        isEstimated,
        latencyMs: input.latencyMs,
        estimatedCostMicros,
        status: 'SETTLED',
      },
    });
  }

  async failGenerationAttemptBudget(input: {
    runId: string;
    attemptNo: number;
    modelId: string;
    isMock: boolean;
    latencyMs: number;
  }): Promise<void> {
    await this.prisma.usageLedger.update({
      where: { runId_attemptNo: { runId: input.runId, attemptNo: input.attemptNo } },
      data: {
        isEstimated: true,
        latencyMs: input.latencyMs,
        estimatedCostMicros: input.isMock ? 0 : null,
        status: 'FAILED',
      },
    });
  }

  async requestGeneration(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: CreateGenerationInput,
    idempotencyKey: string | undefined,
    requestId: string,
    now: Date,
    options: {
      enforceLiveBudget?: boolean;
      reserveTokens?: number;
      embeddingModelId?: string;
    } = {},
  ): Promise<{ status: number; data: GenerationRunDto; outboxId: string | null; replayed: boolean }> {
    const scopedTicket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, workspaceId },
      select: { id: true },
    });
    if (!scopedTicket) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Ticket not found.',
      });
    }

    const requestHash = sha256Json({
      ticketId,
      expectedVersion: input.expectedVersion,
      language: input.language,
    });

    if (idempotencyKey) {
      const existingIdem = await this.prisma.idempotencyRecord.findUnique({
        where: {
          workspaceId_actorId_route_key: {
            workspaceId,
            actorId,
            route: GENERATION_IDEMPOTENCY_ROUTE,
            key: idempotencyKey,
          },
        },
      });
      if (existingIdem && existingIdem.expiresAt > now) {
        if (existingIdem.requestHash !== requestHash) {
          throw new AppError({
            statusCode: 409,
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Idempotency-Key was already used with a different generation payload.',
          });
        }
        return {
          status: existingIdem.responseStatus,
          data: existingIdem.responseBody as unknown as GenerationRunDto,
          outboxId: null,
          replayed: true,
        };
      }
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (idempotencyKey) {
          const idemInTx = await tx.idempotencyRecord.findUnique({
            where: {
              workspaceId_actorId_route_key: {
                workspaceId,
                actorId,
                route: GENERATION_IDEMPOTENCY_ROUTE,
                key: idempotencyKey,
              },
            },
          });
          if (idemInTx && idemInTx.expiresAt > now) {
            if (idemInTx.requestHash !== requestHash) {
              throw new AppError({
                statusCode: 409,
                code: 'IDEMPOTENCY_CONFLICT',
                message: 'Idempotency-Key was already used with a different generation payload.',
              });
            }
            return {
              status: idemInTx.responseStatus,
              data: idemInTx.responseBody as unknown as GenerationRunDto,
              outboxId: null,
              replayed: true,
            };
          }
        }

        const ticket = await tx.ticket.findFirst({
          where: { id: ticketId, workspaceId },
          include: {
            workspace: { select: { kbRevision: true } },
            order: { select: { version: true } },
          },
        });
        if (!ticket) {
          throw new AppError({
            statusCode: 404,
            code: 'NOT_FOUND',
            message: 'Ticket not found.',
          });
        }

        assertTicketAllowsDraftWorkflow(ticket.status);

        if (ticket.version !== input.expectedVersion) {
          throw new AppError({
            statusCode: 409,
            code: 'VERSION_CONFLICT',
            message: 'Ticket version changed. Please reload before generating AI draft.',
          });
        }

        const isLive = (process.env.AI_PROVIDER_MODE ?? 'mock').trim().toLowerCase() === 'live';
        const enforceLiveBudget = options.enforceLiveBudget ?? isLive;
        const reserveTokens = options.reserveTokens ?? DEFAULT_ATTEMPT_RESERVE_TOKENS;

        if (enforceLiveBudget) {
          const spend = await this.getUtcDailySpendTx(tx, workspaceId, now);
          if (spend.committedPlusReservedLiveTokens + reserveTokens > spend.dailyTokenBudget) {
            throw new AppError({
              statusCode: 429,
              code: 'BUDGET_EXCEEDED',
              message: 'Workspace daily AI token budget exhausted.',
            });
          }
        }

        const configSnapshot = {
          mode: isLive ? 'live' : 'mock',
          retrieval: 'pgvector-exact-cosine-v1',
          topK: 5,
          embeddingModelId: options.embeddingModelId ?? (isLive ? process.env.AI_LIVE_PROVIDER === 'gemini' ? 'gemini-embedding-001' : 'text-embedding-3-small' : 'mock-embed-v1'),
          embeddingDimension: EMBEDDING_DIMENSION,
          promptVersion: PROMPT_VERSION,
          promptHash: PROMPT_HASH,
          pricingVersion: PRICING_SNAPSHOT_VERSION,
        };

        const run = await tx.generationRun.create({
          data: {
            workspaceId,
            ticketId: ticket.id,
            ticketVersion: ticket.version,
            kbRevision: ticket.workspace.kbRevision,
            orderVersion: ticket.order?.version ?? null,
            language: input.language,
            status: 'QUEUED',
            configSnapshot,
            createdAt: now,
          },
        });

        const outbox = await tx.outbox.create({
          data: {
            workspaceId,
            eventType: 'GENERATION_REQUESTED',
            resourceId: run.id,
            payload: { ticketId: ticket.id, language: input.language },
          },
        });

        await tx.auditEvent.create({
          data: {
            workspaceId,
            actorId,
            actorType: 'USER',
            action: 'generation.requested',
            entityType: 'GenerationRun',
            entityId: run.id,
            requestId,
            metadata: {
              ticketId: ticket.id,
              ticketVersion: ticket.version,
              kbRevision: ticket.workspace.kbRevision,
              language: input.language,
              mode: configSnapshot.mode,
            },
          },
        });

        const dto: GenerationRunDto = {
          id: run.id,
          ticketId: run.ticketId,
          ticketVersion: run.ticketVersion,
          kbRevision: run.kbRevision,
          orderVersion: run.orderVersion,
          language: (run.language === 'en' ? 'en' : 'vi') as Language,
          status: run.status,
          attempts: run.attempts,
          errorCode: run.errorCode,
          cancelReason: run.cancelReason,
          draftId: null,
          configSnapshot,
          createdAt: run.createdAt.toISOString(),
          updatedAt: run.updatedAt.toISOString(),
        };

        if (idempotencyKey) {
          await tx.idempotencyRecord.create({
            data: {
              workspaceId,
              actorId,
              route: GENERATION_IDEMPOTENCY_ROUTE,
              key: idempotencyKey,
              requestHash,
              responseStatus: 202,
              responseBody: dto as unknown as Prisma.InputJsonValue,
              expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
            },
          });
        }

        return { status: 202, data: dto, outboxId: outbox.id, replayed: false };
      });
    } catch (err) {
      if (
        idempotencyKey &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const raced = await this.prisma.idempotencyRecord.findUnique({
          where: {
            workspaceId_actorId_route_key: {
              workspaceId,
              actorId,
              route: GENERATION_IDEMPOTENCY_ROUTE,
              key: idempotencyKey,
            },
          },
        });
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new AppError({
              statusCode: 409,
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Idempotency-Key was already used with a different generation payload.',
            });
          }
          return {
            status: raced.responseStatus,
            data: raced.responseBody as unknown as GenerationRunDto,
            outboxId: null,
            replayed: true,
          };
        }
      }
      throw err;
    }
  }

  async getGenerationRun(workspaceId: string, runId: string): Promise<GenerationRunDto> {
    const run = await this.prisma.generationRun.findFirst({
      where: { id: runId, workspaceId },
      include: { draft: { select: { id: true } } },
    });
    if (!run) {
      throw new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Generation run not found.',
      });
    }

    return {
      id: run.id,
      ticketId: run.ticketId,
      ticketVersion: run.ticketVersion,
      kbRevision: run.kbRevision,
      orderVersion: run.orderVersion,
      language: (run.language === 'en' ? 'en' : 'vi') as Language,
      status: run.status,
      attempts: run.attempts,
      errorCode: run.errorCode,
      cancelReason: run.cancelReason,
      draftId: run.draft?.id ?? null,
      configSnapshot:
        typeof run.configSnapshot === 'object' &&
        run.configSnapshot !== null &&
        !Array.isArray(run.configSnapshot)
          ? (run.configSnapshot as Record<string, unknown>)
          : {},
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
    };
  }

  async dispatchPendingOutbox(
    enqueueFn: (row: OutboxJobRow) => Promise<void>,
    now = new Date(),
    batchSize = 20,
  ): Promise<{ dispatchedCount: number; failedCount: number }> {
    const rows = await this.prisma.$queryRaw<OutboxJobRow[]>`
      SELECT "id", "eventType", "resourceId", "workspaceId", "payload", "attempts"
      FROM "Outbox"
      WHERE "dispatchedAt" IS NULL
      ORDER BY "createdAt" ASC
      LIMIT ${batchSize}
    `;

    let dispatchedCount = 0;
    let failedCount = 0;

    for (const row of rows) {
      try {
        await enqueueFn(row);
        const updated = await this.prisma.outbox.updateMany({
          where: { id: row.id, dispatchedAt: null },
          data: { dispatchedAt: now, attempts: { increment: 1 } },
        });
        if (updated.count > 0) {
          dispatchedCount += 1;
        }
      } catch {
        failedCount += 1;
        await this.prisma.outbox.updateMany({
          where: { id: row.id, dispatchedAt: null },
          data: { attempts: { increment: 1 } },
        });
      }
    }

    return { dispatchedCount, failedCount };
  }

  async getAiMetricsSummary(
    workspaceId: string,
    role: Role,
    filters: {
      from?: Date | null;
      to?: Date | null;
      mode?: AiMetricsModeFilter;
      modelId?: string | null;
    } = {},
  ): Promise<AiMetricsResponseDto> {
    if (role !== 'ADMIN') {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Only ADMIN users can inspect workspace AI metrics.',
      });
    }

    const modeFilter: AiMetricsModeFilter = filters.mode ?? 'all';
    const modelFilter = filters.modelId?.trim() || null;
    const createdAtFilter: { gte?: Date; lte?: Date } = {};
    if (filters.from) createdAtFilter.gte = filters.from;
    if (filters.to) createdAtFilter.lte = filters.to;

    const runs = await this.prisma.generationRun.findMany({
      where: {
        workspaceId,
        ...(filters.from || filters.to ? { createdAt: createdAtFilter } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        usageLedgers: true,
      },
      take: 250,
    });

    const filteredRuns = runs.filter((run) => {
      const snap =
        typeof run.configSnapshot === 'object' &&
        run.configSnapshot !== null &&
        !Array.isArray(run.configSnapshot)
          ? (run.configSnapshot as Record<string, unknown>)
          : {};
      const snapMode =
        snap.mode === 'mock' || snap.mode === 'live'
          ? snap.mode
          : run.usageLedgers.some((u) => !u.isMock)
            ? 'live'
            : run.usageLedgers.length > 0
              ? 'mock'
              : 'unknown';

      if (modeFilter === 'mock' && snapMode !== 'mock') return false;
      if (modeFilter === 'live' && snapMode !== 'live') return false;

      if (modelFilter) {
        const snapModel = typeof snap.modelId === 'string' ? snap.modelId : null;
        const ledgerMatch = run.usageLedgers.some((u) => u.modelId === modelFilter);
        if (snapModel !== modelFilter && !ledgerMatch) return false;
      }
      return true;
    });

    let totalRuns = 0;
    let succeededRuns = 0;
    let failedRuns = 0;
    let cancelledRuns = 0;
    let activeRuns = 0;
    let mockAttempts = 0;
    let liveAttempts = 0;
    let mockTokens = 0;
    let liveTokens = 0;
    let liveKnownCostMicros = 0;
    let hasUnknownLiveCost = false;

    const modelBuckets = new Map<
      string,
      {
        mode: 'mock' | 'live';
        provider: string;
        modelId: string;
        attempts: number;
        tokens: number;
        knownCostMicros: number;
        hasUnknownCost: boolean;
        latencySum: number;
        latencyCount: number;
      }
    >();

    const recentRuns: AiMetricsResponseDto['recentRuns'] = [];

    for (const run of filteredRuns) {
      totalRuns += 1;
      if (run.status === 'SUCCEEDED') succeededRuns += 1;
      else if (run.status === 'FAILED') failedRuns += 1;
      else if (run.status === 'CANCELLED') cancelledRuns += 1;
      else activeRuns += 1;

      const snap =
        typeof run.configSnapshot === 'object' &&
        run.configSnapshot !== null &&
        !Array.isArray(run.configSnapshot)
          ? (run.configSnapshot as Record<string, unknown>)
          : {};

      const matchingLedgers = run.usageLedgers.filter((u) => {
        if (modeFilter === 'mock' && !u.isMock) return false;
        if (modeFilter === 'live' && u.isMock) return false;
        if (modelFilter && u.modelId !== modelFilter) return false;
        return true;
      });

      let runTokens: number | null = null;
      let runCostMicros: number | null = null;
      let runHasUnknownLive = false;

      for (const u of matchingLedgers) {
        const entryMode: 'mock' | 'live' = u.isMock ? 'mock' : 'live';
        const effectiveTokens = u.totalTokens ?? (u.status === 'RESERVED' ? 0 : null);
        if (effectiveTokens !== null) {
          runTokens = (runTokens ?? 0) + effectiveTokens;
        }

        if (u.isMock) {
          mockAttempts += 1;
          mockTokens += effectiveTokens ?? 0;
          if (runCostMicros === null && !runHasUnknownLive) {
            runCostMicros = 0;
          }
        } else {
          liveAttempts += 1;
          liveTokens += u.totalTokens ?? u.reservedTokens;
          if (u.estimatedCostMicros !== null && u.totalTokens !== null) {
            liveKnownCostMicros += u.estimatedCostMicros;
            runCostMicros = (runCostMicros ?? 0) + u.estimatedCostMicros;
          } else {
            hasUnknownLiveCost = true;
            runHasUnknownLive = true;
          }
        }

        const key = `${entryMode}:${u.provider}:${u.modelId}`;
        const bucket = modelBuckets.get(key) ?? {
          mode: entryMode,
          provider: u.provider,
          modelId: u.modelId,
          attempts: 0,
          tokens: 0,
          knownCostMicros: 0,
          hasUnknownCost: false,
          latencySum: 0,
          latencyCount: 0,
        };
        bucket.attempts += 1;
        bucket.tokens += u.isMock ? (effectiveTokens ?? 0) : (u.totalTokens ?? u.reservedTokens);
        if (u.isMock) {
          // Mock spend never contributes to live cost
        } else if (u.estimatedCostMicros !== null && u.totalTokens !== null) {
          bucket.knownCostMicros += u.estimatedCostMicros;
        } else {
          bucket.hasUnknownCost = true;
        }
        if (u.latencyMs !== null) {
          bucket.latencySum += u.latencyMs;
          bucket.latencyCount += 1;
        }
        modelBuckets.set(key, bucket);
      }

      if (recentRuns.length < 30) {
        const primaryLedger = matchingLedgers[matchingLedgers.length - 1] ?? run.usageLedgers[0];
        const snapMode =
          snap.mode === 'mock' || snap.mode === 'live'
            ? snap.mode
            : primaryLedger
              ? primaryLedger.isMock
                ? 'mock'
                : 'live'
              : 'unknown';

        recentRuns.push({
          id: run.id,
          ticketId: run.ticketId,
          status: run.status,
          mode: snapMode,
          modelId:
            primaryLedger?.modelId ??
            (typeof snap.modelId === 'string' ? snap.modelId : null),
          promptVersion: typeof snap.promptVersion === 'string' ? snap.promptVersion : null,
          errorCode: run.errorCode,
          totalTokens: runTokens,
          estimatedCostMicros: runHasUnknownLive ? null : runCostMicros,
          createdAt: run.createdAt.toISOString(),
        });
      }
    }

    const byModel = Array.from(modelBuckets.values())
      .map((b) => ({
        mode: b.mode,
        provider: b.provider,
        modelId: b.modelId,
        attempts: b.attempts,
        tokens: b.tokens,
        knownCostMicros: b.knownCostMicros,
        hasUnknownCost: b.hasUnknownCost,
        avgLatencyMs: b.latencyCount > 0 ? Math.round(b.latencySum / b.latencyCount) : null,
      }))
      .sort((a, b) => a.mode.localeCompare(b.mode) || a.modelId.localeCompare(b.modelId));

    return {
      filters: {
        from: filters.from ? filters.from.toISOString() : null,
        to: filters.to ? filters.to.toISOString() : null,
        mode: modeFilter,
        modelId: modelFilter,
      },
      totals: {
        totalRuns,
        succeededRuns,
        failedRuns,
        cancelledRuns,
        activeRuns,
        mockAttempts,
        liveAttempts,
        mockTokens,
        liveTokens,
        liveKnownCostMicros,
        hasUnknownLiveCost,
      },
      byModel,
      recentRuns,
      pricingVersion: PRICING_SNAPSHOT_VERSION,
    };
  }
}

