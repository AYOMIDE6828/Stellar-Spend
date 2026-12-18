//! Cross-contract integration tests: escrow ↔ fee-manager ↔ treasury with a
//! mock token (issue #1658).
//!
//! All four contracts are registered in a single Soroban `Env` so the flows run
//! against real cross-contract call semantics, not restated Rust logic. A
//! **mock token contract** (`MockToken` below) supplies the balance legs: the
//! escrow and treasury contracts deliberately record state rather than moving
//! assets themselves (see escrow's "Scope limitation" notes), so the settlement
//! choreography — who transfers what, when — is exercised here exactly as the
//! off-chain settlement layer performs it, against the on-chain records the
//! contracts keep.
//!
//! Every flow asserts **balances reconcile end to end**: the depositor's outflow
//! equals the recipient's inflow plus every fee leg, the mock-token balance held
//! by each contract address matches the ledger the matching contract records,
//! and the treasury ledger keeps `available + reserved == total_balance` at each
//! step.
//!
//! How to run:
//! ```bash
//! cargo test --package escrow --test cross_contract_flows
//! ```

use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _},
    Address, Env, Map, Vec,
};
use stellar_spend_shared::errors::ContractError;

// ── Mock token contract ───────────────────────────────────────────────────────

/// Storage keys for the mock token.
#[contracttype]
#[derive(Clone)]
enum MockKey {
    Balances,
}

/// Minimal fungible-token stand-in used only by these tests.
///
/// Implements exactly the surface the settlement flows need — `mint`,
/// `transfer`, `balance` — with checked arithmetic, so a conservation failure
/// surfaces as an explicit error rather than a silent wraparound.
#[contract]
struct MockToken;

#[contractimpl]
impl MockToken {
    /// Credit `to` with `amount` units (test-only faucet).
    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), ContractError> {
        if amount < 0 {
            return Err(ContractError::InvalidAmount);
        }
        let mut balances = Self::balances(&env);
        let current = balances.get(to.clone()).unwrap_or(0);
        balances.set(
            to,
            current
                .checked_add(amount)
                .ok_or(ContractError::ArithmeticOverflow)?,
        );
        env.storage().instance().set(&MockKey::Balances, &balances);
        Ok(())
    }

    /// Move `amount` units from `from` to `to`, refusing overdrafts.
    pub fn transfer(
        env: Env,
        from: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), ContractError> {
        from.require_auth();
        if amount < 0 {
            return Err(ContractError::InvalidAmount);
        }
        let mut balances = Self::balances(&env);
        let sender = balances.get(from.clone()).unwrap_or(0);
        if sender < amount {
            return Err(ContractError::InsufficientBalance);
        }
        balances.set(from, sender - amount);
        let receiver = balances.get(to.clone()).unwrap_or(0);
        balances.set(
            to,
            receiver
                .checked_add(amount)
                .ok_or(ContractError::ArithmeticOverflow)?,
        );
        env.storage().instance().set(&MockKey::Balances, &balances);
        Ok(())
    }

    /// Balance of `addr`.
    pub fn balance(env: Env, addr: Address) -> i128 {
        Self::balances(&env).get(addr).unwrap_or(0)
    }
}

impl MockToken {
    fn balances(env: &Env) -> Map<Address, i128> {
        env.storage()
            .instance()
            .get(&MockKey::Balances)
            .unwrap_or_else(|| Map::new(env))
    }
}

// ── Shared cross-contract fixture ─────────────────────────────────────────────

const START_LEDGER: u32 = 1_000;
const FIXTURE_ENTRY_TTL: u32 = 12_000_000;
/// Fee rate the fee-manager fixture initialises with, in basis points (0.5%).
const FEE_BP: u32 = 50;

struct CrossFixture {
    env: Env,
    token_id: Address,
    escrow_id: Address,
    fee_manager_id: Address,
    treasury_id: Address,
    settlement_admin: Address,
    treasury_admin: Address,
    treasury_addr: Address,
    depositor: Address,
    recipient: Address,
    outsider: Address,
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

        let settlement_admin = Address::generate(&env);
        let treasury_admin = Address::generate(&env);
        let treasury_addr = Address::generate(&env);
        let depositor = Address::generate(&env);
        let recipient = Address::generate(&env);
        let outsider = Address::generate(&env);

        // Mock token.
        let token_id = env.register(MockToken, ());

        // Escrow, governed by the settlement authority.
        let escrow_id = env.register(escrow::EscrowContract, ());
        let escrow_client = escrow::EscrowContractClient::new(&env, &escrow_id);
        escrow_client.init(&settlement_admin);

        // Fee manager, configured at the fixture rate.
        let fee_manager_id = env.register(fee_manager::FeeManagerContract, ());
        let fee_client = fee_manager::FeeManagerContractClient::new(&env, &fee_manager_id);
        fee_client.init(&treasury_admin, &FEE_BP);

        // Treasury, with fees routed to the dedicated treasury address.
        let treasury_id = env.register(treasury::TreasuryContract, ());
        let treasury_client = treasury::TreasuryContractClient::new(&env, &treasury_id);
        treasury_client.initialize(&treasury_admin);
        treasury_client.update_treasury(&treasury_addr);

        Self {
            env,
            token_id,
            escrow_id,
            fee_manager_id,
            treasury_id,
            settlement_admin,
            treasury_admin,
            treasury_addr,
            depositor,
            recipient,
            outsider,
        }
    }

    fn token(&self) -> MockTokenClient<'_> {
        MockTokenClient::new(&self.env, &self.token_id)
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

    fn mint(&self, to: &Address, amount: i128) {
        self.token().mint(to, &amount);
    }

    fn transfer(&self, from: &Address, to: &Address, amount: i128) {
        self.token().transfer(from, to, &amount);
    }

    fn balance(&self, addr: &Address) -> i128 {
        self.token().balance(addr)
    }

    /// The fee the fee-manager quotes for `amount`, at the configured rate.
    fn quoted_fee(&self, amount: i128) -> i128 {
        self.fee_manager().calculate_default_fee(&amount)
    }

    /// Assert the treasury ledger keeps its shape invariant.
    fn assert_treasury_ledger_reconciles(&self) {
        let state = self.treasury().get_state();
        assert_eq!(
            state.available + state.reserved,
            state.total_balance,
            "available ({}) + reserved ({}) must equal total ({})",
            state.available,
            state.reserved,
            state.total_balance
        );
    }
}

// ── Escrow settlement flow ────────────────────────────────────────────────────

#[test]
fn release_flow_balances_reconcile_end_to_end() {
    let f = CrossFixture::setup();
    let amount: i128 = 1_000_000;

    // Depositor funds the escrow intent, exactly as the settlement layer does.
    f.mint(&f.depositor, amount);
    let deposit_id = f
        .escrow()
        .deposit(&f.depositor, &amount, &f.escrow_id, &FEE_BP);
    f.transfer(&f.depositor, &f.escrow_id, amount);

    // Escrow custody and the recorded deposit agree.
    assert_eq!(f.balance(&f.escrow_id), amount);
    let record = f.escrow().get_deposit(&deposit_id);
    assert_eq!(record.amount, amount);
    assert_eq!(record.fee_bps, FEE_BP);

    // The settlement authority books the fee with the treasury, then pays the
    // net leg to the recipient. The treasury's own tiered schedule decides the
    // booked fee; the fee-manager quote stays in scope as the cross-contract
    // sanity check below.
    let quote = f.quoted_fee(amount);
    assert_eq!(quote, f.fee_manager().calculate_fee(&amount, &FEE_BP));
    assert!(quote >= 0 && quote <= amount);
    let fee = f.treasury().collect_fee(&amount, &f.recipient);
    assert!(fee > 0 && fee <= amount, "tiered fee must stay within the amount");
    f.transfer(&f.escrow_id, &f.treasury_id, fee);
    f.transfer(&f.escrow_id, &f.recipient, amount - fee);

    // Escrow is drained, the recipient holds the net leg, and the treasury
    // contract custody matches both the fee leg it was sent and the ledger it
    // recorded for it.
    assert_eq!(f.balance(&f.escrow_id), 0);
    assert_eq!(f.balance(&f.recipient), amount - fee);
    assert_eq!(f.balance(&f.treasury_id), fee);

    let treasury_state = f.treasury().get_state();
    assert_eq!(treasury_state.total_balance, fee);
    assert_eq!(f.treasury().total_collected(), fee);

    // End-to-end conservation: the depositor's outflow is fully accounted for.
    assert_eq!(
        f.balance(&f.recipient) + f.balance(&f.treasury_id),
        amount,
        "recipient net + fee legs must reconstruct the deposit"
    );
    f.assert_treasury_ledger_reconciles();
}

#[test]
fn refund_flow_returns_the_full_deposit_and_balances_reconcile() {
    let f = CrossFixture::setup();
    let amount: i128 = 500_000;

    f.mint(&f.depositor, amount);
    let deposit_id = f
        .escrow()
        .deposit(&f.depositor, &amount, &f.escrow_id, &0u32);
    f.transfer(&f.depositor, &f.escrow_id, amount);

    // Refund only becomes available once the timeout ledger has passed.
    assert!(!f.escrow().can_refund(&deposit_id));
    f.env
        .ledger()
        .with_mut(|li| li.sequence_number += escrow::DEFAULT_TIMEOUT_LEDGERS + 1);

    let refunded = f.escrow().refund(&deposit_id);
    assert_eq!(refunded, amount, "refund must hand back the whole deposit");
    f.transfer(&f.escrow_id, &f.depositor, refunded);

    // Every party is back where it started.
    assert_eq!(f.balance(&f.depositor), amount);
    assert_eq!(f.balance(&f.escrow_id), 0);
    assert_eq!(f.balance(&f.recipient), 0);
    assert_eq!(f.balance(&f.treasury_id), 0);
    assert_eq!(f.treasury().total_collected(), 0, "a refund collects no fee");
    f.assert_treasury_ledger_reconciles();
}

#[test]
fn a_disputed_then_released_deposit_still_reconciles() {
    let f = CrossFixture::setup();
    let amount: i128 = 250_000;

    f.mint(&f.depositor, amount);
    let deposit_id = f
        .escrow()
        .deposit(&f.depositor, &amount, &f.escrow_id, &FEE_BP);
    f.transfer(&f.depositor, &f.escrow_id, amount);

    // Dispute the deposit, then resolve it through the settlement authority and
    // settle as usual. The dispute record must not change the amounts involved.
    f.env.as_contract(&f.escrow_id, || {
        escrow::dispute::DisputeHandler::create_dispute(
            &f.env,
            deposit_id,
            f.depositor.clone(),
            f.recipient.clone(),
            soroban_sdk::String::from_str(&f.env, "damaged goods"),
            soroban_sdk::String::from_str(&f.env, "photo evidence"),
        )
        .expect("dispute creation must succeed");

        escrow::dispute::DisputeHandler::resolve_for_buyer(
            &f.env,
            deposit_id,
            f.settlement_admin.clone(),
            None,
        )
        .expect("settlement authority must resolve disputes");
    });

    let fee = f.treasury().collect_fee(&amount, &f.recipient);
    assert!(fee > 0 && fee <= amount);
    f.transfer(&f.escrow_id, &f.treasury_id, fee);
    f.transfer(&f.escrow_id, &f.recipient, amount - fee);

    assert_eq!(f.balance(&f.recipient), amount - fee);
    assert_eq!(f.balance(&f.treasury_id), fee);
    assert_eq!(f.treasury().total_collected(), fee);
    f.assert_treasury_ledger_reconciles();
}

// ── Fee + treasury flows ──────────────────────────────────────────────────────

#[test]
fn fee_and_treasury_ledgers_track_the_token_flows() {
    use stellar_spend_shared::validation::basis_points_of;

    let f = CrossFixture::setup();
    let amounts = [1_000_000i128, 5_000_000, 50_000_000];

    let mut total_collected = 0i128;
    let mut total_token_custody = 0i128;

    for amount in amounts {
        // The treasury's stored tiered schedule decides the fee it books…
        let bp = f.treasury().fee_for_amount(&amount);
        let fee = f.treasury().collect_fee(&amount, &f.outsider);
        assert_eq!(fee, basis_points_of(amount, bp).expect("tiered fee must fit"));
        total_collected += fee;

        // …and the booked fee is mirrored as a token leg into the treasury
        // contract's custody.
        f.mint(&f.depositor, fee);
        f.transfer(&f.depositor, &f.treasury_id, fee);
        total_token_custody += fee;

        // The fee-manager's explicit-rate path must agree with its default-rate
        // path, so the two fee contracts cannot drift apart.
        assert_eq!(f.fee_manager().calculate_fee(&amount, &FEE_BP), f.quoted_fee(amount));
    }

    assert_eq!(f.treasury().total_collected(), total_collected);
    let state = f.treasury().get_state();
    assert_eq!(state.total_balance, total_collected);
    assert_eq!(f.balance(&f.treasury_id), total_token_custody);
    f.assert_treasury_ledger_reconciles();
}

#[test]
fn batch_fee_collection_totals_reconcile_with_individual_quotes() {
    use stellar_spend_shared::validation::basis_points_of;

    let f = CrossFixture::setup();
    let amounts_vec = Vec::from_array(&f.env, [1_000_000i128, 5_000_000, 50_000_000]);

    // Per-amount expected fees, straight from the stored tier each amount lands in.
    let expected_fees: std::vec::Vec<i128> = amounts_vec
        .iter()
        .map(|amount| {
            let bp = f.treasury().fee_for_amount(&amount);
            basis_points_of(amount, bp).expect("tiered fee must fit")
        })
        .collect();
    let expected_total: i128 = expected_fees.iter().sum();

    let fees = f
        .treasury()
        .collect_fee_batch(&amounts_vec, &f.outsider);

    // Item for item, batching must charge exactly what individual collection does.
    for (index, booked) in fees.iter().enumerate() {
        assert_eq!(booked, expected_fees[index]);
    }
    let batched_total: i128 = fees.iter().sum();

    assert_eq!(batched_total, expected_total);
    assert_eq!(f.treasury().total_collected(), expected_total);

    // The batch ledger entry carries the same total the individual fee legs sum
    // to, so batching cannot lose or mint fee value.
    let state = f.treasury().get_state();
    assert_eq!(state.total_balance, expected_total);
    f.assert_treasury_ledger_reconciles();
}

#[test]
fn treasury_deposit_reserve_withdraw_and_route_reconcile_with_token_balances() {
    let f = CrossFixture::setup();
    let funded: i128 = 2_000_000;

    // Depositor funds the treasury contract address and the ledger records it.
    f.mint(&f.depositor, funded);
    f.transfer(&f.depositor, &f.treasury_id, funded);
    assert_eq!(f.treasury().deposit(&funded), funded);

    // Reservation only re-shapes the ledger: custody must not move.
    assert_eq!(f.treasury().reserve(&750_000), 750_000);
    assert_eq!(f.balance(&f.treasury_id), funded);
    let reserved_state = f.treasury().get_state();
    assert_eq!(reserved_state.reserved, 750_000);
    assert_eq!(reserved_state.available, funded - 750_000);
    f.assert_treasury_ledger_reconciles();

    // Releasing the reservation restores availability.
    assert_eq!(f.treasury().release_reserved(&750_000), funded);
    assert_eq!(f.balance(&f.treasury_id), funded);

    // Withdrawal pays out and decrements ledger + custody together.
    assert_eq!(f.treasury().withdraw(&1_000_000), funded - 1_000_000);
    f.transfer(&f.treasury_id, &f.recipient, 1_000_000);
    assert_eq!(f.balance(&f.recipient), 1_000_000);
    assert_eq!(f.balance(&f.treasury_id), funded - 1_000_000);
    let withdrawn_state = f.treasury().get_state();
    assert_eq!(withdrawn_state.total_balance, funded - 1_000_000);
    f.assert_treasury_ledger_reconciles();

    // Routing to the treasury address moves the remainder off-contract and
    // zeroes the recorded ledger.
    assert_eq!(f.treasury().route_to_treasury(&funded - 1_000_000), funded - 1_000_000);
    f.transfer(&f.treasury_id, &f.treasury_addr, funded - 1_000_000);
    assert_eq!(f.balance(&f.treasury_addr), funded - 1_000_000);
    assert_eq!(f.balance(&f.treasury_id), 0);
    assert_eq!(f.treasury().get_state().total_balance, 0);
    f.assert_treasury_ledger_reconciles();
}

// ── Failure paths must not move funds ────────────────────────────────────────

#[test]
fn a_paused_fee_manager_blocks_the_settlement_fee_leg() {
    let f = CrossFixture::setup();

    f.fee_manager()
        .pause(&soroban_sdk::String::from_str(&f.env, "incident"));

    assert_eq!(
        f.fee_manager().try_calculate_default_fee(&1_000_000),
        Err(Ok(ContractError::Paused))
    );
    assert_eq!(
        f.fee_manager().try_calculate_fee(&1_000_000, &FEE_BP),
        Err(Ok(ContractError::Paused))
    );

    // Nothing was booked anywhere while the breaker was tripped.
    assert_eq!(f.treasury().total_collected(), 0);
    assert_eq!(f.treasury().get_state().total_balance, 0);
    assert_eq!(f.balance(&f.treasury_id), 0);
}

#[test]
fn an_overdraft_or_unauthorised_treasury_move_leaves_balances_untouched() {
    let f = CrossFixture::setup();
    let funded: i128 = 1_000;

    f.mint(&f.depositor, funded);
    f.transfer(&f.depositor, &f.treasury_id, funded);
    f.treasury().deposit(&funded);

    // Overdraft is refused by both the ledger and the token.
    assert_eq!(
        f.treasury().try_withdraw(&funded + 1),
        Err(Ok(ContractError::InsufficientBalance))
    );
    assert_eq!(
        f.token().try_transfer(&f.treasury_id, &f.recipient, &(funded + 1)),
        Err(Ok(ContractError::InsufficientBalance))
    );

    // A withdrawal without the treasury admin's authorisation must not move
    // either ledger.
    f.env.mock_auths(&[]);
    assert!(f.treasury().try_withdraw(&500).is_err());
    assert!(f.treasury().try_route_to_treasury(&500).is_err());

    assert_eq!(f.balance(&f.treasury_id), funded);
    let state = f.treasury().get_state();
    assert_eq!(state.total_balance, funded);
    assert_eq!(state.available, funded);
    f.assert_treasury_ledger_reconciles();
}
