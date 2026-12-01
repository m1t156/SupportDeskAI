# ADR-002: Session/CSRF, Workspace Isolation, and Core Desk Invariants

- **Status:** Accepted
- **Date:** 2026-12-01
- **Milestone:** M1 Core Desk

## 1. Non-Negotiable Invariants

### A. Workspace & Authorization Invariants
1. Active `workspaceId` and `role` are resolved **only** on the server from `Session.activeWorkspaceId` joined with `Membership(userId, activeWorkspaceId)`. Client-supplied `workspaceId` in body, query, or headers is ignored/rejected.
2. Every repository read/write method requires `workspaceId` as an explicit first argument and predicates every query on `workspaceId`.
3. Cross-workspace resource lookups (ticket, order, customer) always return `404 NOT_FOUND` with no resource metadata leaked.
4. Same-workspace insufficient role (e.g. `AGENT` calling `POST /tickets/:id/close` or reassigning `assigneeId` to another user) returns `403 FORBIDDEN`.
5. Unauthenticated, expired (idle > 30m or absolute > 8h), or revoked sessions return `401 UNAUTHORIZED`.

### B. Customer, Order, and Rule Invariants
1. `Ticket.customerId` is immutable after creation.
2. `PATCH /tickets/:id/order` checks: ticket not `CLOSED` (`409 TICKET_CLOSED`), `expectedVersion` matches (`409 VERSION_CONFLICT`), order exists in `ticket.workspaceId` (`404 NOT_FOUND`), and `order.customerId === ticket.customerId` (`422 ORDER_CUSTOMER_MISMATCH`).
3. Database enforces composite FKs `(workspaceId, customerId)` on `Order` and `Ticket`, plus `(workspaceId, orderId)` on `Ticket`.
4. `Ticket.firstIssueReportedAt` is captured from the initial `INBOUND` message's `receivedAt` (cannot be in the future relative to server clock) and is never reset by subsequent replies, claims, assignments, or order links.
5. Order quantities are positive integers (`CHECK (quantity > 0)`), prices are non-negative integer minor units, and eligibility (`WITHIN_WINDOW | OUTSIDE_WINDOW | NEEDS_FACTS` for 48h inclusive missing/damaged and 7×24h inclusive change-of-mind) is computed purely in deterministic domain code (no LLM in M1).

### C. State Transition & Optimistic Locking Invariants
1. Allowed transitions (Blueprint §3.2):
   - `OPEN -> IN_PROGRESS`: `claim` (when `assigneeId IS NULL`) or `ADMIN` assignment (`PATCH /tickets/:id`).
   - `IN_PROGRESS -> WAITING_CUSTOMER` / `WAITING_CUSTOMER -> WAITING_CUSTOMER`: simulated outbound send (M2).
   - `IN_PROGRESS -> RESOLVED`: non-empty `reason`, at least one `OUTBOUND` message, and latest non-note message is `OUTBOUND`.
   - `WAITING_CUSTOMER -> RESOLVED`: non-empty `reason`.
   - `WAITING_CUSTOMER | RESOLVED -> IN_PROGRESS`: adding an `INBOUND` message inside the same DB transaction.
   - `OPEN | IN_PROGRESS` + `INBOUND` or `INTERNAL_NOTE`: keeps current status.
   - `RESOLVED -> CLOSED`: `ADMIN` only + non-empty `reason`.
   - `CLOSED`: strictly read-only (`409 TICKET_CLOSED`).
2. Every ticket mutation updates `version = version + 1` via conditional `updateMany({ where: { id, workspaceId, version: expectedVersion } })` inside a transaction; `count === 0` aborts with `409 VERSION_CONFLICT` after checking existence/closed state.
3. Every ticket mutation writes an `AuditEvent` with `actorId`, `action`, `entityType`, `entityId`, `requestId`, and safe metadata.

## 2. Session, Password Hashing, and CSRF Decisions
- **Password hashing:** Node.js `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte derived key) verified with `crypto.timingSafeEqual`. Non-existent emails perform a dummy `scrypt` check before returning generic `401 UNAUTHORIZED`.
- **Session cookie (`sd_session`):** Opaque 32-byte random token; DB stores only `SHA-256(token)`. `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production. Idle expiry (30m) slides on authenticated activity but is hard-capped at `absoluteExpiresAt` (8h).
- **CSRF & Origin:**
  - `GET /api/v1/auth/csrf` issues a pre-auth HMAC-signed `sd_csrf` `HttpOnly` cookie and returns `{ csrfToken }`; when authenticated, returns the session's rotated `csrfToken`.
  - Login rotates the session's `csrfToken`.
  - All mutations verify `Origin` (if present) against `APP_ORIGIN` allowlist and verify `X-CSRF-Token` matches the cookie/session token using `timingSafeEqual`; failures return `403 FORBIDDEN`.
- **Same-origin browser calls:** `apps/web` proxies `/api/*` to `apps/api` via Next.js rewrites so browser requests stay same-origin (`http://localhost:3000`).

