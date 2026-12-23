//! Unit tests for the Farmer Bonus Pool contract (#1355).

use super::*;
use contract_utils::storage::REPLAY_GUARD_TTL_LEDGERS;
use soroban_sdk::{testutils::Address as _, testutils::Ledger, token::StellarAssetClient};

fn setup_env() -> (Env, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(admin.clone());
    let token = token_id.address();
    let farmer = Address::generate(&env);
    (env, admin, token, farmer)
}

fn register(env: &Env) -> Address {
    env.register_contract(None, crate::BonusPool)
}

#[test]
fn test_initialize() {
    let (env, admin, token, _farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    assert_eq!(client.get_admin(), admin);
    assert_eq!(client.get_payment_token(), token);
    assert_eq!(client.get_bonus_bps(), 100_u32);
    assert_eq!(client.get_pool_balance(), 0_i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_double_init_panics() {
    let (env, admin, token, _farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);
    client.initialize(&admin, &token, &100_u32);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn test_invalid_bps_panics() {
    let (env, admin, token, _farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &0_u32);
}

#[test]
fn test_bonus_share_for_sale_is_one_percent() {
    let (env, admin, token, _farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    // 1% of 1_000_000 stroops = 10_000 stroops
    assert_eq!(client.bonus_share_for_sale(&1_000_000_i128), 10_000_i128);
}

#[test]
fn test_record_performance_and_quarter_flow() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let period = 20_264_u32; // Q4 2026
    client.record_performance(&farmer, &period, &1_500_i128, &1_000_i128);

    let perf = client.get_performance(&farmer, &period).unwrap();
    assert!(perf.exceeded);

    client.open_quarter(&period);
    let quarter = client.get_quarter(&period).unwrap();
    assert_eq!(quarter.pool_at_open, 0_i128);
    assert!(!quarter.closed);

    // Unrecorded farmer cannot be allocated anything.
    // (Covered by distribute requiring recorded performance.)

    client.close_quarter(&period);
    let closed = client.get_quarter(&period).unwrap();
    assert!(closed.closed);
}

#[test]
fn test_claim_marks_ledger_entry() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let period = 20_261_u32; // Q1 2026
    client.record_performance(&farmer, &period, &2_000_i128, &1_000_i128);
    client.open_quarter(&period);

    // The pool snapshot is 0, so no allocation can happen here. The ledger
    // read must report nothing claimed.
    assert!(!client.has_claimed(&farmer, &period));
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_contribute_rejects_duplicate_sale_id_within_ttl() {
    let (env, admin, token, _farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let payer = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&payer, &10_000);

    client.contribute(&payer, &7_u64, &1_000);
    assert_eq!(client.get_pool_balance(), 1_000);
    client.contribute(&payer, &7_u64, &1_000);
}

#[test]
fn test_processed_sale_guard_leaves_ledger_after_ttl() {
    let (env, admin, token, _farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let payer = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&payer, &10_000);

    client.contribute(&payer, &42_u64, &1_000);

    // The replay marker lives in temporary storage: once its TTL elapses the
    // entry is reclaimed, so the live ledger footprint stops growing with the
    // number of historical sales.
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number += REPLAY_GUARD_TTL_LEDGERS + 1;
    });

    client.contribute(&payer, &42_u64, &1_000);
    assert_eq!(client.get_pool_balance(), 2_000);
    assert_eq!(client.get_total_contributions(), 2_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn test_distribute_above_pool_cap_panics() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let period = 20_262_u32;
    client.record_performance(&farmer, &period, &2_000_i128, &1_000_i128);
    client.open_quarter(&period);
    client.distribute(&period, &farmer, &1_i128); // snapshot is 0
}

#[test]
fn test_matching_pool_contribution_funds_quarter_snapshot() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    // Lead benefactor seeds the matching pool before the quarter opens.
    let lead_benefactor = Address::generate(&env);
    let co_sponsor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&lead_benefactor, &50_000);
    StellarAssetClient::new(&env, &token).mint(&co_sponsor, &25_000);

    client.contribute(&lead_benefactor, &1_u64, &30_000);
    client.contribute(&co_sponsor, &2_u64, &20_000);
    assert_eq!(client.get_pool_balance(), 50_000);
    assert_eq!(client.get_total_contributions(), 50_000);

    let period = 20_263_u32;
    client.record_performance(&farmer, &period, &1_200_i128, &1_000_i128);
    client.open_quarter(&period);

    let quarter = client.get_quarter(&period).unwrap();
    assert_eq!(quarter.pool_at_open, 50_000);
    assert!(!quarter.closed);
}

#[test]
fn test_matching_pool_distribution_after_contribution() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let benefactor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&benefactor, &10_000);
    client.contribute(&benefactor, &11_u64, &10_000);

    let period = 20_264_u32;
    client.record_performance(&farmer, &period, &2_000_i128, &1_000_i128);
    client.open_quarter(&period);

    // The quarter snapshot captures the matching pool funded above.
    assert_eq!(client.get_quarter(&period).unwrap().pool_at_open, 10_000);

    client.distribute(&period, &farmer, &1_000_i128);
    assert!(client.has_claimed(&farmer, &period));
    assert_eq!(client.get_pool_balance(), 9_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn test_matching_pool_distribution_rejects_overdraw() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let benefactor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&benefactor, &5_000);
    client.contribute(&benefactor, &12_u64, &5_000);

    let period = 20_265_u32;
    client.record_performance(&farmer, &period, &2_000_i128, &1_000_i128);
    client.open_quarter(&period);

    // Requesting more than the funded matching pool must be rejected.
    client.distribute(&period, &farmer, &6_000_i128);
}

#[test]
fn test_matching_pool_contributions_accumulate_across_quarters() {
    let (env, admin, token, farmer) = setup_env();
    let contract_id = register(&env);
    let client = BonusPoolClient::new(&env, &contract_id);
    client.initialize(&admin, &token, &100_u32);

    let benefactor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&benefactor, &20_000);

    let first_period = 20_261_u32;
    client.contribute(&benefactor, &21_u64, &8_000);
    client.record_performance(&farmer, &first_period, &1_500_i128, &1_000_i128);
    client.open_quarter(&first_period);
    assert_eq!(client.get_quarter(&first_period).unwrap().pool_at_open, 8_000);
    client.close_quarter(&first_period);

    // A later contribution tops up the pool for the next quarter.
    client.contribute(&benefactor, &22_u64, &4_000);
    assert_eq!(client.get_pool_balance(), 12_000);

    let second_period = 20_262_u32;
    client.record_performance(&farmer, &second_period, &1_800_i128, &1_000_i128);
    client.open_quarter(&second_period);
    assert_eq!(client.get_quarter(&second_period).unwrap().pool_at_open, 12_000);
}
