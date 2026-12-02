# SupportDesk AI

Modular monolith portfolio application demonstrating Full-stack/Backend engineering, QA Automation, and grounded AI Application design (**TypeScript, Next.js 16, Express 5, PostgreSQL + pgvector, Prisma 7, BullMQ + Redis, Playwright, Vitest**).

> Synthetic demo data only (`synthetic = true`). Public/default mode runs deterministically with `AI_PROVIDER_MODE=mock` and simulated DB-only `OUTBOUND` messaging (never sends real emails).

## Key Engineering Guarantees

- **Strict Multi-Tenant & Role Isolation:** Every repository query scopes by `workspaceId`; cross-workspace reads fail closed (`404`); customer-mismatch order links fail (`422 ORDER_CUSTOMER_MISMATCH`); `ADMIN`-only routes enforce `403 FORBIDDEN`.
- **Transactional Draft Approval & Idempotent Send:** Edits bump `revision` and revoke approval (`SHA-256` hash + context versions); `POST /drafts/:id/send` enforces unique `outboundDraftId` plus `Idempotency-Key` replay / `409 IDEMPOTENCY_CONFLICT` / `409 STALE_CONTEXT`.
- **Reliable Ingestion & Async Worker:** `.txt` / `.md` / text `.pdf` (`<= 5 MiB`, `<= 50` pages, no silent OCR) stored outside web root; `READY != PUBLISHED`; PostgreSQL `Outbox` + BullMQ idempotent workers with bounded 3-attempt retry and manual fallback.
- **Grounded RAG + Rule Engine + Budget Control:** Exact SQL `pgvector` (`1536`-d) cosine retrieval scoped to active version/embedding model; deterministic 48h/7d window & contradiction detection; untrusted prompt framing (zero network/SQL/tool privileges); atomic UTC daily token budget; `mock` vs `live` cost separation in `GET /api/v1/metrics/ai` and `/metrics`.

## Fresh Clone Setup (No API Key Required)

Prerequisites: **Node.js `20.19.4`** (`.nvmrc`), **npm `11.4.2`**, **Docker Desktop**.

```bash
# 1. Install pinned dependencies
npm ci

# 2. Start PostgreSQL 17 (pgvector) & Redis 7.4
docker compose -f infra/docker-compose.yml up -d

# 3. Configure local .env (never commit .env or API keys)
cp .env.example .env
# Set at minimum SESSION_SECRET (32+ chars) and DEMO_SEED_PASSWORD

# 4. Generate Prisma client, apply migrations, and seed demo data
npm run db:generate
npm run db:migrate
npm run db:seed

# 5. Start API (4000), Worker, and Web (3000)
npm run dev:api
npm run dev:worker
npm run dev:web
```

Seeded demo users (password set via `DEMO_SEED_PASSWORD`):
- `admin_a@supportdesk.invalid` (`ADMIN`, `WS-A`)
- `agent_a@supportdesk.invalid` (`AGENT`, `WS-A`)
- `agent_a2@supportdesk.invalid` (`AGENT`, `WS-A`)
- `agent_b@supportdesk.invalid` (`AGENT`, `WS-B`)

## Verification Commands

```bash
# Static & unit checks (no DB/API key needed)
npm run lint
npm run typecheck
npm test

# Production build & real PostgreSQL pgvector + Redis integration tests
npm run build
npm run test:integration

# Playwright E2E suite (12 isolated journeys, mock provider + real DB/Redis)
npx playwright install chromium
npm run test:e2e
```

### Live AI Evaluation (Optional, Server-Side Key + Budget Cap Required)

Never commit API keys or paste secrets in client bundles (`NEXT_PUBLIC_*`). Configure `OPENAI_API_KEY` or `GEMINI_API_KEY` strictly in server env (`AI_LIVE_PROVIDER=gemini|openai`), then run:

```bash
AI_PROVIDER_MODE=live AI_LIVE_PROVIDER=gemini npm run eval -- --split dev --confirm-live --budget-cap-tokens 45000 --delay-ms 4500
```

## Architecture, Runbooks & QA Reports

- **Project Plan & Status:** [supportdesk-ai-plan/STATUS.md](supportdesk-ai-plan/STATUS.md) · [BLUEPRINT](supportdesk-ai-plan/SUPPORTDESK_AI_MVP_BLUEPRINT.md) · [TEST_PLAN](supportdesk-ai-plan/qa/TEST_PLAN.md)
- **ADRs:**
  - [ADR-001: Stack & Structure](docs/adr/ADR-001-stack-and-structure.md)
  - [ADR-002: Auth, CSRF, Workspace & Invariants](docs/adr/ADR-002-auth-csrf-workspace-and-invariants.md)
  - [ADR-003: AI Provider Models, Embedding & Budget](docs/adr/ADR-003-ai-provider-models-embedding-and-budget.md)
  - [ADR-004: Retrieval Baseline, Prompt Framing & Eval Protocol](docs/adr/ADR-004-retrieval-prompt-and-eval-baseline.md)
  - [ADR-005: Deployment, Secrets, Backup & Demo Cost Controls](docs/adr/ADR-005-deployment-secrets-backup-and-demo-controls.md)
- **Operations & Demo:**
  - [Operations & Deploy Runbook](docs/runbooks/OPERATIONS_AND_DEPLOY_RUNBOOK.md)
  - [QA Test Summary](docs/qa/test-summary.md)
  - [M4 Live AI Evaluation Report](docs/qa/AI_EVAL_REPORT_M4.md)
  - [Video Demo Outline (3–5 min)](docs/qa/VIDEO_DEMO_OUTLINE.md)
