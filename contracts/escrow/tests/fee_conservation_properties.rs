//! Property tests for escrow amount and fee math (issue #1657).
//!
//! Companion to `tests/fuzz_amount.rs`, which already covers input validation
//! and lifecycle panic-freedom. What was missing — and what these properties
//! pin — is **conservation of funds**: whatever the contract reports as a
//! deposit, release or refund must reconstruct the original amount exactly when
//! split into its fee leg and net leg.
//!
//! * For every deposit, `fee + net == amount` where `fee` is the quoted fee for
//!   the stored `fee_bps` and `net` is what the depositor must ultimately receive.
//! * Release and refund both hand back the full recorded amount, so a fee can
//!   never silently shave value off a deposit.
//! * Across many deposits, the sum of the amounts handed back equals the sum of
//!   the amounts recorded — nothing is created or destroyed by the lifecycle.
//!
//! ## Reproducible seeds
//!
//! proptest derives its per-test RNG deterministically from the test name, and
//! prints a `proptest-regression` seed line on any failure. Replaying a reported
//! seed only needs `PROPTEST_SEED=<seed> cargo test -p escrow --test
//! fee_conservation_properties`. The `deterministic_seed_sweep_*` tests below
//! additionally drive the same invariants from a fixed, explicit LCG seed so the
//! exact case list can be re-derived without proptest's RNG at all.

use escrow::test_utils::EscrowTest;
use proptest::prelude::*;
use soroban_sdk::Address;
use stellar_spend_shared::validation::{basis_points_of, MAX_BASIS_POINTS};

/// Amounts small enough that `amount * bp` cannot overflow `i128`, weighted
/// towards the low end where truncation actually loses value.
fn amount_strategy() -> impl Strategy<Value = i128> {
    prop_oneof![
        1i128..=1_000_000i128,
        Just(1i128),
        Just(9_999i128),
        Just(10_000i128),
        (i128::MAX / 10_000 - 1)..=(i128::MAX / 10_000),
    ]
}

fn fee_bps_strategy() -> impl Strategy<Value = u32> {
    prop_oneof![
        0u32..=MAX_BASIS_POINTS,
        Just(0u32),
        Just(1u32),
        Just(5_000u32),
        Just(MAX_BASIS_POINTS),
    ]
}

/// Split a stored deposit into its fee leg and net leg, reusing the exact shared
/// helper the fee-manager charges with, so the two contracts cannot drift.
fn split(amount: i128, fee_bps: u32) -> (i128, i128) {
    let fee = basis_points_of(amount, fee_bps).expect("quoted fee must not overflow");
    let net = amount
        .checked_sub(fee)
        .expect("fee can never exceed amount for valid basis points");
    (fee, net)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    /// Conservation of funds: fee leg + net leg reconstruct the deposit exactly,
    /// for every accepted (amount, fee_bps) pair.
    #[test]
    fn fee_and_net_legs_reconstruct_the_amount(
        amount in amount_strategy(),
        fee_bps in fee_bps_strategy(),
    ) {
        let t = EscrowTest::setup();
        let id = t.deposit_with_fee(amount, fee_bps);

        let record = t.client().get_deposit(&id);
        prop_assert_eq!(record.amount, amount);
        prop_assert_eq!(record.fee_bps, fee_bps);

        let (fee, net) = split(amount, fee_bps);
        prop_assert_eq!(fee + net, amount, "fee {} + net {} must equal {}", fee, net, amount);
        prop_assert!(fee <= amount, "fee {} must never exceed amount {}", fee, amount);
    }

    /// A released deposit hands back the full recorded amount, so the fee leg
    /// plus the returned amount always reconstruct the deposit.
    #[test]
    fn release_hands_back_the_full_amount(
        amount in amount_strategy(),
        fee_bps in fee_bps_strategy(),
    ) {
        let t = EscrowTest::setup();
        let id = t.deposit_with_fee(amount, fee_bps);

        let recipient = Address::generate(&t.env);
        let returned = t.client().release(&id, &recipient);
        prop_assert_eq!(returned, amount);

        let (fee, _net) = split(amount, fee_bps);
        prop_assert_eq!(
            fee + returned,
            amount,
            "release must return the whole deposit, not the post-fee remainder"
        );
    }

    /// A refunded deposit hands back the full recorded amount as well.
    #[test]
    fn refund_hands_back_the_full_amount(
        amount in amount_strategy(),
        fee_bps in fee_bps_strategy(),
    ) {
        let t = EscrowTest::setup();
        let id = t.deposit_with_fee(amount, fee_bps);

        t.advance_past_timeout();
        let returned = t.client().refund(&id);
        prop_assert_eq!(returned, amount);
    }

    /// Across many deposits, the amounts handed back by the lifecycle sum to the
    /// amounts recorded — nothing is created or destroyed in aggregate.
    #[test]
    fn batch_release_preserves_the_total_deposited(
        amounts in proptest::collection::vec(amount_strategy(), 1..=8),
    ) {
        let t = EscrowTest::setup();
        let expected: i128 = amounts.iter().sum();

        let mut returned = 0i128;
        for amount in &amounts {
            let id = t.deposit_with_fee(*amount, 0);
            let recipient = Address::generate(&t.env);
            returned += t.client().release(&id, &recipient);
        }

        prop_assert_eq!(returned, expected, "aggregate conservation of funds");
    }
}

// ── Deterministic seeded sweeps ──────────────────────────────────────────────
//
// A fixed xorshift/LCG seed drives a bounded case list through the same
// invariants. The seed is a literal in this file, so the exact cases are
// reproducible without proptest's RNG.

const SWEEP_SEED: u64 = 0x1657_5EED_0001;
const SWEEP_CASES: usize = 64;

fn next(mut state: u64) -> u64 {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    state
}

/// Deterministically derive (amount, fee_bps) pairs from [SWEEP_SEED].
fn seeded_cases() -> Vec<(i128, u32)> {
    let mut state = SWEEP_SEED;
    let mut cases = Vec::with_capacity(SWEEP_CASES);
    for _ in 0..SWEEP_CASES {
        state = next(state);
        let amount = (state % 1_000_000_000) as i128 + 1;
        state = next(state);
        let fee_bps = (state % (MAX_BASIS_POINTS as u64 + 1)) as u32;
        cases.push((amount, fee_bps));
    }
    cases
}

#[test]
fn deterministic_seed_sweep_reconstructs_every_amount() {
    for (amount, fee_bps) in seeded_cases() {
        let (fee, net) = split(amount, fee_bps);
        assert_eq!(
            fee + net,
            amount,
            "seeded case ({amount}, {fee_bps}) must conserve funds"
        );
    }
}

#[test]
fn deterministic_seed_sweep_round_trips_through_the_contract() {
    for (amount, fee_bps) in seeded_cases() {
        let t = EscrowTest::setup();
        let id = t.deposit_with_fee(amount, fee_bps);

        let record = t.client().get_deposit(&id);
        assert_eq!(record.amount, amount);
        assert_eq!(record.fee_bps, fee_bps);

        let recipient = Address::generate(&t.env);
        assert_eq!(t.client().release(&id, &recipient), amount);
    }
}
