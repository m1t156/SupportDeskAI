# SupportDesk AI

> **Production-minded Modular Monolith** for B2B Customer Support Operations — combining **multi-tenant SaaS security**, **deterministic policy rule enforcement**, **grounded `pgvector` RAG drafting**, and **human-in-the-loop approval** before sending replies.

> **Demo & Safety Notice:** All seeded customer/order records are synthetic (`synthetic = true`). Public demo mode runs deterministically with `AI_PROVIDER_MODE=mock` and writes simulated `OUTBOUND` messages strictly to PostgreSQL (never sends real emails).

---

## The Problem

Support teams handling order issues (missing items, damaged parcels, 7-day returns) face four recurring failure modes when adopting generic AI helpdesk tools:

1. **Unverified AI Promises & Policy Drift:** Naive LLM chatbots guess refund eligibility outside 48-hour or 7-day windows, invent return rules not in company policy, or draft replies based on outdated policy revisions.
2. **Cross-Tenant & Internal PII Leaks:** Prompt pipelines accidentally include internal agent notes (`INTERNAL_NOTE`), customer emails, or orders belonging to another customer or tenant workspace.
3. **Race Conditions & Duplicate Sends:** Two agents editing the same ticket overwrite each other, or double-clicking **Send** dispatches duplicate outbound messages after ticket context has already changed.
4. **Silent Queue Drops & Unbounded API Costs:** Blocking HTTP uploads, lost background jobs during Redis outages, or unthrottled LLM retries burn API quotas.

## How SupportDesk AI Solves It

| Failure Mode | SupportDesk AI Safeguard | Engineering Mechanism |
|---|---|---|
| Hallucinated refund windows | **Deterministic Rule Engine runs before the LLM** | `packages/domain` computes exact `48h` missing/damaged & `7d` return windows, item quantities, and data contradictions without relying on LLM math. |
| Ungrounded answers | **Versioned Knowledge + Grounded `pgvector` RAG** | Only admin-`PUBLISHED` chunks (`1536`-d) are queried via scoped SQL cosine similarity. Citations must match retrieved `chunkId` + verbatim `supportingQuote` substrings. |
| Tenant & PII leakage | **Strict Workspace Isolation & Prompt Framing** | Every query enforces `workspaceId`; cross-workspace ticket access fails closed (`404`); `INTERNAL_NOTE` and emails are stripped; model receives zero SQL/network/action tools. |
| Unapproved / stale replies | **Human-in-the-loop SHA-256 Approval + OCC** | Edits increment draft `revision` and revoke approval; approvals lock `revision` + SHA-256 hash; stale ticket/order/KB changes trigger `409 STALE_CONTEXT`. |
| Duplicate outbound sends | **Transactional Idempotency** | `POST /drafts/:id/send` enforces unique `outboundDraftId` plus `Idempotency-Key` replay / `409 IDEMPOTENCY_CONFLICT` inside PostgreSQL transactions. |
| Job loss & runaway AI spend | **Transactional Outbox + Atomic UTC Budget** | Document ingestion & AI runs enqueue via PostgreSQL `Outbox` -> Redis/BullMQ (`3`-attempt bounded retry, manual draft fallback). Live spend reserves tokens atomically (`SELECT ... FOR UPDATE`). |

---

## Architecture & End-to-End Request Flow

SupportDesk AI is structured as a TypeScript **modular monolith** backed by **PostgreSQL (`pgvector`)** and **Redis (`BullMQ`)**:

```mermaid
flowchart LR
  Web["Next.js Web UI (:3000)"] -->|"Cookie + CSRF"| Api["Express API (:4000)"]
  Api -->|"Rules + OCC + SHA-256 + Outbox"| Pg[("PostgreSQL 17 + pgvector")]
  Api -->|"OutboxDispatcher"| Redis[("Redis 7.4 / BullMQ")]
  Redis -->|"Ingestion & AI Jobs"| Worker["BullMQ Worker"]
  Worker -->|"Read Private Files"| Store["Private Local Storage"]
  Worker -->|"Top-K Scoped Cosine + JSON Draft"| Pg
  Worker -.->|"Live Mode Only (No Tools)"| Llm["Gemini / OpenAI Adapters"]
```

### Full Lifecycle in Practice

1. **Workspace-Scoped Auth (`WS-A` / `WS-B`):** Agents sign in via `/login` (`httpOnly` session cookie + `X-CSRF-Token` + IP/email rate limiting). Cross-tenant resource reads fail closed with `404`.
2. **Knowledge Ingestion (`READY != PUBLISHED`):** `ADMIN` uploads `.txt`, `.md`, or text-layer `.pdf` (`<= 5 MiB`, `<= 50` pages) on `/knowledge`. Files stay outside web root; API returns `202` and persists a PostgreSQL `Outbox` row. Worker extracts chunks + `1536`-d embeddings to `READY`; admins inspect chunks and explicitly **Publish** (`kbRevision++` with optimistic concurrency control).
3. **Ticket Triage & Rule Evaluation:** Agents claim `OPEN -> IN_PROGRESS` tickets and link same-customer orders (`422 ORDER_CUSTOMER_MISMATCH` otherwise). The deterministic Rule Engine evaluates elapsed hours since `deliveredAt`, missing quantities, and timeline contradictions.
4. **Grounded AI Drafting (Mock or Live):** Clicking **Generate AI Draft** reserves daily UTC token budget (live mode), strips internal notes/emails, retrieves top-`K` published chunks, validates strict JSON output + verbatim citations, and surfaces a keyboard-accessible **Citation Modal** on `/tickets/[id]`. Manual drafts remain available as fallback.
5. **Approval, Simulated Send & Observability:** Agents review/edit (revoking stale approvals), **Approve** (SHA-256 hash), and execute **Send** (`Idempotency-Key` -> single DB-only `OUTBOUND` message -> `WAITING_CUSTOMER`). Admins monitor immutable actions on `/audit` and inspect separated **Mock vs. Live** usage/latency/cost (explicitly labeling unpriced models as `unknown`) on `/metrics`.

---

## Repository Structure

```text
apps/
  web/       # Next.js 16 (App Router) UI: /login, /tickets, /tickets/[id], /knowledge, /audit, /metrics
  api/       # Express 5 REST API, auth/CSRF, rate limiters, Outbox dispatcher, redacted logs
  worker/    # BullMQ worker: document chunking/embeddings, grounded AI drafting, bounded retries
packages/
  contracts/ # Shared Zod schemas, DTOs, error codes
  domain/    # Pure domain logic: 48h/7d rules, ticket state transitions, draft hash, log redaction
  ai/        # OpenAI/Gemini/Mock adapters, strict prompt builder, citation validator, PDF/MD chunker
  db/        # Prisma 7 pg driver adapter, repositories, pgvector cosine SQL, atomic UsageLedger
prisma/      # Schema, SQL migrations (pgvector), deterministic synthetic seed
tests/       # Unit tests, real Postgres+Redis integration tests, 12 Playwright E2E journeys
evals/       # Dev & frozen holdout retrieval/generation evaluation harness
docs/        # ADRs (ADR-001..005), OpenAPI spec, QA test summaries, operations & deploy runbook
```

---

## Tech Stack

| Layer | Technology (Pinned) |
|---|---|
| Frontend | Next.js `16.4.6`, React `19.3.1`, TypeScript `6.0.3` |
| Backend API & Worker | Express `5.3.0`, Zod `4.6.7`, BullMQ `6.7.10`, ioredis `6.1.0` |
| Database & Vector Search | PostgreSQL 17 + `pgvector 0.8.7` (`1536`-d), Prisma `7.10.1` (`@prisma/adapter-pg`) |
| AI Providers | Pluggable `mock` (default/CI), `gemini` (`gemini-3.5-flash-lite` + `gemini-embedding-001`), `openai` |
| Testing & CI | Vitest `4.1.12`, Supertest `7.3.2`, Playwright `1.65.1` (Chromium), GitHub Actions |

---

## Verified Quality & Evaluation Snapshot

All automated checks below were executed against real PostgreSQL (`pgvector`) and Redis containers (no invented coverage percentages or unmeasured time-saved figures):

- **Unit & Contract Suite (`npm test`):** `31 / 31` passing (`7` files) — rules, transitions, SHA-256 draft logic, PDF/MD bounds, provider HTTP contract mocks, log redaction.
- **Database & Redis Integration (`npm run test:integration`):** `27 / 27` passing (`6` files) — tenant isolation, OCC races, Outbox Redis-down recovery, crash idempotency, `pgvector` filters, atomic daily token budget race, `ADMIN` metrics RBAC.
- **Playwright E2E Journeys (`npm run test:e2e`, Chromium, `retries: 0`):** `12 / 12` isolated workspace journeys (`E2E01..E2E12`) covering happy paths, RBAC `403`, cross-tenant `404`, KB upload/publish, mock AI citations, edit/stale draft invariants, network outage recovery & provider failure fallback, two-context concurrency, inert XSS rendering, keyboard focus return, and `360px` mobile layout.
- **MVP Test Catalog ([test-summary.md](docs/qa/test-summary.md)):** `66 / 66` test cases executed (`100%` pass, `0` failed, `0` skipped), including clean-directory fresh-clone verification without `.env`.
- **Frozen Holdout Live AI Eval ([AI_EVAL_REPORT_M4.md](docs/qa/AI_EVAL_REPORT_M4.md)):** `EVAL-HOLDOUT-1796190633775` (`gemini-3.5-flash-lite` + `gemini-embedding-001`, `1536`-d, prompt `v1.3.0`) — `12 / 12` rubric (`11 / 12 = 91.7%` strict), `pgvector hit@5 = 11 / 11 (100%)`, `100%` grounded policy citations, **`0` critical failures**.

---

## Fresh Clone Local Setup (No API Key Required)

Prerequisites: **Node.js `20.19.4`** ([`.nvmrc`](.nvmrc)), **npm `>= 10`**, **Docker Desktop**.

```bash
# 1. Install pinned dependencies
npm ci

# 2. Start PostgreSQL 17 (pgvector) & Redis 7.4
docker compose -f infra/docker-compose.yml up -d

# 3. Configure local .env (never commit .env or API keys)
cp .env.example .env
# Set at minimum SESSION_SECRET (32+ chars) and DEMO_SEED_PASSWORD

# 4. Generate Prisma client, apply migrations, and seed synthetic demo data
npm run db:generate
npm run db:migrate
npm run db:seed

# 5. Start API (:4000), Worker, and Web (:3000) in three terminals
npm run dev:api
npm run dev:worker
npm run dev:web
```

Open `http://localhost:3000`. Seeded demo accounts (using your `DEMO_SEED_PASSWORD` in `.env`):

| Account | Role | Workspace |
|---|---|---|
| `admin_a@supportdesk.invalid` | `ADMIN` | `WS-A` |
| `agent_a@supportdesk.invalid` | `AGENT` | `WS-A` |
| `agent_a2@supportdesk.invalid` | `AGENT` | `WS-A` |
| `agent_b@supportdesk.invalid` | `AGENT` | `WS-B` |

---

## Verification & Evaluation Commands

```bash
# Static & unit checks (no DB or API key needed)
npm run lint
npm run typecheck
npm test

# Production build & real PostgreSQL pgvector + Redis integration tests
npm run build
npm run test:integration

# Playwright E2E suite (12 isolated Chromium journeys; uses mock AI + real DB/Redis)
npx playwright install chromium
npm run test:e2e
```

### Optional Live AI Evaluation (Server-Side Key + Budget Cap Required)

Never commit API keys or expose secrets via `NEXT_PUBLIC_*`. Set `OPENAI_API_KEY` or `GEMINI_API_KEY` strictly in server env (`.env`), then run:

```bash
AI_PROVIDER_MODE=live AI_LIVE_PROVIDER=gemini npm run eval -- --split dev --confirm-live --budget-cap-tokens 45000 --delay-ms 4500
```

---

## Documentation Index

- **Architecture Decision Records:**
  - [ADR-001: Runtime, Packages & Monorepo Structure](docs/adr/ADR-001-stack-and-structure.md)
  - [ADR-002: Auth, CSRF, Workspace & Schema Invariants](docs/adr/ADR-002-auth-csrf-workspace-and-invariants.md)
  - [ADR-003: AI Provider Models, Embedding & Budget](docs/adr/ADR-003-ai-provider-models-embedding-and-budget.md)
  - [ADR-004: Retrieval Baseline, Prompt Framing & Eval Protocol](docs/adr/ADR-004-retrieval-prompt-and-eval-baseline.md)
  - [ADR-005: Deployment, Secrets, Backup & Demo Cost Controls](docs/adr/ADR-005-deployment-secrets-backup-and-demo-controls.md)
- **Specs, QA & Operations:**
  - [OpenAPI Contract](docs/openapi/openapi.yaml)
  - [Operations & Deploy Runbook](docs/runbooks/OPERATIONS_AND_DEPLOY_RUNBOOK.md)
  - [QA Test Summary (M1–M5)](docs/qa/test-summary.md)
  - [Live AI Evaluation Report (M4)](docs/qa/AI_EVAL_REPORT_M4.md)
  - [Video Demo Outline (3–5 min)](docs/qa/VIDEO_DEMO_OUTLINE.md)
  - [Project Plan & Milestone Status](supportdesk-ai-plan/STATUS.md)
