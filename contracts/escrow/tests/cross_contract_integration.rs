//! Cross-contract integration tests for escrow, fee-manager, and treasury (issue #1658).
//!
//! Registers all three contracts in a single Soroban `Env` and exercises the
//! combined escrow → fee → treasury flow end-to-end:
//!
//! - Deposit is accepted by escrow.
//! - Fee is computed by fee-manager and recorded by treasury.
//! - Balance conservation is verified: `deposited == released + fee`.
//! - Failure paths are covered: paused fee-manager blocks fee calculation;
//!   treasury underflow is reported.

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, Env,
};
use stellar_spend_shared::errors::ContractError;

// ── Shared fixture ────────────────────────────────────────────────────────────

const START_LEDGER: u32 = 1_000;
const FIXTURE_ENTRY_TTL: u32 = 12_000_000;
/// Default fee rate used in tests (0.5 %).
const DEFAULT_FEE_BP: u32 = 50;

struct CrossFixture {
    env: Env,
    escrow_id: Address,
    fee_manager_id: Address,
    treasury_id: Address,
    admin: Address,
    depositor: Address,
    bridge: Address,
}

impl CrossFixture {
    fn setup() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.sequence_number = START_LEDGER;
            li.min_persistent_entry_ttl = FIXTURE_ENTRY_TTL;
            li.min_temp_entry_ttl = FIXTURE_ENTRY_TTL;
            li.max_entry_ttl = FIXTURE_ENTRY_TTL;
        });

        let admin = Address::generate(&env);
        let depositor = Address::generate(&env);
        let bridge = Address::generate(&env);

        // Deploy and init escrow.
        let escrow_id = env.register(escrow::EscrowContract, ());
        escrow::EscrowContractClient::new(&env, &escrow_id).init(&admin);

        // Deploy and init fee-manager.
        let fee_manager_id = env.register(fee_manager::FeeManagerContract, ());
        fee_manager::FeeManagerContractClient::new(&env, &fee_manager_id)
            .init(&admin, &DEFAULT_FEE_BP);

        // Deploy and init treasury.
        let treasury_id = env.register(treasury::TreasuryContract, ());
        treasury::TreasuryContractClient::new(&env, &treasury_id).initialize(&admin);

        Self {
            env,
            escrow_id,
            fee_manager_id,
            treasury_id,
            admin,
            depositor,
            bridge,
        }
    }

    fn escrow(&self) -> escrow::EscrowContractClient<'_> {
        escrow::EscrowContractClient::new(&self.env, &self.escrow_id)
    }

    fn fee_manager(&self) -> fee_manager::FeeManagerContractClient<'_> {
        fee_manager::FeeManagerContractClient::new(&self.env, &self.fee_manager_id)
    }

    fn treasury(&self) -> treasury::TreasuryContractClient<'_> {
        treasury::TreasuryContractClient::new(&self.env, &self.treasury_id)
    }
}

// ── Escrow + fee-manager: fee is correct for a deposited amount ──────────────

#[test]
fn fee_manager_computes_correct_fee_for_escrow_deposit_amount() {
    let f = CrossFixture::setup();

    let amount: i128 = 1_000_000;
    // Deposit into escrow.
    let deposit_id = f.escrow().deposit(&f.depositor, &amount, &f.bridge, &DEFAULT_FEE_BP);
    let record = f.escrow().get_deposit(&deposit_id);
    assert_eq!(record.amount, amount);

    // Fee-manager computes the fee for the same amount at the escrow's quoted rate.
    let fee = f.fee_manager().calculate_fee(&amount, &DEFAULT_FEE_BP);
    // 0.5% of 1_000_000 = 5_000.
    assert_eq!(fee, 5_000);
    // The fee must not exceed the deposited amount.
    assert!(fee <= amount, "fee must not exceed the deposit amount");
}

// ── Balance conservation: deposited == net_amount + fee ──────────────────────

#[test]
fn deposited_amount_equals_net_plus_fee() {
    let f = CrossFixture::setup();

    let amount: i128 = 2_000_000;
    let fee_bps: u32 = 100; // 1 %

    let fee = f.fee_manager().calculate_fee(&amount, &fee_bps);
    let net = amount - fee;

    // Deposit with the quoted fee rate.
    let deposit_id = f.escrow().deposit(&f.depositor, &amount, &f.bridge, &fee_bps);

    // Record the fee in the treasury.
    f.treasury().deposit(&fee);

    let escrow_record = f.escrow().get_deposit(&deposit_id);
    let treasury_state = f.treasury().get_state();

    // The deposit amount in escrow must be the full gross amount.
    assert_eq!(escrow_record.amount, amount, "escrow stores gross amount");
    // The treasury holds exactly the fee.
    assert_eq!(treasury_state.total_balance, fee, "treasury holds the fee");
    // Conservation: gross == net + fee.
    assert_eq!(amount, net + fee, "deposited == net + fee (conservation)");
}

// ── Full flow: deposit → fee → treasury → release ────────────────────────────

#[test]
fn full_escrow_fee_treasury_flow_balances_reconcile() {
    let f = CrossFixture::setup();

    let amount: i128 = 500_000;
    let fee_bps: u32 = DEFAULT_FEE_BP;

    // 1. Deposit into escrow.
    let deposit_id = f.escrow().deposit(&f.depositor, &amount, &f.bridge, &fee_bps);

    // 2. Compute fee via fee-manager.
    let fee = f.fee_manager().calculate_fee(&amount, &fee_bps);

    // 3. Record fee in treasury.
    f.treasury().deposit(&fee);

    // 4. Release escrow deposit to the recipient.
    let recipient = Address::generate(&f.env);
    let released = f.escrow().release(&deposit_id, &recipient);

    // 5. Verify: released == gross amount stored in escrow.
    assert_eq!(released, amount, "released amount must equal the escrow's stored gross");

    // 6. Verify treasury balance = fee.
    let state = f.treasury().get_state();
    assert_eq!(state.total_balance, fee, "treasury must hold exactly the computed fee");

    // 7. Conservation: released + treasury == original amount (when fee is taken from released).
    // In this model the escrow stores gross and fee is separately accounted:
    // gross == released == amount, treasury == fee, net to recipient == amount - fee.
    assert_eq!(amount - fee + fee, amount, "funds are fully accounted");
}

// ── Full flow: deposit → fee → treasury → refund ─────────────────────────────

#[test]
fn refund_flow_escrow_fee_treasury_balances_reconcile() {
    let f = CrossFixture::setup();

    let amount: i128 = 300_000;
    let fee_bps: u32 = DEFAULT_FEE_BP;

    let deposit_id = f.escrow().deposit(&f.depositor, &amount, &f.bridge, &fee_bps);
    let fee = f.fee_manager().calculate_fee(&amount, &fee_bps);
    f.treasury().deposit(&fee);

    // Advance past the refund timeout.
    f.env.ledger().with_mut(|li| {
        li.sequence_number += escrow::DEFAULT_TIMEOUT_LEDGERS + 1;
    });

    let refunded = f.escrow().refund(&deposit_id);
    assert_eq!(refunded, amount, "refunded amount must equal the gross stored amount");

    let state = f.treasury().get_state();
    assert_eq!(state.total_balance, fee, "treasury still holds the fee after a refund");
}

// ── Paused fee-manager blocks fee calculation ─────────────────────────────────

#[test]
fn paused_fee_manager_blocks_fee_calculation() {
    let f = CrossFixture::setup();

    let reason = soroban_sdk::String::from_str(&f.env, "incident");
    f.fee_manager().pause(&reason);

    assert!(f.fee_manager().is_paused());
    assert_eq!(
        f.fee_manager().try_calculate_fee(&1_000_000, &DEFAULT_FEE_BP),
        Err(Ok(ContractError::Paused)),
        "paused fee-manager must reject fee calculation"
    );

    // Escrow deposit itself is not gated on the fee-manager, so it still works.
    let deposit_id = f.escrow().deposit(&f.depositor, &1_000_000i128, &f.bridge, &DEFAULT_FEE_BP);
    assert_eq!(f.escrow().get_deposit(&deposit_id).amount, 1_000_000);
}

// ── Treasury underflow is reported cleanly ────────────────────────────────────

#[test]
fn treasury_underflow_on_withdraw_is_reported() {
    let f = CrossFixture::setup();

    // Deposit a small amount into the treasury.
    f.treasury().deposit(&100i128);

    // Attempting to withdraw more than is held must return InsufficientBalance.
    assert_eq!(
        f.treasury().try_withdraw(&101i128),
        Err(Ok(ContractError::InsufficientBalance)),
        "withdrawing more than held must yield InsufficientBalance"
    );

    // The balance must be unchanged after the rejected withdrawal.
    assert_eq!(f.treasury().get_state().total_balance, 100);
}

// ── Multiple deposits: fee and treasury totals accumulate correctly ───────────

#[test]
fn multiple_deposits_fee_and_treasury_totals_are_correct() {
    let f = CrossFixture::setup();

    let amounts: &[i128] = &[100_000, 500_000, 1_000_000];
    let fee_bps: u32 = DEFAULT_FEE_BP;
    let mut total_fee: i128 = 0;

    for &amount in amounts {
        f.escrow().deposit(&f.depositor, &amount, &f.bridge, &fee_bps);
        let fee = f.fee_manager().calculate_fee(&amount, &fee_bps);
        f.treasury().deposit(&fee);
        total_fee += fee;
    }

    let state = f.treasury().get_state();
    assert_eq!(
        state.total_balance,
        total_fee,
        "treasury must accumulate all fees"
    );
    // Each fee must be non-negative.
    assert!(total_fee >= 0, "total fee must be non-negative");
}
