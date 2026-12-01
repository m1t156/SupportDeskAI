# ADR-001: Runtime, Package Versions, Containers, and Monorepo Structure

- **Status:** Accepted
- **Date:** 2026-12-01
- **Milestone:** M0 Setup & Contracts

## Context

SupportDesk AI is a modular monolith portfolio MVP proving Full-stack/Backend, QA Automation, and AI Application competencies. Per `SUPPORTDESK_AI_MVP_BLUEPRINT.md` §2.4 and §6, we must:
1. Keep the default TypeScript / Next.js / Express / PostgreSQL (with pgvector) / Prisma / BullMQ + Redis stack without adding microservices or multi-agent frameworks.
2. Check official compatibility and pin exact runtime, package manager, package, and container versions against the local environment (`Node v20.19.4`, `npm 11.4.2`).
3. Verify how Prisma supports `pgvector` before writing M1–M4 persistence and retrieval layers.

## Decisions

### 1. Monorepo Structure (npm workspaces)
We organize the repository using native `npm` workspaces (`apps/*`, `packages/*`) inside a single modular monolith:
- `apps/web`: Next.js UI application (M0 status shell only; business UI begins in M1).
- `apps/api`: Express API server (M0 exposes `/api/v1/health/live` and `/api/v1/health/ready`).
- `apps/worker`: BullMQ background worker process (M0 verifies DB/Redis readiness & shutdown).
- `packages/contracts`: Shared Zod schemas, enums, error codes, and API response envelopes.
- `packages/domain`: Pure domain utilities (AppError, code-point string helpers, integer money helpers, clock interface).
- `packages/ai`: LLM & embedding provider adapter boundary and deterministic mock contract types (no real provider calls in M0).
- `prisma/`: Central `schema.prisma` and SQL migrations; `prisma.config.ts` at repository root.
- `infra/`: `docker-compose.yml` for local PostgreSQL (`pgvector`) and Redis.
- `docs/adr/`, `docs/openapi/`, `docs/qa/`, `tests/`, `evals/`.

### 2. Pinned Runtime, Packages, and Containers
Checked against npm registry and official docs on 2026-12-01 for compatibility with **Node.js `20.19.4`**:
- **Node.js**: `20.19.4` (`.nvmrc`), `engines.node`: `>=20.19.0 <21 || >=22.12.0`
- **Package manager**: `npm@11.4.2` with committed `package-lock.json`
- **TypeScript**: `6.0.3` (chosen instead of `7.0.2` because `typescript-eslint@8.74.0` requires `>=4.8.4 <6.1.0` and TS 7.0 lacks the JS programmatic compiler API required by type-aware linting)
- **Web**: `next@16.4.6`, `react@19.3.1`, `react-dom@19.3.1`, `eslint-config-next@16.4.6`
- **API**: `express@5.3.0`, `zod@4.6.7`, `tsx@4.23.15`
- **Database / ORM**: `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg@8.23.1` (pinned to Prisma 7 instead of `8.0.0-rc.36` which is RC and requires Node `^22.18.0`)
- **Queue**: `bullmq@6.7.10`, `ioredis@6.1.0`
- **Testing & Linting**: `vitest@4.1.12` (chosen instead of `5.1.2` which requires Node `^22.12.0`), `supertest@7.3.2`, `@playwright/test@1.65.1`, `eslint@10.16.0`, `typescript-eslint@8.74.0`
- **Containers**: `pgvector/pgvector:0.8.7-pg17` (PostgreSQL 17 + pgvector 0.8.7) and `redis:7.4-alpine`

### 3. Prisma 7 Configuration & pgvector Strategy
- Prisma 7 moves datasource URL configuration out of `schema.prisma` into `prisma.config.ts` and requires a driver adapter (`@prisma/adapter-pg`) when instantiating `PrismaClient`.
- Prisma 7 represents `pgvector` columns as `Unsupported("vector")` in `schema.prisma`.
- Custom SQL migrations enable `CREATE EXTENSION IF NOT EXISTS vector;` and define the `vector` column on `Chunk` without hardcoding a fixed embedding dimension at M0 (dimension will be locked in ADR-003 at M3/M4 per Blueprint §2.4).
- Vector similarity queries (`<=>`) will be strictly isolated inside a dedicated retrieval repository in M4 using parameterized `$queryRaw` / `$executeRaw`, never string concatenation.

## Consequences
- Positive: Deterministic builds (`npm ci`), single database for relational transactions and vector retrieval, full Node 20.19 LTS compatibility across all tools.
- Trade-off: `Chunk.embedding` requires parameterized raw SQL for writes and vector similarity queries rather than Prisma's generated query builder.

