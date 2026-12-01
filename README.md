# SupportDesk AI

Portfolio MVP proving Full-stack/Backend, QA Automation, and AI Application engineering (TypeScript, Next.js, Express, PostgreSQL + pgvector, Prisma, BullMQ + Redis).

## Specification & QA Docs

See [supportdesk-ai-plan/README.md](supportdesk-ai-plan/README.md) for the MVP blueprint, test plan, manual test cases, evaluation dataset, and implementation status.

## Local Setup (M0)

1. Use Node `20.19.4` (`.nvmrc`) and `npm@11.4.2`.
2. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
3. Install dependencies from lockfile:
   ```bash
   npm ci
   ```
4. Start PostgreSQL (`pgvector`) and Redis:
   ```bash
   docker compose -f infra/docker-compose.yml up -d
   ```
5. Generate Prisma client and apply migrations:
   ```bash
   npm run db:generate
   npm run db:migrate
   ```
6. Run verification checks:
   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run test:integration
   npm run build
   ```

