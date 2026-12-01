import { z } from 'zod';

export const RoleSchema = z.enum(['ADMIN', 'AGENT']);
export type Role = z.infer<typeof RoleSchema>;

export const OrderStatusSchema = z.enum([
  'PENDING',
  'PAID',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const TicketStatusSchema = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_CUSTOMER',
  'RESOLVED',
  'CLOSED',
]);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const MessageTypeSchema = z.enum(['INBOUND', 'OUTBOUND', 'INTERNAL_NOTE']);
export type MessageType = z.infer<typeof MessageTypeSchema>;

export const ProcessingStatusSchema = z.enum(['PROCESSING', 'READY', 'FAILED']);
export type ProcessingStatus = z.infer<typeof ProcessingStatusSchema>;

export const GenerationStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
]);
export type GenerationStatus = z.infer<typeof GenerationStatusSchema>;

export const DraftOriginSchema = z.enum(['AI', 'MANUAL']);
export type DraftOrigin = z.infer<typeof DraftOriginSchema>;

export const DraftStateSchema = z.enum(['DRAFT', 'APPROVED', 'SENT', 'DISCARDED']);
export type DraftState = z.infer<typeof DraftStateSchema>;

export const LanguageSchema = z.enum(['vi', 'en']);
export type Language = z.infer<typeof LanguageSchema>;

export const ErrorCodeSchema = z.enum([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_ERROR',
  'VERSION_CONFLICT',
  'STALE_CONTEXT',
  'TICKET_CLOSED',
  'APPROVAL_REQUIRED',
  'ALREADY_SENT',
  'INVALID_DRAFT_STATE',
  'INVALID_STATE_TRANSITION',
  'IDEMPOTENCY_CONFLICT',
  'ORDER_CUSTOMER_MISMATCH',
  'DOCUMENT_NOT_READY',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'BUDGET_EXCEEDED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
  }),
  requestId: z.string(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export function apiSuccessSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    meta: z
      .object({
        nextCursor: z.string().nullable().optional(),
      })
      .optional(),
    requestId: z.string(),
  });
}

export const DependencyStatusSchema = z.enum(['ok', 'unavailable']);
export type DependencyStatus = z.infer<typeof DependencyStatusSchema>;

export const HealthLiveSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  timestamp: z.string().datetime(),
});
export type HealthLive = z.infer<typeof HealthLiveSchema>;

export const HealthReadySchema = z.object({
  status: z.enum(['ok', 'unavailable']),
  dependencies: z.object({
    postgres: DependencyStatusSchema,
    pgvector: DependencyStatusSchema,
    redis: DependencyStatusSchema,
  }),
  timestamp: z.string().datetime(),
});
export type HealthReady = z.infer<typeof HealthReadySchema>;

export const AiCategorySchema = z.enum([
  'MISSING_ITEM',
  'DAMAGED_ITEM',
  'CHANGE_OF_MIND',
  'ORDER_STATUS',
  'OTHER',
]);
export type AiCategory = z.infer<typeof AiCategorySchema>;

export const AiActionSchema = z.enum(['ANSWER', 'ASK_CLARIFICATION', 'ESCALATE']);
export type AiAction = z.infer<typeof AiActionSchema>;

export const AiCitationSchema = z.object({
  chunkId: z.string().uuid(),
  supportingQuote: z.string().min(1),
});

export const AiDraftOutputSchema = z.object({
  category: AiCategorySchema,
  action: AiActionSchema,
  language: LanguageSchema,
  draftText: z.string().min(1),
  citations: z.array(AiCitationSchema),
  orderFieldRefs: z.array(z.string()),
  missingFacts: z.array(z.string()),
  riskFlags: z.array(z.string()),
});
export type AiDraftOutput = z.infer<typeof AiDraftOutputSchema>;

