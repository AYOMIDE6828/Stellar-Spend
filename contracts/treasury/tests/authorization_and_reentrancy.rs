//! Authorization and reentrancy hardening tests for the treasury (issue #1659).
//!
//! Two behaviours are pinned here:
//!
//! * **Authorization** — every entrypoint that debits or re-shapes the balance
//!   ledger (`withdraw`, `reserve`, `release_reserved`, `route_to_treasury`)
//!   must refuse to run without the stored administrator's authorisation, and
//!   must leave the ledger untouched when it refuses. Intake paths
//!   (`deposit`, `collect_fee`, `collect_fee_batch`) stay permissionless, so
//!   the suite asserts they still succeed with no authorisation recorded at all.
//! * **Reentrancy** — the `DataKey::Lock` guard added in schema v4 makes every
//!   ledger-mutating entrypoint fail with `ContractError::Reentrant` when it is
//!   invoked while another invocation is still on the stack, and the lock must
//!   be released again on both the success and the error path.

use stellar_spend_shared::errors::ContractError;
use treasury::test_utils::TreasuryTest;

// ── Authorization: fund-movement entrypoints ─────────────────────────────────

#[test]
fn withdraw_is_rejected_without_the_admins_authorisation() {
    let t = TreasuryTest::setup();
    t.client().deposit(&1_000);
    let before = t.client().get_state();

    t.env.mock_auths(&[]);
    assert!(t.client().try_withdraw(&400).is_err());

    assert_eq!(t.client().get_state(), before);
}

#[test]
fn reserve_is_rejected_without_the_admins_authorisation() {
    let t = TreasuryTest::setup();
    t.client().deposit(&1_000);
    let before = t.client().get_state();

    t.env.mock_auths(&[]);
    assert!(t.client().try_reserve(&300).is_err());

    assert_eq!(t.client().get_state(), before);
}

#[test]
fn release_reserved_is_rejected_without_the_admins_authorisation() {
    let t = TreasuryTest::setup();
    t.client().deposit(&1_000);
    t.client().reserve(&300);
    let before = t.client().get_state();

    t.env.mock_auths(&[]);
    assert!(t.client().try_release_reserved(&300).is_err());

    assert_eq!(t.client().get_state(), before);
}

#[test]
fn route_to_treasury_is_rejected_without_the_admins_authorisation() {
    let t = TreasuryTest::setup();
    t.client().deposit(&1_000);
    let before = t.client().get_state();

    t.env.mock_auths(&[]);
    assert!(t.client().try_route_to_treasury(&700).is_err());

    assert_eq!(t.client().get_state(), before);
}

// ── Authorization: intake paths stay permissionless ──────────────────────────

#[test]
fn deposit_remains_permissionless_intake() {
    let t = TreasuryTest::setup();

    // No authorisation recorded at all; crediting the ledger must still work.
    t.env.mock_auths(&[]);
    assert_eq!(t.client().try_deposit(&250), Ok(Ok(250)));

    let state = t.client().get_state();
    assert_eq!(state.total_balance, 250);
    assert_eq!(state.available, 250);
}

#[test]
fn collect_fee_remains_permissionless_intake() {
    let t = TreasuryTest::setup();

    t.env.mock_auths(&[]);
    assert_eq!(t.client().try_collect_fee(&1_000_000, &t.outsider), Ok(Ok(2_500)));

    let state = t.client().get_state();
    assert_eq!(state.total_balance, 2_500);
    assert_eq!(t.client().total_collected(), 2_500);
}

// ── Reentrancy: the schema v4 lock ───────────────────────────────────────────

#[test]
fn a_held_lock_rejects_ledger_mutations_with_reentrant() {
    let t = TreasuryTest::setup();
    t.client().deposit(&1_000);

    // Place the contract in the state a re-entrant caller would observe:
    // another invocation is mid-flight and still holds the lock.
    t.force_lock(true);

    for result in [
        t.client().try_deposit(&50),
        t.client().try_withdraw(&50),
        t.client().try_reserve(&50),
        t.client().try_release_reserved(&50),
        t.client().try_collect_fee(&1_000, &t.outsider),
        t.client().try_route_to_treasury(&50),
    ] {
        assert_eq!(result, Err(Ok(ContractError::Reentrant)));
    }
}

#[test]
fn the_lock_is_released_again_after_a_successful_mutation() {
    let t = TreasuryTest::setup();
    t.client().deposit(&1_000);

    // Two sequential mutations through the same lock must both succeed.
    t.client().withdraw(&100);
    t.client().reserve(&100);
    t.client().release_reserved(&100);

    let state = t.client().get_state();
    assert_eq!(state.total_balance, 900);
    assert_eq!(state.reserved, 0);
    assert_eq!(state.available, 900);
    assert_eq!(
        t.read_storage::<bool>(&treasury::DataKey::Lock),
        Some(false),
        "the lock must be cleared, not left held, after each call"
    );
}

#[test]
fn the_lock_is_released_again_after_a_failing_mutation() {
    let t = TreasuryTest::setup();
    t.client().deposit(&100);

    // The amount overdraws the ledger, so the call fails after acquiring the lock.
    assert_eq!(
        t.client().try_withdraw(&1_000),
        Err(Ok(ContractError::InsufficientBalance))
    );

    assert_eq!(
        t.read_storage::<bool>(&treasury::DataKey::Lock),
        Some(false),
        "an error path that skips release_lock would brick every later mutation"
    );

    // And the contract is still usable afterwards.
    assert_eq!(t.client().try_deposit(&100), Ok(Ok(200)));
}

// ── Schema guard on previously unguarded entrypoints ─────────────────────────

#[test]
fn ledger_entrypoints_refuse_to_run_against_stale_state() {
    let t = TreasuryTest::with_legacy_v3_state();

    for result in [
        t.client().try_deposit(&100),
        t.client().try_withdraw(&100),
        t.client().try_reserve(&100),
        t.client().try_release_reserved(&100),
    ] {
        assert_eq!(result, Err(Ok(ContractError::MigrationRequired)));
    }
}
