#![no_std]

//! Benefactor endowment streams with per-second linear vesting (issue #1814).
//!
//! Funds are deposited once by a benefactor and become claimable by the
//! verified recipient as ledger time advances. Claims are permissioned by the
//! recipient, and cancellation is permissioned by the benefactor. Every
//! stream is token-address based, so USDC, CARBON, or the native-asset SAC can
//! use the same interface.
//!
//! A stream may have a cliff: nothing is claimable before it, and at the cliff
//! everything accrued since the start becomes claimable. The funder may top up
//! a running stream; the new money vests over the time left. The admin may
//! pause the contract, which stops money movement but not vesting.

use harvesta_errors::{standard, HarvestaError};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token,
    Address, Env, Vec,
};

/// Index of this crate in [`standard::CRATE_NAMES`]; its error block starts at
/// `standard::global_code(CRATE_INDEX, 0)`.
pub const CRATE_INDEX: usize = 58;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EndowmentError {
    // Shared canonical codes (namespace 0): identical meaning in every contract.
    AlreadyInitialized = 1,
    Unauthorized = 3,
    ContractPaused = 4,

    // Contract-specific codes live in this crate's block (namespace 59,
    // base 0x3b0000); local codes keep their pre-standardisation values.
    InvalidAmount = 3_866_627,
    InvalidSchedule = 3_866_628,
    StreamNotFound = 3_866_629,
    StreamClosed = 3_866_630,
    UnsupportedToken = 3_866_631,
    NothingToClaim = 3_866_632,
}

// Checked against the workspace allocation at compile time: shared variants must
// equal their canonical registry code, and every contract-specific variant must
// sit at its documented local offset inside this crate's block.
const _: () = {
    assert!(EndowmentError::AlreadyInitialized as u32 == HarvestaError::AlreadyInitialized as u32);
    assert!(EndowmentError::Unauthorized as u32 == HarvestaError::Unauthorized as u32);
    assert!(EndowmentError::ContractPaused as u32 == HarvestaError::ContractPaused as u32);

    assert!(EndowmentError::InvalidAmount as u32 == standard::global_code(CRATE_INDEX, 3));
    assert!(EndowmentError::InvalidSchedule as u32 == standard::global_code(CRATE_INDEX, 4));
    assert!(EndowmentError::StreamNotFound as u32 == standard::global_code(CRATE_INDEX, 5));
    assert!(EndowmentError::StreamClosed as u32 == standard::global_code(CRATE_INDEX, 6));
    assert!(EndowmentError::UnsupportedToken as u32 == standard::global_code(CRATE_INDEX, 7));
    assert!(EndowmentError::NothingToClaim as u32 == standard::global_code(CRATE_INDEX, 8));
};

/// Every variant of [`EndowmentError`], in declaration order.
pub const ALL_ERRORS: &[EndowmentError] = &[
    EndowmentError::AlreadyInitialized,
    EndowmentError::Unauthorized,
    EndowmentError::ContractPaused,
    EndowmentError::InvalidAmount,
    EndowmentError::InvalidSchedule,
    EndowmentError::StreamNotFound,
    EndowmentError::StreamClosed,
    EndowmentError::UnsupportedToken,
    EndowmentError::NothingToClaim,
];

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Stream {
    pub id: u64,
    pub funder: Address,
    pub recipient: Address,
    pub token: Address,
    pub total_amount: i128,
    pub claimed_amount: i128,
    pub start_time: u64,
    pub end_time: u64,
    pub cancelled: bool,
    /// Nothing is claimable before this time.
    pub cliff_time: u64,
    /// Accrual counts from `accrued_amount` at `accrued_at`; the rest of
    /// `total_amount` accrues linearly until `end_time`. A top-up made after
    /// `accrued_at` moves both, rounding `accrued_amount` up to a whole unit.
    pub accrued_amount: i128,
    pub accrued_at: u64,
}

#[contracttype]
enum DataKey {
    Admin,
    Tokens,
    Sequence,
    Stream(u64),
    Paused,
}

#[contract]
pub struct EndowmentStream;

#[contractimpl]
impl EndowmentStream {
    pub fn initialize(env: Env, admin: Address) {
        if env.storage().instance().has(&DataKey::Admin) {
            panic_with_error!(&env, EndowmentError::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Tokens, &Vec::<Address>::new(&env));
        env.storage().instance().set(&DataKey::Sequence, &0_u64);
    }

    pub fn add_supported_token(env: Env, token: Address) {
        Self::require_admin(&env);
        let mut tokens: Vec<Address> = env.storage().instance().get(&DataKey::Tokens).unwrap();
        if !tokens.contains(&token) {
            tokens.push_back(token);
            env.storage().instance().set(&DataKey::Tokens, &tokens);
        }
    }

    pub fn remove_supported_token(env: Env, token: Address) {
        Self::require_admin(&env);
        let tokens: Vec<Address> = env.storage().instance().get(&DataKey::Tokens).unwrap();
        let mut updated = Vec::new(&env);
        for i in 0..tokens.len() {
            let candidate = tokens.get(i).unwrap();
            if candidate != token {
                updated.push_back(candidate);
            }
        }
        env.storage().instance().set(&DataKey::Tokens, &updated);
    }

    pub fn is_supported_token(env: Env, token: Address) -> bool {
        env.storage().instance().get::<DataKey, Vec<Address>>(&DataKey::Tokens)
            .map(|tokens| tokens.contains(&token))
            .unwrap_or(false)
    }

    /// Stop create, top-up, claim and cancel on every stream. Admin only.
    /// Vesting continues: the recipient can claim the full vested amount after
    /// `unpause`, and a funder who cancels then gets back only what is unvested
    /// at that time.
    pub fn pause(env: Env) {
        Self::require_admin(&env);
        env.storage().instance().set(&DataKey::Paused, &true);
        env.events()
            .publish((symbol_short!("paused"),), (env.ledger().timestamp(),));
    }

    /// Allow money movement again. Admin only.
    pub fn unpause(env: Env) {
        Self::require_admin(&env);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.events()
            .publish((symbol_short!("unpaused"),), (env.ledger().timestamp(),));
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    /// Deposit a stream. `start_time` may be the current ledger time or a
    /// future time, while `end_time` must be strictly later than start.
    pub fn create_stream(
        env: Env,
        funder: Address,
        recipient: Address,
        token: Address,
        total_amount: i128,
        start_time: u64,
        end_time: u64,
    ) -> u64 {
        Self::open_stream(
            env,
            funder,
            recipient,
            token,
            total_amount,
            start_time,
            start_time,
            end_time,
        )
    }

    /// Deposit a stream with a cliff, where `start_time <= cliff_time <= end_time`.
    #[allow(clippy::too_many_arguments)]
    pub fn create_stream_with_cliff(
        env: Env,
        funder: Address,
        recipient: Address,
        token: Address,
        total_amount: i128,
        start_time: u64,
        cliff_time: u64,
        end_time: u64,
    ) -> u64 {
        Self::open_stream(
            env,
            funder,
            recipient,
            token,
            total_amount,
            start_time,
            cliff_time,
            end_time,
        )
    }

    /// Add funds to a stream that is neither cancelled nor ended. The new money
    /// vests over the time left. The amount accrued so far is rounded up to a
    /// whole unit, so a top-up never lowers what the recipient gets at any later
    /// time, however often it is repeated. Returns the new total.
    pub fn top_up(env: Env, funder: Address, stream_id: u64, amount: i128) -> i128 {
        Self::require_not_paused(&env);
        funder.require_auth();
        let mut stream = Self::load(&env, stream_id);
        if stream.funder != funder {
            panic_with_error!(&env, EndowmentError::Unauthorized);
        }
        if amount <= 0 {
            panic_with_error!(&env, EndowmentError::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if stream.cancelled || now >= stream.end_time {
            panic_with_error!(&env, EndowmentError::StreamClosed);
        }
        if !Self::is_supported_token(env.clone(), stream.token.clone()) {
            panic_with_error!(&env, EndowmentError::UnsupportedToken);
        }
        let total = stream
            .total_amount
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, EndowmentError::InvalidAmount));
        if now > stream.accrued_at {
            // Rounding the unaccrued part down rounds the accrued part up.
            let unaccrued = Self::prorate(
                stream.total_amount - stream.accrued_amount,
                stream.end_time - now,
                stream.end_time - stream.accrued_at,
            );
            stream.accrued_amount = stream.total_amount - unaccrued;
            stream.accrued_at = now;
        }
        stream.total_amount = total;
        env.storage()
            .persistent()
            .set(&DataKey::Stream(stream_id), &stream);
        token::Client::new(&env, &stream.token).transfer(
            &funder,
            env.current_contract_address(),
            &amount,
        );
        env.events()
            .publish((symbol_short!("topped_up"), stream_id), (funder, amount));
        total
    }

    /// Claim all currently vested, not-yet-claimed funds. A cancelled stream
    /// stays claimable until its vested part has been paid in full.
    pub fn claim(env: Env, recipient: Address, stream_id: u64) -> i128 {
        Self::require_not_paused(&env);
        recipient.require_auth();
        let mut stream = Self::load(&env, stream_id);
        if stream.claimed_amount >= stream.total_amount {
            panic_with_error!(&env, EndowmentError::StreamClosed);
        }
        if stream.recipient != recipient {
            panic_with_error!(&env, EndowmentError::Unauthorized);
        }
        let vested = Self::vested_amount(&env, &stream);
        let amount = vested - stream.claimed_amount;
        if amount <= 0 {
            panic_with_error!(&env, EndowmentError::NothingToClaim);
        }
        stream.claimed_amount += amount;
        env.storage().persistent().set(&DataKey::Stream(stream_id), &stream);
        token::Client::new(&env, &stream.token).transfer(
            &env.current_contract_address(),
            &stream.recipient,
            &amount,
        );
        env.events().publish((symbol_short!("claimed"), stream_id), (recipient, amount));
        amount
    }

    /// Cancel a stream and return its unvested balance to the funder. Vested
    /// funds remain claimable by the recipient after cancellation: the stream's
    /// `total_amount` is reduced to the vested amount and no longer changes.
    /// Before the cliff nothing has vested, so the whole balance is returned.
    pub fn cancel(env: Env, funder: Address, stream_id: u64) -> i128 {
        Self::require_not_paused(&env);
        funder.require_auth();
        let mut stream = Self::load(&env, stream_id);
        if stream.cancelled {
            panic_with_error!(&env, EndowmentError::StreamClosed);
        }
        if stream.funder != funder {
            panic_with_error!(&env, EndowmentError::Unauthorized);
        }
        let vested = Self::vested_amount(&env, &stream);
        let refundable = stream.total_amount - vested;
        stream.cancelled = true;
        stream.total_amount = vested;
        env.storage().persistent().set(&DataKey::Stream(stream_id), &stream);
        if refundable > 0 {
            token::Client::new(&env, &stream.token).transfer(
                &env.current_contract_address(),
                &stream.funder,
                &refundable,
            );
        }
        env.events().publish((symbol_short!("cancelled"), stream_id), refundable);
        refundable
    }

    pub fn get_stream(env: Env, stream_id: u64) -> Option<Stream> {
        env.storage().persistent().get(&DataKey::Stream(stream_id))
    }

    #[allow(clippy::too_many_arguments)]
    fn open_stream(
        env: Env,
        funder: Address,
        recipient: Address,
        token: Address,
        total_amount: i128,
        start_time: u64,
        cliff_time: u64,
        end_time: u64,
    ) -> u64 {
        Self::require_not_paused(&env);
        funder.require_auth();
        if total_amount <= 0 {
            panic_with_error!(&env, EndowmentError::InvalidAmount);
        }
        if end_time <= start_time || cliff_time < start_time || cliff_time > end_time {
            panic_with_error!(&env, EndowmentError::InvalidSchedule);
        }
        if !Self::is_supported_token(env.clone(), token.clone()) {
            panic_with_error!(&env, EndowmentError::UnsupportedToken);
        }
        token::Client::new(&env, &token).transfer(
            &funder,
            &env.current_contract_address(),
            &total_amount,
        );

        let id: u64 = env.storage().instance().get(&DataKey::Sequence).unwrap_or(0) + 1;
        env.storage().instance().set(&DataKey::Sequence, &id);
        env.storage().persistent().set(&DataKey::Stream(id), &Stream {
            id,
            funder: funder.clone(),
            recipient: recipient.clone(),
            token,
            total_amount,
            claimed_amount: 0,
            start_time,
            end_time,
            cancelled: false,
            cliff_time,
            accrued_amount: 0,
            accrued_at: start_time,
        });
        env.events().publish((symbol_short!("created"), id), (funder, recipient, total_amount));
        id
    }

    fn vested_amount(env: &Env, stream: &Stream) -> i128 {
        if stream.cancelled {
            stream.total_amount
        } else if env.ledger().timestamp() < stream.cliff_time {
            0
        } else {
            Self::accrued(env, stream)
        }
    }

    /// Amount accrued by the current ledger time, ignoring the cliff.
    fn accrued(env: &Env, stream: &Stream) -> i128 {
        let now = env.ledger().timestamp();
        if now <= stream.accrued_at {
            stream.accrued_amount
        } else if now >= stream.end_time {
            stream.total_amount
        } else {
            stream.accrued_amount
                + Self::prorate(
                    stream.total_amount - stream.accrued_amount,
                    now - stream.accrued_at,
                    stream.end_time - stream.accrued_at,
                )
        }
    }

    /// `floor(amount * elapsed / duration)` for `amount >= 0` and
    /// `elapsed < duration`, without computing `amount * elapsed`. The
    /// remainder term is below `duration * duration`, which fits in `u128`.
    fn prorate(amount: i128, elapsed: u64, duration: u64) -> i128 {
        let (elapsed, duration) = (u128::from(elapsed), u128::from(duration));
        let amount = amount as u128;
        (amount / duration * elapsed + amount % duration * elapsed / duration) as i128
    }

    fn load(env: &Env, stream_id: u64) -> Stream {
        env.storage().persistent().get(&DataKey::Stream(stream_id))
            .unwrap_or_else(|| panic_with_error!(env, EndowmentError::StreamNotFound))
    }

    fn require_not_paused(env: &Env) {
        if Self::is_paused(env.clone()) {
            panic_with_error!(env, EndowmentError::ContractPaused);
        }
    }

    fn require_admin(env: &Env) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin)
            .unwrap_or_else(|| panic_with_error!(env, EndowmentError::Unauthorized));
        admin.require_auth();
    }
}

#[cfg(test)]
mod edge_case_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::{Address as _, Ledger}, Address, Env};

    fn setup() -> (Env, Address, Address, Address, EndowmentStreamClient<'static>) {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let funder = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract_v2(admin.clone()).address();
        soroban_sdk::token::StellarAssetClient::new(&env, &token_id).mint(&funder, &1_000);
        let id = env.register_contract(None, EndowmentStream);
        let client = EndowmentStreamClient::new(&env, &id);
        client.initialize(&admin);
        client.add_supported_token(&token_id);
        (env, admin, funder, token_id, client)
    }

    #[test]
    fn accrues_linearly_and_claims_only_once_per_step() {
        let (env, _, funder, token_id, client) = setup();
        let recipient = Address::generate(&env);
        let start = env.ledger().timestamp();
        let stream_id = client.create_stream(&funder, &recipient, &token_id, &1_000, &start, &(start + 100));
        env.ledger().set_timestamp(start + 25);
        assert_eq!(client.claim(&recipient, &stream_id), 250);
        assert_eq!(client.get_stream(&stream_id).unwrap().claimed_amount, 250);
        env.ledger().set_timestamp(start + 100);
        assert_eq!(client.claim(&recipient, &stream_id), 750);
    }

    #[test]
    fn cancellation_returns_unvested_balance_and_preserves_vested_claim() {
        let (env, _, funder, token_id, client) = setup();
        let recipient = Address::generate(&env);
        let start = env.ledger().timestamp();
        let stream_id = client.create_stream(&funder, &recipient, &token_id, &1_000, &start, &(start + 100));
        env.ledger().set_timestamp(start + 40);
        assert_eq!(client.cancel(&funder, &stream_id), 600);
        assert_eq!(client.claim(&recipient, &stream_id), 400);
        assert!(client.get_stream(&stream_id).unwrap().cancelled);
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
