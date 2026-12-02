# Video Demo Outline (3–5 Minutes) — SupportDesk AI Portfolio Walkthrough

Target duration: **4 minutes 15 seconds** (strictly using verified system behavior and real test evidence).

## 0:00 – 0:35 | Problem, Stack & Safety Guardrails
- **Talking points:** Customer support agents waste time checking refund/missing-item deadlines across policies and risk sending unapproved or hallucinated promises. SupportDesk AI is a modular monolith (`Next.js` + `Express` + `BullMQ Worker` + `PostgreSQL pgvector` + `Redis`).
- **Key safety highlight:** Public demo runs in deterministic `mock` mode; live LLM calls are isolated behind strict JSON output contracts, atomic daily token budgets, zero SQL/network tools, and mandatory human approval before DB-only simulated send.

## 0:35 – 2:00 | Happy Path Walkthrough (`E2E01` & `E2E06`)
- Login as `AGENT_A` (`WS-A`) using seeded demo credentials.
- Create ticket (`T-...`), claim ticket (`OPEN -> IN_PROGRESS`, `v2`), and link order `O-A-01`.
- Show deterministic **Rule Engine** computing exact 48h `WITHIN_WINDOW` without an LLM.
- Trigger **Generate AI Draft (Mock)** -> non-blocking `202 QUEUED` -> worker completes -> open Citation Modal -> verify verbatim quote + source chunk + version -> press `Escape` to show keyboard focus return.
- Edit draft wording (showing revision bump / approval reset invariant `E2E07`), click **Approve** (SHA-256 hash), click **Gửi mô phỏng** (`WAITING_CUSTOMER` + single `OUTBOUND` record).

## 2:00 – 3:15 | Authorization, Stale Policy & XSS Faults (`E2E03`, `E2E04`, `E2E08`, `E2E11`)
- Switch to `AGENT_B` (`WS-B`), open `WS-A` ticket URL -> show `404 NOT_FOUND` + zero data leak (`E2E04`).
- Open `/metrics` as `AGENT_A` -> show `403 FORBIDDEN` (`ADMIN`-only `TC-057`); switch to `ADMIN_A` -> show `/metrics` separating **Mock** vs **Live** spend & `unknown` cost transparency.
- Show `KB Publish v2` invalidating an un-sent `v1` approved draft (`409 STALE_CONTEXT`, `E2E08`) and show inert rendering of `<script>` / `onerror` XSS inbound payloads (`TC-060`).

## 3:15 – 4:00 | Provider Failure -> Manual Fallback & Redacted Logs (`E2E09`)
- Simulate transient inbox error -> recover via `"Tải lại dữ liệu"` (`TC-058`), then show AI `FAILED (PROVIDER_TIMEOUT)` state while agent seamlessly authors and sends a **Manual Draft** fallback.
- Briefly show redacted API logs (`requestId`, `errorCode`, `[REDACTED]` credentials).

## 4:00 – 4:35 | Engineering Discipline: Real Bug -> Regression Test -> Fix -> Green CI
- Walk through one real defect discovered during testing (e.g., `DEF-M3-004` relative `STORAGE_LOCAL_DIR` cwd mismatch OR `DEF-M4-004` Vietnamese `"có2"`/`"thiếu1"` rule-parser gap exposed by `holdout` + fresh-clone CI catch on commit `72c7fd6`), showing failing test -> fix -> passing CI pipeline (Unit + Real DB/Redis Integration + 12 Playwright E2E journeys).

