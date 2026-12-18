//! Fee admin safety tests (issue #1645).
//!
//! Covers the configurable-fee cap and the unauthorised-change path on the
//! fee-manager. The cap is `MAX_DEFAULT_FEE_BP`, enforced at both `init` and
//! `set_default_rate`. Two-step admin transfer is not implemented in the
//! contract yet, so it has no tests here.

use fee_manager::test_utils::{FeeManagerTest, DEFAULT_TEST_FEE_BP};
use fee_manager::{DataKey, MAX_DEFAULT_FEE_BP};

// ── Cap enforced at init ─────────────────────────────────────────────────────

#[test]
fn init_accepts_fee_exactly_at_the_cap() {
    let t = FeeManagerTest::registered();
    t.client().init(&t.admin, &MAX_DEFAULT_FEE_BP);

    assert_eq!(
        t.read_storage::<u32>(&DataKey::DefaultRate),
        Some(MAX_DEFAULT_FEE_BP)
    );
}

#[test]
fn init_rejects_fee_one_above_the_cap() {
    let t = FeeManagerTest::registered();

    assert!(t
        .client()
        .try_init(&t.admin, &(MAX_DEFAULT_FEE_BP + 1))
        .is_err());
    assert_eq!(
        t.stored_schema(),
        None,
        "a rejected init must not mark the contract as initialised"
    );
}

#[test]
fn init_rejects_u32_max_fee() {
    let t = FeeManagerTest::registered();

    assert!(t.client().try_init(&t.admin, &u32::MAX).is_err());
    assert_eq!(t.stored_schema(), None);
}

// ── Cap enforced at set_default_rate ─────────────────────────────────────────

#[test]
fn set_default_rate_accepts_fee_exactly_at_the_cap() {
    let t = FeeManagerTest::setup();
    t.client().set_default_rate(&MAX_DEFAULT_FEE_BP);

    assert_eq!(t.client().default_rate(), MAX_DEFAULT_FEE_BP);
}

#[test]
fn set_default_rate_rejects_fee_one_above_the_cap_and_keeps_old_rate() {
    let t = FeeManagerTest::setup();

    assert!(t
        .client()
        .try_set_default_rate(&(MAX_DEFAULT_FEE_BP + 1))
        .is_err());
    assert_eq!(
        t.client().default_rate(),
        DEFAULT_TEST_FEE_BP,
        "a rejected rate change must leave the previous rate in place"
    );
}

#[test]
fn set_default_rate_rejects_u32_max() {
    let t = FeeManagerTest::setup();

    assert!(t.client().try_set_default_rate(&u32::MAX).is_err());
    assert_eq!(t.client().default_rate(), DEFAULT_TEST_FEE_BP);
}

// ── Unauthorised change ──────────────────────────────────────────────────────

#[test]
fn set_default_rate_is_rejected_without_the_admins_authorisation() {
    let t = FeeManagerTest::setup();
    t.env.mock_auths(&[]);

    assert!(t.client().try_set_default_rate(&100).is_err());
    assert_eq!(t.client().default_rate(), DEFAULT_TEST_FEE_BP);
}
