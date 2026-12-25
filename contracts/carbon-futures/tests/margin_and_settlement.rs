//! Margin liquidation and settlement tests (#1975).
//!
//! These run the real `carbon-futures` and `carbon-price-oracle` contracts
//! together and drive time exclusively through the ledger timestamp.
//! Prices are in cents per tonne, so `50_05` is $50.05.
#![allow(clippy::inconsistent_digit_grouping, clippy::needless_pass_by_value)]

use carbon_futures::{
    CarbonFutures, CarbonFuturesClient, ContractStatus, FuturesError, PositionSide, PositionStatus,
};
use carbon_price_oracle::{CarbonPriceOracle, CarbonPriceOracleClient};
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke};
use soroban_sdk::{Address, Env, Error, IntoVal, InvokeError, Symbol, TryFromVal};

/// 2026-01-01T00:00:00Z
const START_2026: u64 = 1_767_225_600;
/// 2028-01-01T00:00:00Z
const DELIVERY_2028: u64 = 1_830_297_600;
/// Matches the oracle's `MAX_STALENESS_SECONDS`.
const ORACLE_MAX_AGE: u64 = 3_600;
/// Oracle prices carry 6 decimals, i.e. 10,000 units per cent.
const ORACLE_UNITS_PER_CENT: i128 = 10_000;

const QUANTITY: i128 = 100;
const SPOT: i128 = 45_50;
/// `SPOT` plus two years of 5% carry.
const ENTRY: i128 = 50_05;
/// 150% of the 500,500 entry notional.
const COLLATERAL: i128 = 750_750;

struct Market {
    env: Env,
    admin: Address,
    trader: Address,
    futures: CarbonFuturesClient<'static>,
    oracle: CarbonPriceOracleClient<'static>,
}

impl Market {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START_2026);

        let futures = CarbonFuturesClient::new(&env, &env.register_contract(None, CarbonFutures));
        let oracle =
            CarbonPriceOracleClient::new(&env, &env.register_contract(None, CarbonPriceOracle));
        let admin = Address::generate(&env);
        futures.initialize(&admin);
        oracle.initialize(&admin, &(ENTRY * ORACLE_UNITS_PER_CENT));
        futures.set_price_oracle(&admin, &oracle.address);

        let trader = Address::generate(&env);
        Self {
            env,
            admin,
            trader,
            futures,
            oracle,
        }
    }

    fn submit_price(&self, cents_per_ton: i128) {
        self.oracle
            .submit_price(&self.admin, &(cents_per_ton * ORACLE_UNITS_PER_CENT));
    }

    fn open(&self, side: PositionSide) -> u64 {
        self.futures.open_position(
            &self.trader,
            &Symbol::new(&self.env, "proj_001"),
            &side,
            &QUANTITY,
            &SPOT,
            &COLLATERAL,
            &2028,
            &2026,
        )
    }

    /// Opens a forward contract; returns its id and the seller.
    fn open_forward(&self) -> (u64, Address) {
        let seller = Address::generate(&self.env);
        let id = self.futures.open_contract(
            &seller,
            &Symbol::new(&self.env, "proj_001"),
            &QUANTITY,
            &SPOT,
            &2028,
            &2026,
        );
        (id, seller)
    }

    fn has_event(&self, topic: &str) -> bool {
        let expected = Symbol::new(&self.env, topic);
        self.env.events().all().iter().any(|(contract, topics, _)| {
            contract == self.futures.address
                && topics
                    .get(0)
                    .and_then(|t| Symbol::try_from_val(&self.env, &t).ok())
                    == Some(expected.clone())
        })
    }

    fn assert_still_open(&self, id: u64) {
        assert_eq!(self.futures.get_position(&id).status, PositionStatus::Open);
        assert!(self.futures.get_open_positions().contains(id));
    }
}

/// Asserts that a `try_*` call failed with exactly `expected`.
#[track_caller]
fn assert_rejected<T, C>(
    result: Result<Result<T, C>, Result<Error, InvokeError>>,
    expected: FuturesError,
) {
    match result {
        Err(Ok(error)) => assert_eq!(error, expected.into()),
        Err(Err(error)) => panic!("expected {expected:?}, host aborted with {error:?}"),
        Ok(_) => panic!("expected {expected:?}, call succeeded"),
    }
}

// ---------- opening ----------

#[test]
fn open_position_records_entry_price_and_ledger_time() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);

    let position = m.futures.get_position(&id);
    assert_eq!(position.owner, m.trader);
    assert_eq!(position.entry_price_per_ton, ENTRY);
    assert_eq!(position.collateral, COLLATERAL);
    assert_eq!(position.created_at, START_2026);
    m.assert_still_open(id);
}

#[test]
fn open_position_enforces_the_exact_margin_boundary() {
    let m = Market::new();
    let open_with = |collateral: i128| {
        m.futures.try_open_position(
            &m.trader,
            &Symbol::new(&m.env, "proj_001"),
            &PositionSide::Long,
            &QUANTITY,
            &SPOT,
            &collateral,
            &2028,
            &2026,
        )
    };

    assert_rejected(open_with(0), FuturesError::InvalidCollateral);
    assert_rejected(
        open_with(ENTRY * QUANTITY - 1),
        FuturesError::InsufficientCollateral,
    );
    assert!(open_with(ENTRY * QUANTITY).is_ok());
}

// ---------- margin calls and liquidation ----------

#[test]
fn margin_call_warns_before_liquidation() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);

    // Exactly 150%: no warning yet.
    let health = m.futures.position_health(&id, &ENTRY);
    assert_eq!(health.health_ratio_bps, 15_000);
    assert!(!health.warning && !health.liquidatable);
    assert!(!m.has_event("risk_warn"));

    // Below 150% but above 120%: margin call, not yet liquidatable.
    m.submit_price(45_00);
    let health = m.futures.position_health(&id, &45_00);
    assert!(health.warning && !health.liquidatable);
    assert!(m.has_event("risk_warn"));
    assert_rejected(
        m.futures
            .try_liquidate_position(&Address::generate(&m.env), &id),
        FuturesError::PositionHealthy,
    );
    m.assert_still_open(id);
}

#[test]
fn long_is_liquidated_only_once_oracle_breaches_maintenance_margin() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);
    let liquidator = Address::generate(&m.env);

    // $35.04 leaves equity 600,650 on a 500,500 notional: exactly 12,000 bps.
    m.submit_price(35_04);
    assert_rejected(
        m.futures.try_liquidate_position(&liquidator, &id),
        FuturesError::PositionHealthy,
    );
    m.assert_still_open(id);

    // One cent lower leaves equity 600,550: 11,998 bps.
    m.submit_price(35_03);
    m.futures.liquidate_position(&liquidator, &id);
    assert!(m.has_event("liquidated"));
    assert_eq!(
        m.futures.get_position(&id).status,
        PositionStatus::Liquidated
    );
    assert!(m.futures.get_open_positions().is_empty());
}

#[test]
fn short_is_liquidated_when_oracle_price_rises() {
    let m = Market::new();
    let short = m.open(PositionSide::Short);
    let long = m.open(PositionSide::Long);
    let liquidator = Address::generate(&m.env);

    m.submit_price(65_06);
    assert_rejected(
        m.futures.try_liquidate_position(&liquidator, &short),
        FuturesError::PositionHealthy,
    );

    m.submit_price(65_07);
    m.futures.liquidate_position(&liquidator, &short);
    assert_eq!(
        m.futures.get_position(&short).status,
        PositionStatus::Liquidated
    );
    // The same move is a gain for the opposite side.
    assert_rejected(
        m.futures.try_liquidate_position(&liquidator, &long),
        FuturesError::PositionHealthy,
    );
    m.assert_still_open(long);
}

#[test]
fn liquidated_position_cannot_be_closed_again() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);
    m.submit_price(30_00);
    m.futures.liquidate_position(&m.trader, &id);

    assert_rejected(
        m.futures.try_liquidate_position(&m.trader, &id),
        FuturesError::PositionNotOpen,
    );
    m.env.ledger().set_timestamp(DELIVERY_2028);
    m.submit_price(ENTRY);
    assert_rejected(
        m.futures.try_settle_position(&m.trader, &id),
        FuturesError::PositionNotOpen,
    );
}

// ---------- oracle freshness and access ----------

#[test]
fn liquidation_rejects_expired_oracle_price() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);
    m.submit_price(30_00);

    m.env
        .ledger()
        .set_timestamp(START_2026 + ORACLE_MAX_AGE + 1);
    assert_rejected(
        m.futures.try_liquidate_position(&m.trader, &id),
        FuturesError::StaleOraclePrice,
    );
    m.assert_still_open(id);

    // A price is still valid at exactly its maximum age.
    m.env.ledger().set_timestamp(START_2026 + ORACLE_MAX_AGE);
    m.futures.liquidate_position(&m.trader, &id);
}

#[test]
fn settlement_rejects_expired_oracle_price_until_refreshed() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);

    // The delivery year has arrived, but the last price dates from 2026.
    m.env.ledger().set_timestamp(DELIVERY_2028);
    assert_rejected(
        m.futures.try_settle_position(&m.trader, &id),
        FuturesError::StaleOraclePrice,
    );
    m.assert_still_open(id);

    m.submit_price(52_00);
    assert_eq!(
        m.futures.settle_position(&m.trader, &id).unrealized_pnl,
        19_500
    );
}

#[test]
fn liquidation_and_settlement_require_a_configured_oracle() {
    let m = Market::new();
    let futures = CarbonFuturesClient::new(&m.env, &m.env.register_contract(None, CarbonFutures));
    futures.initialize(&m.admin);
    let id = futures.open_position(
        &m.trader,
        &Symbol::new(&m.env, "proj_001"),
        &PositionSide::Long,
        &QUANTITY,
        &SPOT,
        &COLLATERAL,
        &2028,
        &2026,
    );

    assert_rejected(
        futures.try_liquidate_position(&m.trader, &id),
        FuturesError::OracleNotConfigured,
    );
    m.env.ledger().set_timestamp(DELIVERY_2028);
    assert_rejected(
        futures.try_settle_position(&m.trader, &id),
        FuturesError::OracleNotConfigured,
    );
}

#[test]
fn only_the_admin_can_replace_the_oracle() {
    let m = Market::new();
    let attacker = Address::generate(&m.env);
    let rogue_oracle = Address::generate(&m.env);

    assert_rejected(
        m.futures.try_set_price_oracle(&attacker, &rogue_oracle),
        FuturesError::Unauthorized,
    );

    // Naming the admin without the admin's signature fails too.
    m.env.set_auths(&[]);
    assert!(m
        .futures
        .try_set_price_oracle(&m.admin, &rogue_oracle)
        .is_err());
}

// ---------- cash settlement of positions ----------

#[test]
fn position_settles_from_the_first_second_of_the_delivery_year() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);

    m.env.ledger().set_timestamp(DELIVERY_2028 - 1);
    m.submit_price(52_00);
    assert_rejected(
        m.futures.try_settle_position(&m.trader, &id),
        FuturesError::PositionNotExpired,
    );
    m.assert_still_open(id);

    m.env.ledger().set_timestamp(DELIVERY_2028);
    m.futures.settle_position(&m.trader, &id);
    assert!(m.has_event("pos_settle"));
    assert_eq!(m.futures.get_position(&id).status, PositionStatus::Settled);
    assert!(m.futures.get_open_positions().is_empty());
    assert_rejected(
        m.futures.try_settle_position(&m.trader, &id),
        FuturesError::PositionNotOpen,
    );
}

#[test]
fn cash_settlement_is_zero_sum_between_long_and_short() {
    let m = Market::new();
    let long = m.open(PositionSide::Long);
    let short = m.open(PositionSide::Short);

    m.env.ledger().set_timestamp(DELIVERY_2028);
    m.submit_price(52_00);
    let long = m.futures.settle_position(&m.trader, &long);
    let short = m.futures.settle_position(&m.trader, &short);

    assert_eq!(long.unrealized_pnl, 19_500);
    assert_eq!(long.equity, COLLATERAL + 19_500);
    assert_eq!(short.unrealized_pnl, -19_500);
    assert_eq!(short.equity, COLLATERAL - 19_500);
}

#[test]
fn position_settlement_requires_the_owner_and_their_signature() {
    let m = Market::new();
    let id = m.open(PositionSide::Long);
    let stranger = Address::generate(&m.env);
    m.env.ledger().set_timestamp(DELIVERY_2028);
    m.submit_price(52_00);

    assert_rejected(
        m.futures.try_settle_position(&stranger, &id),
        FuturesError::Unauthorized,
    );

    // The stranger signs, but passes the owner's address as the caller.
    let args = (m.trader.clone(), id).into_val(&m.env);
    m.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &m.futures.address,
            fn_name: "settle_position",
            args,
            sub_invokes: &[],
        },
    }]);
    assert!(m.futures.try_settle_position(&m.trader, &id).is_err());
    m.assert_still_open(id);
}

// ---------- physical settlement of forward contracts ----------

#[test]
fn forward_contract_match_uses_live_ledger_year() {
    let m = Market::new();
    let (id, _seller) = m.open_forward();
    let buyer = Address::generate(&m.env);

    // The contract was opened as a two-year forward in 2026, but matching in
    // 2027 must report the remaining one year of carry.
    m.env.ledger().set_timestamp(DELIVERY_2028 - 86_400);
    let quote = m.futures.match_contract(&buyer, &id);

    assert_eq!(quote.years_to_delivery, 1);
    assert_eq!(quote.locked_price_per_ton, ENTRY);
    assert_eq!(quote.notional_value, ENTRY * QUANTITY);
    let contract = m.futures.get_contract(&id);
    assert_eq!(contract.current_year, 2026);
    assert_eq!(contract.buyer, Some(buyer));
    assert_eq!(contract.status, ContractStatus::Matched);
    assert!(!m.futures.get_open_contracts().contains(id));
}

#[test]
fn expired_open_forward_contract_cannot_be_matched() {
    let m = Market::new();
    let (id, seller) = m.open_forward();
    let buyer = Address::generate(&m.env);

    m.env.ledger().set_timestamp(DELIVERY_2028);
    assert_rejected(
        m.futures.try_match_contract(&buyer, &id),
        FuturesError::ContractExpired,
    );

    let contract = m.futures.get_contract(&id);
    assert_eq!(contract.status, ContractStatus::Open);
    assert_eq!(contract.buyer, None);
    assert!(m.futures.get_open_contracts().contains(id));
    assert_rejected(
        m.futures.try_match_contract(&seller, &id),
        FuturesError::SellerCannotMatchOwnContract,
    );
}

#[test]
fn forward_contract_settles_only_from_its_delivery_year() {
    let m = Market::new();
    let (id, seller) = m.open_forward();
    let buyer = Address::generate(&m.env);
    m.futures.match_contract(&buyer, &id);

    m.env.ledger().set_timestamp(DELIVERY_2028 - 1);
    for party in [&seller, &buyer] {
        assert_rejected(
            m.futures.try_settle_contract(party, &id),
            FuturesError::ContractNotExpired,
        );
    }
    assert_eq!(m.futures.get_contract(&id).status, ContractStatus::Matched);

    // Delivery is at the locked strike, so no oracle price is needed.
    m.env.ledger().set_timestamp(DELIVERY_2028);
    assert!(m.oracle.is_stale());
    m.futures.settle_contract(&buyer, &id);
    assert!(m.has_event("settled"));
    let contract = m.futures.get_contract(&id);
    assert_eq!(contract.status, ContractStatus::Settled);
    assert_eq!(contract.strike_price_per_ton, ENTRY);
}

#[test]
fn stranger_cannot_settle_forward_contract_before_or_after_expiry() {
    let m = Market::new();
    let (id, _seller) = m.open_forward();
    m.futures.match_contract(&Address::generate(&m.env), &id);
    let stranger = Address::generate(&m.env);

    for timestamp in [START_2026, DELIVERY_2028] {
        m.env.ledger().set_timestamp(timestamp);
        assert_rejected(
            m.futures.try_settle_contract(&stranger, &id),
            FuturesError::Unauthorized,
        );
    }
}

#[test]
fn unmatched_forward_contract_cannot_settle() {
    let m = Market::new();
    let (id, seller) = m.open_forward();
    m.env.ledger().set_timestamp(DELIVERY_2028);

    assert_rejected(
        m.futures.try_settle_contract(&seller, &id),
        FuturesError::InvalidSettlement,
    );
    assert!(m.futures.get_open_contracts().contains(id));
}
