# Stellar-Spend contracts — threat model (issue #1659)

Scope: every crate under `contracts/` — `escrow`, `fee-manager`,
`treasury`, `multisig-authority`, `scavenger`, and `stellar-spend-shared`.
Findings below are the output of an internal, static authorization and
reentrancy review; the companion per-contract write-ups live in each crate's
`SECURITY_REVIEW.md`. Each finding is triaged by severity with the fix that
landed for it in this changeset.

## Assets

1. **Escrowed deposit records** (`escrow::DataKey::Deposits`) — the on-chain
   record the off-chain settlement layer pays against. Whoever can flip a
   record to `Resolved`/`Cancelled` controls whether a depositor or the bridge
   is paid.
2. **Treasury ledger** (`treasury::DataKey::State`, `TotalCollected`) and the
   treasury routing address (`DataKey::Treasury`) — the accounts fees are
   credited to and payouts are routed from.
3. **Fee parameters** — `fee-manager::DataKey::DefaultRate` and
   `treasury::DataKey::FeeSchedule`. Their integrity is the difference between
   a quoted fee and a charged fee.
4. **Governance state** — `multisig-authority` signers, thresholds, and the
   high-value limit; the scavenger sweep registry and its pause flag.
5. **Contract WASM** — every `upgrade(new_wasm_hash)` entrypoint.

## Actors

| Actor | Capability | Trust |
|---|---|---|
| Depositor | calls `escrow::deposit`, later `refund` after the timeout | untrusted |
| Settlement authority (escrow admin) | `release`, `set_timeout`, `upgrade`, `migrate`, dispute resolution | trusted key |
| Treasury admin | fee tiers, withdrawal limit, treasury routing, ledger debits, `upgrade`, `migrate` | trusted key |
| Fee-manager admin | default rate, circuit breaker, `upgrade`, `migrate` | trusted key |
| Multisig signers / admin | proposals, signer-set and threshold changes | quorum-trusted |
| Scavenger operators | `register` sweep entries only | untrusted |
| Any external caller / contract | anything not explicitly admin-gated | hostile, including re-entrancy |

Threat agents: a compromised or malicious admin key, a compromised non-admin
key (including a dispute party), a hostile contract calling these entrypoints
re-entrantly, and a mis-sequenced operator during `upgrade`/`migrate`.

## Trust boundaries and the checks that guard them

* **Authorization** — every admin-gated entrypoint resolves the stored
  administrator through `stellar_spend_shared::auth::require_admin` (host-
  enforced `require_auth`), so callers cannot substitute their own address.
  Contract entrypoints that take an identity argument (`deposit`'s depositor,
  `register`'s operator, multisig's proposer/signer/admin) authorize that exact
  address rather than "the caller".
* **Reentrancy** — Soroban does not give a callee mid-transaction callbacks on
  the same storage footprint, but a contract can be re-entered from another
  contract in the same invocation tree, so every ledger- or state-mutating
  entrypoint holds a boolean lock in instance storage and returns
  `ContractError::Reentrant` on a nested call rather than exposing half-written
  state.
* **Schema discipline** — every mutating entrypoint checks the stored schema
  version first, so a post-`upgrade` deployment that skipped `migrate` fails
  with `MigrationRequired` instead of decoding old bytes into new types.
* **Unchecked arithmetic** — balance math goes through `BalanceManager`
  checked add/sub; fee math through `validation::basis_points_of`; id and
  ledger counters through `checked_add`/`checked_sub`.

## Findings (triaged)

| # | Where | Finding | Severity | Disposition |
|---|---|---|---|---|
| F-1 | `treasury` `withdraw` | No authorization check at all: any caller could debit the ledger | Critical | Fixed — admin-gated, schema-guarded, lock-wrapped |
| F-2 | `treasury` `reserve` / `release_reserved` | Ungated; an attacker could reserve the entire available balance and deny withdrawals (DoS) | High | Fixed — admin-gated and lock-wrapped |
| F-3 | `treasury` `route_to_treasury` | Doc comment claimed admin-only; the check was absent | High | Fixed — admin-gated and lock-wrapped |
| F-4 | `treasury` `deposit` / `withdraw` / `reserve` / `release_reserved` | Missing schema guard, unlike every other mutating entrypoint | Medium | Fixed — guarded |
| F-5 | `treasury` ledger storage key | Ledger stored under the ad-hoc string key `"state"` while `DataKey::State` existed unused, violating the workspace key convention and confusing indexers | Medium | Fixed — relocated to `DataKey::State` via schema v4 migration |
| F-6 | `treasury` ledger mutations | No reentrancy lock on any treasury entrypoint | Medium | Fixed — `DataKey::Lock` guard added in schema v4 |
| F-7 | `treasury` `collect_fee` | `require_positive_amount` ran *after* fee arithmetic; input validation should precede effects | Low | Fixed — validation first |
| F-8 | `treasury` `_collect_fee_with_schedule` | Dead code referencing locals that no longer exist; drift risk | Low | Removed |
| F-9 | `escrow` `DisputeHandler::authorize_resolver` | Only `resolver.require_auth()`, so any address — including a dispute party — could resolve a dispute in its own favour | Critical | Fixed — resolver must be the stored settlement authority |
| F-10 | `escrow` `DisputeHandler::create_dispute` | No initiator authorization and no bound on caller-supplied `reason`/`evidence` persisted into storage and events | Medium | Fixed — `initiator.require_auth()` plus a 128-byte bound |
| F-11 | `scavenger` `pause` | Pause reason persisted and evented with no length bound (metering hazard); fee-manager bounds its equivalent at 128 bytes | Low | Fixed — same 128-byte bound |
| F-12 | `fee-manager`, `scavenger` | No per-contract security review on file, unlike escrow/treasury/multisig | Low | Fixed — reviews written |
| F-13 | `multisig-authority` `upgrade`/`migrate`, admin-scoped setters | Admin-key actions rather than threshold-gated ones; single compromised admin key can swap the WASM or loosen limits | Accepted for now | Documented in `multisig-authority/SECURITY_REVIEW.md`; threshold-gating upgrades is a separate, ABI-visible change and is intentionally not smuggled into this fixeset |
| F-14 | `escrow`/`treasury` contracts | Contracts record state; token movement itself is off-chain by design (see escrow's scope-limitation notes), so on-chain conservation is enforced at the record layer | Accepted | Cross-contract tests in `escrow/tests/cross_contract_flows.rs` reconcile the token legs a settlement layer must perform against these records |

## Residual risks (accepted)

* An admin key compromise remains a single point of failure for every contract
  except multisig-gated flows; compensating controls are the multisig authority
  itself and the incident pause switches.
* `scavenger::register` is open to any operator and grows the instance-storage
  entry map; bounded by admin approval/rejection being required before any
  sweep is marked executed.

## Verification

Static review only — contracts were not compiled or run as part of writing this
document. Run before sign-off:

```bash
cd contracts
cargo test --workspace
cargo clippy --workspace -- -D warnings
```
