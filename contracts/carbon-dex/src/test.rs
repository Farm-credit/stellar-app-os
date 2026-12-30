//! Cross-contract integration tests for the Carbon DEX constant-product AMM.
//!
//! Every test deploys real Stellar Asset Contract (SAC) token contracts — the
//! same asset standard used by `contracts/tree-token` — and exercises the DEX
//! through real token transfers rather than mocks.

use crate::{CarbonDexContract, CarbonDexContractClient, Error};
use soroban_sdk::{testutils::Address as _, token, Address, Env};

const FEE_BPS: u32 = 30;
const LOCKED_MINIMUM: i128 = 1_000;

struct DexFixture {
    env: Env,
    admin: Address,
    token_a: Address,
    token_b: Address,
    client: CarbonDexContractClient<'static>,
}

impl DexFixture {
    fn new(fee_bps: u32) -> Self {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let token_a_issuer = Address::generate(&env);
        let token_b_issuer = Address::generate(&env);

        let token_a = env
            .register_stellar_asset_contract_v2(token_a_issuer)
            .address();
        let token_b = env
            .register_stellar_asset_contract_v2(token_b_issuer)
            .address();

        let contract_id = env.register(CarbonDexContract, ());
        let client = CarbonDexContractClient::new(&env, &contract_id);
        client.initialize(&admin);
        client.create_pair(&token_a, &token_b, &fee_bps);

        Self {
            env,
            admin,
            token_a,
            token_b,
            client,
        }
    }

    fn mint(&self, token: &Address, to: &Address, amount: i128) {
        token::StellarAssetClient::new(&self.env, token).mint(to, &amount);
    }

    fn balance(&self, token: &Address, who: &Address) -> i128 {
        token::Client::new(&self.env, token).balance(who)
    }

    fn reserve_a(&self) -> i128 {
        self.client
            .get_pair(&self.token_a, &self.token_b)
            .unwrap()
            .reserve_a
    }

    fn reserve_b(&self) -> i128 {
        self.client
            .get_pair(&self.token_a, &self.token_b)
            .unwrap()
            .reserve_b
    }
}

fn expected_swap_output(
    amount_in: i128,
    reserve_in: i128,
    reserve_out: i128,
    fee_bps: u32,
) -> i128 {
    let fee = amount_in * fee_bps as i128 / 10_000;
    let amount_after_fee = amount_in - fee;
    reserve_out * amount_after_fee / (reserve_in + amount_after_fee)
}

#[test]
fn add_liquidity_mints_shares_and_holds_real_sac_balances() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 1_000_000);
    fx.mint(&fx.token_b, &lp, 1_000_000);

    let shares = fx.client.add_liquidity(
        &lp,
        &fx.token_a,
        &fx.token_b,
        &500_000_i128,
        &500_000_i128,
    );

    // sqrt(500_000 * 500_000) = 500_000; the first deposit locks 1_000 shares.
    assert_eq!(shares, 499_000);
    assert_eq!(
        fx.client
            .get_pair_position(&fx.token_a, &fx.token_b, &lp),
        shares
    );

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 500_000);
    assert_eq!(pair.reserve_b, 500_000);
    assert_eq!(pair.total_lp_shares, 500_000);
    assert_eq!(pair.fee_bps, FEE_BPS);

    // Liquidity was actually transferred into the DEX contract.
    assert_eq!(fx.balance(&fx.token_a, &lp), 500_000);
    assert_eq!(fx.balance(&fx.token_b, &lp), 500_000);
    assert_eq!(fx.balance(&fx.token_a, &fx.client.address), 500_000);
    assert_eq!(fx.balance(&fx.token_b, &fx.client.address), 500_000);
}

#[test]
fn subsequent_lp_receives_proportional_shares() {
    let fx = DexFixture::new(FEE_BPS);
    let lp1 = Address::generate(&fx.env);
    let lp2 = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp1, 1_000_000);
    fx.mint(&fx.token_b, &lp1, 1_000_000);
    fx.mint(&fx.token_a, &lp2, 1_000_000);
    fx.mint(&fx.token_b, &lp2, 1_000_000);

    let lp1_shares = fx.client.add_liquidity(
        &lp1,
        &fx.token_a,
        &fx.token_b,
        &100_000_i128,
        &100_000_i128,
    );
    let lp2_shares = fx.client.add_liquidity(
        &lp2,
        &fx.token_a,
        &fx.token_b,
        &100_000_i128,
        &100_000_i128,
    );

    assert_eq!(lp1_shares, 99_000);
    assert_eq!(lp2_shares, 100_000);
    assert_eq!(
        fx.client
            .get_pair_position(&fx.token_a, &fx.token_b, &lp1),
        lp1_shares
    );
    assert_eq!(
        fx.client
            .get_pair_position(&fx.token_a, &fx.token_b, &lp2),
        lp2_shares
    );

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 200_000);
    assert_eq!(pair.reserve_b, 200_000);
    assert_eq!(pair.total_lp_shares, lp1_shares + lp2_shares + LOCKED_MINIMUM);
}

#[test]
fn add_liquidity_rejects_below_minimum_and_non_positive_amounts() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 10_000);
    fx.mint(&fx.token_b, &lp, 10_000);

    assert_eq!(
        fx.client.try_add_liquidity(
            &lp,
            &fx.token_a,
            &fx.token_b,
            &1_000_i128,
            &1_000_i128,
        ).unwrap_err(),
        Ok(Error::DepositBelowMinimumLiquidity.into())
    );
    assert_eq!(
        fx.client.try_add_liquidity(
            &lp,
            &fx.token_a,
            &fx.token_b,
            &0_i128,
            &1_000_i128,
        ).unwrap_err(),
        Ok(Error::AmountMustBePositive.into())
    );
    assert_eq!(
        fx.client.try_add_liquidity(
            &lp,
            &fx.token_a,
            &fx.token_b,
            &1_000_i128,
            &0_i128,
        ).unwrap_err(),
        Ok(Error::AmountMustBePositive.into())
    );
}

#[test]
fn swap_matches_constant_product_formula_and_transfers_real_tokens() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.mint(&fx.token_a, &trader, 100_000);

    fx.client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    let amount_in = 10_000_i128;
    let quoted = fx.client.quote_swap(&fx.token_a, &fx.token_b, &amount_in);
    let expected = expected_swap_output(amount_in, 100_000, 100_000, FEE_BPS);
    assert_eq!(quoted, expected);
    // fee = floor(10_000 * 30 / 10_000) = 30; output = floor(100_000 * 9_970 / 109_970)
    assert_eq!(quoted, 9_066);

    let trader_b_before = fx.balance(&fx.token_b, &trader);
    let received = fx
        .client
        .swap(&trader, &fx.token_a, &fx.token_b, &amount_in, &quoted);

    assert_eq!(received, quoted);
    assert_eq!(fx.balance(&fx.token_a, &trader), 90_000);
    assert_eq!(fx.balance(&fx.token_b, &trader), trader_b_before + quoted);
    assert_eq!(fx.balance(&fx.token_a, &fx.client.address), 110_000);
    assert_eq!(
        fx.balance(&fx.token_b, &fx.client.address),
        100_000 - quoted
    );

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 110_000);
    assert_eq!(pair.reserve_b, 100_000 - quoted);
}

#[test]
fn swap_rejects_slippage_without_moving_funds() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.mint(&fx.token_a, &trader, 100_000);
    fx.client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    let quoted = fx.client.quote_swap(&fx.token_a, &fx.token_b, &10_000_i128);
    let reserve_a_before = fx.reserve_a();
    let reserve_b_before = fx.reserve_b();
    let trader_a_before = fx.balance(&fx.token_a, &trader);
    let trader_b_before = fx.balance(&fx.token_b, &trader);

    assert_eq!(
        fx.client.try_swap(
            &trader,
            &fx.token_a,
            &fx.token_b,
            &10_000_i128,
            &(quoted + 1),
        ).unwrap_err(),
        Ok(Error::SlippageExceeded.into())
    );

    assert_eq!(fx.reserve_a(), reserve_a_before);
    assert_eq!(fx.reserve_b(), reserve_b_before);
    assert_eq!(fx.balance(&fx.token_a, &trader), trader_a_before);
    assert_eq!(fx.balance(&fx.token_b, &trader), trader_b_before);
}

#[test]
fn swap_against_zero_liquidity_pool_fails_with_explicit_error() {
    let fx = DexFixture::new(FEE_BPS);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &trader, 10_000);

    // The pair exists but has no reserves yet.
    assert_eq!(
        fx.client
            .try_swap(&trader, &fx.token_a, &fx.token_b, &1_000_i128, &0_i128).unwrap_err(),
        Ok(Error::InsufficientLiquidity.into())
    );
    assert_eq!(
        fx.client.try_quote_swap(&fx.token_a, &fx.token_b, &1_000_i128).unwrap_err(),
        Ok(Error::InsufficientLiquidity.into())
    );

    // A pair that was never created fails with PairNotFound.
    let unknown = Address::generate(&fx.env);
    assert_eq!(
        fx.client
            .try_swap(&trader, &fx.token_a, &unknown, &1_000_i128, &0_i128).unwrap_err(),
        Ok(Error::PairNotFound.into())
    );
}

#[test]
fn swap_rejects_non_positive_input() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    assert_eq!(
        fx.client
            .try_swap(&trader, &fx.token_a, &fx.token_b, &0_i128, &0_i128).unwrap_err(),
        Ok(Error::AmountMustBePositive.into())
    );
}

#[test]
fn swap_fees_accrue_to_lp_reserves_and_preserve_k_invariant() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.mint(&fx.token_a, &trader, 100_000);

    let lp_shares = fx
        .client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    let k_before = fx.reserve_a() * fx.reserve_b();
    assert_eq!(k_before, 10_000_000_000);

    let amount_in = 10_000_i128;
    let received = fx
        .client
        .swap(&trader, &fx.token_a, &fx.token_b, &amount_in, &0_i128);
    assert_eq!(received, 9_066);

    let reserve_a_after = fx.reserve_a();
    let reserve_b_after = fx.reserve_b();
    let k_after = reserve_a_after * reserve_b_after;

    // The 0.30% fee stays inside the pool, so k grows while remaining
    // non-decreasing (x * y invariant).
    assert_eq!(reserve_a_after, 110_000);
    assert_eq!(reserve_b_after, 90_934);
    assert!(k_after > k_before);

    // LP shares are redeemed pro-rata from the post-fee reserves.
    let (out_a, out_b) = fx
        .client
        .remove_liquidity(&lp, &fx.token_a, &fx.token_b, &lp_shares);
    assert_eq!(out_a, 108_900);
    assert_eq!(out_b, 90_024);
    assert_eq!(fx.balance(&fx.token_a, &lp), 100_000 + out_a);
    assert_eq!(fx.balance(&fx.token_b, &lp), 100_000 + out_b);

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 1_100);
    assert_eq!(pair.reserve_b, 910);
    assert_eq!(pair.total_lp_shares, LOCKED_MINIMUM);
    assert_eq!(
        fx.client
            .get_pair_position(&fx.token_a, &fx.token_b, &lp),
        0
    );
}

#[test]
fn remove_liquidity_burns_shares_and_returns_proportional_reserves() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    let shares = fx
        .client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    let half = shares / 2;
    let (partial_a, partial_b) =
        fx.client
            .remove_liquidity(&lp, &fx.token_a, &fx.token_b, &half);
    assert_eq!(partial_a, 49_500);
    assert_eq!(partial_b, 49_500);
    assert_eq!(
        fx.client
            .get_pair_position(&fx.token_a, &fx.token_b, &lp),
        shares - half
    );

    let (rest_a, rest_b) = fx
        .client
        .remove_liquidity(&lp, &fx.token_a, &fx.token_b, &(shares - half));
    assert_eq!(rest_a, 49_500);
    assert_eq!(rest_b, 49_500);
    assert_eq!(fx.balance(&fx.token_a, &lp), 199_000);
    assert_eq!(fx.balance(&fx.token_b, &lp), 199_000);
    assert_eq!(
        fx.client
            .get_pair_position(&fx.token_a, &fx.token_b, &lp),
        0
    );

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, LOCKED_MINIMUM);
    assert_eq!(pair.reserve_b, LOCKED_MINIMUM);
    assert_eq!(pair.total_lp_shares, LOCKED_MINIMUM);
}

#[test]
fn remove_liquidity_rejects_more_shares_than_owned() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let stranger = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    let shares = fx
        .client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    assert_eq!(
        fx.client
            .try_remove_liquidity(&lp, &fx.token_a, &fx.token_b, &(shares + 1)).unwrap_err(),
        Ok(Error::InsufficientLpShares.into())
    );
    assert_eq!(
        fx.client
            .try_remove_liquidity(&stranger, &fx.token_a, &fx.token_b, &1_i128).unwrap_err(),
        Ok(Error::InsufficientLpShares.into())
    );
}

#[test]
fn lp_positions_share_fee_growth_pro_rata() {
    let fx = DexFixture::new(FEE_BPS);
    let lp1 = Address::generate(&fx.env);
    let lp2 = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp1, 200_000);
    fx.mint(&fx.token_b, &lp1, 200_000);
    fx.mint(&fx.token_a, &lp2, 200_000);
    fx.mint(&fx.token_b, &lp2, 200_000);
    fx.mint(&fx.token_a, &trader, 50_000);

    let shares1 = fx
        .client
        .add_liquidity(&lp1, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);
    let shares2 = fx
        .client
        .add_liquidity(&lp2, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);
    fx.client
        .swap(&trader, &fx.token_a, &fx.token_b, &10_000_i128, &0_i128);

    let reserves = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    let total_shares = reserves.total_lp_shares;
    let (lp1_a, lp1_b) =
        fx.client
            .remove_liquidity(&lp1, &fx.token_a, &fx.token_b, &shares1);
    let (lp2_a, lp2_b) =
        fx.client
            .remove_liquidity(&lp2, &fx.token_a, &fx.token_b, &shares2);

    assert_eq!(lp1_a, shares1 * reserves.reserve_a / total_shares);
    assert_eq!(lp1_b, shares1 * reserves.reserve_b / total_shares);
    assert_eq!(lp2_a, shares2 * reserves.reserve_a / total_shares);
    assert_eq!(lp2_b, shares2 * reserves.reserve_b / total_shares);
    // The fee paid by the trader stays with the liquidity providers.
    assert!(lp1_b + lp2_b > 0);
    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.total_lp_shares, LOCKED_MINIMUM);
}

#[test]
fn pair_creation_rejects_identical_tokens_and_invalid_fee() {
    let fx = DexFixture::new(FEE_BPS);
    assert_eq!(
        fx.client
            .try_create_pair(&fx.token_a, &fx.token_a, &FEE_BPS).unwrap_err(),
        Ok(Error::IdenticalTokens.into())
    );
    assert_eq!(
        fx.client
            .try_create_pair(&fx.token_a, &fx.token_b, &FEE_BPS).unwrap_err(),
        Ok(Error::PairAlreadyExists.into())
    );
    assert_eq!(
        fx.client
            .try_create_pair(&fx.token_a, &fx.token_b, &10_000).unwrap_err(),
        Ok(Error::InvalidFee.into())
    );
    let token_c = fx
        .env
        .register_stellar_asset_contract_v2(Address::generate(&fx.env))
        .address();
    assert_eq!(
        fx.client.try_create_pair(&fx.token_a, &token_c, &10_000).unwrap_err(),
        Ok(Error::InvalidFee.into())
    );
    // Unused admin handle kept for fixture completeness.
    let _ = &fx.admin;
}

#[test]
fn imbalanced_deposit_mints_min_side_shares_and_donates_excess_to_existing_lps() {
    let fx = DexFixture::new(FEE_BPS);
    let lp1 = Address::generate(&fx.env);
    let lp2 = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp1, 200_000);
    fx.mint(&fx.token_b, &lp1, 200_000);
    fx.mint(&fx.token_a, &lp2, 200_000);
    fx.mint(&fx.token_b, &lp2, 200_000);

    let lp1_shares = fx
        .client
        .add_liquidity(&lp1, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);
    // The pool holds 150_000 A and 200_000 B after this deposit. The A side
    // supports 50_000 shares while the B side supports 100_000, so only the
    // minimum (50_000) is minted and the excess B accrues to existing LPs.
    let lp2_shares = fx.client.add_liquidity(
        &lp2,
        &fx.token_a,
        &fx.token_b,
        &50_000_i128,
        &100_000_i128,
    );

    assert_eq!(lp1_shares, 99_000);
    assert_eq!(lp2_shares, 50_000);
    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 150_000);
    assert_eq!(pair.reserve_b, 200_000);
    assert_eq!(pair.total_lp_shares, 150_000);
    assert_eq!(fx.balance(&fx.token_a, &fx.client.address), pair.reserve_a);
    assert_eq!(fx.balance(&fx.token_b, &fx.client.address), pair.reserve_b);

    // LP2 immediately withdraws and receives only the pro-rata value of the
    // 50_000 shares minted, leaving the donated B behind for LP1.
    let (lp2_a, lp2_b) = fx
        .client
        .remove_liquidity(&lp2, &fx.token_a, &fx.token_b, &lp2_shares);
    assert_eq!(lp2_a, 50_000);
    assert_eq!(lp2_b, 66_666);
    assert_eq!(fx.balance(&fx.token_a, &lp2), 200_000);
    assert_eq!(fx.balance(&fx.token_b, &lp2), 166_666);

    let (lp1_a, lp1_b) = fx
        .client
        .remove_liquidity(&lp1, &fx.token_a, &fx.token_b, &lp1_shares);
    assert_eq!(lp1_a, 99_000);
    assert_eq!(lp1_b, 132_000);
    assert!(lp1_b > 100_000);

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, LOCKED_MINIMUM);
    assert_eq!(pair.reserve_b, 1_334);
    assert_eq!(pair.total_lp_shares, LOCKED_MINIMUM);
    assert_eq!(fx.balance(&fx.token_a, &fx.client.address), pair.reserve_a);
    assert_eq!(fx.balance(&fx.token_b, &fx.client.address), pair.reserve_b);
}

#[test]
fn zero_fee_pair_preserves_constant_product_and_pro_rata_withdrawal() {
    let fx = DexFixture::new(0);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.mint(&fx.token_a, &trader, 100_000);

    let shares = fx
        .client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    let amount_in = 100_000_i128;
    let quoted = fx.client.quote_swap(&fx.token_a, &fx.token_b, &amount_in);
    assert_eq!(quoted, 50_000);
    assert_eq!(
        quoted,
        expected_swap_output(amount_in, 100_000, 100_000, 0)
    );

    let received = fx
        .client
        .swap(&trader, &fx.token_a, &fx.token_b, &amount_in, &quoted);
    assert_eq!(received, 50_000);

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 200_000);
    assert_eq!(pair.reserve_b, 50_000);
    // With a zero fee the integer division is exact here, so k is unchanged.
    assert_eq!(pair.reserve_a * pair.reserve_b, 10_000_000_000);
    assert_eq!(fx.balance(&fx.token_a, &trader), 0);
    assert_eq!(fx.balance(&fx.token_b, &trader), 50_000);

    let (out_a, out_b) = fx
        .client
        .remove_liquidity(&lp, &fx.token_a, &fx.token_b, &shares);
    assert_eq!(out_a, 198_000);
    assert_eq!(out_b, 49_500);
    assert_eq!(fx.balance(&fx.token_a, &lp), 100_000 + out_a);
    assert_eq!(fx.balance(&fx.token_b, &lp), 100_000 + out_b);

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 2_000);
    assert_eq!(pair.reserve_b, 500);
    assert_eq!(pair.total_lp_shares, LOCKED_MINIMUM);
}

#[test]
fn k_invariant_is_monotonic_across_multiple_swaps_and_lp_entries() {
    let fx = DexFixture::new(FEE_BPS);
    let lp1 = Address::generate(&fx.env);
    let lp2 = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp1, 200_000);
    fx.mint(&fx.token_b, &lp1, 200_000);
    fx.mint(&fx.token_a, &lp2, 200_000);
    fx.mint(&fx.token_b, &lp2, 200_000);
    fx.mint(&fx.token_a, &trader, 100_000);

    let lp1_shares = fx
        .client
        .add_liquidity(&lp1, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);
    let lp2_shares = fx
        .client
        .add_liquidity(&lp2, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    for amount_in in [1_000_i128, 7_500, 25_000, 60_000] {
        let before = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
        let k_before = before.reserve_a * before.reserve_b;
        let trader_a_before = fx.balance(&fx.token_a, &trader);
        let trader_b_before = fx.balance(&fx.token_b, &trader);

        let quoted = fx
            .client
            .quote_swap(&fx.token_a, &fx.token_b, &amount_in);
        assert_eq!(
            quoted,
            expected_swap_output(amount_in, before.reserve_a, before.reserve_b, FEE_BPS)
        );

        let received = fx
            .client
            .swap(&trader, &fx.token_a, &fx.token_b, &amount_in, &quoted);
        assert_eq!(received, quoted);
        assert_eq!(fx.balance(&fx.token_a, &trader), trader_a_before - amount_in);
        assert_eq!(fx.balance(&fx.token_b, &trader), trader_b_before + quoted);

        let after = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
        assert_eq!(after.reserve_a, before.reserve_a + amount_in);
        assert_eq!(after.reserve_b, before.reserve_b - received);
        assert!(after.reserve_a * after.reserve_b > k_before);
        assert_eq!(fx.balance(&fx.token_a, &fx.client.address), after.reserve_a);
        assert_eq!(fx.balance(&fx.token_b, &fx.client.address), after.reserve_b);
    }

    let before_lp1 = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    let (lp1_a, lp1_b) =
        fx.client
            .remove_liquidity(&lp1, &fx.token_a, &fx.token_b, &lp1_shares);
    assert_eq!(lp1_a, lp1_shares * before_lp1.reserve_a / before_lp1.total_lp_shares);
    assert_eq!(lp1_b, lp1_shares * before_lp1.reserve_b / before_lp1.total_lp_shares);

    let before_lp2 = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    let (lp2_a, lp2_b) =
        fx.client
            .remove_liquidity(&lp2, &fx.token_a, &fx.token_b, &lp2_shares);
    assert_eq!(lp2_a, lp2_shares * before_lp2.reserve_a / before_lp2.total_lp_shares);
    assert_eq!(lp2_b, lp2_shares * before_lp2.reserve_b / before_lp2.total_lp_shares);

    let final_pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(final_pair.total_lp_shares, LOCKED_MINIMUM);
    assert_eq!(fx.balance(&fx.token_a, &fx.client.address), final_pair.reserve_a);
    assert_eq!(fx.balance(&fx.token_b, &fx.client.address), final_pair.reserve_b);
}

#[test]
fn tiny_swap_that_rounds_to_zero_output_fails_with_insufficient_output() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.mint(&fx.token_a, &trader, 10);
    fx.client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    assert_eq!(
        fx.client
            .try_quote_swap(&fx.token_a, &fx.token_b, &1_i128)
            .unwrap_err(),
        Ok(Error::InsufficientOutput.into())
    );
    assert_eq!(
        fx.client
            .try_swap(&trader, &fx.token_a, &fx.token_b, &1_i128, &0_i128)
            .unwrap_err(),
        Ok(Error::InsufficientOutput.into())
    );

    let pair = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    assert_eq!(pair.reserve_a, 100_000);
    assert_eq!(pair.reserve_b, 100_000);
    assert_eq!(fx.balance(&fx.token_a, &trader), 10);
    assert_eq!(fx.balance(&fx.token_b, &trader), 0);
}

#[test]
fn failed_slippage_swap_leaves_pair_guard_state_and_balances_unchanged() {
    let fx = DexFixture::new(FEE_BPS);
    let lp = Address::generate(&fx.env);
    let trader = Address::generate(&fx.env);
    fx.mint(&fx.token_a, &lp, 200_000);
    fx.mint(&fx.token_b, &lp, 200_000);
    fx.mint(&fx.token_a, &trader, 20_000);
    fx.client
        .add_liquidity(&lp, &fx.token_a, &fx.token_b, &100_000_i128, &100_000_i128);

    // First swap succeeds and advances the in-block guard state.
    fx.client
        .swap(&trader, &fx.token_a, &fx.token_b, &5_000_i128, &0_i128);

    let pair_before = fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap();
    let guard_before = fx
        .client
        .get_flash_loan_guard_state(&fx.token_a, &fx.token_b)
        .unwrap();
    let trader_a_before = fx.balance(&fx.token_a, &trader);
    let trader_b_before = fx.balance(&fx.token_b, &trader);
    let contract_a_before = fx.balance(&fx.token_a, &fx.client.address);
    let contract_b_before = fx.balance(&fx.token_b, &fx.client.address);

    let quoted = fx
        .client
        .quote_swap(&fx.token_a, &fx.token_b, &5_000_i128);
    assert_eq!(
        fx.client
            .try_swap(&trader, &fx.token_a, &fx.token_b, &5_000_i128, &(quoted + 1))
            .unwrap_err(),
        Ok(Error::SlippageExceeded.into())
    );

    assert_eq!(
        fx.client.get_pair(&fx.token_a, &fx.token_b).unwrap(),
        pair_before
    );
    assert_eq!(
        fx.client
            .get_flash_loan_guard_state(&fx.token_a, &fx.token_b)
            .unwrap(),
        guard_before
    );
    assert_eq!(fx.balance(&fx.token_a, &trader), trader_a_before);
    assert_eq!(fx.balance(&fx.token_b, &trader), trader_b_before);
    assert_eq!(fx.balance(&fx.token_a, &fx.client.address), contract_a_before);
    assert_eq!(fx.balance(&fx.token_b, &fx.client.address), contract_b_before);
}
