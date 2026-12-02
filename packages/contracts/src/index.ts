import { z } from 'zod';

export function codePointLength(input: string): number {
  let count = 0;
  for (const _ of input) {
    count += 1;
  }
  return count;
}

export function trimAndCountCodePoints(input: string): { trimmed: string; length: number } {
  const trimmed = input.trim();
  return { trimmed, length: codePointLength(trimmed) };
}

function trimmedCodePointString(min: number, max: number, label: string) {
  return z
    .string()
    .transform((v) => v.trim())
    .refine((v) => codePointLength(v) >= min && codePointLength(v) <= max, {
      message: `${label} must be between ${min} and ${max} characters.`,
    });
}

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

// --- M1 Auth & Core Desk Contracts ---

export const LoginInputSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1).max(200),
  })
  .strict();
export type LoginInput = z.infer<typeof LoginInputSchema>;

export const MeDtoSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    displayName: z.string(),
  }),
  workspace: z.object({
    id: z.string().uuid(),
    code: z.string(),
    name: z.string(),
  }),
  role: RoleSchema,
});
export type MeDto = z.infer<typeof MeDtoSchema>;

export const ListTicketsQuerySchema = z.object({
  status: TicketStatusSchema.optional(),
  assigneeId: z.string().uuid().optional(),
  q: z.string().trim().max(150).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListTicketsQuery = z.infer<typeof ListTicketsQuerySchema>;

export const CreateTicketInputSchema = z
  .object({
    customerId: z.string().uuid(),
    subject: trimmedCodePointString(5, 150, 'Subject'),
    body: trimmedCodePointString(1, 10000, 'Body'),
    receivedAt: z.string().datetime({ offset: true }),
    language: LanguageSchema.default('vi'),
  })
  .strict();
export type CreateTicketInput = z.infer<typeof CreateTicketInputSchema>;

export const ClaimTicketInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ClaimTicketInput = z.infer<typeof ClaimTicketInputSchema>;

export const UpdateTicketInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    subject: trimmedCodePointString(5, 150, 'Subject').optional(),
    assigneeId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => v.subject !== undefined || v.assigneeId !== undefined, {
    message: 'At least one of subject or assigneeId must be provided.',
  });
export type UpdateTicketInput = z.infer<typeof UpdateTicketInputSchema>;

export const LinkOrderInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    orderId: z.string().uuid(),
  })
  .strict();
export type LinkOrderInput = z.infer<typeof LinkOrderInputSchema>;

export const CreateMessageInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    type: z.enum(['INBOUND', 'INTERNAL_NOTE']),
    body: trimmedCodePointString(1, 10000, 'Message body'),
    receivedAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export type CreateMessageInput = z.infer<typeof CreateMessageInputSchema>;

export const ResolveTicketInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    reason: trimmedCodePointString(1, 500, 'Resolve reason'),
  })
  .strict();
export type ResolveTicketInput = z.infer<typeof ResolveTicketInputSchema>;

export const CloseTicketInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    reason: trimmedCodePointString(1, 500, 'Close reason'),
  })
  .strict();
export type CloseTicketInput = z.infer<typeof CloseTicketInputSchema>;

// --- M2 Draft, Approval, Idempotent Send & Audit Contracts ---

export const CreateDraftInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    text: trimmedCodePointString(1, 4000, 'Draft text'),
    origin: z.literal('MANUAL').default('MANUAL'),
  })
  .strict();
export type CreateDraftInput = z.infer<typeof CreateDraftInputSchema>;

export const UpdateDraftInputSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    text: trimmedCodePointString(1, 4000, 'Draft text'),
  })
  .strict();
export type UpdateDraftInput = z.infer<typeof UpdateDraftInputSchema>;

export const ApproveDraftInputSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
  })
  .strict();
export type ApproveDraftInput = z.infer<typeof ApproveDraftInputSchema>;

export const SendDraftInputSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
  })
  .strict();
export type SendDraftInput = z.infer<typeof SendDraftInputSchema>;

export const ListAuditEventsQuerySchema = z.object({
  entityId: z.string().min(1).max(128).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListAuditEventsQuery = z.infer<typeof ListAuditEventsQuerySchema>;

export interface DraftCitationDto {
  id: string;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentVersionId: string;
  versionNo: number;
  page: number | null;
  section: string | null;
  supportingQuote: string;
  chunkText: string;
}

export interface DraftDto {
  id: string;
  ticketId: string;
  runId: string | null;
  origin: DraftOrigin;
  text: string;
  revision: number;
  state: DraftState;
  ticketVersion: number;
  kbRevision: number;
  orderVersion: number | null;
  approvalHash: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  approvedRevision: number | null;
  isStale: boolean;
  staleReasons: string[];
  citations: DraftCitationDto[];
  snapshot: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

// --- M3 Knowledge Ingestion, Publish, Archive & Mock AI Generation Contracts ---

export const PublishDocumentInputSchema = z
  .object({
    versionId: z.string().uuid(),
    expectedKbRevision: z.number().int().positive(),
  })
  .strict();
export type PublishDocumentInput = z.infer<typeof PublishDocumentInputSchema>;

export const ArchiveDocumentInputSchema = z
  .object({
    expectedKbRevision: z.number().int().positive(),
  })
  .strict();
export type ArchiveDocumentInput = z.infer<typeof ArchiveDocumentInputSchema>;

export const CreateGenerationInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    language: LanguageSchema.default('vi'),
  })
  .strict();
export type CreateGenerationInput = z.infer<typeof CreateGenerationInputSchema>;

export interface ChunkPreviewDto {
  id: string;
  ordinal: number;
  page: number | null;
  section: string | null;
  text: string;
}

export interface DocumentVersionDto {
  id: string;
  documentId: string;
  versionNo: number;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  processingStatus: ProcessingStatus;
  errorCode: string | null;
  chunkCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionDetailDto extends DocumentVersionDto {
  documentTitle: string;
  chunks: ChunkPreviewDto[];
}

export interface DocumentDto {
  id: string;
  code: string | null;
  title: string;
  activeVersionId: string | null;
  archivedAt: string | null;
  kbRevision: number;
  versions: DocumentVersionDto[];
  createdAt: string;
  updatedAt: string;
}

export interface IngestionRunDto {
  id: string;
  documentVersionId: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  attempts: number;
  errorCode: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GenerationRunDto {
  id: string;
  ticketId: string;
  ticketVersion: number;
  kbRevision: number;
  orderVersion: number | null;
  language: Language;
  status: GenerationStatus;
  attempts: number;
  errorCode: string | null;
  cancelReason: string | null;
  draftId: string | null;
  configSnapshot: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SendDraftResponseDto {
  draft: DraftDto;
  outboundMessage: MessageDto;
  ticketVersion: number;
  ticketStatus: TicketStatus;
}

export interface AuditEventDto {
  id: string;
  actorId: string | null;
  actorType: 'USER' | 'SYSTEM';
  action: string;
  entityType: string;
  entityId: string;
  requestId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export const PolicyEligibilitySchema = z.enum([
  'WITHIN_WINDOW',
  'OUTSIDE_WINDOW',
  'NEEDS_FACTS',
]);
export type PolicyEligibility = z.infer<typeof PolicyEligibilitySchema>;

export interface OrderItemDto {
  id: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  subtotalMinor: number;
}

export interface OrderDetailDto {
  id: string;
  code: string | null;
  customerId: string;
  status: OrderStatus;
  deliveredAt: string | null;
  eta: string | null;
  version: number;
  currency: string;
  totalMinor: number;
  items: OrderItemDto[];
}

export interface RuleEvaluationDto {
  missingOrDamaged48h: PolicyEligibility;
  changeOfMind7d: PolicyEligibility;
  elapsedHours: number | null;
  contradiction: string | null;
  missingFacts: string[];
}

export interface CustomerSummaryDto {
  id: string;
  code: string | null;
  displayName: string;
  syntheticEmail: string;
}

export interface WorkspaceMemberDto {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
}

export interface MessageDto {
  id: string;
  type: MessageType;
  body: string;
  authorId: string | null;
  authorName: string | null;
  receivedAt: string;
  createdAt: string;
}

export interface TicketSummaryDto {
  id: string;
  code: string | null;
  subject: string;
  status: TicketStatus;
  language: Language;
  version: number;
  firstIssueReportedAt: string;
  updatedAt: string;
  createdAt: string;
  customer: CustomerSummaryDto;
  assignee: { id: string; displayName: string; email: string } | null;
  orderId: string | null;
  orderCode: string | null;
}

export interface TicketDetailDto extends TicketSummaryDto {
  resolvedReason: string | null;
  closedReason: string | null;
  order: OrderDetailDto | null;
  ruleEvaluation: RuleEvaluationDto;
  messages: MessageDto[];
  drafts: DraftDto[];
}

// --- AI Output Contracts (M3/M4) ---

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

// --- M5 Metrics & Redacted Telemetry Contracts (R13) ---

export const AiMetricsModeFilterSchema = z.enum(['all', 'mock', 'live']);
export type AiMetricsModeFilter = z.infer<typeof AiMetricsModeFilterSchema>;

export interface AiMetricsModelBreakdownDto {
  mode: 'mock' | 'live';
  provider: string;
  modelId: string;
  attempts: number;
  tokens: number;
  knownCostMicros: number;
  hasUnknownCost: boolean;
  avgLatencyMs: number | null;
}

export interface AiMetricsRecentRunDto {
  id: string;
  ticketId: string;
  status: GenerationStatus;
  mode: 'mock' | 'live' | 'unknown';
  modelId: string | null;
  promptVersion: string | null;
  errorCode: string | null;
  totalTokens: number | null;
  estimatedCostMicros: number | null;
  createdAt: string;
}

export interface AiMetricsResponseDto {
  filters: {
    from: string | null;
    to: string | null;
    mode: AiMetricsModeFilter;
    modelId: string | null;
  };
  totals: {
    totalRuns: number;
    succeededRuns: number;
    failedRuns: number;
    cancelledRuns: number;
    activeRuns: number;
    mockAttempts: number;
    liveAttempts: number;
    mockTokens: number;
    liveTokens: number;
    liveKnownCostMicros: number;
    hasUnknownLiveCost: boolean;
  };
  byModel: AiMetricsModelBreakdownDto[];
  recentRuns: AiMetricsRecentRunDto[];
  pricingVersion: string;
}
