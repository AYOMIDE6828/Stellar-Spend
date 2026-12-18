//! Dispute-resolution authorization tests for the escrow contract (issue #1659).
//!
//! `DisputeHandler` is not reachable through the contract's entrypoint surface —
//! the settlement flow drives it from Rust — so these tests execute its methods
//! inside the contract's own storage frame (`env.as_contract`) exactly the way an
//! integrated caller would.
//!
//! The behaviours pinned here come straight from the escrow security review:
//!
//! * `resolve_for_buyer`, `resolve_for_seller` and `dismiss_dispute` must be
//!   usable **only** by the stored settlement authority. `require_auth()` on the
//!   resolver alone proved only control of the resolver's own keys, which let any
//!   address — including a dispute party — resolve a dispute in its own favour.
//! * `create_dispute` must be authorised by the initiator, and its caller-supplied
//!   strings must be bounded, because both are persisted and echoed into events.

use escrow::dispute::{DisputeError, DisputeHandler, DisputeStatus};
use escrow::test_utils::EscrowTest;
use escrow::EscrowStatus;
use soroban_sdk::String;

fn text(t: &EscrowTest, s: &str) -> String {
    String::from_str(&t.env, s)
}

fn long_text(t: &EscrowTest, len: usize) -> String {
    text(t, &"x".repeat(len))
}

/// Open a dispute on `escrow_id` from the fixture's depositor, as an integrated
/// caller would. Returns the stored dispute's status afterwards.
fn open_dispute(t: &EscrowTest, escrow_id: u64) {
    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::create_dispute(
            &t.env,
            escrow_id,
            t.depositor.clone(),
            t.other.clone(),
            text(t, "goods never arrived"),
            text(t, "tracking shows delivery to the wrong city"),
        )
        .expect("admin-free dispute creation must succeed under mocked auth");
    });
}

#[test]
fn a_non_admin_resolver_cannot_resolve_a_dispute() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);
    open_dispute(&t, id);

    // The dispute's own respondent tries to resolve it in the seller's favour.
    t.env.as_contract(&t.contract_id, || {
        let result = DisputeHandler::resolve_for_seller(
            &t.env,
            id,
            t.other.clone(),
            None,
        );
        assert_eq!(result, Err(DisputeError::Unauthorized));
    });

    // The dispute is untouched and the deposit is still marked Disputed.
    t.env.as_contract(&t.contract_id, || {
        assert_eq!(
            DisputeHandler::get_dispute_status(&t.env, id),
            DisputeStatus::Pending
        );
    });
    assert!(matches!(
        t.client().get_deposit(&id).status,
        EscrowStatus::Disputed
    ));
}

#[test]
fn the_settlement_authority_resolves_disputes() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);
    open_dispute(&t, id);

    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::resolve_for_buyer(&t.env, id, t.admin.clone(), None)
            .expect("the settlement authority must be able to resolve disputes");
    });

    assert_eq!(
        DisputeHandler::get_dispute_status(&t.env, id),
        DisputeStatus::ResolvedForBuyer
    );
    assert!(matches!(
        t.client().get_deposit(&id).status,
        EscrowStatus::Resolved
    ));
}

#[test]
fn a_non_admin_resolver_cannot_dismiss_a_dispute() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);
    open_dispute(&t, id);

    t.env.as_contract(&t.contract_id, || {
        let result = DisputeHandler::dismiss_dispute(&t.env, id, t.depositor.clone(), None);
        assert_eq!(result, Err(DisputeError::Unauthorized));
    });

    t.env.as_contract(&t.contract_id, || {
        assert_eq!(
            DisputeHandler::get_dispute_status(&t.env, id),
            DisputeStatus::Pending
        );
    });
}

#[test]
fn a_resolved_dispute_cannot_be_resolved_twice() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);
    open_dispute(&t, id);

    t.env.as_contract(&t.contract_id, || {
        DisputeHandler::resolve_for_buyer(&t.env, id, t.admin.clone(), None)
            .expect("first resolution must succeed");

        let second = DisputeHandler::resolve_for_buyer(&t.env, id, t.admin.clone(), None);
        assert_eq!(second, Err(DisputeError::AlreadyResolved));
    });
}

#[test]
fn an_over_length_dispute_reason_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);

    t.env.as_contract(&t.contract_id, || {
        let result = DisputeHandler::create_dispute(
            &t.env,
            id,
            t.depositor.clone(),
            t.other.clone(),
            long_text(&t, 129),
            text(&t, "evidence"),
        );
        assert_eq!(result, Err(DisputeError::InvalidEvidence));
    });

    t.env.as_contract(&t.contract_id, || {
        assert_eq!(
            DisputeHandler::get_dispute_status(&t.env, id),
            DisputeStatus::None,
            "a rejected dispute must not be stored"
        );
    });
}

#[test]
fn an_over_length_evidence_string_is_rejected() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);

    t.env.as_contract(&t.contract_id, || {
        let result = DisputeHandler::create_dispute(
            &t.env,
            id,
            t.depositor.clone(),
            t.other.clone(),
            text(&t, "reason"),
            long_text(&t, 200),
        );
        assert_eq!(result, Err(DisputeError::InvalidEvidence));
    });
}

#[test]
#[should_panic]
fn dispute_creation_requires_the_initiators_authorisation() {
    let t = EscrowTest::setup();
    let id = t.deposit(5_000);

    // With every authorisation withheld, `initiator.require_auth()` must abort
    // the invocation rather than record a dispute in someone else's name.
    t.env.mock_auths(&[]);
    t.env.as_contract(&t.contract_id, || {
        let _ = DisputeHandler::create_dispute(
            &t.env,
            id,
            t.depositor.clone(),
            t.other.clone(),
            text(&t, "reason"),
            text(&t, "evidence"),
        );
    });
}
