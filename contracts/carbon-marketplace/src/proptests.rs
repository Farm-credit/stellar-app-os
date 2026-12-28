//! Property-based tests for the partial-fill order book.
//!
//! [`Model`] is a deliberately naive second implementation of the matching and
//! fee rules in the crate documentation. Every operation runs against both the
//! contract and the model. The results, including the exact error, must agree,
//! and so must every balance, order and fee counter afterwards. A rejected
//! operation leaves the model as it was, so the same comparison shows that the
//! contract rolled everything back.

extern crate std;

use super::*;
use proptest::{collection::vec, prelude::*, test_runner::TestCaseResult};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    Error, IntoVal, Map, Val, I256,
};
use std::{array, mem, vec::Vec};

// Accounts, as indexes. Every one below `TRADERS` can both buy and sell.
const TRADERS: usize = 4;
const PLANTER: usize = 4;
const MARKET: usize = 5;
const TREASURY: usize = 6;
const ACCOUNTS: usize = 7;

// Tokens, as indexes. TREE is the carbon credit; XLM is a second payment token,
// whose orders must never match those in USDC.
const TREE: usize = 0;
const USDC: usize = 1;
const XLM: usize = 2;
const TOKENS: usize = 3;

/// `BalanceError` of the Stellar Asset Contract.
const INSUFFICIENT_BALANCE: Error = Error::from_contract_error(10);

#[derive(Clone, Debug)]
struct Terms {
    side: OrderSide,
    trader: usize,
    /// Royalty recipient of a sell order.
    planter: usize,
    token: usize,
    amount: i128,
    limit: i128,
}

#[derive(Clone, Debug)]
enum Op {
    Place(Terms),
    /// Cancels as the order's owner when `caller` is `None`.
    Cancel {
        id: u64,
        caller: Option<usize>,
    },
    SetTreasury,
    Siphon(usize),
}

// ── Reference model ───────────────────────────────────────────────────────────

/// `(royalty, protocol fee)` of a trade, both rounded down in 256-bit arithmetic.
/// The fee is 1 % of what the royalty leaves.
fn fees(env: &Env, gross: i128, royalty_bps: u32) -> (i128, i128) {
    let wide = |n| I256::from_i128(env, n);
    let share = |amount, bps: u32| {
        let scaled = wide(amount).mul(&wide(bps.into()));
        scaled.div(&wide(10_000)).to_i128().unwrap()
    };
    let royalty = share(gross, royalty_bps);
    (royalty, share(gross - royalty, 100))
}

#[derive(Clone)]
struct ModelOrder {
    id: u64,
    terms: Terms,
    remaining: i128,
    cancelled: bool,
}

impl ModelOrder {
    fn status(&self) -> OrderStatus {
        match self.remaining {
            _ if self.cancelled => OrderStatus::Cancelled,
            0 => OrderStatus::Filled,
            _ => OrderStatus::Open,
        }
    }

    /// Token and amount the marketplace must hold for this order.
    fn escrow(&self) -> (usize, i128) {
        match self.terms.side {
            _ if self.cancelled => (TREE, 0),
            OrderSide::Buy => (self.terms.token, self.remaining * self.terms.limit),
            OrderSide::Sell => (TREE, self.remaining),
        }
    }
}

#[derive(Clone)]
struct Model {
    env: Env,
    royalty_bps: u32,
    has_treasury: bool,
    balances: [[i128; ACCOUNTS]; TOKENS],
    accrued: [i128; TOKENS],
    orders: Vec<ModelOrder>,
}

impl Model {
    fn transfer(&mut self, token: usize, from: usize, to: usize, amount: i128) {
        self.balances[token][from] -= amount;
        self.balances[token][to] += amount;
    }

    /// The resting order `taker` has to trade with next: best price, then oldest.
    fn best_match(&mut self, taker: &Terms) -> Option<&mut ModelOrder> {
        // Negated for a seller, so that the lower price is always the better one.
        let sign = if taker.side == OrderSide::Buy { 1 } else { -1 };
        self.orders
            .iter_mut()
            .filter(|o| o.status() == OrderStatus::Open)
            .filter(|o| o.terms.side != taker.side && o.terms.token == taker.token)
            .filter(|o| sign * o.terms.limit <= sign * taker.limit)
            .min_by_key(|o| (sign * o.terms.limit, o.id))
    }

    fn place(&mut self, new: &Terms) -> Result<(), Error> {
        if new.amount <= 0 {
            return Err(MarketplaceError::ListingAmountMustBePositive.into());
        }
        if new.limit <= 0 {
            return Err(MarketplaceError::PriceMustBePositive.into());
        }
        let (token, escrow) = match new.side {
            OrderSide::Buy => (new.token, new.amount.checked_mul(new.limit)),
            OrderSide::Sell => (TREE, Some(new.amount)),
        };
        let escrow = escrow.ok_or(MarketplaceError::BuyAmountMustBePositive)?;
        if self.balances[token][new.trader] < escrow {
            return Err(INSUFFICIENT_BALANCE);
        }
        self.transfer(token, new.trader, MARKET, escrow);

        let mut remaining = new.amount;
        while remaining > 0 {
            let Some(maker) = self.best_match(new) else {
                break;
            };
            if maker.terms.trader == new.trader {
                return Err(MarketplaceError::SelfTrade.into());
            }
            let fill = remaining.min(maker.remaining);
            remaining -= fill;
            maker.remaining -= fill;
            let maker = maker.terms.clone();
            match new.side {
                OrderSide::Buy => self.settle(new, &maker, fill, maker.limit),
                OrderSide::Sell => self.settle(&maker, new, fill, maker.limit),
            }
        }
        self.orders.push(ModelOrder {
            id: self.orders.len() as u64 + 1,
            terms: new.clone(),
            remaining,
            cancelled: false,
        });
        Ok(())
    }

    fn settle(&mut self, bid: &Terms, ask: &Terms, fill: i128, price: i128) {
        let gross = fill * price;
        let has_royalty = ask.planter != ask.trader;
        let royalty_bps = if has_royalty { self.royalty_bps } else { 0 };
        let (royalty, fee) = fees(&self.env, gross, royalty_bps);
        self.transfer(bid.token, MARKET, ask.planter, royalty);
        self.transfer(bid.token, MARKET, ask.trader, gross - royalty - fee);
        // The buyer escrowed `fill` at their own limit.
        self.transfer(bid.token, MARKET, bid.trader, fill * (bid.limit - price));
        self.transfer(TREE, MARKET, bid.trader, fill);
        self.accrued[bid.token] += fee;
        self.siphon(bid.token);
    }

    fn siphon(&mut self, token: usize) -> i128 {
        if !self.has_treasury {
            return 0;
        }
        let routed = mem::take(&mut self.accrued[token]);
        self.transfer(token, MARKET, TREASURY, routed);
        routed
    }

    fn cancel(&mut self, id: u64, caller: usize) -> Result<(), Error> {
        let order = self.orders.iter_mut().find(|o| o.id == id);
        let order = order.ok_or(MarketplaceError::OrderNotFound)?;
        if order.status() != OrderStatus::Open {
            return Err(MarketplaceError::OrderNotOpen.into());
        }
        if order.terms.trader != caller {
            return Err(MarketplaceError::Unauthorized.into());
        }
        let (token, refund) = order.escrow();
        order.cancelled = true;
        self.transfer(token, MARKET, caller, refund);
        Ok(())
    }
}

// ── Contract under test ───────────────────────────────────────────────────────

struct World {
    market: CarbonMarketplaceClient<'static>,
    accounts: [Address; ACCOUNTS],
    tokens: [Address; TOKENS],
    minted: [i128; TOKENS],
    model: Model,
}

impl World {
    /// `funds` holds each trader's starting balance per token.
    fn new(royalty_bps: u32, funds: [[i128; TRADERS]; TOKENS]) -> Self {
        // The default config writes a snapshot file for every `Env`.
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        // The host's bookkeeping for mocked auths runs out of memory budget once
        // an order fills nine makers. Mainnet's per-call limits still apply.
        env.cost_estimate().budget().reset_unlimited();

        let admin = Address::generate(&env);
        let tokens = array::from_fn(|_| {
            let asset = env.register_stellar_asset_contract_v2(admin.clone());
            asset.address()
        });
        let market = CarbonMarketplaceClient::new(&env, &env.register(CarbonMarketplace, ()));
        market.initialize(&admin, &tokens[TREE], &tokens[USDC]);
        market.set_royalty(&royalty_bps);
        let treasury = treasury::TreasuryClient::new(&env, &env.register(treasury::Treasury, ()));
        let signers: [_; 7] = array::from_fn(|_| Address::generate(&env));
        treasury.initialize(&soroban_sdk::Vec::from_array(&env, signers), &tokens[USDC]);

        let accounts: [Address; ACCOUNTS] = array::from_fn(|account| match account {
            MARKET => market.address.clone(),
            TREASURY => treasury.address.clone(),
            _ => Address::generate(&env),
        });
        let mut balances = [[0; ACCOUNTS]; TOKENS];
        for (token, funds) in funds.iter().enumerate() {
            balances[token][..TRADERS].copy_from_slice(funds);
            let token = token::StellarAssetClient::new(&env, &tokens[token]);
            for (account, amount) in accounts.iter().zip(funds).filter(|(_, a)| **a > 0) {
                token.mint(account, amount);
            }
        }

        Self {
            market,
            accounts,
            tokens,
            minted: balances.map(|holders| holders.iter().sum()),
            model: Model {
                env,
                royalty_bps,
                has_treasury: false,
                balances,
                accrued: [0; TOKENS],
                orders: Vec::new(),
            },
        }
    }

    /// Runs `op` on the contract and on the model, then compares the two. A trap,
    /// such as an arithmetic overflow, carries no contract error code and so never
    /// equals a predicted error.
    fn step(&mut self, op: &Op) -> TestCaseResult {
        let market = &self.market;
        let mut next = self.model.clone();
        let (actual, expected) = match op {
            Op::Place(new) => {
                let (amount, limit) = (&new.amount, &new.limit);
                let trader = &self.accounts[new.trader];
                let planter = &self.accounts[new.planter];
                let token = &self.tokens[new.token];
                let placed = match new.side {
                    OrderSide::Buy => market.try_place_buy_order(trader, token, amount, limit),
                    OrderSide::Sell => {
                        market.try_place_sell_order(trader, planter, token, amount, limit)
                    }
                };
                if let Ok(id) = &placed {
                    prop_assert_eq!(id, &Ok(next.orders.len() as u64 + 1));
                }
                (placed.map(drop).map_err(Result::unwrap), next.place(new))
            }
            Op::Cancel { id, caller } => {
                let owner = next.orders.iter().find(|o| o.id == *id);
                let caller = caller.or(owner.map(|o| o.terms.trader)).unwrap_or(0);
                let cancelled = market.try_cancel_order(&self.accounts[caller], id);
                (
                    cancelled.map(drop).map_err(Result::unwrap),
                    next.cancel(*id, caller),
                )
            }
            Op::SetTreasury => {
                market.set_treasury(&self.accounts[TREASURY]);
                next.has_treasury = true;
                (Ok(()), Ok(()))
            }
            Op::Siphon(token) => {
                let routed = market.siphon_protocol_fees(&self.tokens[*token]);
                prop_assert_eq!(routed, next.siphon(*token));
                (Ok(()), Ok(()))
            }
        };
        prop_assert_eq!(actual, expected);
        if expected.is_ok() {
            self.model = next;
        }
        self.check()
    }

    /// Compares the whole state with the model. This runs after every operation,
    /// so it reads many values per contract frame instead of one per client call.
    fn check(&self) -> TestCaseResult {
        let (model, env) = (&self.model, &self.model.env);

        // Open orders and unrouted fees: exactly what the marketplace must hold.
        let mut owed = [0; TOKENS];
        env.as_contract(&self.accounts[MARKET], || -> TestCaseResult {
            let tokens = self.tokens.clone();
            owed = tokens.map(|token| CarbonMarketplace::get_accrued_fees(env.clone(), token));
            prop_assert_eq!(owed, model.accrued);
            let count = CarbonMarketplace::order_count(env.clone());
            prop_assert_eq!(count, model.orders.len() as u64);
            for expected in &model.orders {
                let order = CarbonMarketplace::get_order(env.clone(), expected.id).unwrap();
                let (token, escrow) = expected.escrow();
                let payment = if token == TREE { 0 } else { escrow };
                prop_assert_eq!(order.total_amount, expected.terms.amount);
                prop_assert_eq!(order.price_limit, expected.terms.limit);
                prop_assert_eq!(order.status, expected.status());
                prop_assert_eq!(order.remaining, expected.remaining);
                prop_assert_eq!(order.escrowed, payment);
                owed[token] += escrow;
            }
            let siphoned = CarbonMarketplace::get_total_fees_siphoned(env.clone());
            let received = model.balances.iter().map(|b| b[TREASURY]).sum::<i128>();
            prop_assert_eq!(siphoned, received);
            Ok(())
        })?;
        let recorded = env.as_contract(&self.accounts[TREASURY], || {
            let tokens = self.tokens.clone();
            tokens.map(|token| treasury::Treasury::protocol_fees(env.clone(), token))
        });

        for token in 0..TOKENS {
            let balances = self.balances(token);
            prop_assert_eq!(balances, model.balances[token]);
            prop_assert_eq!(balances.iter().sum::<i128>(), self.minted[token]);
            prop_assert_eq!(balances[MARKET], owed[token]);
            prop_assert_eq!(balances[TREASURY], recorded[token]);
        }
        Ok(())
    }

    /// Balances from the asset contract's `["Balance", holder]` storage entries.
    fn balances(&self, token: usize) -> [i128; ACCOUNTS] {
        let env = &self.model.env;
        env.as_contract(&self.tokens[token], || {
            self.accounts.clone().map(|holder| {
                let key = (symbol_short!("Balance"), holder);
                let entry: Option<Map<Symbol, Val>> = env.storage().persistent().get(&key);
                entry.map_or(0, |entry| {
                    let amount = entry.get_unchecked(symbol_short!("amount"));
                    amount.into_val(env)
                })
            })
        })
    }
}

// ── Generators ────────────────────────────────────────────────────────────────

fn royalty_bps() -> impl Strategy<Value = u32> {
    prop_oneof![Just(0), Just(1), Just(500), Just(10_000), 0..=10_000u32]
}

/// Few price levels and small amounts, so that orders often cross, tie on price,
/// sweep several makers, or trade too little to be charged a fee.
fn small_order() -> impl Strategy<Value = Op> {
    let side_and_limit = prop_oneof![
        40 => (Just(OrderSide::Buy), 9..=12i128),
        40 => (Just(OrderSide::Sell), 8..=11i128),
        1 => (Just(OrderSide::Buy), -1..=0i128),
        1 => (Just(OrderSide::Sell), -1..=0i128),
    ];
    let token = prop_oneof![7 => Just(USDC), 1 => Just(XLM)];
    let amount = prop_oneof![
        32 => 1..=40i128,
        8 => 80..=200i128,
        1 => -1..=0i128,
        1 => 500..=900i128, // Usually more than the trader owns.
    ];
    (side_and_limit, 0..TRADERS, 0..=PLANTER, token, amount).prop_map(
        |((side, limit), trader, planter, token, amount)| {
            Op::Place(Terms {
                side,
                trader,
                planter,
                token,
                amount,
                limit,
            })
        },
    )
}

fn any_op() -> impl Strategy<Value = Op> {
    let caller = prop_oneof![3 => Just(None), 1 => (0..TRADERS).prop_map(Some)];
    prop_oneof![
        12 => small_order(),
        2 => (1..=5u64, caller).prop_map(|(id, caller)| Op::Cancel { id, caller }),
        1 => Just(Op::SetTreasury),
        1 => (USDC..=XLM).prop_map(Op::Siphon),
    ]
}

/// Trader 0 owns all the USDC and trader 1 all the TREE that can exist.
const WHALES: [[i128; TRADERS]; TOKENS] =
    [[0, i128::MAX, 0, 0], [i128::MAX, 0, 0, 0], [0; TRADERS]];

fn whale_order(side: OrderSide, amount: i128, limit: i128) -> Op {
    Op::Place(Terms {
        trader: usize::from(side == OrderSide::Sell),
        side,
        planter: PLANTER,
        token: USDC,
        amount,
        limit,
    })
}

/// Positive integers of every bit length up to `i128::MAX`.
fn magnitude() -> impl Strategy<Value = i128> {
    prop_oneof![
        15 => (0..=i128::MAX, 0..127u32).prop_map(|(n, shift)| (n >> shift).max(1)),
        1 => Just(i128::MAX),
    ]
}

/// A royalty and a gross payment, biased towards dust, the first charged unit of
/// fee, and payments around the point where the royalty grows by one unit.
fn rounding_case() -> impl Strategy<Value = (u32, i128)> {
    let royalty_step = (1..=10_000u32, 1..=300i128, -1..=1i128)
        .prop_map(|(bps, royalty, off)| (bps, royalty * 10_000 / i128::from(bps) + off));
    let bps = prop_oneof![6 => royalty_bps(), 1 => Just(10_001), 1 => any::<u32>()];
    let gross = prop_oneof![99..=101i128, -1..=300i128, magnitude(), any::<i128>()];
    prop_oneof![
        1 => royalty_step,
        2 => (bps, gross),
    ]
}

/// A buy whose `amount * limit` is mostly within two units of price of
/// `i128::MAX`, on either side, and a sell of any size that crosses it. Either
/// may arrive first.
fn extreme_orders() -> impl Strategy<Value = Vec<Op>> {
    let edge_offset = prop_oneof![3 => (-2..=2i128).prop_map(Some), 1 => Just(None)];
    let buy = (edge_offset, magnitude(), magnitude()).prop_map(|(offset, amount, limit)| {
        let edge = |offset| (i128::MAX / limit).saturating_add(offset).max(1);
        (offset.map_or(amount, edge), limit)
    });
    (buy, magnitude(), magnitude())
        .prop_map(|((amount, limit), sell_amount, sell_limit)| {
            std::vec![
                whale_order(OrderSide::Buy, amount, limit),
                whale_order(OrderSide::Sell, sell_amount, sell_limit.min(limit)),
            ]
        })
        .prop_shuffle()
}

// ── Properties ────────────────────────────────────────────────────────────────

proptest! {
    // Long sequences find more than many short ones, so trade half the cases for them.
    #![proptest_config(ProptestConfig::with_cases(ProptestConfig::default().cases.div_ceil(2)))]

    /// Any mix of orders, cancellations and fee routing behaves like the model.
    #[test]
    fn prop_order_flow_matches_model(
        royalty_bps in royalty_bps(),
        treasury_from_start in any::<bool>(),
        ops in vec(any_op(), 1..=20),
    ) {
        let funds = [[300; TRADERS], [3_000; TRADERS], [1_000; TRADERS]];
        let mut world = World::new(royalty_bps, funds);
        if treasury_from_start {
            world.step(&Op::SetTreasury)?;
        }
        for op in &ops {
            world.step(op)?;
        }
    }
}

proptest! {
    /// Quoted and settled fees equal a 256-bit calculation, dust included.
    #[test]
    fn prop_fee_split_rounds_down(
        (bps, gross) in rounding_case(),
        sides in Just(std::vec![OrderSide::Buy, OrderSide::Sell]).prop_shuffle(),
    ) {
        // An out-of-range royalty is ignored, and nothing is due on an empty payment.
        let royalty_bps = if bps > 10_000 { 0 } else { bps };
        let mut world = World::new(royalty_bps, WHALES);
        let (_, fee) = fees(&world.model.env, gross.max(0), royalty_bps);
        prop_assert_eq!(world.market.quote_protocol_fee_with_royalty(&gross, &bps), fee);

        for side in sides {
            world.step(&whale_order(side, 1, gross))?;
        }
    }

    /// Orders up to `i128::MAX` either settle exactly or are rejected untouched.
    #[test]
    fn prop_extreme_orders_settle_or_roll_back(
        royalty_bps in royalty_bps(),
        orders in extreme_orders(),
    ) {
        let mut world = World::new(royalty_bps, WHALES);
        for order in &orders {
            world.step(order)?;
        }
        // Closing the book pays out whatever is still escrowed or accrued.
        let open = world.model.orders.iter().find(|o| o.status() == OrderStatus::Open);
        if let Some(id) = open.map(|o| o.id) {
            world.step(&Op::Cancel { id, caller: None })?;
        }
        world.step(&Op::SetTreasury)?;
        world.step(&Op::Siphon(USDC))?;
    }
}
