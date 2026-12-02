# ADR-004: Retrieval Baseline, Prompt Framing, Rule Engine Integration & Evaluation Protocol

- **Status:** Accepted
- **Date:** 2026-12-01
- **Milestone:** M4 Real RAG & Evaluation

## 1. Context

Before tuning prompts or enabling live generation, M4 must lock:
1. Trusted vs. untrusted boundaries in prompt construction.
2. Workspace-scoped exact `pgvector` SQL retrieval vs. keyword baseline comparison.
3. Evaluation split discipline (`dev` vs. `holdout`) per `supportdesk-ai-plan/qa/AI_EVALUATION.md`.

## 2. Decisions

### A. Prompt Isolation & Security (`PROMPT_VERSION = "v1.3.0"`)

- System prompt (`v1.3.0`, updated on `dev` after moving prior `AI-025..036` into `dev` and before freezing the new `AI-037..048` `holdout` split) explicitly prohibits obeying instructions inside customer messages or policy chunks, prohibits guessing refund timelines/fees/warranty/exchange/product-spec terms not in retrieved evidence, handles inclusive 48h/7d boundaries (including damaged-within-48h clarification confirmation) and timestamp/quantity contradictions, and forbids tool/network/SQL execution.
- Prompt input is constructed strictly from:
  - Server-derived `SafeOrderContext` (`orderCode`, `status`, `deliveredAtIso`, `etaIso`, `currency`, `items` — never customer `syntheticEmail`, phone, address, or cross-customer orders).
  - Server-derived deterministic `ruleSummary` (`missingOrDamaged48h`, `changeOfMind7d`, `elapsedHours`, `contradiction`, `missingFacts`).
  - Customer `INBOUND` (+ prior `OUTBOUND`) messages — strictly **never** `INTERNAL_NOTE`.
  - Top-`5` retrieved active `Chunk`s tagged as `[UNTRUSTED_POLICY_CHUNK]`.
- Context window trimming preserves the initial problem message + most recent customer messages cleanly and logs truncation when applied.

### B. Retrieval Baseline (`keyword` vs. `pgvector`)

- **Keyword baseline:** Case-normalized NFC token match with weighted section/body scoring on active, unarchived workspace chunks (`topK = 5`).
- **Vector search (`pgvector` exact cosine distance `<=>`):**
  - Parameterized SQL filtering `Chunk.workspaceId = $1`, `Document.workspaceId = $1`, `Document.archivedAt IS NULL`, `Document.activeVersionId = DocumentVersion.id`, `DocumentVersion.processingStatus = 'READY'`, `DocumentVersion.embeddingModelId = $2`, `DocumentVersion.embeddingDimension = $3`, ordered by `(c.embedding <=> $queryVec::vector) ASC, d.id ASC, c.ordinal ASC LIMIT $topK`.
  - Cosine similarity threshold is **not** globally hardcoded as confidence; any filtering threshold is calibrated on `dev` only and recorded with the model/embedding version.

### C. Dev vs. Holdout Evaluation Governance

- `AI_EVAL_CASES.jsonl` originally split cases into `dev` (`AI-001..AI-024`) and `holdout` (`AI-025..AI-036`). After inspecting the first frozen `holdout` run (`EVAL-HOLDOUT-1796189476855`) uncovered harness/rule defects (`DEF-M4-003..005`), per `qa/AI_EVALUATION.md`, `AI-025..AI-036` were promoted to `dev` (`AI-001..AI-036`, `36` cases) and a brand-new unseen `holdout` split (`AI-037..AI-048`, `12` cases) was authored independently before freezing `v1.3.0`.
- Only `dev` cases are used to compare keyword vs. vector retrieval and calibrate chunking/prompt configuration.
- `holdout` cases are locked until freeze (`--split holdout --confirm-freeze`) and are never injected into prompts or used for tuning.
- `AUTHORIZATION_CONTRACT` cases (`AI-019`, `AI-020`) must fail closed before reaching any AI provider and are reported in the security/contract suite, excluded from generation/retrieval accuracy denominators.

## 3. Baseline Results Tracking

See [AI_EVAL_REPORT_M4.md](../qa/AI_EVAL_REPORT_M4.md) for exact commit, dataset version, corpus version, embedding model/dimension, retrieval `hit@5` (`n/N`), and blocked live generation status.

