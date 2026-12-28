#![no_std]
// Soroban contract entrypoints take `Env` by value and clients return owned values;
// allow these lint exceptions to satisfy the workspace's pedantic clippy config.
#![allow(clippy::needless_pass_by_value, clippy::must_use_candidate)]

//! Carbon credit derivatives — futures trading (v1)
//!
//! Farmers can lock in a forward price for next season's verified credits, while
//! buyers can hedge against future price volatility. The contract stores signed
//! forward contracts and exposes a transparent price quote derived from the spot
//! price plus an annual carry rate.

use harvesta_errors::{standard, HarvestaError};
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Env, Symbol, Vec,
};

const DEFAULT_ANNUAL_CARRY_BPS: u32 = 500; // 5.00%
const MAX_QUANTITY_TONNES: i128 = 1_000_000;
const BPS_DENOMINATOR: i128 = 10_000;
/// Minimum collateral health ratio (in bps) before a position is liquidatable.
const MIN_HEALTH_RATIO_BPS: u32 = 12_000; // 120%
/// Health ratio (in bps) below which a position emits a risk warning.
const WARNING_HEALTH_RATIO_BPS: u32 = 15_000; // 150%
const MAX_LEVERAGE_BPS: u32 = 10_000; // 1x minimum collateral (100% of notional)
/// The oracle reports dollars with 6 decimals; futures prices are in cents.
const ORACLE_UNITS_PER_CENT: i128 = 10_000;
const SECONDS_PER_DAY: u64 = 86_400;

/// Index of this crate in [`standard::CRATE_NAMES`]; its error block starts at
/// `standard::global_code(CRATE_INDEX, 0)`.
pub const CRATE_INDEX: usize = 8;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum FuturesError {
    // Shared canonical codes (namespace 0): identical meaning in every contract.
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,

    // Contract-specific codes live in this crate's block (namespace 9,
    // base 0x90000); local codes keep their pre-standardisation values.
    ProjectRequired = 589_828,
    QuantityMustBePositive = 589_829,
    QuantityTooLarge = 589_830,
    PriceMustBePositive = 589_831,
    DeliveryMustBeFuture = 589_832,
    ContractNotFound = 589_833,
    ContractNotOpen = 589_834,
    InvalidSettlement = 589_835,
    InvalidCarryRate = 589_836,
    SellerCannotMatchOwnContract = 589_837,
    PositionNotFound = 589_838,
    PositionNotOpen = 589_839,
    InsufficientCollateral = 589_840,
    PositionNotExpired = 589_841,
    PositionLiquidatable = 589_842,
    PositionHealthy = 589_843,
    InvalidCollateral = 589_844,
    /// No oracle address has been configured for settlement.
    OracleNotConfigured = 589_845,
    /// The oracle price is older than the allowed staleness window.
    StaleOraclePrice = 589_846,
    /// The contract term has not ended yet, so it cannot be expired.
    ContractNotExpired = 589_847,
    /// The supplied current year is before the delivery year.
    InvalidCurrentYear = 589_848,
    /// The contract term has ended and the contract can no longer be settled.
    ContractExpired = 589_849,
}

/// Mirrors `carbon_price_oracle::PriceUpdate`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceUpdate {
    pub price_scaled: i128,
    pub timestamp: u64,
    pub source: Address,
}

/// The subset of the `carbon-price-oracle` interface used for settlement.
#[contractclient(name = "PriceOracleClient")]
pub trait PriceOracle {
    fn get_price(env: Env) -> PriceUpdate;
    fn is_stale(env: Env) -> bool;
}

// Checked against the workspace allocation at compile time: shared variants must
// equal their canonical registry code, and every contract-specific variant must
// sit at its documented local offset inside this crate's block.
const _: () = {
    assert!(FuturesError::AlreadyInitialized as u32 == HarvestaError::AlreadyInitialized as u32);
    assert!(FuturesError::NotInitialized as u32 == HarvestaError::NotInitialized as u32);
    assert!(FuturesError::Unauthorized as u32 == HarvestaError::Unauthorized as u32);

    assert!(FuturesError::ProjectRequired as u32 == standard::global_code(CRATE_INDEX, 4));
    assert!(FuturesError::QuantityMustBePositive as u32 == standard::global_code(CRATE_INDEX, 5));
    assert!(FuturesError::QuantityTooLarge as u32 == standard::global_code(CRATE_INDEX, 6));
    assert!(FuturesError::PriceMustBePositive as u32 == standard::global_code(CRATE_INDEX, 7));
    assert!(FuturesError::DeliveryMustBeFuture as u32 == standard::global_code(CRATE_INDEX, 8));
    assert!(FuturesError::ContractNotFound as u32 == standard::global_code(CRATE_INDEX, 9));
    assert!(FuturesError::ContractNotOpen as u32 == standard::global_code(CRATE_INDEX, 10));
    assert!(FuturesError::InvalidSettlement as u32 == standard::global_code(CRATE_INDEX, 11));
    assert!(FuturesError::InvalidCarryRate as u32 == standard::global_code(CRATE_INDEX, 12));
    assert!(
        FuturesError::SellerCannotMatchOwnContract as u32 == standard::global_code(CRATE_INDEX, 13)
    );
    assert!(FuturesError::PositionNotFound as u32 == standard::global_code(CRATE_INDEX, 14));
    assert!(FuturesError::PositionNotOpen as u32 == standard::global_code(CRATE_INDEX, 15));
    assert!(FuturesError::InsufficientCollateral as u32 == standard::global_code(CRATE_INDEX, 16));
    assert!(FuturesError::PositionNotExpired as u32 == standard::global_code(CRATE_INDEX, 17));
    assert!(FuturesError::PositionLiquidatable as u32 == standard::global_code(CRATE_INDEX, 18));
    assert!(FuturesError::PositionHealthy as u32 == standard::global_code(CRATE_INDEX, 19));
    assert!(FuturesError::InvalidCollateral as u32 == standard::global_code(CRATE_INDEX, 20));
    assert!(FuturesError::OracleNotConfigured as u32 == standard::global_code(CRATE_INDEX, 21));
    assert!(FuturesError::StaleOraclePrice as u32 == standard::global_code(CRATE_INDEX, 22));
    assert!(FuturesError::ContractNotExpired as u32 == standard::global_code(CRATE_INDEX, 23));
    assert!(FuturesError::InvalidCurrentYear as u32 == standard::global_code(CRATE_INDEX, 24));
    assert!(FuturesError::ContractExpired as u32 == standard::global_code(CRATE_INDEX, 25));
};

/// Every variant of [`FuturesError`], in declaration order.
pub const ALL_ERRORS: &[FuturesError] = &[
    FuturesError::AlreadyInitialized,
    FuturesError::NotInitialized,
    FuturesError::Unauthorized,
    FuturesError::ProjectRequired,
    FuturesError::QuantityMustBePositive,
    FuturesError::QuantityTooLarge,
    FuturesError::PriceMustBePositive,
    FuturesError::DeliveryMustBeFuture,
    FuturesError::ContractNotFound,
    FuturesError::ContractNotOpen,
    FuturesError::InvalidSettlement,
    FuturesError::InvalidCarryRate,
    FuturesError::SellerCannotMatchOwnContract,
    FuturesError::PositionNotFound,
    FuturesError::PositionNotOpen,
    FuturesError::InsufficientCollateral,
    FuturesError::PositionNotExpired,
    FuturesError::PositionLiquidatable,
    FuturesError::PositionHealthy,
    FuturesError::InvalidCollateral,
    FuturesError::OracleNotConfigured,
    FuturesError::StaleOraclePrice,
    FuturesError::ContractNotExpired,
    FuturesError::InvalidCurrentYear,
    FuturesError::ContractExpired,
];

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ContractStatus {
    Open,
    Matched,
    Settled,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FuturesQuote {
    pub project_id: Symbol,
    pub quantity_tonnes: i128,
    pub delivery_year: u32,
    pub years_to_delivery: u32,
    pub locked_price_per_ton: i128,
    pub notional_value: i128,
    pub annual_carry_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ForwardContract {
    pub id: u64,
    pub project_id: Symbol,
    pub seller: Address,
    pub buyer: Option<Address>,
    pub quantity_tonnes: i128,
    pub strike_price_per_ton: i128,
    pub delivery_year: u32,
    pub current_year: u32,
    pub status: ContractStatus,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PositionSide {
    Long,
    Short,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PositionStatus {
    Open,
    Liquidated,
    Settled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub id: u64,
    pub owner: Address,
    pub project_id: Symbol,
    pub side: PositionSide,
    pub quantity_tonnes: i128,
    pub entry_price_per_ton: i128,
    pub collateral: i128,
    pub delivery_year: u32,
    pub status: PositionStatus,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PositionHealth {
    pub position_id: u64,
    pub notional_value: i128,
    pub collateral: i128,
    pub unrealized_pnl: i128,
    pub equity: i128,
    pub health_ratio_bps: u32,
    pub liquidatable: bool,
    pub warning: bool,
}

#[contracttype]
enum DataKey {
    Config,
    NextContractId,
    Contract(u64),
    OpenContracts,
    NextPositionId,
    Position(u64),
    OpenPositions,
    PriceOracle,
}

#[contract]
pub struct CarbonFutures;

#[contractimpl]
impl CarbonFutures {
    pub fn initialize(env: Env, admin: Address) {
        if env.storage().instance().has(&DataKey::Config) {
            panic_with_error!(&env, FuturesError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::Config, &Config { admin });
    }

    /// Sets the `carbon-price-oracle` contract that prices liquidations and
    /// position settlements.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::NotInitialized`] before initialization, or
    /// [`FuturesError::Unauthorized`] when `admin` is not the stored admin.
    pub fn set_price_oracle(env: Env, admin: Address, oracle: Address) {
        admin.require_auth();
        let config: Config = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::NotInitialized));
        if config.admin != admin {
            panic_with_error!(&env, FuturesError::Unauthorized);
        }
        env.storage().instance().set(&DataKey::PriceOracle, &oracle);
    }

    /// Quotes a locked forward price and notional value for a delivery year.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::DeliveryMustBeFuture`],
    /// [`FuturesError::InvalidCarryRate`] or [`FuturesError::QuantityTooLarge`]
    /// when validation or arithmetic fails.
    pub fn quote(
        env: Env,
        project_id: Symbol,
        quantity_tonnes: i128,
        spot_price_per_ton: i128,
        delivery_year: u32,
        current_year: u32,
        annual_carry_bps: Option<u32>,
    ) -> FuturesQuote {
        Self::validate_quote(
            &env,
            project_id.clone(),
            quantity_tonnes,
            spot_price_per_ton,
            delivery_year,
            current_year,
            annual_carry_bps,
        )
        .unwrap_or_else(|err| panic_with_error!(&env, err));

        let carry_bps = annual_carry_bps.unwrap_or(DEFAULT_ANNUAL_CARRY_BPS);
        let years_to_delivery = delivery_year
            .checked_sub(current_year)
            .expect("delivery_year must be >= current_year");

        let multiplier = BPS_DENOMINATOR + (i128::from(carry_bps) * i128::from(years_to_delivery));
        let locked_price = spot_price_per_ton
            .checked_mul(multiplier)
            .and_then(|value| value.checked_div(BPS_DENOMINATOR))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::InvalidCarryRate));

        let notional_value = locked_price
            .checked_mul(quantity_tonnes)
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::QuantityTooLarge));

        FuturesQuote {
            project_id,
            quantity_tonnes,
            delivery_year,
            years_to_delivery,
            locked_price_per_ton: locked_price,
            notional_value,
            annual_carry_bps: carry_bps,
        }
    }

    /// Opens an unmatched forward contract. `current_year` must equal the
    /// ledger's UTC calendar year.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::InvalidCurrentYear`] when `current_year`
    /// does not match the ledger clock, or with quote validation errors.
    pub fn open_contract(
        env: Env,
        seller: Address,
        project_id: Symbol,
        quantity_tonnes: i128,
        spot_price_per_ton: i128,
        delivery_year: u32,
        current_year: u32,
    ) -> u64 {
        seller.require_auth();
        Self::require_ledger_year(&env, current_year);
        let quote = Self::quote(
            env.clone(),
            project_id,
            quantity_tonnes,
            spot_price_per_ton,
            delivery_year,
            current_year,
            None,
        );

        let next_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextContractId)
            .unwrap_or(0);
        let contract = ForwardContract {
            id: next_id,
            project_id: quote.project_id.clone(),
            seller: seller.clone(),
            buyer: None,
            quantity_tonnes: quote.quantity_tonnes,
            strike_price_per_ton: quote.locked_price_per_ton,
            delivery_year: quote.delivery_year,
            current_year,
            status: ContractStatus::Open,
            created_at: env.ledger().timestamp(),
        };

        env.storage()
            .persistent()
            .set(&DataKey::Contract(next_id), &contract);
        env.storage()
            .instance()
            .set(&DataKey::NextContractId, &(next_id + 1));
        Self::add_open_contract_id(&env, next_id);

        env.events().publish(
            (symbol_short!("opened"),),
            (
                next_id,
                seller,
                quote.project_id.clone(),
                quote.quantity_tonnes,
                quote.locked_price_per_ton,
                quote.delivery_year,
            ),
        );

        next_id
    }

    /// Matches an open forward contract against a buyer.
    ///
    /// The contract must still be open and its delivery year must not have
    /// passed. `years_to_delivery` is recomputed from the live ledger year so
    /// a contract opened in an earlier year reports the remaining carry years
    /// instead of the year recorded at open time.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::ContractExpired`] when the ledger clock has
    /// reached the delivery year, [`FuturesError::ContractNotFound`] when the
    /// contract does not exist, [`FuturesError::SellerCannotMatchOwnContract`]
    /// when the seller tries to match it, or [`FuturesError::ContractNotOpen`]
    /// when it was already matched or cancelled.
    pub fn match_contract(env: Env, buyer: Address, contract_id: u64) -> FuturesQuote {
        buyer.require_auth();
        let mut contract: ForwardContract = env
            .storage()
            .persistent()
            .get(&DataKey::Contract(contract_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::ContractNotFound));

        if buyer == contract.seller {
            panic_with_error!(&env, FuturesError::SellerCannotMatchOwnContract);
        }
        if contract.status != ContractStatus::Open {
            panic_with_error!(&env, FuturesError::ContractNotOpen);
        }
        let current_year = Self::ledger_year(&env);
        if current_year >= contract.delivery_year {
            panic_with_error!(&env, FuturesError::ContractExpired);
        }

        contract.buyer = Some(buyer.clone());
        contract.status = ContractStatus::Matched;
        env.storage()
            .persistent()
            .set(&DataKey::Contract(contract_id), &contract);
        Self::remove_open_contract_id(&env, contract_id);

        let years_to_delivery = contract.delivery_year - current_year;
        let notional_value = contract
            .strike_price_per_ton
            .checked_mul(contract.quantity_tonnes)
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::QuantityTooLarge));

        env.events().publish(
            (symbol_short!("matched"),),
            (
                contract_id,
                buyer,
                contract.quantity_tonnes,
                contract.strike_price_per_ton,
            ),
        );

        FuturesQuote {
            project_id: contract.project_id.clone(),
            quantity_tonnes: contract.quantity_tonnes,
            delivery_year: contract.delivery_year,
            years_to_delivery,
            locked_price_per_ton: contract.strike_price_per_ton,
            notional_value,
            annual_carry_bps: DEFAULT_ANNUAL_CARRY_BPS,
        }
    }

    /// Settles a matched forward contract once the ledger clock has reached its
    /// delivery year. Either counterparty may settle.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::Unauthorized`] for non-counterparties,
    /// [`FuturesError::InvalidSettlement`] when the contract is not matched, or
    /// [`FuturesError::ContractNotExpired`] before the delivery year.
    pub fn settle_contract(env: Env, caller: Address, contract_id: u64) {
        caller.require_auth();
        let mut contract: ForwardContract = env
            .storage()
            .persistent()
            .get(&DataKey::Contract(contract_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::ContractNotFound));

        let is_seller = caller == contract.seller;
        let is_buyer = contract.buyer == Some(caller.clone());
        if !is_seller && !is_buyer {
            panic_with_error!(&env, FuturesError::Unauthorized);
        }
        if contract.status != ContractStatus::Matched {
            panic_with_error!(&env, FuturesError::InvalidSettlement);
        }
        if Self::ledger_year(&env) < contract.delivery_year {
            panic_with_error!(&env, FuturesError::ContractNotExpired);
        }

        contract.status = ContractStatus::Settled;
        env.storage()
            .persistent()
            .set(&DataKey::Contract(contract_id), &contract);

        env.events()
            .publish((symbol_short!("settled"),), (contract_id, caller));
    }

    pub fn cancel_contract(env: Env, seller: Address, contract_id: u64) {
        seller.require_auth();
        let mut contract: ForwardContract = env
            .storage()
            .persistent()
            .get(&DataKey::Contract(contract_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::ContractNotFound));

        if contract.seller != seller || contract.status != ContractStatus::Open {
            panic_with_error!(&env, FuturesError::Unauthorized);
        }

        contract.status = ContractStatus::Cancelled;
        env.storage()
            .persistent()
            .set(&DataKey::Contract(contract_id), &contract);
        Self::remove_open_contract_id(&env, contract_id);

        env.events()
            .publish((symbol_short!("cancel"),), (contract_id, seller));
    }

    pub fn get_contract(env: Env, contract_id: u64) -> ForwardContract {
        env.storage()
            .persistent()
            .get(&DataKey::Contract(contract_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::ContractNotFound))
    }

    /// Returns the ids of every contract currently open for buyer matching,
    /// enabling buyers to discover hedging opportunities.
    ///
    /// # Panics
    ///
    /// Never panics; returns an empty vector when no contracts are open.
    pub fn get_open_contracts(env: Env) -> Vec<u64> {
        env.storage()
            .instance()
            .get(&DataKey::OpenContracts)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Opens a long or short forward position backed by collateral.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::InvalidCurrentYear`] when `current_year`
    /// does not match the ledger clock, [`FuturesError::InsufficientCollateral`]
    /// when the collateral does not cover the required margin, or with quote
    /// validation errors.
    #[allow(clippy::too_many_arguments)]
    pub fn open_position(
        env: Env,
        owner: Address,
        project_id: Symbol,
        side: PositionSide,
        quantity_tonnes: i128,
        entry_price_per_ton: i128,
        collateral: i128,
        delivery_year: u32,
        current_year: u32,
    ) -> u64 {
        owner.require_auth();
        Self::require_ledger_year(&env, current_year);
        let quote = Self::quote(
            env.clone(),
            project_id,
            quantity_tonnes,
            entry_price_per_ton,
            delivery_year,
            current_year,
            None,
        );

        if collateral <= 0 {
            panic_with_error!(&env, FuturesError::InvalidCollateral);
        }
        let required = quote
            .notional_value
            .checked_mul(i128::from(MAX_LEVERAGE_BPS))
            .and_then(|value| value.checked_div(BPS_DENOMINATOR))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::QuantityTooLarge));
        if collateral < required {
            panic_with_error!(&env, FuturesError::InsufficientCollateral);
        }

        let next_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextPositionId)
            .unwrap_or(0);
        let position = Position {
            id: next_id,
            owner: owner.clone(),
            project_id: quote.project_id.clone(),
            side: side.clone(),
            quantity_tonnes: quote.quantity_tonnes,
            entry_price_per_ton: quote.locked_price_per_ton,
            collateral,
            delivery_year: quote.delivery_year,
            status: PositionStatus::Open,
            created_at: env.ledger().timestamp(),
        };

        env.storage()
            .persistent()
            .set(&DataKey::Position(next_id), &position);
        env.storage()
            .instance()
            .set(&DataKey::NextPositionId, &(next_id + 1));
        Self::add_open_position_id(&env, next_id);

        env.events().publish(
            (symbol_short!("pos_open"),),
            (
                next_id,
                owner,
                quote.project_id,
                side,
                quote.quantity_tonnes,
                quote.locked_price_per_ton,
                collateral,
            ),
        );

        next_id
    }

    /// Computes the live collateral health ratio for an open position.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::PositionNotFound`] when the position does
    /// not exist.
    pub fn position_health(env: Env, position_id: u64, mark_price_per_ton: i128) -> PositionHealth {
        let position: Position = env
            .storage()
            .persistent()
            .get(&DataKey::Position(position_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::PositionNotFound));
        Self::compute_health(&env, &position, mark_price_per_ton)
    }

    /// Liquidates an open position whose health ratio has fallen below the
    /// maintenance threshold at the current oracle price.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::PositionHealthy`] when the position is not
    /// liquidatable, [`FuturesError::PositionNotOpen`] when already closed, or
    /// [`FuturesError::StaleOraclePrice`] when the oracle price has expired.
    pub fn liquidate_position(env: Env, caller: Address, position_id: u64) {
        caller.require_auth();
        let mut position: Position = env
            .storage()
            .persistent()
            .get(&DataKey::Position(position_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::PositionNotFound));

        if position.status != PositionStatus::Open {
            panic_with_error!(&env, FuturesError::PositionNotOpen);
        }
        let mark_price_per_ton = Self::oracle_price_per_ton(&env);
        let health = Self::compute_health(&env, &position, mark_price_per_ton);
        if !health.liquidatable {
            panic_with_error!(&env, FuturesError::PositionHealthy);
        }

        position.status = PositionStatus::Liquidated;
        env.storage()
            .persistent()
            .set(&DataKey::Position(position_id), &position);
        Self::remove_open_position_id(&env, position_id);

        env.events().publish(
            (Symbol::new(&env, "liquidated"),),
            (position_id, caller, health.health_ratio_bps),
        );
    }

    /// Settles an open position once the ledger clock has reached its delivery
    /// year, at the current oracle price.
    ///
    /// # Panics
    ///
    /// Panics with [`FuturesError::PositionNotExpired`] when the delivery year
    /// has not yet been reached, [`FuturesError::PositionNotOpen`] when the
    /// position is already closed, or [`FuturesError::StaleOraclePrice`] when
    /// the oracle price has expired.
    pub fn settle_position(env: Env, caller: Address, position_id: u64) -> PositionHealth {
        caller.require_auth();
        let mut position: Position = env
            .storage()
            .persistent()
            .get(&DataKey::Position(position_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::PositionNotFound));

        if position.owner != caller {
            panic_with_error!(&env, FuturesError::Unauthorized);
        }
        if position.status != PositionStatus::Open {
            panic_with_error!(&env, FuturesError::PositionNotOpen);
        }
        if Self::ledger_year(&env) < position.delivery_year {
            panic_with_error!(&env, FuturesError::PositionNotExpired);
        }

        let settlement_price_per_ton = Self::oracle_price_per_ton(&env);
        let health = Self::compute_health(&env, &position, settlement_price_per_ton);
        position.status = PositionStatus::Settled;
        env.storage()
            .persistent()
            .set(&DataKey::Position(position_id), &position);
        Self::remove_open_position_id(&env, position_id);

        env.events().publish(
            (Symbol::new(&env, "pos_settle"),),
            (
                position_id,
                caller,
                settlement_price_per_ton,
                health.unrealized_pnl,
            ),
        );

        health
    }

    pub fn get_position(env: Env, position_id: u64) -> Position {
        env.storage()
            .persistent()
            .get(&DataKey::Position(position_id))
            .unwrap_or_else(|| panic_with_error!(&env, FuturesError::PositionNotFound))
    }

    pub fn get_open_positions(env: Env) -> Vec<u64> {
        env.storage()
            .instance()
            .get(&DataKey::OpenPositions)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Reads the oracle price in cents per tonne, rejecting expired prices.
    fn oracle_price_per_ton(env: &Env) -> i128 {
        let oracle: Address = env
            .storage()
            .instance()
            .get(&DataKey::PriceOracle)
            .unwrap_or_else(|| panic_with_error!(env, FuturesError::OracleNotConfigured));
        let client = PriceOracleClient::new(env, &oracle);
        if client.is_stale() {
            panic_with_error!(env, FuturesError::StaleOraclePrice);
        }
        let price = client.get_price().price_scaled / ORACLE_UNITS_PER_CENT;
        if price <= 0 {
            panic_with_error!(env, FuturesError::PriceMustBePositive);
        }
        price
    }

    /// UTC calendar year of the current ledger timestamp.
    fn ledger_year(env: &Env) -> u32 {
        // Civil-from-days over 400-year eras whose years start on 1 March.
        let days = env.ledger().timestamp() / SECONDS_PER_DAY + 719_468;
        let era = days / 146_097;
        let day_of_era = days % 146_097;
        let year_of_era =
            (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        // Days 306 onwards are January and February of the next calendar year.
        let year = era * 400 + year_of_era + u64::from(day_of_year >= 306);
        u32::try_from(year).unwrap_or(u32::MAX)
    }

    /// State-changing entrypoints must price and margin against the ledger
    /// clock; a caller-supplied year is only accepted when it matches exactly.
    fn require_ledger_year(env: &Env, current_year: u32) {
        if current_year != Self::ledger_year(env) {
            panic_with_error!(env, FuturesError::InvalidCurrentYear);
        }
    }

    fn compute_health(env: &Env, position: &Position, mark_price_per_ton: i128) -> PositionHealth {
        let notional_value = position
            .entry_price_per_ton
            .checked_mul(position.quantity_tonnes)
            .unwrap_or_else(|| panic_with_error!(env, FuturesError::QuantityTooLarge));
        let price_delta = mark_price_per_ton
            .checked_sub(position.entry_price_per_ton)
            .unwrap_or_else(|| panic_with_error!(env, FuturesError::PriceMustBePositive));
        let raw_pnl = price_delta
            .checked_mul(position.quantity_tonnes)
            .unwrap_or_else(|| panic_with_error!(env, FuturesError::QuantityTooLarge));
        let unrealized_pnl = match position.side {
            PositionSide::Long => raw_pnl,
            PositionSide::Short => -raw_pnl,
        };
        let equity = position
            .collateral
            .checked_add(unrealized_pnl)
            .unwrap_or_else(|| panic_with_error!(env, FuturesError::QuantityTooLarge));

        let health_ratio_bps = if equity <= 0 {
            0
        } else {
            let ratio = equity
                .checked_mul(BPS_DENOMINATOR)
                .and_then(|value| value.checked_div(notional_value))
                .unwrap_or(0);
            u32::try_from(ratio).unwrap_or(u32::MAX)
        };

        let liquidatable = health_ratio_bps < MIN_HEALTH_RATIO_BPS;
        let warning = !liquidatable && health_ratio_bps < WARNING_HEALTH_RATIO_BPS;

        if warning {
            env.events().publish(
                (symbol_short!("risk_warn"),),
                (position.id, health_ratio_bps),
            );
        }

        PositionHealth {
            position_id: position.id,
            notional_value,
            collateral: position.collateral,
            unrealized_pnl,
            equity,
            health_ratio_bps,
            liquidatable,
            warning,
        }
    }

    fn add_open_position_id(env: &Env, id: u64) {
        let mut ids: Vec<u64> = env
            .storage()
            .instance()
            .get(&DataKey::OpenPositions)
            .unwrap_or_else(|| Vec::new(env));
        ids.push_back(id);
        env.storage().instance().set(&DataKey::OpenPositions, &ids);
    }

    fn remove_open_position_id(env: &Env, id: u64) {
        let ids: Vec<u64> = env
            .storage()
            .instance()
            .get(&DataKey::OpenPositions)
            .unwrap_or_else(|| Vec::new(env));
        let mut remaining: Vec<u64> = Vec::new(env);
        for existing in &ids {
            if existing != id {
                remaining.push_back(existing);
            }
        }
        env.storage()
            .instance()
            .set(&DataKey::OpenPositions, &remaining);
    }

    fn add_open_contract_id(env: &Env, id: u64) {
        let mut ids: Vec<u64> = env
            .storage()
            .instance()
            .get(&DataKey::OpenContracts)
            .unwrap_or_else(|| Vec::new(env));
        ids.push_back(id);
        env.storage().instance().set(&DataKey::OpenContracts, &ids);
    }

    fn remove_open_contract_id(env: &Env, id: u64) {
        let ids: Vec<u64> = env
            .storage()
            .instance()
            .get(&DataKey::OpenContracts)
            .unwrap_or_else(|| Vec::new(env));
        let mut remaining: Vec<u64> = Vec::new(env);
        for existing in &ids {
            if existing != id {
                remaining.push_back(existing);
            }
        }
        env.storage()
            .instance()
            .set(&DataKey::OpenContracts, &remaining);
    }

    fn validate_quote(
        _env: &Env,
        project_id: Symbol,
        quantity_tonnes: i128,
        spot_price_per_ton: i128,
        delivery_year: u32,
        current_year: u32,
        annual_carry_bps: Option<u32>,
    ) -> Result<(), FuturesError> {
        if project_id == symbol_short!("") {
            return Err(FuturesError::ProjectRequired);
        }
        if quantity_tonnes <= 0 {
            return Err(FuturesError::QuantityMustBePositive);
        }
        if quantity_tonnes > MAX_QUANTITY_TONNES {
            return Err(FuturesError::QuantityTooLarge);
        }
        if spot_price_per_ton <= 0 {
            return Err(FuturesError::PriceMustBePositive);
        }
        if delivery_year <= current_year {
            return Err(FuturesError::DeliveryMustBeFuture);
        }
        if let Some(carry_bps) = annual_carry_bps {
            if carry_bps > 10_000 {
                return Err(FuturesError::InvalidCarryRate);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use carbon_price_oracle::{CarbonPriceOracle, CarbonPriceOracleClient};
    use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
    use soroban_sdk::TryFromVal;

    /// 2026-01-01T00:00:00Z
    const START_2026: u64 = 1_767_225_600;
    /// 2028-01-01T00:00:00Z
    const DELIVERY_2028: u64 = 1_830_297_600;

    fn setup() -> (Env, Address, CarbonFuturesClient<'static>) {
        let env = Env::default();
        env.ledger().set_timestamp(START_2026);
        env.mock_all_auths();
        let contract_id = env.register_contract(None, CarbonFutures);
        let client = CarbonFuturesClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        client.initialize(&admin);
        (env, admin, client)
    }

    /// Publishes `cents_per_ton` through a real oracle wired to `client`.
    fn set_oracle_price(
        env: &Env,
        admin: &Address,
        client: &CarbonFuturesClient,
        cents_per_ton: i128,
    ) {
        let oracle_id = env.register_contract(None, CarbonPriceOracle);
        CarbonPriceOracleClient::new(env, &oracle_id)
            .initialize(admin, &(cents_per_ton * ORACLE_UNITS_PER_CENT));
        client.set_price_oracle(admin, &oracle_id);
    }

    #[test]
    fn ledger_year_matches_calendar_boundaries() {
        let env = Env::default();
        for (timestamp, year) in [
            (0, 1970),
            (951_782_400, 2000),   // 2000-02-29
            (978_307_199, 2000),   // 2000-12-31T23:59:59Z
            (978_307_200, 2001),   // 2001-01-01
            (1_835_395_200, 2028), // 2028-02-29
            (DELIVERY_2028 - 1, 2027),
            (DELIVERY_2028, 2028),
            (4_102_444_799, 2099), // 2099-12-31T23:59:59Z
            (4_102_444_800, 2100), // 2100-01-01
        ] {
            env.ledger().set_timestamp(timestamp);
            assert_eq!(CarbonFutures::ledger_year(&env), year, "at {timestamp}");
        }
    }

    #[test]
    fn open_contract_rejects_spoofed_current_year_without_mutating_state() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let project = Symbol::new(&env, "proj_001");

        // A stale year would overstate carry and lock in an inflated strike.
        let stale: soroban_sdk::Error = client
            .try_open_contract(&seller, &project, &100, &45_50, &2028, &2024)
            .expect_err("stale current year must be rejected")
            .unwrap();
        assert_eq!(stale, FuturesError::InvalidCurrentYear.into());

        // A future year would understate carry and undercharge margin.
        let future: soroban_sdk::Error = client
            .try_open_contract(&seller, &project, &100, &45_50, &2028, &2029)
            .expect_err("future current year must be rejected")
            .unwrap();
        assert_eq!(future, FuturesError::InvalidCurrentYear.into());

        assert_eq!(client.get_open_contracts().len(), 0);
        assert_eq!(
            client
                .try_get_contract(&0u64)
                .expect_err("no contract may be stored")
                .unwrap(),
            FuturesError::ContractNotFound.into()
        );
    }

    #[test]
    fn open_position_rejects_spoofed_current_year_without_mutating_state() {
        let (env, _admin, client) = setup();
        let trader = Address::generate(&env);
        let project = Symbol::new(&env, "proj_001");

        for spoofed_year in [2024u32, 2027u32] {
            let error: soroban_sdk::Error = client
                .try_open_position(
                    &trader,
                    &project,
                    &PositionSide::Long,
                    &100,
                    &45_50,
                    &1_000_000,
                    &2028,
                    &spoofed_year,
                )
                .expect_err("current year must match the ledger clock")
                .unwrap();
            assert_eq!(error, FuturesError::InvalidCurrentYear.into());
        }

        assert_eq!(client.get_open_positions().len(), 0);
        assert_eq!(
            client
                .try_get_position(&0u64)
                .expect_err("no position may be stored")
                .unwrap(),
            FuturesError::PositionNotFound.into()
        );
    }

    #[test]
    fn open_entrypoints_track_ledger_year_rollover() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let project = Symbol::new(&env, "proj_001");

        env.ledger().set_timestamp(DELIVERY_2028);
        assert_eq!(CarbonFutures::ledger_year(&env), 2028);

        let contract_id = client.open_contract(&seller, &project, &100, &45_50, &2029, &2028);
        assert_eq!(client.get_contract(&contract_id).current_year, 2028);
        assert_eq!(
            client
                .try_open_contract(&seller, &project, &100, &45_50, &2029, &2026)
                .expect_err("previous year is stale after rollover")
                .unwrap(),
            FuturesError::InvalidCurrentYear.into()
        );

        let quote = client.quote(&project, &100, &45_50, &2029, &2028, &None);
        assert_eq!(quote.years_to_delivery, 1);
    }

    #[test]
    fn quote_uses_forward_price_with_carry() {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register_contract(None, CarbonFutures);
        let client = CarbonFuturesClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        client.initialize(&admin);

        let quote = client.quote(
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
            &Some(500),
        );

        assert_eq!(quote.years_to_delivery, 2);
        assert_eq!(quote.locked_price_per_ton, 50_05);
        assert_eq!(quote.notional_value, 500_500);
    }

    #[test]
    fn open_and_match_contract_flow() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );

        let quote = client.match_contract(&buyer, &id);
        assert_eq!(quote.quantity_tonnes, 100);
        assert_eq!(quote.locked_price_per_ton, 50_05);

        let contract = client.get_contract(&id);
        assert_eq!(contract.status, ContractStatus::Matched);
        assert_eq!(contract.buyer, Some(buyer));
    }

    #[test]
    fn match_contract_reports_live_years_to_delivery() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );

        env.ledger().set_timestamp(DELIVERY_2028 - 86_400);
        let quote = client.match_contract(&buyer, &id);
        assert_eq!(quote.delivery_year, 2028);
        assert_eq!(quote.years_to_delivery, 1);
        assert_eq!(quote.locked_price_per_ton, 50_05);
        assert_eq!(quote.notional_value, 500_500);
    }

    #[test]
    fn match_contract_rejects_expired_contract_without_mutating_state() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        env.ledger().set_timestamp(DELIVERY_2028);

        let error: soroban_sdk::Error = client
            .try_match_contract(&buyer, &id)
            .expect_err("expired contract must not be matchable")
            .unwrap();
        assert_eq!(error, FuturesError::ContractExpired.into());
        let contract = client.get_contract(&id);
        assert_eq!(contract.status, ContractStatus::Open);
        assert_eq!(contract.buyer, None);
        assert!(client.get_open_contracts().contains(id));
    }

    #[test]
    fn reject_past_delivery_year() {
        let env = Env::default();
        let result = CarbonFutures::validate_quote(
            &env,
            Symbol::new(&env, "proj_001"),
            100,
            45_50,
            2026,
            2026,
            None,
        );

        assert_eq!(result, Err(FuturesError::DeliveryMustBeFuture));
    }

    // ---------- buyer discovery: get_open_contracts ----------

    #[test]
    fn get_open_contracts_lists_open_contracts_only() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let matched_id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        let cancelled_id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_002"),
            &50,
            &40_00,
            &2028,
            &2026,
        );
        let open_id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_003"),
            &75,
            &42_00,
            &2029,
            &2026,
        );

        client.match_contract(&buyer, &matched_id);
        client.cancel_contract(&seller, &cancelled_id);

        let open = client.get_open_contracts();
        assert_eq!(open.len(), 1);
        assert_eq!(open.get(0), Some(open_id));
    }

    #[test]
    fn get_open_contracts_empty_when_no_contracts_open() {
        let (_env, _admin, client) = setup();
        assert_eq!(client.get_open_contracts().len(), 0);
    }

    #[test]
    fn buyer_cannot_match_their_own_contract_when_seller_equals_buyer() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );

        let error: soroban_sdk::Error = client
            .try_match_contract(&seller, &id)
            .expect_err("seller must not match their own contract")
            .unwrap();
        assert_eq!(error, FuturesError::SellerCannotMatchOwnContract.into());
    }

    // ---------- lifecycle failure paths ----------

    #[test]
    fn buyer_cannot_match_cancelled_contract() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        client.cancel_contract(&seller, &id);

        let error: soroban_sdk::Error = client
            .try_match_contract(&buyer, &id)
            .expect_err("cancelled contract must not be matchable")
            .unwrap();
        assert_eq!(error, FuturesError::ContractNotOpen.into());
    }

    #[test]
    fn seller_cannot_cancel_after_match() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        client.match_contract(&buyer, &id);

        let error: soroban_sdk::Error = client
            .try_cancel_contract(&seller, &id)
            .expect_err("matched contract must not be cancellable")
            .unwrap();
        assert_eq!(error, FuturesError::Unauthorized.into());
    }

    #[test]
    fn buyer_can_settle_matched_contract() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        client.match_contract(&buyer, &id);
        env.ledger().set_timestamp(DELIVERY_2028);
        client.settle_contract(&buyer, &id);

        let contract = client.get_contract(&id);
        assert_eq!(contract.status, ContractStatus::Settled);
    }

    #[test]
    fn stranger_cannot_settle_contract() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);
        let stranger = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        client.match_contract(&buyer, &id);

        let error: soroban_sdk::Error = client
            .try_settle_contract(&stranger, &id)
            .expect_err("only counterparties may settle")
            .unwrap();
        assert_eq!(error, FuturesError::Unauthorized.into());
    }

    #[test]
    fn cannot_settle_twice() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        client.match_contract(&buyer, &id);
        env.ledger().set_timestamp(DELIVERY_2028);
        client.settle_contract(&seller, &id);

        let error: soroban_sdk::Error = client
            .try_settle_contract(&buyer, &id)
            .expect_err("settled contract must not settle again")
            .unwrap();
        assert_eq!(error, FuturesError::InvalidSettlement.into());
    }

    #[test]
    fn unknown_contract_id_panics() {
        let (_env, _admin, client) = setup();
        let error: soroban_sdk::Error = client
            .try_get_contract(&999u64)
            .expect_err("unknown contract must not resolve")
            .unwrap();
        assert_eq!(error, FuturesError::ContractNotFound.into());
    }

    #[test]
    fn initialize_twice_panics() {
        let (_env, admin, client) = setup();
        let error: soroban_sdk::Error = client
            .try_initialize(&admin)
            .expect_err("double initialization must be rejected")
            .unwrap();
        assert_eq!(error, FuturesError::AlreadyInitialized.into());
    }

    // ---------- quote input validation ----------

    #[test]
    fn quote_rejects_invalid_carry_rate() {
        let (env, _admin, client) = setup();
        let error: soroban_sdk::Error = client
            .try_quote(
                &Symbol::new(&env, "proj_001"),
                &100,
                &45_50,
                &2028,
                &2026,
                &Some(10_001u32),
            )
            .expect_err("carry rate above 10000 bps must be rejected")
            .unwrap();
        assert_eq!(error, FuturesError::InvalidCarryRate.into());
    }

    #[test]
    fn quote_rejects_zero_quantity_and_zero_price() {
        let (env, _admin, client) = setup();

        let error: soroban_sdk::Error = client
            .try_quote(
                &Symbol::new(&env, "proj_001"),
                &0i128,
                &45_50,
                &2028,
                &2026,
                &None,
            )
            .expect_err("zero quantity must be rejected")
            .unwrap();
        assert_eq!(error, FuturesError::QuantityMustBePositive.into());

        let error: soroban_sdk::Error = client
            .try_quote(
                &Symbol::new(&env, "proj_001"),
                &100,
                &0i128,
                &2028,
                &2026,
                &None,
            )
            .expect_err("zero price must be rejected")
            .unwrap();
        assert_eq!(error, FuturesError::PriceMustBePositive.into());
    }

    #[test]
    fn open_contract_rejects_past_delivery_year() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);

        let error: soroban_sdk::Error = client
            .try_open_contract(
                &seller,
                &Symbol::new(&env, "proj_001"),
                &100,
                &45_50,
                &2026,
                &2026,
            )
            .expect_err("delivery year must be in the future")
            .unwrap();
        assert_eq!(error, FuturesError::DeliveryMustBeFuture.into());
    }

    // ---------- events ----------

    fn has_event(env: &Env, topic: &str) -> bool {
        env.events().all().iter().any(|(_contract, topics, _data)| {
            topics
                .get(0)
                .is_some_and(|t| Symbol::try_from_val(env, &t).unwrap() == Symbol::new(env, topic))
        })
    }

    #[test]
    fn open_match_settle_emit_lifecycle_events() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);
        let buyer = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        assert!(has_event(&env, "opened"));

        client.match_contract(&buyer, &id);
        assert!(has_event(&env, "matched"));

        env.ledger().set_timestamp(DELIVERY_2028);
        client.settle_contract(&seller, &id);
        assert!(has_event(&env, "settled"));
    }

    #[test]
    fn cancel_emits_event() {
        let (env, _admin, client) = setup();
        let seller = Address::generate(&env);

        let id = client.open_contract(
            &seller,
            &Symbol::new(&env, "proj_001"),
            &100,
            &45_50,
            &2028,
            &2026,
        );
        client.cancel_contract(&seller, &id);
        assert!(has_event(&env, "cancel"));
    }

    // ---------- end-to-end hedging flow from the issue ----------

    #[test]
    fn full_lifecycle_farmer_locks_in_price_buyer_hedges() {
        let (env, _admin, client) = setup();
        let farmer = Address::generate(&env);
        let buyer = Address::generate(&env);

        // Farmer locks in next season's price.
        let id = client.open_contract(
            &farmer,
            &Symbol::new(&env, "proj_001"),
            &500,
            &45_50,
            &2028,
            &2026,
        );
        assert_eq!(client.get_open_contracts().len(), 1);

        // Buyer discovers the open contract and hedges.
        let open = client.get_open_contracts();
        assert_eq!(open.get(0), Some(id));
        let quote = client.match_contract(&buyer, &id);
        assert_eq!(quote.locked_price_per_ton, 50_05);
        assert_eq!(quote.notional_value, 2_502_500);
        assert_eq!(client.get_open_contracts().len(), 0);

        // Delivery season arrives; either party settles.
        env.ledger().set_timestamp(DELIVERY_2028);
        client.settle_contract(&buyer, &id);
        let contract = client.get_contract(&id);
        assert_eq!(contract.status, ContractStatus::Settled);
        assert_eq!(contract.buyer, Some(buyer));
        assert_eq!(contract.strike_price_per_ton, 50_05);
    }

    // ---------- forward positions: collateral, health, liquidation ----------

    #[test]
    fn open_long_and_short_positions() {
        let (env, _admin, client) = setup();
        let trader = Address::generate(&env);

        let long_id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_001"),
            &PositionSide::Long,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );
        let short_id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_002"),
            &PositionSide::Short,
            &50,
            &40_00,
            &300_000,
            &2028,
            &2026,
        );

        let long = client.get_position(&long_id);
        assert_eq!(long.side, PositionSide::Long);
        assert_eq!(long.status, PositionStatus::Open);
        assert_eq!(long.entry_price_per_ton, 50_05);

        let short = client.get_position(&short_id);
        assert_eq!(short.side, PositionSide::Short);
        assert_eq!(client.get_open_positions().len(), 2);
        assert!(has_event(&env, "pos_open"));
    }

    #[test]
    fn open_position_requires_sufficient_collateral() {
        let (env, _admin, client) = setup();
        let trader = Address::generate(&env);

        let error: soroban_sdk::Error = client
            .try_open_position(
                &trader,
                &Symbol::new(&env, "proj_001"),
                &PositionSide::Long,
                &100,
                &45_50,
                &100,
                &2028,
                &2026,
            )
            .expect_err("under-collateralized position must be rejected")
            .unwrap();
        assert_eq!(error, FuturesError::InsufficientCollateral.into());
    }

    #[test]
    fn health_ratio_reflects_unrealized_pnl() {
        let (env, _admin, client) = setup();
        let trader = Address::generate(&env);

        let id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_001"),
            &PositionSide::Long,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );

        // Entry price is 50_05; mark at 55_00 -> +495 pnl.
        let health = client.position_health(&id, &55_00);
        assert_eq!(health.notional_value, 500_500);
        assert_eq!(health.unrealized_pnl, 49_500);
        assert_eq!(health.equity, 649_500);
        assert_eq!(health.health_ratio_bps, 12_977);
        assert!(!health.liquidatable);
        assert!(health.warning);

        // Short position profits when price falls.
        let short_id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_002"),
            &PositionSide::Short,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );
        let short_health = client.position_health(&short_id, &45_00);
        assert!(short_health.unrealized_pnl > 0);
    }

    #[test]
    fn approaching_liquidation_emits_risk_warning() {
        let (env, _admin, client) = setup();
        let trader = Address::generate(&env);

        let id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_001"),
            &PositionSide::Long,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );

        // Mark at 49_00 -> -10_500 pnl, equity 589_500 -> 11_778 bps (< 120%).
        let health = client.position_health(&id, &49_00);
        assert!(health.liquidatable);
        assert!(!health.warning);

        // Mark at 49_50 -> -5_500 pnl, equity 594_500 -> 11_878 bps.
        // Use a milder drop to land in the warning band: 49_80 -> -2_500 pnl,
        // equity 597_500 -> 11_938 bps still liquidatable; instead raise
        // collateral so the warning band is reachable.
        let warn_id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_002"),
            &PositionSide::Long,
            &100,
            &45_50,
            &750_000,
            &2028,
            &2026,
        );
        // equity 750_000 - 25_000 = 725_000 -> 14_485 bps (warning band).
        let warn_health = client.position_health(&warn_id, &47_55);
        assert!(warn_health.warning);
        assert!(!warn_health.liquidatable);
        assert!(has_event(&env, "risk_warn"));
    }

    #[test]
    fn liquidate_position_below_threshold() {
        let (env, admin, client) = setup();
        let trader = Address::generate(&env);
        let liquidator = Address::generate(&env);

        let id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_001"),
            &PositionSide::Long,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );

        set_oracle_price(&env, &admin, &client, 55_00);
        let error: soroban_sdk::Error = client
            .try_liquidate_position(&liquidator, &id)
            .expect_err("healthy position must not be liquidated")
            .unwrap();
        assert_eq!(error, FuturesError::PositionHealthy.into());

        set_oracle_price(&env, &admin, &client, 40_00);
        client.liquidate_position(&liquidator, &id);
        let position = client.get_position(&id);
        assert_eq!(position.status, PositionStatus::Liquidated);
        assert_eq!(client.get_open_positions().len(), 0);
        assert!(has_event(&env, "liquidated"));
    }

    #[test]
    fn settle_position_requires_expiry() {
        let (env, admin, client) = setup();
        let trader = Address::generate(&env);

        let id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_001"),
            &PositionSide::Long,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );

        let error: soroban_sdk::Error = client
            .try_settle_position(&trader, &id)
            .expect_err("position must not settle before expiry")
            .unwrap();
        assert_eq!(error, FuturesError::PositionNotExpired.into());

        env.ledger().set_timestamp(DELIVERY_2028);
        set_oracle_price(&env, &admin, &client, 52_00);
        let health = client.settle_position(&trader, &id);
        assert_eq!(health.unrealized_pnl, 19_500);
        let position = client.get_position(&id);
        assert_eq!(position.status, PositionStatus::Settled);
        assert_eq!(client.get_open_positions().len(), 0);
        assert!(has_event(&env, "pos_settle"));
    }

    #[test]
    fn stranger_cannot_settle_position() {
        let (env, _admin, client) = setup();
        let trader = Address::generate(&env);
        let stranger = Address::generate(&env);

        let id = client.open_position(
            &trader,
            &Symbol::new(&env, "proj_001"),
            &PositionSide::Long,
            &100,
            &45_50,
            &600_000,
            &2028,
            &2026,
        );

        let error: soroban_sdk::Error = client
            .try_settle_position(&stranger, &id)
            .expect_err("only the position owner may settle")
            .unwrap();
        assert_eq!(error, FuturesError::Unauthorized.into());
    }

    #[test]
    fn error_codes_are_unique_and_owned_by_this_crate() {
        let block = standard::crate_range(CRATE_INDEX);
        for error in ALL_ERRORS {
            let code = *error as u32;
            assert!(
                standard::is_shared(code) || block.contains(code),
                "error code {} is neither shared nor inside this crate's block",
                code
            );
        }
        for (index, error) in ALL_ERRORS.iter().enumerate() {
            for other in &ALL_ERRORS[index + 1..] {
                assert_ne!(*error as u32, *other as u32, "duplicate error code");
            }
        }
    }
}
