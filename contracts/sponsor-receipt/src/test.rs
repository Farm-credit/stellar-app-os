//! Cryptographic receipt verification tests for `contracts/sponsor-receipt`.
//!
//! Covers deterministic metadata hashing, tamper detection through
//! `verify_receipt`, revocation status checks, issuance lookups, and receipt
//! transfer/trade behaviour against a real Stellar Asset Contract token.

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token, vec, Address, BytesN, Env, String, Symbol,
};

use crate::{
    Error, OptAddress, SponsorReceipt, SponsorReceiptContract, SponsorReceiptContractClient,
};

struct ReceiptFixture {
    env: Env,
    admin: Address,
    sponsor: Address,
    client: SponsorReceiptContractClient<'static>,
}

impl ReceiptFixture {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);

        let admin = Address::generate(&env);
        let sponsor = Address::generate(&env);
        let contract_id = env.register(SponsorReceiptContract, ());
        let client = SponsorReceiptContractClient::new(&env, &contract_id);
        client.initialize(&admin);

        Self {
            env,
            admin,
            sponsor,
            client,
        }
    }

    fn mint(&self, sponsor: &Address, tree_id: u64) -> u64 {
        self.client.mint_receipt(
            sponsor,
            &tree_id,
            &Symbol::new(&self.env, "teak"),
            &String::from_str(&self.env, "Lagos, Nigeria"),
            &2200_i128,
            &OptAddress::None,
        )
    }
}

fn base_receipt(env: &Env, sponsor: &Address) -> SponsorReceipt {
    SponsorReceipt {
        receipt_id: 7,
        sponsor: sponsor.clone(),
        tree_id: 42,
        species: Symbol::new(env, "teak"),
        region: String::from_str(env, "Lagos, Nigeria"),
        minted_at: 1_700_000_000,
        co2_estimate_scaled: 2200,
        planter: OptAddress::None,
    }
}

fn tampered_hash(env: &Env, original: &SponsorReceipt, mutate: impl FnOnce(&mut SponsorReceipt)) -> BytesN<32> {
    let mut copy = original.clone();
    mutate(&mut copy);
    copy.metadata_hash(env)
}

#[test]
fn metadata_hash_is_deterministic_and_domain_separated() {
    let fx = ReceiptFixture::new();
    let base = base_receipt(&fx.env, &fx.sponsor);

    // Identical metadata always produces the same 32-byte digest.
    assert_eq!(base.metadata_hash(&fx.env), base.clone().metadata_hash(&fx.env));

    let original_hash = base.metadata_hash(&fx.env);
    let other_addr = Address::generate(&fx.env);
    let planter_addr = Address::generate(&fx.env);

    // Every field contributes to the digest: changing any one of them must
    // produce a different hash.
    let variants: [BytesN<32>; 8] = [
        tampered_hash(&fx.env, &base, |r| r.receipt_id += 1),
        tampered_hash(&fx.env, &base, |r| r.sponsor = other_addr.clone()),
        tampered_hash(&fx.env, &base, |r| r.tree_id += 1),
        tampered_hash(&fx.env, &base, |r| r.species = Symbol::new(&fx.env, "bamboo")),
        tampered_hash(&fx.env, &base, |r| {
            r.region = String::from_str(&fx.env, "Nairobi, Kenya")
        }),
        tampered_hash(&fx.env, &base, |r| r.minted_at += 1),
        tampered_hash(&fx.env, &base, |r| r.co2_estimate_scaled += 1),
        tampered_hash(&fx.env, &base, |r| {
            r.planter = OptAddress::Some(planter_addr.clone())
        }),
    ];

    for (i, variant) in variants.iter().enumerate() {
        assert_ne!(variant, &original_hash, "field variant {i} collided with base hash");
    }

    // Some vs None planter encodings are distinct even for the same address.
    let with_planter = tampered_hash(&fx.env, &base, |r| {
        r.planter = OptAddress::Some(planter_addr.clone())
    });
    let different_planter = tampered_hash(&fx.env, &base, |r| {
        r.planter = OptAddress::Some(other_addr.clone())
    });
    assert_ne!(with_planter, different_planter);
}

#[test]
fn receipt_hash_matches_stored_metadata_and_detects_tampering() {
    let fx = ReceiptFixture::new();
    let receipt_id = fx.mint(&fx.sponsor, 42);
    let stored = fx.client.get_receipt(&receipt_id).unwrap();
    let expected = stored.metadata_hash(&fx.env);

    // The on-chain lookup returns the deterministic metadata digest.
    let on_chain_hash = fx.client.receipt_hash(&receipt_id);
    assert_eq!(on_chain_hash, expected);
    assert_eq!(on_chain_hash, stored.clone().metadata_hash(&fx.env));

    // The authentic hash verifies.
    assert!(fx.client.verify_receipt(&receipt_id, &on_chain_hash));

    // Tampered metadata digests fail verification.
    let tampered_region = tampered_hash(&fx.env, &stored, |r| {
        r.region = String::from_str(&fx.env, "Tampered Region")
    });
    let tampered_co2 = tampered_hash(&fx.env, &stored, |r| {
        r.co2_estimate_scaled = 999_999
    });
    let tampered_tree = tampered_hash(&fx.env, &stored, |r| r.tree_id = 43);
    assert_ne!(tampered_region, expected);
    assert_ne!(tampered_co2, expected);
    assert_ne!(tampered_tree, expected);
    assert!(!fx.client.verify_receipt(&receipt_id, &tampered_region));
    assert!(!fx.client.verify_receipt(&receipt_id, &tampered_co2));
    assert!(!fx.client.verify_receipt(&receipt_id, &tampered_tree));

    // A single flipped bit in the digest also fails.
    let mut bytes = expected.to_array();
    bytes[31] ^= 0x01;
    let bit_flip = BytesN::from_array(&fx.env, &bytes);
    assert!(!fx.client.verify_receipt(&receipt_id, &bit_flip));

    // Unknown receipt ids fail verification and hashing.
    assert!(!fx.client.verify_receipt(&999u64, &on_chain_hash));
    assert_eq!(
        fx.client.try_receipt_hash(&999u64).unwrap_err(),
        Ok(Error::ReceiptNotFound.into())
    );
}

#[test]
fn issuance_lookup_and_sponsor_index_are_consistent() {
    let fx = ReceiptFixture::new();
    let other_sponsor = Address::generate(&fx.env);

    let id1 = fx.mint(&fx.sponsor, 1);
    let id2 = fx.mint(&fx.sponsor, 2);
    let id3 = fx.mint(&other_sponsor, 1);

    assert_eq!(id1, 1);
    assert_eq!(id2, 2);
    assert_eq!(id3, 3);
    assert_eq!(fx.client.total_receipts(), 3);

    assert_eq!(fx.client.get_receipts_by_sponsor(&fx.sponsor), vec![&fx.env, id1, id2]);
    assert_eq!(fx.client.get_receipts_by_sponsor(&other_sponsor), vec![&fx.env, id3]);

    assert_eq!(fx.client.owner_of(&id1).unwrap(), fx.sponsor);
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &1), id1);
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &2), id2);
    assert_eq!(fx.client.receipt_for_tree(&other_sponsor, &1), id3);
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &3), 0);

    let fetched = fx.client.get_receipt(&id1).unwrap();
    assert_eq!(fetched.receipt_id, id1);
    assert_eq!(fetched.sponsor, fx.sponsor);
    assert_eq!(fetched.tree_id, 1);
    assert_eq!(fetched.minted_at, 1_700_000_000);
    assert_eq!(fetched.co2_estimate_scaled, 2200);
    assert!(fetched.planter.is_none());
}

#[test]
fn revocation_status_checks_and_revoked_receipt_fails_verification() {
    let fx = ReceiptFixture::new();
    let receipt_id = fx.mint(&fx.sponsor, 42);
    let authentic_hash = fx.client.receipt_hash(&receipt_id);

    assert!(!fx.client.is_revoked(&receipt_id));
    assert!(fx.client.verify_receipt(&receipt_id, &authentic_hash));

    fx.client.revoke_receipt(&receipt_id);

    // Revocation status lookup reports true.
    assert!(fx.client.is_revoked(&receipt_id));
    // Even the authentic metadata digest no longer verifies a revoked receipt.
    assert!(!fx.client.verify_receipt(&receipt_id, &authentic_hash));
    // The historical record and its hash remain queryable for audit.
    let historical = fx.client.get_receipt(&receipt_id).unwrap();
    assert_eq!(historical.receipt_id, receipt_id);
    assert_eq!(fx.client.receipt_hash(&receipt_id), authentic_hash);
    assert_eq!(fx.client.get_receipts_by_sponsor(&fx.sponsor).len(), 0);
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &42), 0);

    // Revocation is per-receipt and does not affect a re-issued receipt.
    let replacement_id = fx.mint(&fx.sponsor, 42);
    assert_ne!(replacement_id, receipt_id);
    assert!(!fx.client.is_revoked(&replacement_id));
    let replacement_hash = fx.client.receipt_hash(&replacement_id);
    assert_ne!(replacement_hash, authentic_hash);
    assert!(fx.client.verify_receipt(&replacement_id, &replacement_hash));
}

#[test]
fn transfer_updates_owner_and_metadata_verification() {
    let fx = ReceiptFixture::new();
    let buyer = Address::generate(&fx.env);
    let receipt_id = fx.mint(&fx.sponsor, 7);
    let original_hash = fx.client.receipt_hash(&receipt_id);
    assert!(fx.client.verify_receipt(&receipt_id, &original_hash));

    fx.client.transfer(&fx.sponsor, &buyer, &receipt_id);

    assert_eq!(fx.client.owner_of(&receipt_id).unwrap(), buyer);
    assert_eq!(fx.client.receipt_for_tree(&buyer, &7), receipt_id);
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &7), 0);
    assert_eq!(fx.client.get_receipts_by_sponsor(&buyer), vec![&fx.env, receipt_id]);
    assert_eq!(fx.client.get_receipts_by_sponsor(&fx.sponsor).len(), 0);

    // Ownership is part of the hashed metadata, so the digest rotates on transfer.
    let new_hash = fx.client.receipt_hash(&receipt_id);
    assert_ne!(new_hash, original_hash);
    assert!(!fx.client.verify_receipt(&receipt_id, &original_hash));
    assert!(fx.client.verify_receipt(&receipt_id, &new_hash));
}

#[test]
fn trade_settles_payment_token_and_verifies_new_owner() {
    let fx = ReceiptFixture::new();
    let seller = fx.sponsor.clone();
    let buyer = Address::generate(&fx.env);
    let payment_token = fx
        .env
        .register_stellar_asset_contract_v2(fx.admin.clone())
        .address();
    token::StellarAssetClient::new(&fx.env, &payment_token).mint(&buyer, &1_000_i128);

    let receipt_id = fx.mint(&seller, 99);
    fx.client
        .trade(&seller, &buyer, &receipt_id, &payment_token, &250_i128);

    assert_eq!(fx.client.owner_of(&receipt_id).unwrap(), buyer);
    assert_eq!(token::Client::new(&fx.env, &payment_token).balance(&buyer), 750);
    assert_eq!(token::Client::new(&fx.env, &payment_token).balance(&seller), 250);

    let buyer_hash = fx.client.receipt_hash(&receipt_id);
    assert!(fx.client.verify_receipt(&receipt_id, &buyer_hash));
    assert_eq!(
        fx.client
            .try_trade(&seller, &buyer, &receipt_id, &payment_token, &1_i128)
            .unwrap_err(),
        Ok(Error::NotOwner.into())
    );
}

#[test]
fn revoked_receipt_cannot_be_transferred_or_traded() {
    let fx = ReceiptFixture::new();
    let buyer = Address::generate(&fx.env);
    let payment_token = fx
        .env
        .register_stellar_asset_contract_v2(fx.admin.clone())
        .address();
    token::StellarAssetClient::new(&fx.env, &payment_token).mint(&buyer, &1_000_i128);

    let receipt_id = fx.mint(&fx.sponsor, 11);
    let authentic_hash = fx.client.receipt_hash(&receipt_id);
    fx.client.revoke_receipt(&receipt_id);

    assert!(fx.client.is_revoked(&receipt_id));
    assert!(!fx.client.verify_receipt(&receipt_id, &authentic_hash));

    // Revoked receipts are terminal and cannot be moved by transfer.
    assert_eq!(
        fx.client
            .try_transfer(&fx.sponsor, &buyer, &receipt_id)
            .unwrap_err(),
        Ok(Error::ReceiptRevoked.into())
    );
    assert_eq!(fx.client.owner_of(&receipt_id).unwrap(), fx.sponsor);
    assert_eq!(fx.client.get_receipts_by_sponsor(&buyer).len(), 0);
    assert_eq!(fx.client.receipt_for_tree(&buyer, &11), 0);

    // Trading a revoked receipt must fail before any payment settles.
    assert_eq!(
        fx.client
            .try_trade(&fx.sponsor, &buyer, &receipt_id, &payment_token, &250_i128)
            .unwrap_err(),
        Ok(Error::ReceiptRevoked.into())
    );
    assert_eq!(fx.client.owner_of(&receipt_id).unwrap(), fx.sponsor);
    assert_eq!(token::Client::new(&fx.env, &payment_token).balance(&buyer), 1_000);
    assert_eq!(token::Client::new(&fx.env, &payment_token).balance(&fx.sponsor), 0);
    assert_eq!(fx.client.get_receipts_by_sponsor(&buyer).len(), 0);
    assert!(!fx.client.verify_receipt(&receipt_id, &authentic_hash));
}

#[test]
fn receipt_hashes_are_bound_to_their_receipt_ids() {
    let fx = ReceiptFixture::new();
    let first_id = fx.mint(&fx.sponsor, 1);
    let second_id = fx.mint(&fx.sponsor, 2);

    let first_hash = fx.client.receipt_hash(&first_id);
    let second_hash = fx.client.receipt_hash(&second_id);
    assert_ne!(first_hash, second_hash);

    assert!(fx.client.verify_receipt(&first_id, &first_hash));
    assert!(fx.client.verify_receipt(&second_id, &second_hash));
    // A valid digest from one receipt cannot verify a different receipt.
    assert!(!fx.client.verify_receipt(&first_id, &second_hash));
    assert!(!fx.client.verify_receipt(&second_id, &first_hash));
}

#[test]
fn revocation_status_is_scoped_to_the_target_receipt() {
    let fx = ReceiptFixture::new();
    let revoked_id = fx.mint(&fx.sponsor, 21);
    let active_id = fx.mint(&fx.sponsor, 22);
    let active_hash = fx.client.receipt_hash(&active_id);

    fx.client.revoke_receipt(&revoked_id);

    assert!(fx.client.is_revoked(&revoked_id));
    assert!(!fx.client.is_revoked(&active_id));
    assert!(!fx.client.verify_receipt(&revoked_id, &fx.client.receipt_hash(&revoked_id)));
    assert!(fx.client.verify_receipt(&active_id, &active_hash));
    assert_eq!(
        fx.client.get_receipts_by_sponsor(&fx.sponsor),
        vec![&fx.env, active_id]
    );
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &21), 0);
    assert_eq!(fx.client.receipt_for_tree(&fx.sponsor, &22), active_id);
}
