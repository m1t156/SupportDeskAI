# Operations, Deployment & Incident Runbook — SupportDesk AI

## 1. Fresh Clone Local Setup (No API Key Required)

Prerequisites: **Node.js `20.19.4`** (see `.nvmrc`), **npm `>= 10`**, **Docker Desktop** (for PostgreSQL 17 `pgvector` and Redis 7.4).

```bash
# 1. Install exact pinned dependencies
npm ci

# 2. Start PostgreSQL (pgvector) & Redis
docker compose -f infra/docker-compose.yml up -d

# 3. Configure local env (never commit .env)
cp .env.example .env
# Edit .env and set at minimum SESSION_SECRET (32+ chars) and DEMO_SEED_PASSWORD

# 4. Generate Prisma client, apply migrations, and seed synthetic demo data
npm run db:generate
npm run db:migrate
npm run db:seed

# 5. Start API, Worker, and Web in separate terminals (or run build + start)
npm run dev:api
npm run dev:worker
npm run dev:web
```

Default local ports:
- Web UI: `http://localhost:3000`
- Express API: `http://localhost:4000` (`GET /api/v1/health/live`, `GET /api/v1/health/ready`)

Demo seed accounts (`supportdesk-ai-plan/fixtures/seed-scenarios.json`, password from `DEMO_SEED_PASSWORD`):
- `admin_a@supportdesk.invalid` (`ADMIN`, `WS-A`)
- `agent_a@supportdesk.invalid` (`AGENT`, `WS-A`)
- `agent_a2@supportdesk.invalid` (`AGENT`, `WS-A`)
- `agent_b@supportdesk.invalid` (`AGENT`, `WS-B`)

## 2. Production / Demo Deployment Blueprint (Vendor Selection Pending)

Deploy targets are prepared in modular monolith form and intentionally **wait for explicit owner confirmation** of hosting provider before adding vendor-specific IaC/manifests.

Required platform capabilities when selecting hosting:
1. **Compute (`3` Node processes or containers):**
   - `web`: `npm run build --workspace=@supportdesk/web && npm run start --workspace=@supportdesk/web`
   - `api`: `npm run start --workspace=@supportdesk/api` (`NODE_ENV=production`)
   - `worker`: `npm run start --workspace=@supportdesk/worker` (`AI_PROVIDER_MODE=mock` for public demo)
2. **PostgreSQL 17 with `pgvector` extension (`vector` 0.8+)** — private VPC/network access only.
3. **Redis 7.x** — private network access for BullMQ job transport.
4. **Private persistent volume / object storage** (`STORAGE_LOCAL_DIR` on private volume, never inside `apps/web/public`).
5. **HTTPS termination** + `COOKIE_SECURE=true` + `APP_ORIGIN=https://<your-domain>` + `API_INTERNAL_URL=https://<internal-api>`.

Deployment sequence (zero-data-loss):
1. Verify backups are current before rollout.
2. Run schema migrations (`npm run db:migrate`). Never run `prisma db push` or `db:reset` in production (`seed.ts` blocks `NODE_ENV=production`).
3. Start updated `worker` + `api` + `web`.
4. Verify `GET /api/v1/health/ready` returns `200` (`postgres: ok`, `pgvector: ok`, `redis: ok`) and `node apps/worker/dist/index.js --check-once` exits `0`.

Rollback sequence:
1. Roll back `web`, `api`, and `worker` images/releases to previous verified commit.
2. Keep additive DB migrations intact (avoid destructive `DROP` steps in forward migrations).

## 3. Monitoring & Log Inspection

- **Health checks:**
  - Liveness: `GET /api/v1/health/live` -> `{ status: "ok", requestId }`
  - Readiness: `GET /api/v1/health/ready` -> `200` or `503` (never prints credentials or connection strings)
- **Redacted structured logs:**
  - Set `LOG_HTTP_REQUESTS=true` to emit JSON lines (`requestId`, `method`, `path` without query params, `statusCode`, `durationMs`, `errorCode`, `workspaceId`, `actorId`).
  - All logs pass `redactSensitiveText` so `Bearer` tokens, `AQ.`/`sk-`/`AIza` keys, passwords, and DB URIs are replaced with `[REDACTED]`.
- **QA & AI Metrics:**
  - `ADMIN` inspects `/metrics` or `GET /api/v1/metrics/ai?mode=all|mock|live&modelId=...&from=...&to=...`.
  - Unknown token/cost entries render explicitly as `unknown` (never masked as `$0`); mock runs never add to live cost totals.

## 4. Incident Playbooks

### A. Database / pgvector Unavailable (`503 SERVICE_UNAVAILABLE` on `/health/ready`)
1. Inspect `api` & `worker` logs for redacted `errorCode` (`pgvector` extension enabled? `CREATE EXTENSION IF NOT EXISTS vector`).
2. Restore Postgres connectivity and re-check `GET /api/v1/health/ready` (`200`).

### B. Redis Unavailable or Outbox Backlog
1. `POST /api/v1/documents` and `POST /api/v1/tickets/:id/generations` still persist `Outbox` rows in PostgreSQL safely when Redis drops (`dispatchedAt = null`) — or generation dispatcher logs retry attempts.
2. Restore Redis health (`redis-cli ping` -> `PONG`).
3. `OutboxDispatcher` automatically flushes pending `Outbox` rows on its 2-second polling loop cleanly with idempotent BullMQ `jobId`s.

### C. AI Provider Errors (`429 PROVIDER_RATE_LIMITED`, `PROVIDER_TIMEOUT`, `401`, `BUDGET_EXCEEDED`)
1. Check `GenerationRun.errorCode` via ticket UI status alert or `requestId` in logs.
2. `429` / `5xx` / timeout automatically stop at 3 attempts max; `401` and `INVALID_MODEL_OUTPUT` do **not** retry.
3. Operators remain unblocked and can immediately author, approve, and send a **Manual Draft** in the ticket workspace.
4. Confirm `.env` / secret manager `GEMINI_API_KEY` or `OPENAI_API_KEY` without ever printing key values in logs.

