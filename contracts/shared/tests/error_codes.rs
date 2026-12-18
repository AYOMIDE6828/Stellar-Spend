//! Tests for the shared `ContractError` enum.
//!
//! These cover the stability contract for on-chain error codes: every code is
//! pinned, codes are unique and contiguous, and the enum is usable by value.
//! Because the enum is a `#[contracterror]`, its discriminants are what clients
//! and off-chain tooling observe, so they are asserted against literal values
//! rather than against the enum itself.

use std::collections::HashSet;

use stellar_spend_shared::errors::{ContractError, SharedError};

/// Every variant paired with its pinned wire code. Keep in sync with the enum;
/// new variants are appended at the end with the next free code.
fn pinned_codes() -> Vec<(ContractError, u32)> {
    vec![
        (ContractError::Unauthorized, 1),
        (ContractError::InvalidAmount, 2),
        (ContractError::NotFound, 3),
        (ContractError::AlreadyProcessed, 4),
        (ContractError::Expired, 5),
        (ContractError::BelowThreshold, 6),
        (ContractError::Paused, 7),
        (ContractError::Reentrant, 8),
        (ContractError::Overflow, 9),
        (ContractError::ContractFault, 10),
        (ContractError::AlreadyInitialized, 11),
        (ContractError::NotInitialized, 12),
        (ContractError::MigrationRequired, 13),
        (ContractError::SchemaVersionUnsupported, 14),
        (ContractError::SchemaAlreadyCurrent, 15),
        (ContractError::InvalidInput, 16),
        (ContractError::ArithmeticOverflow, 17),
        (ContractError::InsufficientBalance, 18),
    ]
}

#[test]
fn every_variant_keeps_its_pinned_code() {
    for (variant, code) in pinned_codes() {
        assert_eq!(
            variant.clone() as u32,
            code,
            "wire code changed for {variant:?}"
        );
    }
}

#[test]
fn wire_codes_are_unique() {
    let codes: HashSet<u32> = pinned_codes().iter().map(|(_, c)| *c).collect();
    assert_eq!(
        codes.len(),
        pinned_codes().len(),
        "two variants share a code"
    );
}

#[test]
fn wire_codes_are_contiguous_from_one() {
    let mut codes: Vec<u32> = pinned_codes().iter().map(|(_, c)| *c).collect();
    codes.sort_unstable();
    let expected: Vec<u32> = (1..=codes.len() as u32).collect();
    assert_eq!(codes, expected, "codes must be 1..=N with no gaps");
}

#[test]
fn zero_is_never_used_as_an_error_code() {
    // Soroban treats 0 as "no error"; a zero discriminant would be indistinguishable from success.
    assert!(pinned_codes().iter().all(|(_, c)| *c != 0));
}

#[test]
fn shared_error_alias_refers_to_the_same_type() {
    let via_alias: SharedError = SharedError::Paused;
    let direct: ContractError = ContractError::Paused;
    assert_eq!(via_alias.clone(), direct);
    assert_eq!(via_alias as u32, 7);
}

#[test]
fn variants_are_clone_and_comparable() {
    // ContractError derives Clone (not Copy), so values are duplicated explicitly.
    let original = ContractError::InsufficientBalance;
    let copied = original.clone();
    assert_eq!(original, copied);
    assert_ne!(original, ContractError::InvalidInput);
}

#[test]
fn variants_have_debug_output_naming_the_variant() {
    assert!(format!("{:?}", ContractError::SchemaAlreadyCurrent).contains("SchemaAlreadyCurrent"));
}
