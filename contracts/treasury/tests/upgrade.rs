//! Treasury storage schema upgrade safety tests (issue #817 / #811 / #1659).
//!
//! Covers four migration paths:
//! - v1 → v4: adds `TotalCollected`, converts schedule keys from `i128` to `u64`,
//!   and relocates the balance ledger from the string key `"state"` to
//!   `DataKey::State`.
//! - v2 → v4: converts schedule keys from `i128` to `u64` and relocates the ledger.
//! - v3 → v4: relocates the balance ledger to `DataKey::State` and seeds the
//!   reentrancy lock.
//!
//! The load-bearing assertion in every path is that the **fee schedule and the
//! balance ledger survive untouched**: an upgrade that silently reset tiers to
//! the compiled-in defaults or zeroed the ledger would mischarge every
//! subsequent transfer, with nothing in the contract to signal it.


use stellar_spend_shared::errors::ContractError;
use treasury::test_utils::TreasuryTest;
use treasury::SCHEMA_VERSION;

// ── Pre-conditions: v1 ───────────────────────────────────────────────────────

#[test]
fn seeded_v1_state_is_missing_the_key_added_in_v2() {
    let t = TreasuryTest::with_legacy_v1_state();
    assert_eq!(t.stored_schema(), Some(1));
    assert!(
        !t.has_total_collected_key(),
        "the v1 fixture must genuinely lack the key, not hold a zero"
    );
}

#[test]
fn entrypoints_refuse_to_run_against_un_migrated_v1_state() {
    let t = TreasuryTest::with_legacy_v1_state();

    assert_eq!(
        t.client().try_collect_fee(&1_000, &t.outsider),
        Err(Ok(ContractError::MigrationRequired))
    );
    assert_eq!(
        t.client().try_fee_for_amount(&1_000),
        Err(Ok(ContractError::MigrationRequired))
    );
    assert_eq!(
        t.client().try_total_collected(),
        Err(Ok(ContractError::MigrationRequired))
    );
    assert_eq!(
        t.client().try_get_treasury(),
        Err(Ok(ContractError::MigrationRequired))
    );
    assert_eq!(
        t.client().try_set_fee_schedule(&0, &25),
        Err(Ok(ContractError::MigrationRequired))
    );
}

// ── Pre-conditions: v2 ───────────────────────────────────────────────────────

#[test]
fn seeded_v2_state_has_total_collected_but_old_schema_marker() {
    let t = TreasuryTest::with_legacy_v2_state();
    assert_eq!(t.stored_schema(), Some(2));
    assert!(
        t.has_total_collected_key(),
        "v2 fixture must have the TotalCollected key"
    );
}

#[test]
fn entrypoints_refuse_to_run_against_un_migrated_v2_state() {
    let t = TreasuryTest::with_legacy_v2_state();

    assert_eq!(
        t.client().try_collect_fee(&1_000, &t.outsider),
        Err(Ok(ContractError::MigrationRequired))
    );
    assert_eq!(
        t.client().try_fee_for_amount(&1_000),
        Err(Ok(ContractError::MigrationRequired))
    );
}

// ── v1 → v3 migration ────────────────────────────────────────────────────────

#[test]
fn migrate_v1_backfills_the_running_total() {
    let t = TreasuryTest::with_legacy_v1_state();

    assert_eq!(t.client().migrate(), 1);
    assert_eq!(t.stored_schema(), Some(SCHEMA_VERSION));
    assert!(t.has_total_collected_key());
    assert_eq!(t.client().total_collected(), 0);
}

#[test]
fn migrate_v1_preserves_a_customised_fee_schedule() {
    // The critical case: an operator who had tuned their tiers must not silently
    // revert to the compiled-in 50/25/10 defaults across an upgrade.
    let t = TreasuryTest::registered();
    t.seed_v1_state(&[(0, 7), (500_000, 6), (25_000_000, 5)]);

    t.client().migrate();

    let schedule = t.client().get_fee_schedule();
    assert_eq!(schedule.len(), 3);
    // Keys are now u64 after v3 migration.
    assert_eq!(schedule.get(0u64), Some(7));
    assert_eq!(schedule.get(500_000u64), Some(6));
    assert_eq!(schedule.get(25_000_000u64), Some(5));

    // Default tier thresholds from `init` must not have reappeared.
    assert_eq!(schedule.get(1_000_000u64), None);
    assert_eq!(schedule.get(10_000_000u64), None);

    // And the customised rates are what actually get charged.
    assert_eq!(t.client().fee_for_amount(&100_000), 7);
    assert_eq!(t.client().fee_for_amount(&600_000), 6);
    assert_eq!(t.client().fee_for_amount(&30_000_000), 5);
}

#[test]
fn migrate_v1_preserves_the_treasury_address() {
    let t = TreasuryTest::with_legacy_v1_state();
    t.client().migrate();
    assert_eq!(t.client().get_treasury(), t.treasury);
}

#[test]
fn contract_is_fully_operational_after_v1_migration() {
    let t = TreasuryTest::with_legacy_v1_state();
    t.client().migrate();

    assert_eq!(t.client().collect_fee(&1_000_000, &t.outsider), 2_500);
    assert_eq!(t.client().total_collected(), 2_500);

    t.client().set_fee_schedule(&1_000_000, &100);
    assert_eq!(t.client().collect_fee(&1_000_000, &t.outsider), 10_000);
    assert_eq!(t.client().total_collected(), 12_500);
}

// ── v2 → v3 migration (issue #811) ───────────────────────────────────────────

#[test]
fn migrate_v2_converts_schedule_keys_from_i128_to_u64() {
    let t = TreasuryTest::with_legacy_v2_state();

    // Verify pre-migration state has i128 keys.
    let before = t.stored_schedule_v2();
    assert_eq!(before.len(), 3);

    assert_eq!(t.client().migrate(), 2, "must report migrating from v2");
    assert_eq!(t.stored_schema(), Some(SCHEMA_VERSION));

    // After migration the schedule uses u64 keys.
    let after = t.client().get_fee_schedule();
    assert_eq!(after.len(), 3);
    assert_eq!(after.get(0u64), Some(50));
    assert_eq!(after.get(1_000_000u64), Some(25));
    assert_eq!(after.get(10_000_000u64), Some(10));
}

#[test]
fn migrate_v2_preserves_total_collected() {
    let t = TreasuryTest::with_legacy_v2_state();
    t.client().migrate();

    // The v2 fixture seeds total_collected = 5_000.
    assert_eq!(
        t.client().total_collected(),
        5_000,
        "total_collected must survive v2→v3 migration"
    );
}

#[test]
fn migrate_v2_preserves_customised_fee_schedule() {
    let t = TreasuryTest::registered();
    t.seed_v2_state(&[(0, 15), (2_000_000, 8)], 999);

    t.client().migrate();

    let schedule = t.client().get_fee_schedule();
    assert_eq!(schedule.len(), 2);
    assert_eq!(schedule.get(0u64), Some(15));
    assert_eq!(schedule.get(2_000_000u64), Some(8));

    // Rates must be correct.
    assert_eq!(t.client().fee_for_amount(&100_000), 15);
    assert_eq!(t.client().fee_for_amount(&3_000_000), 8);
}

#[test]
fn contract_is_fully_operational_after_v2_migration() {
    let t = TreasuryTest::with_legacy_v2_state();
    t.client().migrate();

    assert_eq!(t.client().collect_fee(&10_000_000, &t.outsider), 10_000); // 10bp
    assert_eq!(t.client().total_collected(), 5_000 + 10_000);

    t.client().set_fee_schedule(&10_000_000, &20);
    assert_eq!(t.client().collect_fee(&10_000_000, &t.outsider), 20_000);
}

// ── v3 → v4 migration (issue #1659) ──────────────────────────────────────────

#[test]
fn seeded_v3_state_keeps_its_ledger_under_the_legacy_string_key() {
    let t = TreasuryTest::with_legacy_v3_state();
    assert_eq!(t.stored_schema(), Some(3));
    assert!(t.has_total_collected_key());
    assert!(t.has_legacy_state_key());
    assert_eq!(
        t.stored_state(),
        None,
        "pre-migration, DataKey::State must genuinely be absent"
    );
}

#[test]
fn migrate_v3_relocates_the_ledger_to_the_data_key_entry() {
    let t = TreasuryTest::with_legacy_v3_state();

    assert!(t.has_legacy_state_key());
    assert_eq!(
        t.stored_state(),
        None,
        "pre-migration, DataKey::State must genuinely be absent"
    );

    assert_eq!(t.client().migrate(), 3, "must report migrating from v3");
    assert_eq!(t.stored_schema(), Some(SCHEMA_VERSION));

    let state = t.client().get_state();
    assert_eq!(state.total_balance, 9_000);
    assert_eq!(state.reserved, 4_000);
    assert_eq!(state.available, 5_000);

    assert!(
        !t.has_legacy_state_key(),
        "migrate must remove the legacy string-keyed entry, not leave a stale copy"
    );
    assert_eq!(t.stored_state(), Some(state));
}

#[test]
fn migrate_v3_preserves_the_fee_schedule_and_running_total() {
    let t = TreasuryTest::with_legacy_v3_state();
    t.client().migrate();

    let schedule = t.client().get_fee_schedule();
    assert_eq!(schedule.len(), 3);
    assert_eq!(schedule.get(0u64), Some(50));
    assert_eq!(schedule.get(1_000_000u64), Some(25));
    assert_eq!(schedule.get(10_000_000u64), Some(10));

    assert_eq!(t.client().total_collected(), 5_000);
    assert_eq!(t.client().get_treasury(), t.treasury);
}

#[test]
fn migrate_v3_seeds_the_reentrancy_lock() {
    let t = TreasuryTest::with_legacy_v3_state();
    t.client().migrate();

    assert_eq!(t.read_storage::<bool>(&treasury::DataKey::Lock), Some(false));
}

#[test]
fn contract_is_fully_operational_after_v3_migration() {
    let t = TreasuryTest::with_legacy_v3_state();
    t.client().migrate();

    // Fee intake continues to accrue on the relocated ledger.
    assert_eq!(t.client().collect_fee(&1_000_000, &t.outsider), 2_500);
    assert_eq!(t.client().total_collected(), 5_000 + 2_500);

    let state = t.client().get_state();
    assert_eq!(state.total_balance, 9_000 + 2_500);
    assert_eq!(state.reserved, 4_000);
    assert_eq!(state.available, 5_000);

    // Admin-gated mutations work end to end.
    t.client().release_reserved(&4_000);
    t.client().withdraw(&1_000);
    let after = t.client().get_state();
    assert_eq!(after.reserved, 0);
    assert_eq!(after.available, 5_000 + 4_000 - 1_000);
    assert_eq!(after.total_balance, 9_000 + 2_500 - 1_000);
}

// ── Guards ───────────────────────────────────────────────────────────────────

#[test]
fn migrate_is_rejected_when_already_current() {
    let t = TreasuryTest::setup();
    assert_eq!(
        t.client().try_migrate(),
        Err(Ok(ContractError::SchemaAlreadyCurrent))
    );
}

#[test]
fn migrate_is_not_repeatable_and_does_not_reset_the_total() {
    let t = TreasuryTest::with_legacy_v1_state();
    t.client().migrate();
    t.client().collect_fee(&1_000_000, &t.outsider);
    let total = t.client().total_collected();
    assert!(total > 0);

    assert_eq!(
        t.client().try_migrate(),
        Err(Ok(ContractError::SchemaAlreadyCurrent))
    );
    assert_eq!(
        t.client().total_collected(),
        total,
        "a second migrate must not zero an accumulated total"
    );
}

#[test]
fn migrate_rejects_state_from_a_future_build() {
    let t = TreasuryTest::setup();
    t.env.as_contract(&t.contract_id, || {
        t.env
            .storage()
            .instance()
            .set(&treasury::DataKey::Schema, &(SCHEMA_VERSION + 1));
    });

    assert_eq!(
        t.client().try_migrate(),
        Err(Ok(ContractError::SchemaVersionUnsupported))
    );
    assert_eq!(
        t.client().try_total_collected(),
        Err(Ok(ContractError::SchemaVersionUnsupported))
    );
}

#[test]
fn migrate_on_an_uninitialised_contract_reports_not_initialised() {
    let t = TreasuryTest::registered();
    assert_eq!(
        t.client().try_migrate(),
        Err(Ok(ContractError::NotInitialized))
    );
}
