//! Bounded sweep-batch tests (issue #1652).
//!
//! Verifies that `sweep_batch` caps the batch size, skips non-pending entries
//! rather than aborting the whole batch (protecting already-settled balances),
//! and that it is blocked while paused and requires admin authorisation.

use scavenger::test_utils::ScavengerTest;
use scavenger::{SweepStatus, MAX_SWEEP_BATCH_SIZE};
use stellar_spend_shared::errors::ContractError;

// ── Batch size cap ────────────────────────────────────────────────────────────

#[test]
fn sweep_batch_rejects_a_list_larger_than_the_cap() {
    let t = ScavengerTest::setup();
    // Register enough entries to exceed the cap.
    for _ in 0..(MAX_SWEEP_BATCH_SIZE + 1) {
        t.register(100);
    }
    // Build a Vec<u64> with MAX_SWEEP_BATCH_SIZE + 1 ids.
    let mut ids = soroban_sdk::vec![&t.env];
    for id in 0u64..=(MAX_SWEEP_BATCH_SIZE as u64) {
        ids.push_back(id);
    }
    assert_eq!(
        t.client().try_sweep_batch(&ids),
        Err(Ok(ContractError::InvalidAmount)),
        "a list exceeding MAX_SWEEP_BATCH_SIZE must be rejected"
    );
}

#[test]
fn sweep_batch_accepts_a_list_exactly_at_the_cap() {
    let t = ScavengerTest::setup();
    for _ in 0..MAX_SWEEP_BATCH_SIZE {
        t.register(100);
    }
    let mut ids = soroban_sdk::vec![&t.env];
    for id in 0u64..MAX_SWEEP_BATCH_SIZE as u64 {
        ids.push_back(id);
    }
    assert_eq!(t.client().sweep_batch(&ids), MAX_SWEEP_BATCH_SIZE);
}

// ── Happy path ────────────────────────────────────────────────────────────────

#[test]
fn sweep_batch_marks_all_pending_entries_swept() {
    let t = ScavengerTest::setup();
    let id0 = t.register(100);
    let id1 = t.register(200);
    let id2 = t.register(300);

    let ids = soroban_sdk::vec![&t.env, id0, id1, id2];
    assert_eq!(t.client().sweep_batch(&ids), 3);

    assert_eq!(t.client().get_entry(&id0).status, SweepStatus::Swept);
    assert_eq!(t.client().get_entry(&id1).status, SweepStatus::Swept);
    assert_eq!(t.client().get_entry(&id2).status, SweepStatus::Swept);
}

#[test]
fn sweep_batch_returns_zero_for_an_empty_list() {
    let t = ScavengerTest::setup();
    assert_eq!(t.client().sweep_batch(&soroban_sdk::vec![&t.env]), 0);
}

// ── Protection of active balances ─────────────────────────────────────────────

#[test]
fn sweep_batch_skips_already_swept_entries_without_aborting() {
    let t = ScavengerTest::setup();
    let id0 = t.register(100);
    let id1 = t.register(200);

    // Pre-sweep id0 individually.
    t.client().approve_sweep(&id0);
    assert_eq!(t.client().get_entry(&id0).status, SweepStatus::Swept);

    // A batch that includes the already-swept id0 must still sweep id1.
    let ids = soroban_sdk::vec![&t.env, id0, id1];
    assert_eq!(
        t.client().sweep_batch(&ids),
        1,
        "only the pending entry must be counted"
    );
    assert_eq!(t.client().get_entry(&id1).status, SweepStatus::Swept);
    // id0 stays swept and is not double-counted.
    assert_eq!(t.client().get_entry(&id0).status, SweepStatus::Swept);
}

#[test]
fn sweep_batch_skips_rejected_entries_without_aborting() {
    let t = ScavengerTest::setup();
    let id0 = t.register(100);
    let id1 = t.register(200);

    t.client().reject_sweep(&id0);

    let ids = soroban_sdk::vec![&t.env, id0, id1];
    assert_eq!(t.client().sweep_batch(&ids), 1);
    // Rejected entry stays rejected.
    assert_eq!(t.client().get_entry(&id0).status, SweepStatus::Rejected);
    assert_eq!(t.client().get_entry(&id1).status, SweepStatus::Swept);
}

#[test]
fn sweep_batch_skips_missing_ids_without_aborting() {
    let t = ScavengerTest::setup();
    let id0 = t.register(100);

    // 999 does not exist.
    let ids = soroban_sdk::vec![&t.env, id0, 999u64];
    assert_eq!(
        t.client().sweep_batch(&ids),
        1,
        "missing ids must be skipped, not abort the batch"
    );
    assert_eq!(t.client().get_entry(&id0).status, SweepStatus::Swept);
}

// ── Auth and pause guards ─────────────────────────────────────────────────────

#[test]
fn sweep_batch_requires_admin_authorisation() {
    let t = ScavengerTest::setup();
    let id = t.register(100);
    t.env.mock_auths(&[]);
    assert!(t
        .client()
        .try_sweep_batch(&soroban_sdk::vec![&t.env, id])
        .is_err());
    assert_eq!(t.client().get_entry(&id).status, SweepStatus::Pending);
}

#[test]
fn sweep_batch_is_blocked_while_paused() {
    let t = ScavengerTest::setup();
    let id = t.register(100);
    t.client()
        .pause(&soroban_sdk::String::from_str(&t.env, "halt"));
    assert_eq!(
        t.client().try_sweep_batch(&soroban_sdk::vec![&t.env, id]),
        Err(Ok(ContractError::Paused))
    );
    assert_eq!(t.client().get_entry(&id).status, SweepStatus::Pending);
}

#[test]
fn sweep_batch_resumes_after_unpause() {
    let t = ScavengerTest::setup();
    let id = t.register(100);
    t.client()
        .pause(&soroban_sdk::String::from_str(&t.env, "halt"));
    t.client().unpause();

    assert_eq!(t.client().sweep_batch(&soroban_sdk::vec![&t.env, id]), 1);
    assert_eq!(t.client().get_entry(&id).status, SweepStatus::Swept);
}
