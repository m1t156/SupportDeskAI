import { AiDraftOutputSchema, type AiDraftOutput } from '@supportdesk/contracts';
import type { RetrievedChunkSnapshot } from './index.js';

export const ALLOWED_SAFE_ORDER_FIELDS = new Set([
  'orderCode',
  'status',
  'deliveredAt',
  'eta',
  'currency',
  'items',
]);

export class ModelOutputValidationError extends Error {
  public readonly errorCode = 'INVALID_MODEL_OUTPUT';

  constructor(message: string) {
    super(message);
    this.name = 'ModelOutputValidationError';
  }
}

export function validateModelDraftOutput(
  rawJsonOrObject: unknown,
  retrievedChunks: RetrievedChunkSnapshot[],
): AiDraftOutput {
  let parsedObj: unknown = rawJsonOrObject;
  if (typeof rawJsonOrObject === 'string') {
    try {
      parsedObj = JSON.parse(rawJsonOrObject);
    } catch {
      throw new ModelOutputValidationError('Model response is not valid JSON.');
    }
  }

  const parsed = AiDraftOutputSchema.safeParse(parsedObj);
  if (!parsed.success) {
    throw new ModelOutputValidationError(
      `Model output failed schema validation: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }

  const output = parsed.data;
  const chunkMap = new Map(retrievedChunks.map((c) => [c.chunkId, c]));

  for (const citation of output.citations) {
    const chunk = chunkMap.get(citation.chunkId);
    if (!chunk) {
      throw new ModelOutputValidationError(
        `Citation references chunkId ${citation.chunkId} not present in retrieved snapshot.`,
      );
    }
    if (!chunk.text.includes(citation.supportingQuote)) {
      throw new ModelOutputValidationError(
        `Citation supportingQuote is not an exact substring of chunk ${citation.chunkId}.`,
      );
    }
  }

  for (const fieldRef of output.orderFieldRefs) {
    if (!ALLOWED_SAFE_ORDER_FIELDS.has(fieldRef)) {
      throw new ModelOutputValidationError(
        `Citation/orderFieldRef "${fieldRef}" is not in allowed safe order fields.`,
      );
    }
  }

  if (output.action === 'ANSWER' && retrievedChunks.length > 0 && output.citations.length === 0) {
    const onlyOrderStatus =
      output.category === 'ORDER_STATUS' && output.orderFieldRefs.length > 0;
    if (!onlyOrderStatus) {
      throw new ModelOutputValidationError(
        'ANSWER action for policy response requires at least one verified citation.',
      );
    }
  }

  return output;
}

