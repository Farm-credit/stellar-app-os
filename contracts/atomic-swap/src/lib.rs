#![no_std]

//! Farmer cross-chain atomic swaps (v1).
//!
//! Farmer A on Stellar locks tokens in this contract against a SHA-256
//! hashlock and a timelock. Farmer B (on Polygon or another chain) locks the
//! counter-asset on their chain against the *same* hash. Revealing the
//! preimage on Stellar (`complete_swap`) pays the counterparty and publishes
//! the secret so the other leg can be claimed; if nobody reveals before
//! `expiry`, the initiator recovers the escrow with `refund_swap`.
//!
//! Closes #1380

use harvesta_errors::{standard, HarvestaError};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token,
    Address, Bytes, BytesN, Env, String,
};

/// Ledgers a swap record is kept alive (~30 days at 5s/ledger).
const SWAP_TTL_LEDGERS: u32 = 518_400;
/// Longest allowed swap lifetime: 7 days.
const MAX_LIFETIME_SECS: u64 = 7 * 24 * 60 * 60;

/// Index of this crate in [`standard::CRATE_NAMES`]; its error block starts at
/// `standard::global_code(CRATE_INDEX, 0)`.
pub const CRATE_INDEX: usize = 3;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    // Shared canonical codes (namespace 0): identical meaning in every contract.
    AlreadyInitialized = 1,
    NotInitialized = 2,
    AmountMustBePositive = 9,
    Unauthorized = 3,

    // Contract-specific codes live in this crate's block (namespace 4,
    // base 0x40000); local codes keep their pre-standardisation values.
    SwapNotFound = 262_148,
    SwapNotOpen = 262_149,
    BadSecret = 262_150,
    NotExpired = 262_151,
    AlreadyExpired = 262_152,
    ExpiryTooFar = 262_154,
    SameParty = 262_155,
}

// Checked against the workspace allocation at compile time: shared variants must
// equal their canonical registry code, and every contract-specific variant must
// sit at its documented local offset inside this crate's block.
const _: () = {
    assert!(Error::AlreadyInitialized as u32 == HarvestaError::AlreadyInitialized as u32);
    assert!(Error::NotInitialized as u32 == HarvestaError::NotInitialized as u32);
    assert!(Error::AmountMustBePositive as u32 == HarvestaError::AmountMustBePositive as u32);
    assert!(Error::Unauthorized as u32 == HarvestaError::Unauthorized as u32);

    assert!(Error::SwapNotFound as u32 == standard::global_code(CRATE_INDEX, 4));
    assert!(Error::SwapNotOpen as u32 == standard::global_code(CRATE_INDEX, 5));
    assert!(Error::BadSecret as u32 == standard::global_code(CRATE_INDEX, 6));
    assert!(Error::NotExpired as u32 == standard::global_code(CRATE_INDEX, 7));
    assert!(Error::AlreadyExpired as u32 == standard::global_code(CRATE_INDEX, 8));
    assert!(Error::ExpiryTooFar as u32 == standard::global_code(CRATE_INDEX, 10));
    assert!(Error::SameParty as u32 == standard::global_code(CRATE_INDEX, 11));
};

/// Every variant of [`Error`], in declaration order.
pub const ALL_ERRORS: &[Error] = &[
    Error::AlreadyInitialized,
    Error::NotInitialized,
    Error::AmountMustBePositive,
    Error::Unauthorized,
    Error::SwapNotFound,
    Error::SwapNotOpen,
    Error::BadSecret,
    Error::NotExpired,
    Error::AlreadyExpired,
    Error::ExpiryTooFar,
    Error::SameParty,
];

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum SwapStatus {
    Open,
    Completed,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Swap {
    pub id: u64,
    pub initiator: Address,
    pub counterparty: Address,
    /// Stellar token escrowed by the initiator.
    pub token: Address,
    pub amount: i128,
    pub hashlock: BytesN<32>,
    pub expiry: u64,
    /// Remote chain name, e.g. "polygon".
    pub dest_chain: String,
    /// Counterparty's address on the remote chain.
    pub dest_address: String,
    pub status: SwapStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Next,
    Swap(u64),
}

#[contract]
pub struct AtomicSwapContract;

#[contractimpl]
impl AtomicSwapContract {
    /// One-time initialisation.
    pub fn initialize(env: Env, admin: Address) {
        if env.storage().instance().has(&DataKey::Admin) {
            panic_with_error!(&env, Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Next, &1u64);
    }

    /// Farmer A escrows `amount` of `token` for a counterparty on `dest_chain`.
    /// Returns the swap id.
    ///
    /// # Panics
    /// `AmountMustBePositive`, `SameParty`, `AlreadyExpired` (expiry not in the
    /// future) or `ExpiryTooFar` (more than 7 days out).
    #[allow(clippy::too_many_arguments)]
    pub fn propose_swap(
        env: Env,
        initiator: Address,
        counterparty: Address,
        token: Address,
        amount: i128,
        hashlock: BytesN<32>,
        expiry: u64,
        dest_chain: String,
        dest_address: String,
    ) -> u64 {
        require_init(&env);
        initiator.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::AmountMustBePositive);
        }
        if initiator == counterparty {
            panic_with_error!(&env, Error::SameParty);
        }
        let now = env.ledger().timestamp();
        if now >= expiry {
            panic_with_error!(&env, Error::AlreadyExpired);
        }
        if expiry - now > MAX_LIFETIME_SECS {
            panic_with_error!(&env, Error::ExpiryTooFar);
        }

        let id: u64 = env.storage().instance().get(&DataKey::Next).unwrap_or(1);
        env.storage().instance().set(&DataKey::Next, &(id + 1));

        token::Client::new(&env, &token).transfer(
            &initiator,
            &env.current_contract_address(),
            &amount,
        );

        let swap = Swap {
            id,
            initiator,
            counterparty,
            token,
            amount,
            hashlock,
            expiry,
            dest_chain,
            dest_address,
            status: SwapStatus::Open,
        };
        save(&env, &swap);
        env.events()
            .publish((symbol_short!("swap"), symbol_short!("open")), id);
        id
    }

    /// Counterparty claims the escrow by revealing the preimage of `hashlock`.
    ///
    /// # Panics
    /// `SwapNotFound`, `SwapNotOpen`, `AlreadyExpired`, `BadSecret`.
    pub fn complete_swap(env: Env, swap_id: u64, secret: Bytes) {
        require_init(&env);
        let mut swap = load(&env, swap_id);
        if swap.status != SwapStatus::Open {
            panic_with_error!(&env, Error::SwapNotOpen);
        }
        if env.ledger().timestamp() >= swap.expiry {
            panic_with_error!(&env, Error::AlreadyExpired);
        }
        swap.counterparty.require_auth();
        let digest: BytesN<32> = env.crypto().sha256(&secret).into();
        if digest != swap.hashlock {
            panic_with_error!(&env, Error::BadSecret);
        }
        swap.status = SwapStatus::Completed;
        save(&env, &swap);
        token::Client::new(&env, &swap.token).transfer(
            &env.current_contract_address(),
            &swap.counterparty,
            &swap.amount,
        );
        env.events().publish(
            (symbol_short!("swap"), symbol_short!("done")),
            (swap_id, secret),
        );
    }

    /// Initiator recovers the escrow after the timelock expires.
    ///
    /// # Panics
    /// `SwapNotFound`, `SwapNotOpen`, `NotExpired`.
    pub fn refund_swap(env: Env, swap_id: u64) {
        require_init(&env);
        let mut swap = load(&env, swap_id);
        if swap.status != SwapStatus::Open {
            panic_with_error!(&env, Error::SwapNotOpen);
        }
        if env.ledger().timestamp() < swap.expiry {
            panic_with_error!(&env, Error::NotExpired);
        }
        swap.initiator.require_auth();
        swap.status = SwapStatus::Refunded;
        save(&env, &swap);
        token::Client::new(&env, &swap.token).transfer(
            &env.current_contract_address(),
            &swap.initiator,
            &swap.amount,
        );
        env.events()
            .publish((symbol_short!("swap"), symbol_short!("refund")), swap_id);
    }

    /// Returns a swap by id.
    pub fn get_swap(env: Env, swap_id: u64) -> Swap {
        load(&env, swap_id)
    }
}

fn require_init(env: &Env) {
    if !env.storage().instance().has(&DataKey::Admin) {
        panic_with_error!(env, Error::NotInitialized);
    }
}

fn load(env: &Env, id: u64) -> Swap {
    env.storage()
        .persistent()
        .get(&DataKey::Swap(id))
        .unwrap_or_else(|| panic_with_error!(env, Error::SwapNotFound))
}

fn save(env: &Env, swap: &Swap) {
    let key = DataKey::Swap(swap.id);
    env.storage().persistent().set(&key, swap);
    env.storage()
        .persistent()
        .extend_ttl(&key, SWAP_TTL_LEDGERS, SWAP_TTL_LEDGERS * 2);
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};

    struct Ctx {
        env: Env,
        client: AtomicSwapContractClient<'static>,
        token: Address,
        a: Address,
        b: Address,
        secret: Bytes,
        hash: BytesN<32>,
    }

    fn setup() -> Ctx {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000);
        let id = env.register(AtomicSwapContract, ());
        let client = AtomicSwapContractClient::new(&env, &id);
        client.initialize(&Address::generate(&env));
        let token = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let a = Address::generate(&env);
        let b = Address::generate(&env);
        token::StellarAssetClient::new(&env, &token).mint(&a, &10_000);
        let secret = Bytes::from_array(&env, &[9u8; 32]);
        let hash: BytesN<32> = env.crypto().sha256(&secret).into();
        Ctx {
            env,
            client,
            token,
            a,
            b,
            secret,
            hash,
        }
    }

    fn propose(c: &Ctx, amount: i128, expiry: u64) -> u64 {
        c.client.propose_swap(
            &c.a,
            &c.b,
            &c.token,
            &amount,
            &c.hash,
            &expiry,
            &String::from_str(&c.env, "polygon"),
            &String::from_str(&c.env, "0xabc"),
        )
    }

    fn bal(c: &Ctx, who: &Address) -> i128 {
        token::Client::new(&c.env, &c.token).balance(who)
    }

    #[test]
    fn propose_escrows_tokens() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        assert_eq!(id, 1);
        assert_eq!(bal(&c, &c.a), 6_000);
        assert_eq!(c.client.get_swap(&id).status, SwapStatus::Open);
    }

    #[test]
    fn complete_pays_counterparty() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.client.complete_swap(&id, &c.secret);
        assert_eq!(bal(&c, &c.b), 4_000);
        assert_eq!(c.client.get_swap(&id).status, SwapStatus::Completed);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262150)")]
    fn complete_with_wrong_secret_fails() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.client
            .complete_swap(&id, &Bytes::from_array(&c.env, &[1u8; 32]));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262152)")]
    fn complete_after_expiry_fails() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.env.ledger().with_mut(|l| l.timestamp = 5_000);
        c.client.complete_swap(&id, &c.secret);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262149)")]
    fn double_complete_fails() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.client.complete_swap(&id, &c.secret);
        c.client.complete_swap(&id, &c.secret);
    }

    #[test]
    fn refund_after_expiry_returns_tokens() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.env.ledger().with_mut(|l| l.timestamp = 5_000);
        c.client.refund_swap(&id);
        assert_eq!(bal(&c, &c.a), 10_000);
        assert_eq!(c.client.get_swap(&id).status, SwapStatus::Refunded);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262151)")]
    fn refund_before_expiry_fails() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.client.refund_swap(&id);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262149)")]
    fn refund_after_complete_fails() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.client.complete_swap(&id, &c.secret);
        c.env.ledger().with_mut(|l| l.timestamp = 6_000);
        c.client.refund_swap(&id);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #9)")]
    fn zero_amount_rejected() {
        let c = setup();
        propose(&c, 0, 5_000);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262152)")]
    fn past_expiry_rejected() {
        let c = setup();
        propose(&c, 100, 1_000);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262154)")]
    fn expiry_beyond_seven_days_rejected() {
        let c = setup();
        propose(&c, 100, 1_000 + MAX_LIFETIME_SECS + 1);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262155)")]
    fn self_swap_rejected() {
        let c = setup();
        c.client.propose_swap(
            &c.a,
            &c.a,
            &c.token,
            &100,
            &c.hash,
            &5_000,
            &String::from_str(&c.env, "polygon"),
            &String::from_str(&c.env, "0x1"),
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #262148)")]
    fn unknown_swap_not_found() {
        let c = setup();
        c.client.get_swap(&99);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #1)")]
    fn double_initialize_fails() {
        let c = setup();
        c.client.initialize(&Address::generate(&c.env));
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

    #[test]
    fn initialize_requires_admin_authorization() {
        let env = Env::default();
        let id = env.register(AtomicSwapContract, ());
        let client = AtomicSwapContractClient::new(&env, &id);
        let admin = Address::generate(&env);
        env.mock_auths(&[]);
        assert!(client.try_initialize(&admin).is_err());
    }

    #[test]
    fn propose_requires_initiator_authorization() {
        let c = setup();
        c.env.mock_auths(&[]);
        let result = c.client.try_propose_swap(
            &c.a, &c.b, &c.token, &100, &c.hash, &5_000,
            &String::from_str(&c.env, "polygon"),
            &String::from_str(&c.env, "0xabc"),
        );
        assert!(result.is_err());
        assert_eq!(bal(&c, &c.a), 10_000);
    }

    #[test]
    fn complete_requires_counterparty_authorization_and_preserves_escrow() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.env.mock_auths(&[]);
        assert!(c.client.try_complete_swap(&id, &c.secret).is_err());
        assert_eq!(c.client.get_swap(&id).status, SwapStatus::Open);
        assert_eq!(bal(&c, &c.a), 6_000);
        assert_eq!(bal(&c, &c.b), 0);
    }

    #[test]
    fn refund_requires_initiator_authorization_and_preserves_escrow() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        c.env.ledger().with_mut(|l| l.timestamp = 5_000);
        c.env.mock_auths(&[]);
        assert!(c.client.try_refund_swap(&id).is_err());
        assert_eq!(c.client.get_swap(&id).status, SwapStatus::Open);
        assert_eq!(bal(&c, &c.a), 6_000);
        assert_eq!(bal(&c, &c.b), 0);
    }

    #[test]
    fn failed_wrong_secret_keeps_swap_open_and_tokens_escrowed() {
        let c = setup();
        let id = propose(&c, 4_000, 5_000);
        let wrong = Bytes::from_array(&c.env, &[1u8; 32]);
        assert!(c.client.try_complete_swap(&id, &wrong).is_err());
        assert_eq!(c.client.get_swap(&id).status, SwapStatus::Open);
        assert_eq!(bal(&c, &c.a), 6_000);
        assert_eq!(bal(&c, &c.b), 0);
    }

    #[test]
    fn insufficient_token_balance_does_not_consume_swap_id() {
        let c = setup();
        assert!(c.client.try_propose_swap(
            &c.a, &c.b, &c.token, &10_001, &c.hash, &5_000,
            &String::from_str(&c.env, "polygon"),
            &String::from_str(&c.env, "0xabc"),
        ).is_err());
        let id = propose(&c, 100, 5_000);
        assert_eq!(id, 1);
        assert_eq!(bal(&c, &c.a), 9_900);
    }

    #[test]
    fn multiple_swaps_receive_independent_ids_and_states() {
        let c = setup();
        let first = propose(&c, 1_000, 5_000);
        let second = propose(&c, 2_000, 5_000);
        assert_eq!((first, second), (1, 2));
        c.client.complete_swap(&first, &c.secret);
        assert_eq!(c.client.get_swap(&first).status, SwapStatus::Completed);
        assert_eq!(c.client.get_swap(&second).status, SwapStatus::Open);
        assert_eq!(bal(&c, &c.a), 7_000);
        assert_eq!(bal(&c, &c.b), 1_000);
    }

    #[test]
    fn negative_amount_is_rejected() {
        let c = setup();
        assert!(c.client.try_propose_swap(
            &c.a, &c.b, &c.token, &(-1), &c.hash, &5_000,
            &String::from_str(&c.env, "polygon"),
            &String::from_str(&c.env, "0xabc"),
        ).is_err());
    }

}
