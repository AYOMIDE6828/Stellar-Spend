//! Deposit-creation input validation tests (issue #1648).
//!
//! Covers rejection of invalid amounts and fee quotes, the refund deadline
//! derived at creation, bounds on the configurable timeout, and id uniqueness.
//! Rejected creations must not consume an id or store a record.
//!
//! Party validation is not in scope: `create::deposit` only requires the
//! depositor's authorisation and does not check the bridge address.

use escrow::test_utils::{EscrowTest, START_LEDGER};
use escrow::{DataKey, DEFAULT_TIMEOUT_LEDGERS, MAX_TIMEOUT_LEDGERS, MIN_TIMEOUT_LEDGERS};
use soroban_sdk::testutils::MockAuth;
use stellar_spend_shared::validation::MAX_BASIS_POINTS;

fn next_id(t: &EscrowTest) -> Option<u64> {
    t.read_storage::<u64>(&DataKey::NextId)
}

// ── Amount ───────────────────────────────────────────────────────────────────

#[test]
fn zero_amount_is_rejected_and_stores_nothing() {
    let t = EscrowTest::setup();

    assert!(t
        .client()
        .try_deposit(&t.depositor, &0, &t.bridge, &0)
        .is_err());
    assert_eq!(
        next_id(&t),
        Some(0),
        "a rejected deposit must not consume an id"
    );
    assert!(t.client().try_get_deposit(&0).is_err());
}

#[test]
fn negative_amount_is_rejected() {
    let t = EscrowTest::setup();

    assert!(t
        .client()
        .try_deposit(&t.depositor, &-1, &t.bridge, &0)
        .is_err());
    assert_eq!(next_id(&t), Some(0));
}

#[test]
fn smallest_positive_amount_is_accepted() {
    let t = EscrowTest::setup();
    let id = t.deposit(1);

    assert_eq!(t.client().get_deposit(&id).amount, 1);
}

// ── Fee quote ────────────────────────────────────────────────────────────────

#[test]
fn fee_exactly_at_the_maximum_is_accepted() {
    let t = EscrowTest::setup();
    let id = t.deposit_with_fee(1_000, MAX_BASIS_POINTS);

    assert_eq!(t.client().get_deposit(&id).fee_bps, MAX_BASIS_POINTS);
}

#[test]
fn fee_one_above_the_maximum_is_rejected_and_stores_nothing() {
    let t = EscrowTest::setup();

    assert!(t
        .client()
        .try_deposit(&t.depositor, &1_000, &t.bridge, &(MAX_BASIS_POINTS + 1))
        .is_err());
    assert_eq!(next_id(&t), Some(0));
}

#[test]
fn fee_u32_max_is_rejected() {
    let t = EscrowTest::setup();

    assert!(t
        .client()
        .try_deposit(&t.depositor, &1_000, &t.bridge, &u32::MAX)
        .is_err());
    assert_eq!(next_id(&t), Some(0));
}

// ── Authorisation ────────────────────────────────────────────────────────────

#[test]
fn deposit_is_rejected_without_the_depositors_authorisation() {
    let t = EscrowTest::setup();
    t.env.mock_auths(&[] as &[MockAuth]);

    assert!(t
        .client()
        .try_deposit(&t.depositor, &1_000, &t.bridge, &0)
        .is_err());
    assert_eq!(next_id(&t), Some(0));
}

// ── Deadline derived at creation ─────────────────────────────────────────────

#[test]
fn timeout_ledger_is_creation_ledger_plus_the_configured_timeout() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);

    assert_eq!(
        t.client().get_deposit(&id).timeout_ledger,
        START_LEDGER + DEFAULT_TIMEOUT_LEDGERS
    );
}

#[test]
fn lengthening_the_timeout_does_not_move_existing_deadlines() {
    let t = EscrowTest::setup();
    let before = t.deposit(1_000);
    let deadline = t.client().get_deposit(&before).timeout_ledger;

    t.client().set_timeout(&(DEFAULT_TIMEOUT_LEDGERS * 2));
    let after = t.deposit(1_000);

    assert_eq!(t.client().get_deposit(&before).timeout_ledger, deadline);
    assert_eq!(
        t.client().get_deposit(&after).timeout_ledger,
        START_LEDGER + DEFAULT_TIMEOUT_LEDGERS * 2
    );
}

#[test]
fn set_timeout_rejects_below_minimum_and_keeps_previous_value() {
    let t = EscrowTest::setup();

    assert!(t
        .client()
        .try_set_timeout(&(MIN_TIMEOUT_LEDGERS - 1))
        .is_err());
    assert_eq!(
        t.read_storage::<u32>(&DataKey::Timeout),
        Some(DEFAULT_TIMEOUT_LEDGERS)
    );
}

#[test]
fn set_timeout_rejects_above_maximum_and_keeps_previous_value() {
    let t = EscrowTest::setup();

    assert!(t
        .client()
        .try_set_timeout(&(MAX_TIMEOUT_LEDGERS + 1))
        .is_err());
    assert_eq!(
        t.read_storage::<u32>(&DataKey::Timeout),
        Some(DEFAULT_TIMEOUT_LEDGERS)
    );
}

#[test]
fn set_timeout_accepts_both_bounds() {
    let t = EscrowTest::setup();

    t.client().set_timeout(&MIN_TIMEOUT_LEDGERS);
    assert_eq!(
        t.read_storage::<u32>(&DataKey::Timeout),
        Some(MIN_TIMEOUT_LEDGERS)
    );

    t.client().set_timeout(&MAX_TIMEOUT_LEDGERS);
    assert_eq!(
        t.read_storage::<u32>(&DataKey::Timeout),
        Some(MAX_TIMEOUT_LEDGERS)
    );
}

// ── Id uniqueness ────────────────────────────────────────────────────────────

#[test]
fn consecutive_deposits_get_distinct_sequential_ids() {
    let t = EscrowTest::setup();

    let a = t.deposit(100);
    let b = t.deposit(200);
    let c = t.deposit(300);

    assert_eq!((a, b, c), (0, 1, 2));
    assert_eq!(t.client().get_deposit(&a).amount, 100);
    assert_eq!(t.client().get_deposit(&b).amount, 200);
    assert_eq!(t.client().get_deposit(&c).amount, 300);
}

#[test]
fn rejected_deposits_do_not_leave_gaps_in_the_id_sequence() {
    let t = EscrowTest::setup();

    let first = t.deposit(100);
    assert!(t
        .client()
        .try_deposit(&t.depositor, &0, &t.bridge, &0)
        .is_err());
    assert!(t
        .client()
        .try_deposit(&t.depositor, &100, &t.bridge, &(MAX_BASIS_POINTS + 1))
        .is_err());
    let second = t.deposit(100);

    assert_eq!(first, 0);
    assert_eq!(
        second, 1,
        "the id after a rejected deposit must be the next one"
    );
}
