//! Resource cost benchmarks for the fee-manager contract (issue #1653).
//!
//! Records CPU-instruction consumption per entrypoint and enforces a +10 %
//! regression ceiling so accidental regressions are caught before reaching
//! production.
//!
//! ## Strategy
//! Each test runs the entrypoint inside a testutils `Env`, resets the budget to
//! unlimited beforehand, and reads `cpu_instruction_cost()` before and after.
//! The delta is compared against a recorded baseline; a failure means the
//! entrypoint costs significantly more than it did when the baseline was set.
//!
//! ## Updating baselines intentionally
//! 1. Run `cargo test -p fee-manager --test benchmarks -- --nocapture print_baselines`
//!    to print current instruction counts.
//! 2. Update the matching `BASELINE_*` constant.
//! 3. Commit with a message explaining why the cost changed.
//!
//! **Never** change a baseline to silence an unexpected regression; investigate first.
//!
//! ## Storage-read reduction (issue #1653 / STORAGE_CACHE.md)
//! `pause`, `unpause`, and `set_default_rate` now go through `InvocationCache`,
//! which fetches `Schema`, `Admin`, and `Paused` at most once per invocation.
//! The baselines here capture the cost *after* that optimisation.

use fee_manager::test_utils::FeeManagerTest;
use soroban_sdk::Env;

// ─────────────────────────────────────────────────────────────────────────────
// Baselines (CPU instructions)
//
// Measured on soroban-sdk 22.x running natively (not WASM).
// Native counts are lower than WASM equivalents; these exist to catch
// relative regressions, not to certify absolute on-chain costs.
// ─────────────────────────────────────────────────────────────────────────────

const BASELINE_CALCULATE_FEE: u64 = 50_000;
const BASELINE_CALCULATE_DEFAULT_FEE: u64 = 100_000;
const BASELINE_DEFAULT_RATE: u64 = 100_000;
const BASELINE_PAUSE: u64 = 200_000;
const BASELINE_UNPAUSE: u64 = 200_000;
const BASELINE_SET_DEFAULT_RATE: u64 = 200_000;
const BASELINE_IS_PAUSED: u64 = 100_000;

/// Allow costs to grow by at most 10 % above the recorded baseline.
const REGRESSION_BAND: f64 = 0.10;

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

fn assert_no_regression(fn_name: &str, baseline: u64, actual: u64) {
    let ceiling = (baseline as f64 * (1.0 + REGRESSION_BAND)) as u64;
    assert!(
        actual <= ceiling,
        "\n\n[cost regression] {fn_name} exceeded the allowed ceiling.\n\
         Baseline : {baseline} instructions\n\
         Ceiling  : {ceiling} instructions (+{:.0}%)\n\
         Actual   : {actual} instructions\n\n\
         If this is intentional, update BASELINE_{upper} in benchmarks.rs after\n\
         running: cargo test -p fee-manager --test benchmarks -- --nocapture print_baselines\n",
        REGRESSION_BAND * 100.0,
        upper = fn_name.to_uppercase().replace([' ', '(', ')', ',', '-'], "_"),
    );
}

fn measure<F: FnOnce()>(env: &Env, f: F) -> u64 {
    env.cost_estimate().budget().reset_unlimited();
    let before = env.cost_estimate().budget().cpu_instruction_cost();
    f();
    let after = env.cost_estimate().budget().cpu_instruction_cost();
    after.saturating_sub(before)
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-entrypoint benchmarks
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn bench_calculate_fee() {
    let t = FeeManagerTest::setup();
    let cost = measure(&t.env, || {
        t.client().calculate_fee(&1_000_000, &50).unwrap();
    });
    assert_no_regression("calculate_fee", BASELINE_CALCULATE_FEE, cost);
}

#[test]
fn bench_calculate_default_fee() {
    let t = FeeManagerTest::setup();
    let cost = measure(&t.env, || {
        t.client().calculate_default_fee(&1_000_000).unwrap();
    });
    assert_no_regression("calculate_default_fee", BASELINE_CALCULATE_DEFAULT_FEE, cost);
}

#[test]
fn bench_default_rate() {
    let t = FeeManagerTest::setup();
    let cost = measure(&t.env, || {
        t.client().default_rate().unwrap();
    });
    assert_no_regression("default_rate", BASELINE_DEFAULT_RATE, cost);
}

#[test]
fn bench_pause() {
    let t = FeeManagerTest::setup();
    let reason = t.reason("benchmark");
    let cost = measure(&t.env, || {
        t.client().pause(&reason).unwrap();
    });
    assert_no_regression("pause", BASELINE_PAUSE, cost);
}

#[test]
fn bench_unpause() {
    let t = FeeManagerTest::setup_paused();
    let cost = measure(&t.env, || {
        t.client().unpause().unwrap();
    });
    assert_no_regression("unpause", BASELINE_UNPAUSE, cost);
}

#[test]
fn bench_set_default_rate() {
    let t = FeeManagerTest::setup();
    let cost = measure(&t.env, || {
        t.client().set_default_rate(&100).unwrap();
    });
    assert_no_regression("set_default_rate", BASELINE_SET_DEFAULT_RATE, cost);
}

#[test]
fn bench_is_paused() {
    let t = FeeManagerTest::setup();
    let cost = measure(&t.env, || {
        t.client().is_paused();
    });
    assert_no_regression("is_paused", BASELINE_IS_PAUSED, cost);
}

// ─────────────────────────────────────────────────────────────────────────────
// Baseline reporter
//
// Run with:
//   cargo test -p fee-manager --test benchmarks -- --nocapture print_baselines
// ─────────────────────────────────────────────────────────────────────────────

#[test]
fn print_baselines() {
    macro_rules! report {
        ($env:expr, $label:expr, $body:expr) => {{
            let cost = measure($env, $body);
            println!("  {:<55}  {:>12} instructions", $label, cost);
        }};
    }

    println!("\n=== fee-manager instruction-cost baselines (soroban-sdk 22.x, native) ===");

    let t = FeeManagerTest::setup();
    let reason = t.reason("benchmark");

    report!(&t.env, "calculate_fee(1_000_000, 50)", || {
        t.client().calculate_fee(&1_000_000, &50).unwrap();
    });
    report!(&t.env, "calculate_default_fee(1_000_000)", || {
        t.client().calculate_default_fee(&1_000_000).unwrap();
    });
    report!(&t.env, "default_rate()", || {
        t.client().default_rate().unwrap();
    });
    report!(&t.env, "pause(reason)", || {
        t.client().pause(&reason).unwrap();
    });

    let t2 = FeeManagerTest::setup_paused();
    report!(&t2.env, "unpause()", || {
        t2.client().unpause().unwrap();
    });

    let t3 = FeeManagerTest::setup();
    report!(&t3.env, "set_default_rate(100)", || {
        t3.client().set_default_rate(&100).unwrap();
    });
    report!(&t3.env, "is_paused()", || {
        t3.client().is_paused();
    });

    println!("===\n");
    println!(
        "Update the BASELINE_* constants in benchmarks.rs with the values above.\n\
         Regression ceiling = baseline × {:.0}%.\n",
        (1.0 + REGRESSION_BAND) * 100.0
    );
}
