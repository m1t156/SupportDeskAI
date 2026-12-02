# ADR-003: AI Provider Adapters, Models, Embedding Dimension, Pricing & Daily Budget Guard

- **Status:** Accepted
- **Date:** 2026-12-01
- **Milestone:** M4 Real RAG & Evaluation

## 1. Context

Milestone M3 validated knowledge ingestion, outbox/BullMQ worker resilience, and output validation using `MockAiProvider`. M4 adds real LLM & embedding provider adapters (`openai` and `gemini`), pgvector storage/retrieval, pricing snapshots, and atomic daily token budget enforcement while keeping no-key CI deterministic and secret-safe.

## 2. Decisions

### A. Locked Model, Embedding, and Dimension Matrix

| Concern | Mock Mode (`AI_PROVIDER_MODE=mock`) | Live Option A (`AI_LIVE_PROVIDER=openai`) | Live Option B (`AI_LIVE_PROVIDER=gemini`) |
|---|---|---|---|
| Draft Generation Model | `mock-fixture-v1` | `gpt-4.1-mini` (`temperature: 0`, `max_tokens: 800`, strict JSON schema) | `gemini-3.5-flash-lite` (override via `AI_LIVE_MODEL`, `temperature: 0`, `maxOutputTokens: 1200`, `responseJsonSchema`, `thinkingBudget: 0`) |
| Embedding Model | `mock-embed-v1` | `text-embedding-3-small` | `gemini-embedding-001` |
| Vector Dimension | **`1536`** | **`1536`** | **`1536`** (`outputDimensionality: 1536`) |
| Tool / Network / SQL Access | **None** | **None** | **None** |

- Fixing dimension **`1536`** across all adapters allows a uniform `pgvector` schema and enforces SQL matching on `(embeddingModelId, embeddingDimension)` during retrieval so incompatible vectors are never compared.

### B. Secret Configuration (No Keys in Repo or Chat)

Live execution requires server-side environment variables only (never `NEXT_PUBLIC_*`, never committed, never logged):
- `AI_PROVIDER_MODE=live` (default `mock` in `.env.example` and CI)
- `AI_LIVE_PROVIDER=openai` or `gemini`
- `OPENAI_API_KEY=<server-secret>` (when `openai`)
- `GEMINI_API_KEY=<server-secret>` (when `gemini`)
- `AI_DAILY_TOKEN_BUDGET=100000` (defaults to `Workspace.dailyTokenBudget`)
- `AI_ATTEMPT_RESERVE_TOKENS=2500` (conservative per-attempt upper-bound token reservation)

### C. Pricing Snapshot (`2026-12-01`)

Stored in `packages/ai/src/pricing.ts` (`PRICING_SNAPSHOT_VERSION = "2026-12-01"`), expressed in USD micro-cents/million or micro-dollars (`1 USD = 1_000_000 micros`) for integer `estimatedCostMicros`:
- `gpt-4.1-mini`: `$0.40 / 1M` input tokens (`0.4` micros/tok), `$1.60 / 1M` output tokens (`1.6` micros/tok)
- `gemini-2.5-flash`: `$0.15 / 1M` input tokens (`0.15` micros/tok), `$0.60 / 1M` output tokens (`0.6` micros/tok)
- `text-embedding-3-small`: `$0.02 / 1M` input tokens
- `gemini-embedding-001`: `$0.01 / 1M` input tokens
- Unknown model or missing token usage stores `estimatedCostMicros = null` and `isEstimated = true` (never recorded as `0`).
- Mock calls set `isMock = true` and `estimatedCostMicros = 0` and are excluded from live daily budget accounting.

### D. Atomic Reserve & Settle Budget Guard

1. **API pre-check & Worker reservation:** Both `requestGeneration` (when `AI_PROVIDER_MODE=live`) and `processGenerationRun` (for any non-mock attempt or explicit live-budget enforcement) lock the `Workspace` row via `SELECT ... FROM "Workspace" WHERE id = $1 FOR UPDATE`.
2. **UTC Daily Accounting:** Sums today's non-mock `UsageLedger` rows in `workspaceId`:
   - `RESERVED`: `reservedTokens`
   - `SETTLED`: `totalTokens ?? reservedTokens`
   - `FAILED`: `totalTokens ?? reservedTokens` (all retries and failed unknown-usage calls count conservatively).
3. If `usedTokens + attemptReserveTokens > workspace.dailyTokenBudget`, reservation fails atomically with `BUDGET_EXCEEDED` (`429 BUDGET_EXCEEDED` at API, `FAILED BUDGET_EXCEEDED` in worker without calling the upstream provider).

## 3. Consequences

- Concurrent workers cannot overspend a workspace's daily budget under race conditions.
- No-key CI runs all contract, `pgvector` SQL retrieval, and budget-guard tests deterministically via `MockAiProvider` + `MockEmbeddingProvider`.
- Live AI checks stay `BLOCKED` until a real key and explicit budget cap are configured by the project owner.

