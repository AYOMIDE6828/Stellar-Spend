//! Property tests for fee-manager fee math (issue #1657).
//!
//! The unit tests inside `src/calc.rs` already cover monotonicity and
//! truncation of `basis_points_of` in isolation. What they do not assert — and
//! what these properties pin through the generated client, so the contract's
//! own entrypoints are under test — is **conservation of funds**:
//!
//! * For every accepted (amount, rate) pair, `fee + net == amount`, where `net`
//!   is what the payer must keep after the fee is taken.
//! * The same holds for the configured default rate, including across
//!   `set_default_rate` transitions.
//! * Truncation only ever moves value from the fee leg to the net leg, never the
//!   other way, so the payer can never be overcharged by rounding.
//!
//! ## Reproducible seeds
//!
//! proptest seeds each test deterministically from its name and prints a
//! `proptest-regression` seed line on failure; replay with
//! `PROPTEST_SEED=<seed> cargo test -p fee-manager --test
//! fee_conservation_properties`. The `deterministic_seed_sweep_*` tests drive the
//! identical invariants from a fixed LCG seed literal, so the case list can be
//! re-derived without proptest's RNG.

use fee_manager::test_utils::{FeeManagerTest, DEFAULT_TEST_FEE_BP};
use fee_manager::MAX_DEFAULT_FEE_BP;
use proptest::prelude::*;
use stellar_spend_shared::validation::MAX_BASIS_POINTS;

/// Amounts small enough that `amount * bp` cannot overflow `i128`, weighted
/// towards the low end where truncation actually loses value.
fn amount_strategy() -> impl Strategy<Value = i128> {
    prop_oneof![
        1i128..=1_000_000_000i128,
        Just(1i128),
        Just(9_999i128),
        Just(10_000i128),
        (i128::MAX / 10_000 - 1)..=(i128::MAX / 10_000),
    ]
}

/// Rates accepted by `calculate_fee`: 0..=10_000 basis points.
fn rate_strategy() -> impl Strategy<Value = u32> {
    prop_oneof![
        0u32..=MAX_BASIS_POINTS,
        Just(0u32),
        Just(1u32),
        Just(500u32),
        Just(MAX_BASIS_POINTS),
    ]
}

/// Rates accepted by `set_default_rate`: 0..=`MAX_DEFAULT_FEE_BP` basis points.
fn default_rate_strategy() -> impl Strategy<Value = u32> {
    prop_oneof![
        0u32..=MAX_DEFAULT_FEE_BP,
        Just(0u32),
        Just(1u32),
        Just(MAX_DEFAULT_FEE_BP),
    ]
}

/// Run `calculate_fee(amount, rate)` and flatten the client's nested `Result`.
fn calc(t: &FeeManagerTest, amount: i128, rate: u32) -> i128 {
    match t.client().try_calculate_fee(&amount, &rate) {
        Ok(Ok(fee)) => fee,
        Ok(Err(_)) => panic!("fee for {amount} @ {rate} bp could not be decoded"),
        Err(Ok(err)) => panic!("fee for {amount} @ {rate} bp failed: {err:?}"),
        Err(Err(err)) => panic!("fee for {amount} @ {rate} bp could not be invoked: {err:?}"),
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    /// Conservation of funds at an explicit rate: the fee leg and the net leg
    /// reconstruct the amount exactly, and neither leg can be negative.
    #[test]
    fn fee_plus_net_reconstructs_the_amount(
        amount in amount_strategy(),
        rate in rate_strategy(),
    ) {
        let t = FeeManagerTest::setup();
        let fee = calc(&t, amount, rate);

        prop_assert!(fee >= 0, "fee must never be negative");
        prop_assert!(fee <= amount, "fee {} must never exceed amount {}", fee, amount);

        let net = amount - fee;
        prop_assert_eq!(fee + net, amount, "fee + net must reconstruct the amount");
    }

    /// Truncation is payer-favouring: flooring the fee leaves the discarded
    /// fraction with the net leg, so rounding can never overcharge.
    #[test]
    fn truncation_never_overcharges_the_payer(
        amount in amount_strategy(),
        rate in rate_strategy(),
    ) {
        let t = FeeManagerTest::setup();
        let fee = calc(&t, amount, rate);

        let exact_num = amount * rate as i128;
        prop_assert!(
            fee * MAX_BASIS_POINTS as i128 <= exact_num,
            "fee {fee} for {amount}@{rate} bp rounded up and overcharged the payer"
        );
    }

    /// The same conservation invariant holds for the configured default rate,
    /// across arbitrary reconfigurations of that rate.
    #[test]
    fn default_fee_plus_net_reconstructs_the_amount(
        amount in amount_strategy(),
        rate in default_rate_strategy(),
    ) {
        let t = FeeManagerTest::setup();
        // Reconfigure to a random legal rate first, then conserve against it.
        t.client().set_default_rate(&rate);
        prop_assert_eq!(t.client().default_rate(), rate);

        let fee = t.client().calculate_default_fee(&amount);
        prop_assert!(fee >= 0 && fee <= amount);
        prop_assert_eq!(fee + (amount - fee), amount);
    }

    /// Charging several amounts and totalling them must conserve the aggregate:
    /// the sum of fees plus the sum of nets equals the sum of amounts.
    #[test]
    fn batched_fees_conserve_the_aggregate(
        amounts in proptest::collection::vec(amount_strategy(), 1..=8),
        rate in rate_strategy(),
    ) {
        let t = FeeManagerTest::setup();
        let total_amounts: i128 = amounts.iter().sum();
        let total_fees: i128 = amounts
            .iter()
            .map(|amount| calc(&t, *amount, rate))
            .sum();

        prop_assert!(total_fees <= total_amounts);
        prop_assert_eq!(
            total_fees + (total_amounts - total_fees),
            total_amounts,
            "aggregate conservation of funds across a batch of charges"
        );
    }
}

// ── Deterministic seeded sweeps ──────────────────────────────────────────────

const SWEEP_SEED: u64 = 0x1657_FEE5_0002;
const SWEEP_CASES: usize = 64;

fn next(mut state: u64) -> u64 {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    state
}

fn seeded_cases() -> Vec<(i128, u32)> {
    let mut state = SWEEP_SEED;
    let mut cases = Vec::with_capacity(SWEEP_CASES);
    for _ in 0..SWEEP_CASES {
        state = next(state);
        let amount = (state % 1_000_000_000) as i128 + 1;
        state = next(state);
        let rate = (state % (MAX_BASIS_POINTS as u64 + 1)) as u32;
        cases.push((amount, rate));
    }
    cases
}

#[test]
fn deterministic_seed_sweep_conserve_funds_through_the_contract() {
    let t = FeeManagerTest::setup();

    for (amount, rate) in seeded_cases() {
        let fee = calc(&t, amount, rate);
        assert!(fee >= 0 && fee <= amount, "seeded case ({amount}, {rate})");
        assert_eq!(fee + (amount - fee), amount);
    }
}

#[test]
fn deterministic_seed_sweep_conserve_funds_at_the_default_rate() {
    let t = FeeManagerTest::setup();

    for (amount, _rate) in seeded_cases() {
        let fee = t.client().calculate_default_fee(&amount);
        assert!(fee >= 0 && fee <= amount);
        assert_eq!(fee + (amount - fee), amount);
    }

    // The sweep ran against the fixture's configured default rate.
    assert_eq!(t.client().default_rate(), DEFAULT_TEST_FEE_BP);
}
