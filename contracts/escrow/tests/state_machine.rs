//! Escrow transition matrix tests (issue #1646).
//!
//! The deposit status moves between `Pending`, `Disputed`, `Resolved` and
//! `Cancelled`. This file drives every reachable starting state through each
//! operation that can act on it (release, refund, open dispute, resolve,
//! dismiss) and asserts the outcome: either the expected transition, or a
//! rejection that leaves the status untouched.
//!
//! Scope: only the transitions the contract currently implements are covered.
//! There is no central transition table yet, so "invalid transition" here means
//! "the entrypoint that owns that edge refuses it".

use escrow::dispute::{DisputeError, DisputeHandler, DisputeStatus};
use escrow::test_utils::EscrowTest;
use escrow::EscrowStatus;
use soroban_sdk::{testutils::Address as _, Address, String};

// ── Operation helpers ────────────────────────────────────────────────────────

fn status(t: &EscrowTest, id: u64) -> EscrowStatus {
    t.client().get_deposit(&id).status
}

fn release_ok(t: &EscrowTest, id: u64) {
    let recipient = Address::generate(&t.env);
    t.client().release(&id, &recipient);
}

fn release_rejected(t: &EscrowTest, id: u64) -> bool {
    let recipient = Address::generate(&t.env);
    t.client().try_release(&id, &recipient).is_err()
}

fn refund_rejected(t: &EscrowTest, id: u64) -> bool {
    t.client().try_refund(&id).is_err()
}

fn refund_ok(t: &EscrowTest, id: u64) {
    t.client().refund(&id);
}

fn open_dispute(t: &EscrowTest, id: u64) -> Result<(), DisputeError> {
    let reason = String::from_str(&t.env, "not delivered");
    let evidence = String::from_str(&t.env, "evidence");
    t.env
        .as_contract(&t.contract_id, || {
            DisputeHandler::create_dispute(
                &t.env,
                id,
                t.depositor.clone(),
                t.bridge.clone(),
                reason,
                evidence,
            )
        })
        .map(|_| ())
}

fn resolve_buyer(t: &EscrowTest, id: u64) -> Result<(), DisputeError> {
    let resolver = Address::generate(&t.env);
    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::resolve_for_buyer(&t.env, id, resolver.clone(), None)
    })
}

fn resolve_seller(t: &EscrowTest, id: u64) -> Result<(), DisputeError> {
    let resolver = Address::generate(&t.env);
    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::resolve_for_seller(&t.env, id, resolver.clone(), None)
    })
}

fn dismiss(t: &EscrowTest, id: u64) -> Result<(), DisputeError> {
    let resolver = Address::generate(&t.env);
    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::dismiss_dispute(&t.env, id, resolver.clone(), None)
    })
}

fn dispute_status(t: &EscrowTest, id: u64) -> DisputeStatus {
    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::get_dispute_status(&t.env, id)
    })
}

// ── From Pending ─────────────────────────────────────────────────────────────

#[test]
fn pending_to_resolved_via_release() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);

    release_ok(&t, id);

    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

#[test]
fn pending_to_cancelled_via_refund_after_timeout() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    t.advance_past_timeout();

    refund_ok(&t, id);

    assert_eq!(status(&t, id), EscrowStatus::Cancelled);
}

#[test]
fn pending_refund_before_timeout_is_rejected_and_stays_pending() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);

    assert!(refund_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Pending);
}

#[test]
fn pending_to_disputed_via_open_dispute() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);

    open_dispute(&t, id).expect("dispute should open on a pending deposit");

    assert_eq!(status(&t, id), EscrowStatus::Disputed);
    assert_eq!(dispute_status(&t, id), DisputeStatus::Pending);
}

#[test]
fn pending_cannot_be_resolved_without_a_dispute() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);

    assert_eq!(resolve_buyer(&t, id), Err(DisputeError::NoActiveDispute));
    assert_eq!(resolve_seller(&t, id), Err(DisputeError::NoActiveDispute));
    assert_eq!(dismiss(&t, id), Err(DisputeError::NoActiveDispute));
    assert_eq!(status(&t, id), EscrowStatus::Pending);
}

// ── From Disputed ────────────────────────────────────────────────────────────

#[test]
fn disputed_release_is_rejected_and_stays_disputed() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();

    assert!(release_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Disputed);
}

#[test]
fn disputed_refund_is_rejected_even_after_timeout() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();
    t.advance_past_timeout();

    assert!(refund_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Disputed);
}

#[test]
fn disputed_second_dispute_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();

    assert_eq!(open_dispute(&t, id), Err(DisputeError::AlreadyResolved));
    assert_eq!(status(&t, id), EscrowStatus::Disputed);
}

#[test]
fn disputed_to_resolved_for_buyer() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();

    resolve_buyer(&t, id).expect("buyer resolution should succeed");

    assert_eq!(status(&t, id), EscrowStatus::Resolved);
    assert_eq!(dispute_status(&t, id), DisputeStatus::ResolvedForBuyer);
}

#[test]
fn disputed_to_resolved_for_seller() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();

    resolve_seller(&t, id).expect("seller resolution should succeed");

    assert_eq!(status(&t, id), EscrowStatus::Resolved);
    assert_eq!(dispute_status(&t, id), DisputeStatus::ResolvedForSeller);
}

#[test]
fn disputed_to_resolved_via_dismissal() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();

    dismiss(&t, id).expect("dismissal should succeed");

    assert_eq!(status(&t, id), EscrowStatus::Resolved);
    assert_eq!(dispute_status(&t, id), DisputeStatus::Dismissed);
}

// ── From Resolved (reached via release) ──────────────────────────────────────

#[test]
fn resolved_release_again_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    release_ok(&t, id);

    assert!(release_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

#[test]
fn resolved_refund_is_rejected_after_timeout() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    release_ok(&t, id);
    t.advance_past_timeout();

    assert!(refund_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

// ── From Resolved (reached via dispute) ──────────────────────────────────────

#[test]
fn dispute_resolved_for_buyer_rejects_release_and_refund() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();
    resolve_buyer(&t, id).unwrap();
    t.advance_past_timeout();

    assert!(release_rejected(&t, id));
    assert!(refund_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

#[test]
fn dispute_resolved_for_seller_cannot_be_resolved_again() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();
    resolve_seller(&t, id).unwrap();

    assert_eq!(resolve_buyer(&t, id), Err(DisputeError::AlreadyResolved));
    assert_eq!(resolve_seller(&t, id), Err(DisputeError::AlreadyResolved));
    assert_eq!(dismiss(&t, id), Err(DisputeError::AlreadyResolved));
    assert_eq!(dispute_status(&t, id), DisputeStatus::ResolvedForSeller);
}

#[test]
fn dismissed_dispute_cannot_be_resolved_again() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    open_dispute(&t, id).unwrap();
    dismiss(&t, id).unwrap();

    assert_eq!(resolve_buyer(&t, id), Err(DisputeError::AlreadyResolved));
    assert_eq!(dismiss(&t, id), Err(DisputeError::AlreadyResolved));
    assert_eq!(dispute_status(&t, id), DisputeStatus::Dismissed);
}

// ── From Cancelled (reached via refund) ──────────────────────────────────────

#[test]
fn cancelled_release_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    t.advance_past_timeout();
    refund_ok(&t, id);

    assert!(release_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Cancelled);
}

#[test]
fn cancelled_second_refund_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(1_000);
    t.advance_past_timeout();
    refund_ok(&t, id);

    assert!(refund_rejected(&t, id));
    assert_eq!(status(&t, id), EscrowStatus::Cancelled);
}
