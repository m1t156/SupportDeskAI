import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { KnowledgeRepository, type OutboxJobRow, type PrismaClient } from '@supportdesk/db';

export const INGESTION_QUEUE_NAME = 'supportdesk-ingestion';
export const GENERATION_QUEUE_NAME = 'supportdesk-generation';

export class OutboxDispatcher {
  private readonly ingestionQueue: Queue;
  private readonly generationQueue: Queue;
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    options: { prefix?: string } = {},
  ) {
    const queueOpts = {
      connection: this.redis,
      ...(options.prefix ? { prefix: options.prefix } : {}),
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    };
    this.ingestionQueue = new Queue(INGESTION_QUEUE_NAME, queueOpts);
    this.generationQueue = new Queue(GENERATION_QUEUE_NAME, queueOpts);
    this.ingestionQueue.on('error', () => {
      // Handled per dispatch attempt and retry polling
    });
    this.generationQueue.on('error', () => {
      // Handled per dispatch attempt and retry polling
    });
  }

  async enqueueRow(row: OutboxJobRow): Promise<void> {
    if (this.redis.status !== 'ready') {
      throw new Error('Redis connection is not ready.');
    }

    const jobId = `${row.eventType}_${row.resourceId}`;
    if (row.eventType === 'INGESTION_REQUESTED') {
      await this.ingestionQueue.add(
        'ingest-document-version',
        { ingestionRunId: row.resourceId, workspaceId: row.workspaceId },
        { jobId },
      );
      return;
    }

    if (row.eventType === 'GENERATION_REQUESTED') {
      await this.generationQueue.add(
        'generate-ticket-draft',
        { generationRunId: row.resourceId, workspaceId: row.workspaceId },
        { jobId },
      );
      return;
    }

    throw new Error(`Unsupported outbox eventType: ${row.eventType}`);
  }

  async flushOnce(): Promise<{ dispatchedCount: number; failedCount: number }> {
    if (this.flushing) {
      return { dispatchedCount: 0, failedCount: 0 };
    }
    this.flushing = true;
    try {
      const repo = new KnowledgeRepository(this.prisma);
      return await repo.dispatchPendingOutbox((row) => this.enqueueRow(row));
    } finally {
      this.flushing = false;
    }
  }

  startPolling(intervalMs = 2000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flushOnce().catch(() => {
        // Retry automatically on next tick
      });
    }, intervalMs);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await Promise.allSettled([this.ingestionQueue.close(), this.generationQueue.close()]);
  }
}

