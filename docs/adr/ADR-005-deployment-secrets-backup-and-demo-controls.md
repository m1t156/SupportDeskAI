# ADR-005: Deployment Environment, Secret Management, Backup & Demo Cost Controls

- **Status:** Accepted (Hosting Provider Pending User Confirmation)
- **Date:** 2026-12-02
- **Milestone:** M5 Portfolio Release

## 1. Context

SupportDesk AI runs as a modular monolith (`apps/web`, `apps/api`, `apps/worker`) sharing PostgreSQL (`pgvector`), Redis (`BullMQ`), and private document storage. Before deploying a public portfolio demo or staging instance, architecture constraints must define environment isolation, secret handling, backup/rollback compatibility, and strict AI spend controls—without purchasing hosting or binding to an unapproved vendor.

## 2. Decisions

### A. Hosting & Deployment Readiness Policy

- Repository artifacts stay **vendor-neutral** (`Dockerfile` / Compose + standard `npm run build` + `start` entrypoints + health endpoints) until the project owner chooses a hosting provider.
- Do not assume always-on free hosting tiers or hardcode vendor URLs; evaluate managed Postgres (`pgvector` 0.8+), Redis, private persistent volume/object storage, and HTTPS termination at deployment selection time.

### B. Secret & Environment Isolation

- All credentials (`DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEMO_SEED_PASSWORD`) exist **only** in server runtime environment variables or secret manager. Never expose secrets via `NEXT_PUBLIC_*`, `.env.example`, client bundles, or git history.
- GitHub Actions PR workflows run exclusively with `AI_PROVIDER_MODE=mock` against ephemeral CI PostgreSQL (`pgvector:0.8.7-pg17`) and Redis (`7.4-alpine`); fork PRs never receive live secrets.
- Structured API and worker logs pass through `redactSensitiveText` / `formatRedactedHttpLog`, masking `Bearer` tokens, API key prefixes (`sk-`, `AIza`, `AQ.`), connection URLs, passwords, and CSRF/session tokens.

### C. Database Migrations, Backup & Safe Rollback

- Forward-only SQL migrations (`prisma migrate deploy`) execute cleanly before launching updated application containers; production refuses `prisma/seed.ts --reset` (`APP_ENV === 'production'` / `NODE_ENV === 'production'`).
- Rollback strategy uses backward-compatible migrations and reverting application instances cleanly—never destructive database drops on rollbacks.
- Minimum backup target for deployed environments: automated daily PostgreSQL logical/snapshot backups (`pg_dump` or managed PITR) plus private document storage snapshots before schema upgrades.

### D. Public Demo & AI Cost Controls

- **Public/portfolio demo default:** `AI_PROVIDER_MODE=mock` with deterministic policy fixtures so external visitors cannot burn paid/free-tier API quota.
- **Controlled Live mode:** Must opt in explicitly (`AI_PROVIDER_MODE=live` + `AI_LIVE_PROVIDER` + server key) and stays protected by:
  1. Atomic per-workspace UTC daily token budget reservation (`SELECT ... FOR UPDATE` on `UsageLedger`).
  2. Generation throttle (`5/min/user`, `20/min/workspace`).
  3. Bounded `3`-attempt retries (`429`/`5xx`/timeout only) and manual draft fallback when providers fail or exhaust quota.
  4. Strict separation of `mock` vs `live` spending and `unknown` cost labeling in `GET /api/v1/metrics/ai` and `/metrics`.

## 3. References

- [OPERATIONS_AND_DEPLOY_RUNBOOK.md](../runbooks/OPERATIONS_AND_DEPLOY_RUNBOOK.md)
- [ADR-003: AI Provider Models, Embedding & Budget](ADR-003-ai-provider-models-embedding-and-budget.md)

