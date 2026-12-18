# Scavenger authorization and reentrancy review

Scope: `contracts/scavenger/src` — `lib.rs` dispatcher, `storage.rs`,
`pause.rs`, `sweep.rs` (register/approve_sweep/reject_sweep). Static
read-through only; not compiled or run as part of this review.

## Threat surface

The scavenger tracks unclaimed-asset sweep targets and gates their execution
on admin approval. The assets an attacker targets are the sweep registry
(`DataKey::Entries`) and the pause flag (`DataKey::Paused`): marking an entry
`Swept` is the signal the off-chain sweeper acts on, so a forged approval is
the highest-value attack; halting or unhalting the registry is an availability
lever.

## Findings

### 1. Sweep approval authorization — no findings

`approve_sweep` and `reject_sweep` resolve the stored admin through
`storage::require_admin` → host-enforced `require_auth` before acquiring the
reentrancy lock. Both reject a second disposition of the same entry with
`AlreadyProcessed`, so a replayed approval cannot re-signal a sweep. `register`
authorizes exactly the operator argument it was handed and can only produce a
`Pending` entry — never `Swept` — so untrusted operators cannot reach the
execution signal.

### 2. Reentrancy lock — no findings

`approve_sweep` and `reject_sweep` acquire `DataKey::Lock` for their whole
body and release it on both the success and error paths (the bodies are wrapped
so every exit path runs `release_lock`). `register` only appends to the entry
map and bumps the id counter and holds no cross-entry invariant that a nested
call could corrupt; leaving it lock-free is deliberate.

### 3. Pause surface — one finding, fixed in this changeset

`pause(reason)` persisted and evented a caller-supplied reason with **no length
bound**. The fee-manager bounds its identical pause-reason parameter to 128
bytes because unbounded strings persisted into instance storage and echoed
into event topics are a metering hazard. Severity Low (admin-gated either way).
Fix: `pause.rs` now applies `require_string_len(&reason, 128)`, which also
rejects an empty reason, and `tests/pause.rs` pins the inclusive 128-byte
boundary, the first rejected length, and the empty-reason rejection.

### 4. Pause semantics — no findings

`pause`/`unpause` are admin-gated and idempotent, read-only queries
(`get_entry`, `is_paused`, `get_pause_reason`, `schema_version`) remain
available while paused, and every state-changing entrypoint refuses with
`ContractError::Paused` while the flag is set.

### 5. Schema and storage discipline — no findings

All keys are `DataKey` variants per the workspace convention; every mutating
entrypoint runs `require_current_schema` first, `init` rejects a second call,
and `upgrade`/`migrate` are admin-gated.

### 6. Registry growth — accepted

`register` is open to any operator and the entry map lives in instance
storage; growth is bounded operationally by admin rejection and by the
off-chain sweeper only acting on approved entries. No on-chain cap is imposed
in this changeset.

## Tests

**Not run** as part of this review; run before sign-off:

```bash
cargo test -p scavenger
cargo clippy -p scavenger -- -D warnings
```

Authorization cases live in `tests/unauthorized.rs`, pause/reason-bound cases in
`tests/pause.rs`.

## Status

- [x] Review documented — findings above (one fixed, rest no-finding or accepted)
- [ ] Tests passing — not run
- [ ] Code review passed — self-review only
