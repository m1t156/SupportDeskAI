import crypto from 'node:crypto';
import type {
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
import type { RetrievedChunkSnapshot } from '@supportdesk/ai';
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

  async requestGeneration(
    workspaceId: string,
    actorId: string,
    ticketId: string,
    input: CreateGenerationInput,
    idempotencyKey: string | undefined,
    requestId: string,
    now: Date,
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

        const configSnapshot = {
          mode: (process.env.AI_PROVIDER_MODE ?? 'mock') === 'live' ? 'live' : 'mock',
          retrieval: 'keyword-v1',
          topK: 5,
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
}

