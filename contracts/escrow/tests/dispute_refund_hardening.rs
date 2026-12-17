//! Adversarial tests for dispute and refund hardening (issue #1647).
//!
//! Each test plays an attacker's second move against a deposit that has
//! already been settled one way: a second refund, a second release, a refund
//! after a dispute has settled it, or a call that is rejected mid-flight. The
//! assertions check that the deposit is settled exactly once and that the
//! reentrancy lock is never left held after a rejected call.
//!
//! Token balances are not modelled in this contract, so "paid twice" is
//! expressed as "the second settlement call is rejected and the deposit keeps
//! its first settled status".

use escrow::dispute::{DisputeError, DisputeHandler, DisputeStatus};
use escrow::test_utils::EscrowTest;
use escrow::{DataKey, EscrowStatus};
use soroban_sdk::{
    testutils::Address as _, testutils::MockAuth, testutils::MockAuthInvoke, Address, IntoVal,
    String,
};

fn status(t: &EscrowTest, id: u64) -> EscrowStatus {
    t.client().get_deposit(&id).status
}

fn open_dispute(t: &EscrowTest, id: u64) {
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
        .expect("dispute should open");
}

fn resolve_for_seller(t: &EscrowTest, id: u64) {
    let resolver = Address::generate(&t.env);
    t.env
        .as_contract(&t.contract_id, || {
            DisputeHandler::resolve_for_seller(&t.env, id, resolver.clone(), None)
        })
        .expect("seller resolution should succeed");
}

fn lock_is_held(t: &EscrowTest) -> bool {
    t.read_storage::<bool>(&DataKey::Lock).unwrap_or(false)
}

// ── Double refund / double release ───────────────────────────────────────────

#[test]
fn second_refund_is_rejected_and_first_amount_is_returned_once() {
    let t = EscrowTest::setup();
    let id = t.deposit(2_500);
    t.advance_past_timeout();

    assert_eq!(t.client().refund(&id), 2_500);
    assert!(t.client().try_refund(&id).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Cancelled);
}

#[test]
fn second_release_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(2_500);
    let recipient = Address::generate(&t.env);

    assert_eq!(t.client().release(&id, &recipient), 2_500);
    assert!(t.client().try_release(&id, &recipient).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

#[test]
fn release_after_refund_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(2_500);
    t.advance_past_timeout();
    t.client().refund(&id);

    let recipient = Address::generate(&t.env);
    assert!(t.client().try_release(&id, &recipient).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Cancelled);
}

#[test]
fn refund_after_release_is_rejected_even_past_timeout() {
    let t = EscrowTest::setup();
    let id = t.deposit(2_500);
    let recipient = Address::generate(&t.env);
    t.client().release(&id, &recipient);
    t.advance_past_timeout();

    assert!(t.client().try_refund(&id).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

// ── Dispute settlement cannot be followed by refund or release ───────────────

#[test]
fn refund_is_blocked_after_dispute_resolved_for_seller() {
    let t = EscrowTest::setup();
    let id = t.deposit(4_000);
    open_dispute(&t, id);
    resolve_for_seller(&t, id);
    t.advance_past_timeout();

    assert!(t.client().try_refund(&id).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
    assert_eq!(
        t.env
            .as_contract(&t.contract_id, || DisputeHandler::get_dispute_status(
                &t.env, id
            )),
        DisputeStatus::ResolvedForSeller
    );
}

#[test]
fn refund_is_blocked_after_dispute_is_dismissed() {
    let t = EscrowTest::setup();
    let id = t.deposit(4_000);
    open_dispute(&t, id);
    let resolver = Address::generate(&t.env);
    t.env
        .as_contract(&t.contract_id, || {
            DisputeHandler::dismiss_dispute(&t.env, id, resolver.clone(), None)
        })
        .unwrap();
    t.advance_past_timeout();

    assert!(t.client().try_refund(&id).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

#[test]
fn release_is_blocked_while_dispute_is_open() {
    let t = EscrowTest::setup();
    let id = t.deposit(4_000);
    open_dispute(&t, id);

    let recipient = Address::generate(&t.env);
    assert!(t.client().try_release(&id, &recipient).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Disputed);
}

#[test]
fn a_settled_dispute_cannot_be_reopened_to_unlock_a_second_settlement() {
    let t = EscrowTest::setup();
    let id = t.deposit(4_000);
    open_dispute(&t, id);
    resolve_for_seller(&t, id);

    let reason = String::from_str(&t.env, "again");
    let evidence = String::from_str(&t.env, "again");
    let reopen = t.env.as_contract(&t.contract_id, || {
        DisputeHandler::create_dispute(
            &t.env,
            id,
            t.depositor.clone(),
            t.bridge.clone(),
            reason,
            evidence,
        )
    });
    assert_eq!(reopen.err(), Some(DisputeError::AlreadyResolved));
    assert_eq!(status(&t, id), EscrowStatus::Resolved);
}

// ── Reentrancy lock never left held ──────────────────────────────────────────

#[test]
fn lock_is_clear_after_a_successful_release() {
    let t = EscrowTest::setup();
    let id = t.deposit(900);
    let recipient = Address::generate(&t.env);
    t.client().release(&id, &recipient);

    assert!(!lock_is_held(&t));
}

#[test]
fn lock_is_clear_after_a_rejected_early_refund() {
    let t = EscrowTest::setup();
    let id = t.deposit(900);

    assert!(t.client().try_refund(&id).is_err());
    assert!(!lock_is_held(&t), "a rejected refund must release the lock");

    t.advance_past_timeout();
    assert_eq!(
        t.client().refund(&id),
        900,
        "a later valid refund must still succeed"
    );
}

#[test]
fn lock_is_clear_after_a_rejected_double_release() {
    let t = EscrowTest::setup();
    let id = t.deposit(900);
    let recipient = Address::generate(&t.env);
    t.client().release(&id, &recipient);

    assert!(t.client().try_release(&id, &recipient).is_err());
    assert!(!lock_is_held(&t));
}

// ── Unauthorised refund ──────────────────────────────────────────────────────

#[test]
fn refund_is_rejected_without_the_depositors_authorisation() {
    let t = EscrowTest::setup();
    let id = t.deposit(900);
    t.advance_past_timeout();

    t.env.mock_auths(&[]);
    assert!(t.client().try_refund(&id).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Pending);
}

#[test]
fn refund_is_rejected_when_only_an_outsider_signs() {
    let t = EscrowTest::setup();
    let id = t.deposit(900);
    t.advance_past_timeout();

    let outsider = Address::generate(&t.env);
    t.env.mock_auths(&[MockAuth {
        address: &outsider,
        invoke: &MockAuthInvoke {
            contract: &t.contract_id,
            fn_name: "refund",
            args: (id,).into_val(&t.env),
            sub_invokes: &[],
        },
    }]);

    assert!(t.client().try_refund(&id).is_err());
    assert_eq!(status(&t, id), EscrowStatus::Pending);
}
