# Fee-manager authorization and reentrancy review

Scope: `contracts/fee-manager/src` — `lib.rs` dispatcher, `admin.rs`
(init/pause/unpause/set_default_rate/upgrade/migrate), `calc.rs`
(calculate_fee/calculate_default_fee). Static read-through only; not compiled
or run as part of this review.

## Threat surface

The fee-manager owns two things an attacker cares about: the default fee rate
(`DataKey::DefaultRate`) that every fee-bearing operation quotes, and the pause
flag (`DataKey::Paused`) that can halt fee collection during an incident. It
moves no funds itself; its risk is integrity of quoted fees and availability of
fee quotes.

## Findings

### 1. Admin authorization — no findings

`init` rejects a second call (`AlreadyInitialized`) before any state is
written, so a front-run cannot reassign the admin. `pause`, `unpause`,
`set_default_rate`, `upgrade`, and `migrate` all resolve the stored admin
through `require_current_schema_and_admin` → `admin.require_auth()` (host-
enforced), and `migrate`/`upgrade` go through `require_admin`, which delegates
to `stellar_spend_shared::auth::require_admin`. No entrypoint accepts a
caller-supplied admin address that could shadow the stored one.

### 2. Fee arithmetic integrity — no findings

`calculate_fee` and `calculate_default_fee` validate the schema, the pause
flag, the amount (`require_positive_amount`) and the rate
(`require_basis_points` against `MAX_BASIS_POINTS`, with the configurable
default additionally capped at `MAX_DEFAULT_FEE_BP` at both `init` and
`set_default_rate`) before delegating to the shared `basis_points_of`, which
uses checked multiply/divide. Negative amounts are rejected rather than cast
through `u128` (the historical bug documented in `lib.rs`). Truncation is
toward zero, so a fee can never exceed the amount; conservation of funds is
pinned property-wise in `tests/fee_conservation_properties.rs` (issue #1657).

### 3. Reentrancy — accepted as-is

The contract holds no ledger and performs no external calls; every entrypoint
is validate-then-write-then-emit with a single storage footprint per call. A
boolean reentrancy lock would add a schema-bumping storage change for no
defensible threat, so it is deliberately absent. Note the pause flag itself is
the availability guard: `pause` stores the caller-supplied reason, which is
bounded to 128 bytes by `require_string_len` before it is persisted or
published into an event topic.

### 4. Storage-key and schema discipline — no findings

All keys (`Admin`, `Paused`, `DefaultRate`, `Schema`) are `DataKey` enum
variants matching the workspace convention; every mutating entrypoint guards on
the stored schema version, and `migrate` backfills `DefaultRate` for v1
deployments rather than leaving `default_rate` to fail forever.

## Tests

**Not run** as part of this review; run before sign-off:

```bash
cargo test -p fee-manager
cargo clippy -p fee-manager -- -D warnings
```

Authorization cases live in `tests/unauthorized.rs` and `tests/admin_fee_cap.rs`;
property-based conservation cases in `tests/fee_conservation_properties.rs`.

## Status

- [x] Review documented — findings above (all no-finding or accepted)
- [ ] Tests passing — not run
- [ ] Code review passed — self-review only
