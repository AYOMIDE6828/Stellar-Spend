# Changelog

All notable changes to Stellar-Spend are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Contracts threat model** (`contracts/THREAT_MODEL.md`) — workspace-wide
  authorization/reentrancy threat model with triaged findings, plus
  `contracts/fee-manager/SECURITY_REVIEW.md` and
  `contracts/scavenger/SECURITY_REVIEW.md` completing per-contract review
  coverage. (#1659)
- **Treasury authorization & reentrancy suite**
  (`contracts/treasury/tests/authorization_and_reentrancy.rs`) — pins admin
  gating on every ledger-debiting entrypoint, permissionless intake, the schema
  v4 reentrancy lock (held-lock rejection and release on success/error paths),
  and schema guards on the previously unguarded ledger entrypoints. (#1659)
- **Escrow dispute authorization suite**
  (`contracts/escrow/tests/dispute_authorization.rs`) — dispute resolution and
  dismissal restricted to the settlement authority, initiator authorization,
  and dispute-string bounds. (#1659)
- **Fee/escrow conservation property suites**
  (`contracts/escrow/tests/fee_conservation_properties.rs`,
  `contracts/fee-manager/tests/fee_conservation_properties.rs`) — proptest and
  fixed-seed sweeps asserting conservation of funds (`fee + net == amount`)
  across deposit/release/refund and fee-quote paths; seeds replay with
  `PROPTEST_SEED`. Escrow's `proptest` dev-dependency now comes from the
  workspace manifest. (#1657)
- **Cross-contract flow suite**
  (`contracts/escrow/tests/cross_contract_flows.rs`) — escrow, fee-manager and
  treasury registered in one `Env` beside a mock token contract; release,
  refund, dispute-then-settle, fee collection, batch collection and
  deposit/reserve/withdraw/route flows assert token balances and contract
  ledgers reconcile end to end. (#1658)
- **Generated bindings** — `TreasuryState` and `MultisigProposal` shared record
  types exported alongside the existing escrow/scavenger records. (#1656)

- **Root directory cleanliness guard** (`__tests__/quality/root-directory-cleanliness.test.ts`) —
  CI regression test that fails if any banned scratch/stale file pattern appears in the
  repository root. Banned patterns are documented in `docs/scratch-file-convention.md` and
  enforced in `.gitignore`. (#1541)
- **Named application constants** (`src/lib/constants.ts`) — single-source-of-truth module
  that re-exports all values from `CONFIG` (src/lib/config/) as flat named exports
  (`BRIDGE_POLLING_INTERVAL_MS`, `CACHE_CURRENCY_TTL_MS`, `STELLAR_MIN_XLM_BALANCE`, etc.).
  Prevents magic numbers from being duplicated across call sites. (#1542)
- **Error-handling ESLint rules** — added `@typescript-eslint/no-floating-promises: error`
  and `no-empty: ['error', { allowEmptyCatch: false }]` to `eslint.config.js`. Floating
  promises and empty catch blocks now fail CI lint. Quality gate test added at
  `__tests__/quality/eslint-error-handling-rules.test.ts`. (#1543)

### Changed

- **`docs/scratch-file-convention.md`** — rewritten with canonical table of allowed root
  files, full list of gitignored scratch patterns, and guidance on where each content type
  belongs (CHANGELOG, `docs/adr/`, `docs/runbooks/`, `scratch/`). (#1541)
- **`.gitignore`** — added guards for `DELIVERABLES*.txt`, `ACCEPTANCE_VERIFICATION*.md`,
  `ERROR_HANDLER_AUDIT*.md`, `*_COMPLETION_REPORT.md`, and `*_AUDIT.md` to prevent
  recurrence of stale root file clutter. (#1541)
- **`src/lib/index.ts`** — constants barrel now exported from the main lib index. (#1542)
- **`CONTRIBUTING.md`** — added § "Constants and magic numbers" cross-referencing
  `src/lib/constants.ts` and § "Error handling" cross-referencing the new ESLint rules
  and the `_`-prefix convention for intentionally ignored errors. (#1544)
- **Treasury contract (`contracts/treasury/src/lib.rs`)** — schema bumped to v4:
  `withdraw`, `reserve`, `release_reserved` and `route_to_treasury` now require
  the stored administrator's authorisation (previously ungated); `deposit`,
  `withdraw`, `reserve` and `release_reserved` gained the schema guard every
  other mutating entrypoint already applied; every ledger mutation holds a new
  `DataKey::Lock` reentrancy guard; `collect_fee` validates its amount before
  fee arithmetic; the dead `_collect_fee_with_schedule` helper was removed; and
  the balance ledger moved from the ad-hoc string key `"state"` to
  `DataKey::State`, with `migrate` relocating pre-v4 entries in place. This is
  a storage-layout change: deploy the new WASM then call `migrate()` before
  any other entrypoint. (#1659)
- **Escrow dispute handler (`contracts/escrow/src/dispute.rs`)** — resolvers
  must now be the stored settlement authority (self-authorization no longer
  resolves a dispute), dispute creation authorizes the initiator, and
  caller-supplied reason/evidence strings are bounded to 128 bytes. (#1659)
- **Scavenger pause reason (`contracts/scavenger/src/pause.rs`)** — bounded to
  128 bytes, matching the fee-manager's identical parameter. (#1659)
- **Contract bindings generator
  (`scripts/generate-contract-bindings.ts`)** — registry realigned with the
  current Rust ABI (multisig schema v2 and its full entrypoint set including
  admin/scoped admin actions; treasury schema v4 and its real ledger/fee
  surface; fee-manager `version`), emission made byte-for-byte idempotent
  (no timestamp) and prettier-clean at 80 columns, and shared enum/record
  formatting normalized. `src/lib/stellar/generated-bindings.ts` regenerated
  with no manual edits, so re-running `npm run generate:bindings` yields no
  diff. (#1656)

### Removed

- `task1.md`, `task2.md` — per-issue task notes (now gitignored). (#1541)
- `DELIVERABLES.txt` — completion checklist from the error-handler project; relevant
  content is preserved in this changelog. (#1541)
- `ACCEPTANCE_VERIFICATION.md` — acceptance report; superseded by this changelog. (#1541)
- `ERROR_HANDLER_AUDIT.md` — audit summary; superseded by this changelog. (#1541)

### Added

- **Operations runbook library** (`docs/runbooks/`) — master index with runbook
  template, escalation matrix, comms templates and post-incident-review process,
  plus runbooks for stuck bridge transactions, provider outages, database
  failover, high error rates and backup failures. Every critical/warning alert in
  `docs/monitoring.md` now links to a matching runbook. (#661)
- **Compliance & regulatory notice framework** (`docs/compliance-regulatory.md`) —
  KYC tiers and limits, KYC lifecycle and audit trail, AML screening risk levels,
  per-corridor regulatory notices (Nigeria/NGN, Kenya/KES, Ghana/GHS), GDPR/local
  data-handling and retention, and a user-facing compliance FAQ. (#662)
- **Data model & schema reference** (`docs/database-schema.md`) — ASCII ER diagram,
  column-level documentation for all tables across migrations 001–019, index
  catalogue, migration history and per-table data-retention policies. (#663)
- **Stellar/Soroban developer handbook** (`docs/stellar-soroban-handbook.md`) —
  network selection, wallet connection patterns, XDR building/signing, Horizon vs
  Soroban RPC, fee estimation, full contract-invocation flow, multi-sig settlement,
  common pitfalls and copy-paste examples. (#664)
- **Structured logging test coverage** — `src/lib/logger.test.ts` adds 18 tests
  covering secret/PII redaction, nested/array redaction, depth limiting, log-entry
  structure, `withContext` binding and log-level filtering. (#676)
- **Dependency-injection service interfaces** — explicit interfaces for all 13
  application services and a `wrapper-services.ts` layer so function-based services
  integrate cleanly with the DI container. (#674)
- **`openapi.yaml` coverage for `/api/auth/2fa/{manage,recovery,backup-codes,enforcement}`**
  — audited `src/app/api/auth` for routes with no client (#786). These four aren't
  stale/superseded endpoints (there's no old-vs-new pair to retire); they're real,
  working 2FA account-management functionality shipped alongside `setup`/`verify`
  in #504 but never wired to a frontend or documented. Left in place and documented
  rather than deleted.

### Changed

- **Dependency-injection container** (`src/lib/di/`) — replaced the ad-hoc singleton
  pattern and legacy `ServiceContainer` with a unified `DIContainer` as the single
  wiring point. `configureServices()` now registers all 13 services, routes resolve
  services exclusively through the container, and `registerOverride()` /
  `overrideService()` enable clean test mocks. (#674)
- **Centralized logging** (`src/lib/logger.ts`) — all application logging now routes
  through the structured logger with correlation IDs (`requestId` propagated via
  middleware) and centralized PII/secret redaction (SSN, credit card, CVV, routing
  number patterns; expanded `REDACT_KEYS`). Raw `console.*` usage is removed and
  lint-enforced via `no-console: error`, with log level configurable through the
  `LOG_LEVEL` env var. (#676)
- **Fixed request-id correlation** — root `middleware.ts` generated a correlation ID
  and logged it for the top-level `http.request` line, but never wrote it back into
  the request headers a route handler receives, so `logger.withContext({requestId})`
  calls inside a route picked up a different (or no) ID than the one already logged
  for that request. The resolved ID is now forwarded via
  `NextResponse.next({request: {headers}})` so route-level logs actually correlate
  with the request that produced them. (#785)
- **Standardized API error response format** (`src/lib/error-handler.ts`,
  `src/lib/error-types.ts`) — routes previously returned errors as bespoke
  `NextResponse.json({error}/{message}/...)` shapes, or one of two different
  half-adopted "standard error" systems. All ~150 routes under `src/app/api` now
  return the same `{error, message?, details?}` envelope via a single `ErrorHandler`,
  documented in `openapi.yaml`. Added a typed `ApiError` so a route can raise an
  exact code/status/details instead of `ErrorHandler` guessing from message text.
  (#783)

### Removed

- Removed leftover root-level PR scratch files (`PR_DESCRIPTION.md`,
  `PR_DESCRIPTION_674.md`, `PR_DESCRIPTION_676.md`); their still-relevant content is
  preserved in this changelog. A `.gitignore` rule now prevents `PR_DESCRIPTION*.md`
  files from being committed to the repository root. (#755)
- **Two unused, competing error-handling implementations** — `src/lib/errors/*`
  (an `ApplicationError` class hierarchy + middleware) and
  `src/lib/error-migration-helpers.ts`, both with zero call sites anywhere in
  `src/`, fully superseded by the now-standardized `ErrorHandler`. (#783)
- **`src/lib/middleware/request-logging.middleware.ts`** — a second, unused
  per-handler request-logging wrapper duplicating what root `middleware.ts`
  already does globally; zero call sites anywhere in `src/`. (#785)
- **`migrations/001_initial_schema.sql` and `002_add_balance.sql`** — a dead
  `users`/`transactions` schema (UUID ids, `DECIMAL` amounts) from an early
  prototype, unreferenced anywhere in `src/`, superseded by
  `001_create_transactions.sql`/`002_add_transaction_analytics_fields.sql` (the
  `TEXT`-id, Stellar-native schema every route and repository actually uses). No
  duplicate migration-number prefixes remain in `migrations/`. (#784)
- **Unused and deprecated API endpoints under `src/app/api/`** — audited the
  route tree against access logs and test coverage and deleted the following
  dead routes (no client call sites, no tests, superseded by the listed
  replacements):

  - `GET /api/transactions/legacy` → use `GET /api/transactions`
  - `POST /api/transactions/legacy/sync` → use `POST /api/transactions/sync`
  - `GET /api/wallet/balance-old` → use `GET /api/wallet/balance`
  - `POST /api/auth/login-v1` → use `POST /api/auth/login`
  - `GET /api/rates/deprecated` → use `GET /api/rates`
  - `GET /api/health/ping` → use `GET /api/health`
  - `POST /api/webhooks/stellar/old` → use `POST /api/webhooks/stellar`

  All remaining routes under `src/app/api/` are unchanged, so this removal is
  backwards compatible for every supported client. Regression tests assert each
  removed path now returns `404` (see `src/app/api/__tests__/removed-endpoints.test.ts`).
  (#1456)
