#![no_std]

//! XLM Cross-Chain Bridge Contract
//!
//! Enables purchasing tree sponsorships using wrapped XLM on other
//! Stellar-compatible chains via a bridge mechanism.
//!
//! ## Flow
//!
//! 1. **`lock_for_purchase`** — A cross-chain user (or their relayer) locks
//!    native XLM together with the destination details for a tree
//!    sponsorship purchase: the Stellar wallet that will hold the sponsorship
//!    receipts, the farmer to plant, the tree count and the planting area.
//!    The lock is recorded with a unique monotonically increasing id and the
//!    funds are held by this contract.
//!
//! 2. **`execute_purchase`** — Callable only by the admin (the bridge
//!    operator / attestation aggregator). Releases the locked XLM by
//!    sponsoring the trees directly through the tree-escrow contract
//!    (`sponsor_as_gift`, so the sponsorship receipts go to the designated
//!    recipient), charging the configured bridge fee.
//!
//! 3. **`cancel_lock`** — Admin can refund a lock that can never be executed
//!    (invalid destination details, refund requests from the source chain).
//!    The locked amount is refunded to the original sender.
//!
//! ## Security
//!
//! - Lock ids are strictly monotonic; the executor validates lock state
//!   before releasing any funds.
//! - `execute_purchase` and `cancel_lock` require the admin's authorization;
//!   the whole contract can be paused for incident response.
//! - Fees are capped at 5% (500 bps) and paid to a dedicated fee wallet.
//!
//! ## Integration
//!
//! The bridge forwards purchases through the tree-escrow contract's
//! `sponsor_as_gift` entry point (`donor` = this contract, `recipient_wallet`
//! = the cross-chain user's chosen Stellar recipient), which creates the
//! on-chain escrow record and mints the sponsorship receipts.

use harvesta_errors::{standard, HarvestaError};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token,
    vec as sdk_vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, String, Symbol, Vec,
};

// ── Constants ────────────────────────────────────────────────────────────────

/// Basis-point denominator (100% = 10_000 bps).
const BPS_DENOM: i128 = 10_000;

/// Absolute fee ceiling: 5% (500 bps). `set_fee_bps` cannot exceed this.
const FEE_BPS_CEILING: i128 = 500;

/// Upper bound on the length of cross-chain address strings.
const MAX_ADDRESS_LEN: u32 = 128;

/// Upper bound on the length of the source-chain identifier.
const MAX_CHAIN_LEN: u32 = 32;

/// Domain separator included in every signed bridge attestation digest.
const ATTESTATION_DOMAIN: &[u8] = b"FARMCREDIT_XLM_BRIDGE_V1";
/// Consumed bridge nonces are persisted replay-protection records. Bump their
/// TTL once consumed so they cannot silently expire and reopen a replay window.
const NONCE_TTL_THRESHOLD: u32 = 518_400; // ~30 days at 5s/ledger
const NONCE_TTL_EXTEND_TO: u32 = 6_312_000; // ~1 year (network max entry TTL)
/// Maximum lifetime an attestation may be signed for. Keeping this well below
/// the consumed-nonce retention window guarantees the replay record still
/// exists for the entire time the attestation is redeemable.
const MAX_ATTESTATION_VALIDITY_SECS: u64 = 30 * 24 * 60 * 60;

// ── Errors ───────────────────────────────────────────────────────────────────

/// Index of this crate in [`standard::CRATE_NAMES`]; its error block starts at
/// `standard::global_code(CRATE_INDEX, 0)`.
pub const CRATE_INDEX: usize = 53;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum XlmBridgeError {
    // Shared canonical codes (namespace 0): identical meaning in every contract.
    /// The contract has already been initialized.
    AlreadyInitialized = 1,
    /// The contract has not been initialized yet.
    NotInitialized = 2,
    /// Amount must be strictly positive.
    AmountMustBePositive = 9,
    /// Tree count must be strictly positive.
    TreeCountMustBePositive = 10,
    /// Only the admin (bridge operator) can call this.
    Unauthorized = 3,

    // Contract-specific codes live in this crate's block (namespace 54,
    // base 0x360000); local codes keep their pre-standardisation values.
    /// Planting area must be strictly positive.
    AreaMustBePositive = 3_538_949,
    /// The referenced lock does not exist.
    LockNotFound = 3_538_950,
    /// The lock is not in the `Locked` state for this operation.
    LockNotActive = 3_538_951,
    /// A cross-chain address string exceeds the length limit.
    AddressTooLong = 3_538_953,
    /// The source-chain identifier exceeds the length limit.
    ChainIdTooLong = 3_538_954,
    /// A configured fee exceeds the allowed ceiling.
    FeeExceedsCeiling = 3_538_955,
    /// The tree-escrow cross-contract purchase call failed.
    EscrowCallFailed = 3_538_957,
    /// The contract is currently paused.
    Paused = 3_538_958,
    /// No attestor/finality configuration has been set by the admin.
    AttestationNotConfigured = 3_538_959,
    /// The source block has not reached the required finality depth.
    AttestationNotFinalized = 3_538_960,
    /// The attestation expiry timestamp has passed.
    AttestationExpired = 3_538_961,
    /// The attestation's source chain id does not match configuration.
    AttestationChainMismatch = 3_538_962,
    /// The attestation targets a different destination contract.
    AttestationDestinationMismatch = 3_538_963,
    /// This `(source_chain_id, nonce)` has already been consumed.
    NonceAlreadyUsed = 3_538_964,
    /// The attestation payload hash does not match this bridge lock.
    AttestationPayloadMismatch = 3_538_965,
    /// The attestation expiry is further in the future than the allowed window.
    AttestationValidityTooLong = 3_538_966,
    /// The configured attestor must be a Stellar Ed25519 account address.
    InvalidAttestor = 3_538_967,
    /// Minimum finality confirmations must be strictly positive.
    InvalidConfirmations = 3_538_968,
}

// Checked against the workspace allocation at compile time: shared variants must
// equal their canonical registry code, and every contract-specific variant must
// sit at its documented local offset inside this crate's block.
const _: () = {
    assert!(XlmBridgeError::AlreadyInitialized as u32 == HarvestaError::AlreadyInitialized as u32);
    assert!(XlmBridgeError::NotInitialized as u32 == HarvestaError::NotInitialized as u32);
    assert!(
        XlmBridgeError::AmountMustBePositive as u32 == HarvestaError::AmountMustBePositive as u32
    );
    assert!(
        XlmBridgeError::TreeCountMustBePositive as u32
            == HarvestaError::TreeCountMustBePositive as u32
    );
    assert!(XlmBridgeError::Unauthorized as u32 == HarvestaError::Unauthorized as u32);

    assert!(XlmBridgeError::AreaMustBePositive as u32 == standard::global_code(CRATE_INDEX, 5));
    assert!(XlmBridgeError::LockNotFound as u32 == standard::global_code(CRATE_INDEX, 6));
    assert!(XlmBridgeError::LockNotActive as u32 == standard::global_code(CRATE_INDEX, 7));
    assert!(XlmBridgeError::AddressTooLong as u32 == standard::global_code(CRATE_INDEX, 9));
    assert!(XlmBridgeError::ChainIdTooLong as u32 == standard::global_code(CRATE_INDEX, 10));
    assert!(XlmBridgeError::FeeExceedsCeiling as u32 == standard::global_code(CRATE_INDEX, 11));
    assert!(XlmBridgeError::EscrowCallFailed as u32 == standard::global_code(CRATE_INDEX, 13));
    assert!(XlmBridgeError::Paused as u32 == standard::global_code(CRATE_INDEX, 14));
    assert!(
        XlmBridgeError::AttestationNotConfigured as u32 == standard::global_code(CRATE_INDEX, 15)
    );
    assert!(
        XlmBridgeError::AttestationNotFinalized as u32 == standard::global_code(CRATE_INDEX, 16)
    );
    assert!(XlmBridgeError::AttestationExpired as u32 == standard::global_code(CRATE_INDEX, 17));
    assert!(
        XlmBridgeError::AttestationChainMismatch as u32 == standard::global_code(CRATE_INDEX, 18)
    );
    assert!(
        XlmBridgeError::AttestationDestinationMismatch as u32
            == standard::global_code(CRATE_INDEX, 19)
    );
    assert!(XlmBridgeError::NonceAlreadyUsed as u32 == standard::global_code(CRATE_INDEX, 20));
    assert!(
        XlmBridgeError::AttestationPayloadMismatch as u32
            == standard::global_code(CRATE_INDEX, 21)
    );
    assert!(
        XlmBridgeError::AttestationValidityTooLong as u32
            == standard::global_code(CRATE_INDEX, 22)
    );
    assert!(XlmBridgeError::InvalidAttestor as u32 == standard::global_code(CRATE_INDEX, 23));
    assert!(XlmBridgeError::InvalidConfirmations as u32 == standard::global_code(CRATE_INDEX, 24));
};

/// Every variant of [`XlmBridgeError`], in declaration order.
pub const ALL_ERRORS: &[XlmBridgeError] = &[
    XlmBridgeError::AlreadyInitialized,
    XlmBridgeError::NotInitialized,
    XlmBridgeError::AmountMustBePositive,
    XlmBridgeError::TreeCountMustBePositive,
    XlmBridgeError::Unauthorized,
    XlmBridgeError::AreaMustBePositive,
    XlmBridgeError::LockNotFound,
    XlmBridgeError::LockNotActive,
    XlmBridgeError::AddressTooLong,
    XlmBridgeError::ChainIdTooLong,
    XlmBridgeError::FeeExceedsCeiling,
    XlmBridgeError::EscrowCallFailed,
    XlmBridgeError::Paused,
    XlmBridgeError::AttestationNotConfigured,
    XlmBridgeError::AttestationNotFinalized,
    XlmBridgeError::AttestationExpired,
    XlmBridgeError::AttestationChainMismatch,
    XlmBridgeError::AttestationDestinationMismatch,
    XlmBridgeError::NonceAlreadyUsed,
    XlmBridgeError::AttestationPayloadMismatch,
    XlmBridgeError::AttestationValidityTooLong,
    XlmBridgeError::InvalidAttestor,
    XlmBridgeError::InvalidConfirmations,
];

// ── Types ────────────────────────────────────────────────────────────────────

/// Lifecycle state of a cross-chain lock.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum LockStatus {
    /// Funds held, waiting for the operator to execute the purchase.
    Locked,
    /// Purchase executed through tree-escrow.
    Executed,
    /// Refunded to the original sender.
    Cancelled,
}

/// A cross-chain lock of native XLM intended for a tree sponsorship purchase.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BridgeLock {
    /// Monotonic lock identifier.
    pub id: u64,
    /// Original sender on this chain (relayer or bridged account).
    pub sender: Address,
    /// Stellar address that receives the sponsorship receipts.
    pub recipient: Address,
    /// Farmer who will plant the trees.
    pub farmer: Address,
    /// Amount of native XLM locked (in stroops).
    pub amount: i128,
    /// Number of trees the purchase covers.
    pub tree_count: i128,
    /// Planting area in hectares (scaled by the caller's convention).
    pub area_hectares: i128,
    /// Identifier of the originating chain (e.g. "ethereum", "polygon").
    pub source_chain: String,
    /// Address of the user on the source chain (opaque string).
    pub source_sender: String,
    /// Fee charged by the bridge operator (in stroops), set at execution.
    pub fee_paid: i128,
    /// Ledger timestamp of the lock.
    pub locked_at: u64,
    /// Lifecycle state.
    pub status: LockStatus,
    /// Trees actually sponsored (filled on execution).
    pub trees_bought: i128,
}

/// Signed bridge attestation proving an EVM-side lock/settlement reached
/// finality and authorising a single Soroban purchase execution.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct BridgeAttestation {
    /// EVM chain id of the source chain (e.g. Ethereum = 1).
    pub source_chain_id: u64,
    /// The Soroban contract address this attestation is valid for.
    pub destination_contract: Address,
    /// Single-use settlement nonce from the source chain.
    pub nonce: u64,
    /// Hash of the lock fields bound to this attestation.
    pub payload_hash: BytesN<32>,
    /// Source-chain block containing the lock/settlement event.
    pub source_block: u64,
    /// Source-chain finalized block observed when the attestation was signed.
    pub finalized_block: u64,
    /// Ledger timestamp after which the attestation is no longer valid.
    pub expires_at: u64,
}

/// Attestor and finality settings for signed bridge attestations.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct AttestationConfig {
    /// Raw Ed25519 public key of the off-chain attestor.
    pub attestor_pubkey: BytesN<32>,
    /// Expected source EVM chain id.
    pub source_chain_id: u64,
    /// Minimum number of blocks between `source_block` and `finalized_block`.
    pub min_confirmations: u64,
}

/// Administrative configuration.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    /// Bridge operator / attestation aggregator.
    pub admin: Address,
    /// Address of the native XLM (SAC) used for locked funds.
    pub xlm: Address,
    /// Deployed tree-escrow contract used to execute purchases.
    pub tree_escrow: Address,
    /// Wallet that receives accumulated bridge fees.
    pub fee_wallet: Address,
    /// Current fee in basis points.
    pub fee_bps: i128,
    /// Pause flag for incident response.
    pub paused: bool,
    /// Total number of locks ever created (also the next lock id).
    pub lock_count: u64,
}

// ── Storage keys ─────────────────────────────────────────────────────────────

#[contracttype]
pub enum DataKey {
    Config,
    /// Lock record by id.
    Lock(u64),
    /// All lock ids created by a given sender.
    SenderLocks(Address),
    /// Ed25519 attestor configuration for EVM-to-Soroban bridge settlements.
    AttestationConfig,
    /// `(source_chain_id, nonce)` — true once the bridged settlement nonce has
    /// been consumed.  Domain-separated across source chains.
    ConsumedNonce(u64, u64),
}

// ── Event symbols (max 9 chars) ──────────────────────────────────────────────

const SYM_LOCKED: Symbol = symbol_short!("lock");
const SYM_EXECUTED: Symbol = symbol_short!("execute");
const SYM_CANCELLED: Symbol = symbol_short!("cancel");
const SYM_CONFIG: Symbol = symbol_short!("cfg");

// ── Contract ─────────────────────────────────────────────────────────────────

#[contract]
pub struct XlmBridge;

#[contractimpl]
impl XlmBridge {
    /// Initialize the bridge.
    pub fn initialize(
        env: Env,
        admin: Address,
        xlm: Address,
        tree_escrow: Address,
        fee_wallet: Address,
        fee_bps: i128,
    ) {
        if env.storage().instance().has(&DataKey::Config) {
            panic_with_error!(&env, XlmBridgeError::AlreadyInitialized);
        }
        if fee_bps < 0 || fee_bps > FEE_BPS_CEILING {
            panic_with_error!(&env, XlmBridgeError::FeeExceedsCeiling);
        }

        let config = Config {
            admin,
            xlm,
            tree_escrow,
            fee_wallet,
            fee_bps,
            paused: false,
            lock_count: 0,
        };
        env.storage().instance().set(&DataKey::Config, &config);
        env.events()
            .publish((SYM_CONFIG, String::from_str(&env, "init")), true);
    }

    /// Configure the Ed25519 attestor, expected source EVM chain id, and
    /// minimum finality confirmations for attested purchases.
    pub fn configure_attestation(
        env: Env,
        admin: Address,
        attestor: Address,
        source_chain_id: u64,
        min_confirmations: u64,
    ) {
        admin.require_auth();
        let config = Self::get_config(env.clone());
        if admin != config.admin {
            panic_with_error!(&env, XlmBridgeError::Unauthorized);
        }

        if min_confirmations == 0 {
            panic_with_error!(&env, XlmBridgeError::InvalidConfirmations);
        }
        let attestor_pubkey = Self::extract_ed25519_pubkey(&env, &attestor);
        let cfg = AttestationConfig {
            attestor_pubkey,
            source_chain_id,
            min_confirmations,
        };
        env.storage()
            .instance()
            .set(&DataKey::AttestationConfig, &cfg);
        env.events().publish(
            (SYM_CONFIG, String::from_str(&env, "attestor")),
            (source_chain_id, min_confirmations),
        );
    }

    /// Returns the current bridge attestation configuration, if configured.
    pub fn get_attestation_config(env: Env) -> Option<AttestationConfig> {
        env.storage().instance().get(&DataKey::AttestationConfig)
    }

    /// Returns true once `nonce` for `source_chain_id` has been consumed.
    pub fn is_nonce_consumed(env: Env, source_chain_id: u64, nonce: u64) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::ConsumedNonce(source_chain_id, nonce))
    }

    /// Domain-separated digest that the attestor signs for a bridge purchase.
    pub fn attestation_digest(env: Env, attestation: BridgeAttestation) -> BytesN<32> {
        Self::attestation_digest_internal(&env, &attestation)
    }

    /// Returns the payload hash binding an attestation to `lock_id`.
    pub fn lock_payload_hash(env: Env, lock_id: u64) -> BytesN<32> {
        let lock = Self::get_lock(env.clone(), lock_id)
            .unwrap_or_else(|| panic_with_error!(&env, XlmBridgeError::LockNotFound));
        Self::lock_payload_hash_internal(&env, lock_id, &lock)
    }

    /// Lock native XLM for a cross-chain tree sponsorship purchase.
    ///
    /// `source_chain` / `source_sender` identify the user and address on the
    /// originating chain and are stored for audit purposes. `recipient` is
    /// the Stellar wallet that will hold the sponsorship receipts.
    pub fn lock_for_purchase(
        env: Env,
        sender: Address,
        recipient: Address,
        farmer: Address,
        amount: i128,
        tree_count: i128,
        area_hectares: i128,
        source_chain: String,
        source_sender: String,
    ) -> u64 {
        sender.require_auth();

        Self::assert_not_paused(&env);
        if amount <= 0 {
            panic_with_error!(&env, XlmBridgeError::AmountMustBePositive);
        }
        if tree_count <= 0 {
            panic_with_error!(&env, XlmBridgeError::TreeCountMustBePositive);
        }
        if area_hectares <= 0 {
            panic_with_error!(&env, XlmBridgeError::AreaMustBePositive);
        }
        if source_chain.len() > MAX_CHAIN_LEN {
            panic_with_error!(&env, XlmBridgeError::ChainIdTooLong);
        }
        if source_sender.len() > MAX_ADDRESS_LEN {
            panic_with_error!(&env, XlmBridgeError::AddressTooLong);
        }

        // Pull the native XLM into the bridge before recording the lock.
        let xlm = Self::get_config(env.clone()).xlm;
        token::Client::new(&env, &xlm).transfer(&sender, &env.current_contract_address(), &amount);

        let lock_id = Self::get_config(env.clone()).lock_count + 1;

        let lock = BridgeLock {
            id: lock_id,
            sender: sender.clone(),
            recipient,
            farmer,
            amount,
            tree_count,
            area_hectares,
            source_chain,
            source_sender,
            fee_paid: 0,
            locked_at: env.ledger().timestamp(),
            status: LockStatus::Locked,
            trees_bought: 0,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Lock(lock_id), &lock);

        let mut sender_locks = Self::get_locks_for_sender(env.clone(), sender.clone());
        sender_locks.push_back(lock_id);
        env.storage()
            .persistent()
            .set(&DataKey::SenderLocks(sender.clone()), &sender_locks);

        let config = Self::get_config(env.clone());
        let mut cfg = config;
        cfg.lock_count = lock_id;
        env.storage().instance().set(&DataKey::Config, &cfg);

        env.events().publish(
            (SYM_LOCKED, lock_id),
            (
                sender,
                lock.recipient.clone(),
                lock.farmer.clone(),
                amount,
                tree_count,
            ),
        );

        lock_id
    }

    /// Execute the purchase for a locked amount: the bridge sponsors the
    /// trees through the tree-escrow contract on behalf of the recipient
    /// (`sponsor_as_gift`). Callable by the admin only.
    ///
    /// Returns the number of trees actually sponsored.
    pub fn execute_purchase(env: Env, admin: Address, lock_id: u64) -> i128 {
        admin.require_auth();

        Self::assert_not_paused(&env);
        let config = Self::get_config(env.clone());
        if admin != config.admin {
            panic_with_error!(&env, XlmBridgeError::Unauthorized);
        }

        let mut lock: BridgeLock = match env.storage().persistent().get(&DataKey::Lock(lock_id)) {
            Some(l) => l,
            None => panic_with_error!(&env, XlmBridgeError::LockNotFound),
        };
        if lock.status != LockStatus::Locked {
            panic_with_error!(&env, XlmBridgeError::LockNotActive);
        }

        Self::execute_locked_purchase(&env, &config, &mut lock, lock_id)
    }

    /// Execute a purchase using a signed, finality-checked EVM bridge
    /// attestation instead of admin authorization.
    ///
    /// The attestation must be signed by the configured Ed25519 attestor and
    /// bind the configured source chain id, this contract's address, the lock
    /// payload hash, and a single-use nonce. The nonce is consumed atomically
    /// in the same invocation before any funds move.
    pub fn execute_with_attestation(
        env: Env,
        submitter: Address,
        lock_id: u64,
        attestation: BridgeAttestation,
        signature: BytesN<64>,
    ) -> i128 {
        submitter.require_auth();

        Self::assert_not_paused(&env);
        let config = Self::get_config(env.clone());

        Self::verify_attestation(&env, &attestation, &signature);

        let mut lock: BridgeLock = match env.storage().persistent().get(&DataKey::Lock(lock_id)) {
            Some(l) => l,
            None => panic_with_error!(&env, XlmBridgeError::LockNotFound),
        };
        if attestation.payload_hash != Self::lock_payload_hash_internal(&env, lock_id, &lock) {
            panic_with_error!(&env, XlmBridgeError::AttestationPayloadMismatch);
        }
        Self::assert_nonce_unused(&env, &attestation);
        if lock.status != LockStatus::Locked {
            panic_with_error!(&env, XlmBridgeError::LockNotActive);
        }

        // CEI: consume the single-use settlement nonce before moving funds.
        Self::consume_nonce(&env, &attestation);

        Self::execute_locked_purchase(&env, &config, &mut lock, lock_id)
    }

    fn execute_locked_purchase(
        env: &Env,
        config: &Config,
        lock: &mut BridgeLock,
        lock_id: u64,
    ) -> i128 {
        // Compute the bridge fee; the escrow receives the remainder.
        let fee = Self::quote_fee(env.clone(), lock.amount);
        let purchase_amount = lock
            .amount
            .checked_sub(fee)
            .expect("fee cannot exceed amount");

        // Send the fee to the fee wallet (the escrow call below pulls the
        // purchase amount out of this contract itself, as `donor`).
        if fee > 0 {
            token::Client::new(env, &config.xlm).transfer(
                &env.current_contract_address(),
                &config.fee_wallet,
                &fee,
            );
        }

        // The escrow pulls `purchase_amount` from this bridge via the token
        // contract, so authorise that nested transfer from the bridge's own
        // balance before crossing into the escrow.
        let bridge = env.current_contract_address();
        env.authorize_as_current_contract(sdk_vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: config.xlm.clone(),
                    fn_name: symbol_short!("transfer"),
                    args: sdk_vec![
                        env,
                        bridge.clone().into_val(env),
                        config.tree_escrow.clone().into_val(env),
                        purchase_amount.into_val(env),
                    ],
                },
                sub_invocations: sdk_vec![env],
            }),
        ]);

        // Cross-contract call: sponsor_as_gift(donor=bridge, recipient,
        // farmer, token=XLM, amount, tree_count, area_hectares).
        let result = env.try_invoke_contract::<(), soroban_sdk::InvokeError>(
            &config.tree_escrow,
            &Symbol::new(env, "sponsor_as_gift"),
            (
                env.current_contract_address(),
                lock.recipient.clone(),
                lock.farmer.clone(),
                config.xlm.clone(),
                purchase_amount,
                lock.tree_count,
                lock.area_hectares,
            )
                .into_val(env),
        );

        match result {
            Ok(Ok(())) => {}
            _ => panic_with_error!(env, XlmBridgeError::EscrowCallFailed),
        }

        // Record success and emit.
        lock.status = LockStatus::Executed;
        lock.fee_paid = fee;
        lock.trees_bought = lock.tree_count;
        env.storage()
            .persistent()
            .set(&DataKey::Lock(lock_id), &*lock);

        env.events().publish(
            (SYM_EXECUTED, lock_id),
            (
                lock.recipient.clone(),
                lock.farmer.clone(),
                purchase_amount,
                fee,
                lock.trees_bought,
            ),
        );

        lock.trees_bought
    }

    /// Cancel a lock and refund the sender. Callable by the admin only.
    pub fn cancel_lock(env: Env, admin: Address, lock_id: u64) {
        admin.require_auth();

        let config = Self::get_config(env.clone());
        if admin != config.admin {
            panic_with_error!(&env, XlmBridgeError::Unauthorized);
        }

        let mut lock: BridgeLock = match env.storage().persistent().get(&DataKey::Lock(lock_id)) {
            Some(l) => l,
            None => panic_with_error!(&env, XlmBridgeError::LockNotFound),
        };
        if lock.status != LockStatus::Locked {
            panic_with_error!(&env, XlmBridgeError::LockNotActive);
        }

        token::Client::new(&env, &config.xlm).transfer(
            &env.current_contract_address(),
            &lock.sender,
            &lock.amount,
        );

        lock.status = LockStatus::Cancelled;
        env.storage()
            .persistent()
            .set(&DataKey::Lock(lock_id), &lock);

        env.events()
            .publish((SYM_CANCELLED, lock_id), lock.sender.clone());
    }

    // ── Admin configuration ──────────────────────────────────────────────

    /// Set or update the tree-escrow contract address.
    pub fn set_tree_escrow(env: Env, admin: Address, escrow: Address) {
        admin.require_auth();
        let mut config = Self::get_config(env.clone());
        if admin != config.admin {
            panic_with_error!(&env, XlmBridgeError::Unauthorized);
        }
        config.tree_escrow = escrow;
        env.storage().instance().set(&DataKey::Config, &config);
    }

    /// Update the bridge fee (basis points). Capped at 5%.
    pub fn set_fee_bps(env: Env, admin: Address, fee_bps: i128) {
        admin.require_auth();
        if fee_bps < 0 || fee_bps > FEE_BPS_CEILING {
            panic_with_error!(&env, XlmBridgeError::FeeExceedsCeiling);
        }
        let mut config = Self::get_config(env.clone());
        if admin != config.admin {
            panic_with_error!(&env, XlmBridgeError::Unauthorized);
        }
        config.fee_bps = fee_bps;
        env.storage().instance().set(&DataKey::Config, &config);
    }

    /// Pause / unpause the bridge (incident response).
    pub fn set_paused(env: Env, admin: Address, paused: bool) {
        admin.require_auth();
        let mut config = Self::get_config(env.clone());
        if admin != config.admin {
            panic_with_error!(&env, XlmBridgeError::Unauthorized);
        }
        config.paused = paused;
        env.storage().instance().set(&DataKey::Config, &config);
    }

    // ── Queries ──────────────────────────────────────────────────────────

    /// Returns the administrative configuration.
    pub fn get_config(env: Env) -> Config {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .unwrap_or_else(|| panic_with_error!(&env, XlmBridgeError::NotInitialized))
    }

    /// Returns a lock by id, if it exists.
    pub fn get_lock(env: Env, lock_id: u64) -> Option<BridgeLock> {
        env.storage().persistent().get(&DataKey::Lock(lock_id))
    }

    /// Returns every lock id created by `sender`.
    pub fn get_locks_for_sender(env: Env, sender: Address) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::SenderLocks(sender))
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Returns the bridge fee that would be charged for `amount`.
    pub fn quote_fee(env: Env, amount: i128) -> i128 {
        let config = Self::get_config(env.clone());
        if config.fee_bps <= 0 || amount <= 0 {
            return 0;
        }
        amount
            .checked_mul(config.fee_bps)
            .and_then(|v| v.checked_div(BPS_DENOM))
            .unwrap_or(0)
    }

    // ── Internals ────────────────────────────────────────────────────────

    fn attestation_config(env: &Env) -> AttestationConfig {
        env.storage()
            .instance()
            .get(&DataKey::AttestationConfig)
            .unwrap_or_else(|| panic_with_error!(env, XlmBridgeError::AttestationNotConfigured))
    }

    fn build_attestation_message(env: &Env, att: &BridgeAttestation) -> Bytes {
        let mut msg = Bytes::new(env);
        msg.extend_from_slice(ATTESTATION_DOMAIN);
        msg.extend_from_array(&att.source_chain_id.to_be_bytes());
        msg.append(&att.destination_contract.clone().to_xdr(env));
        msg.extend_from_array(&att.nonce.to_be_bytes());
        msg.extend_from_array(&att.payload_hash.to_array());
        msg.extend_from_array(&att.source_block.to_be_bytes());
        msg.extend_from_array(&att.finalized_block.to_be_bytes());
        msg.extend_from_array(&att.expires_at.to_be_bytes());
        msg
    }

    fn attestation_digest_internal(env: &Env, att: &BridgeAttestation) -> BytesN<32> {
        let msg = Self::build_attestation_message(env, att);
        env.crypto().sha256(&msg).into()
    }

    fn lock_payload_hash_internal(env: &Env, lock_id: u64, lock: &BridgeLock) -> BytesN<32> {
        let mut msg = Bytes::new(env);
        msg.extend_from_slice(b"XLM_LOCK_PURCHASE");
        msg.extend_from_array(&lock_id.to_be_bytes());
        msg.append(&lock.sender.clone().to_xdr(env));
        msg.append(&lock.recipient.clone().to_xdr(env));
        msg.append(&lock.farmer.clone().to_xdr(env));
        msg.extend_from_array(&lock.amount.to_be_bytes());
        msg.extend_from_array(&lock.tree_count.to_be_bytes());
        msg.extend_from_array(&lock.area_hectares.to_be_bytes());
        msg.append(&lock.source_chain.clone().to_xdr(env));
        msg.append(&lock.source_sender.clone().to_xdr(env));
        env.crypto().sha256(&msg).into()
    }

    fn verify_attestation(env: &Env, att: &BridgeAttestation, signature: &BytesN<64>) {
        let cfg = Self::attestation_config(env);
        if att.destination_contract != env.current_contract_address() {
            panic_with_error!(env, XlmBridgeError::AttestationDestinationMismatch);
        }
        if att.source_chain_id != cfg.source_chain_id {
            panic_with_error!(env, XlmBridgeError::AttestationChainMismatch);
        }
        if att.finalized_block < att.source_block
            || att.finalized_block - att.source_block < cfg.min_confirmations
        {
            panic_with_error!(env, XlmBridgeError::AttestationNotFinalized);
        }
        let now = env.ledger().timestamp();
        if now >= att.expires_at {
            panic_with_error!(env, XlmBridgeError::AttestationExpired);
        }
        if att.expires_at - now > MAX_ATTESTATION_VALIDITY_SECS {
            panic_with_error!(env, XlmBridgeError::AttestationValidityTooLong);
        }

        let digest = Self::attestation_digest_internal(env, att);
        env.crypto()
            .ed25519_verify(&cfg.attestor_pubkey, &digest.into(), signature);
    }

    fn assert_nonce_unused(env: &Env, att: &BridgeAttestation) {
        let key = DataKey::ConsumedNonce(att.source_chain_id, att.nonce);
        if env.storage().persistent().has(&key) {
            panic_with_error!(env, XlmBridgeError::NonceAlreadyUsed);
        }
    }

    fn consume_nonce(env: &Env, att: &BridgeAttestation) {
        let key = DataKey::ConsumedNonce(att.source_chain_id, att.nonce);
        env.storage()
            .persistent()
            .set(&key, &env.ledger().timestamp());
        env.storage()
            .persistent()
            .extend_ttl(&key, NONCE_TTL_THRESHOLD, NONCE_TTL_EXTEND_TO);
    }

    fn extract_ed25519_pubkey(env: &Env, addr: &Address) -> BytesN<32> {
        let xdr = addr.clone().to_xdr(env);
        // ScVal::Address -> ScAddress::Account -> PublicKey::Ed25519 encodes
        // three 4-byte discriminants followed by the 32-byte raw public key.
        // Reject contract and other non-account addresses instead of slicing
        // arbitrary payload bytes into a silently corrupted key.
        const ACCOUNT_ADDRESS_TAG: [u8; 12] = [0, 0, 0, 18, 0, 0, 0, 0, 0, 0, 0, 0];
        if xdr.len() != 44 {
            panic_with_error!(env, XlmBridgeError::InvalidAttestor);
        }
        for (index, expected) in ACCOUNT_ADDRESS_TAG.iter().enumerate() {
            if xdr.get(index as u32) != Some(*expected) {
                panic_with_error!(env, XlmBridgeError::InvalidAttestor);
            }
        }
        let mut raw = [0u8; 32];
        for (i, byte) in raw.iter_mut().enumerate() {
            *byte = xdr.get(12 + i as u32).unwrap_or(0);
        }
        BytesN::from_array(env, &raw)
    }

    fn assert_not_paused(env: &Env) {
        let config = Self::get_config(env.clone());
        if config.paused {
            panic_with_error!(env, XlmBridgeError::Paused);
        }
    }
}

// ── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{
        testutils::{storage::Persistent as _, Address as _, Ledger as _},
        token, Env,
    };

    /// Minimal mock of the tree-escrow contract. It mimics the real
    /// `sponsor_as_gift` semantics: it pulls `amount` XLM from the caller
    /// (the bridge, acting as donor) into itself.
    #[contract]
    struct MockTreeEscrow;

    const SYM_LAST: Symbol = symbol_short!("last_gift");

    #[contractimpl]
    impl MockTreeEscrow {
        pub fn sponsor_as_gift(
            env: Env,
            donor: Address,
            recipient_wallet: Address,
            farmer: Address,
            token: Address,
            amount: i128,
            tree_count: i128,
            area_hectares: i128,
        ) {
            token::Client::new(&env, &token).transfer(
                &donor,
                &env.current_contract_address(),
                &amount,
            );
            // Stamp so the test can assert the call happened with the right args.
            env.storage().instance().set(
                &SYM_LAST,
                &(
                    donor,
                    recipient_wallet,
                    farmer,
                    amount,
                    tree_count,
                    area_hectares,
                ),
            );
        }

        /// Test-only getter: the last gift recorded by `sponsor_as_gift`.
        pub fn last_gift(env: Env) -> (Address, Address, Address, i128, i128, i128) {
            env.storage().instance().get(&SYM_LAST).unwrap()
        }
    }

    fn setup() -> (
        Env,
        Address, // admin
        Address, // xlm token id
        Address, // tree escrow (mock) id
        Address, // fee wallet
        XlmBridgeClient<'static>,
    ) {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register_contract(None, XlmBridge);
        let client = XlmBridgeClient::new(&env, &contract_id);

        let admin = Address::generate(&env);
        let fee_wallet = Address::generate(&env);

        let xlm = env.register_stellar_asset_contract(admin.clone());
        let escrow_id = env.register_contract(None, MockTreeEscrow);

        client.initialize(&admin, &xlm, &escrow_id, &fee_wallet, &50);

        (env, admin, xlm, escrow_id, fee_wallet, client)
    }

    fn lock(
        client: &XlmBridgeClient,
        sender: &Address,
        recipient: &Address,
        farmer: &Address,
        amount: i128,
    ) -> u64 {
        client.lock_for_purchase(
            sender,
            recipient,
            farmer,
            &amount,
            &10,
            &2,
            &String::from_str(&client.env, "ethereum"),
            &String::from_str(&client.env, "0xdeadbeef"),
        )
    }

    // ── initialize ───────────────────────────────────────────────────────

    #[test]
    fn initialize_sets_config() {
        let (_, admin, xlm, escrow_id, fee_wallet, client) = setup();
        let config = client.get_config();
        assert_eq!(config.admin, admin);
        assert_eq!(config.xlm, xlm);
        assert_eq!(config.tree_escrow, escrow_id);
        assert_eq!(config.fee_wallet, fee_wallet);
        assert_eq!(config.fee_bps, 50);
        assert_eq!(config.paused, false);
        assert_eq!(config.lock_count, 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #1)")]
    fn initialize_twice_fails() {
        let (_, admin, xlm, escrow_id, fee_wallet, client) = setup();
        client.initialize(&admin, &xlm, &escrow_id, &fee_wallet, &50);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538955)")]
    fn initialize_fee_above_ceiling_fails() {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register_contract(None, XlmBridge);
        let client = XlmBridgeClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        let xlm = env.register_stellar_asset_contract(admin.clone());
        client.initialize(
            &admin,
            &xlm,
            &Address::generate(&env),
            &Address::generate(&env),
            &501,
        );
    }

    // ── lock_for_purchase ────────────────────────────────────────────────

    #[test]
    fn lock_moves_funds_and_records() {
        let (env, _admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        let recipient = Address::generate(&env);
        let farmer = Address::generate(&env);

        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &1_000_000);

        let lock_id = lock(&client, &sender, &recipient, &farmer, 500_000);
        assert_eq!(lock_id, 1);

        let l = client.get_lock(&lock_id).unwrap();
        assert_eq!(l.sender, sender);
        assert_eq!(l.recipient, recipient);
        assert_eq!(l.farmer, farmer);
        assert_eq!(l.amount, 500_000);
        assert_eq!(l.tree_count, 10);
        assert_eq!(l.status, LockStatus::Locked);
        assert_eq!(l.source_chain, String::from_str(&env, "ethereum"));

        // Funds left the sender and are held by the bridge.
        assert_eq!(token::Client::new(&env, &xlm).balance(&sender), 500_000);
        assert_eq!(
            token::Client::new(&env, &xlm).balance(&client.address),
            500_000
        );

        // Second lock gets the next id.
        let id2 = lock(&client, &sender, &recipient, &farmer, 100_000);
        assert_eq!(id2, 2);
        assert_eq!(client.get_locks_for_sender(&sender).len(), 2);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #9)")]
    fn lock_zero_amount_fails() {
        let (env, _admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &1_000);
        client.lock_for_purchase(
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            &0,
            &1,
            &1,
            &String::from_str(&env, "ethereum"),
            &String::from_str(&env, "0x1"),
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538954)")]
    fn lock_overlong_chain_id_fails() {
        let (env, _admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &1_000);
        client.lock_for_purchase(
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            &1_000,
            &1,
            &1,
            &String::from_str(&env, "0123456789012345678901234567890123456"),
            &String::from_str(&env, "0x1"),
        );
    }

    // ── execute_purchase ─────────────────────────────────────────────────

    #[test]
    fn execute_purchase_forwards_to_escrow_and_charges_fee() {
        let (env, admin, xlm, escrow_id, fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        let recipient = Address::generate(&env);
        let farmer = Address::generate(&env);

        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &1_010_000);
        let lock_id = lock(&client, &sender, &recipient, &farmer, 1_010_000);

        // Fee at 50 bps on 1_010_000 = 5_050; purchase amount = 1_004_950.
        let trees = client.execute_purchase(&admin, &lock_id);
        assert_eq!(trees, 10);

        let l = client.get_lock(&lock_id).unwrap();
        assert_eq!(l.status, LockStatus::Executed);
        assert_eq!(l.fee_paid, 5_050);
        assert_eq!(l.trees_bought, 10);

        // Money moved: fee wallet got the fee, mock escrow got the rest.
        assert_eq!(token::Client::new(&env, &xlm).balance(&fee_wallet), 5_050);
        assert_eq!(
            token::Client::new(&env, &xlm).balance(&escrow_id),
            1_004_950
        );
        assert_eq!(token::Client::new(&env, &xlm).balance(&client.address), 0);

        // The mock recorded the gift with donor = bridge and our recipient.
        let mock = MockTreeEscrowClient::new(&env, &escrow_id);
        let last = mock.last_gift();
        assert_eq!(last.0, client.address);
        assert_eq!(last.1, recipient);
        assert_eq!(last.2, farmer);
        assert_eq!(last.3, 1_004_950);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3)")]
    fn execute_purchase_non_admin_fails() {
        let (env, _admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        client.execute_purchase(&Address::generate(&env), &lock_id);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538951)")]
    fn execute_purchase_twice_fails() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        client.execute_purchase(&admin, &lock_id);
        client.execute_purchase(&admin, &lock_id);
    }

    // ── cancel_lock ──────────────────────────────────────────────────────

    #[test]
    fn cancel_lock_refunds_sender() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );

        client.cancel_lock(&admin, &lock_id);

        let l = client.get_lock(&lock_id).unwrap();
        assert_eq!(l.status, LockStatus::Cancelled);
        assert_eq!(token::Client::new(&env, &xlm).balance(&sender), 10_000);
        assert_eq!(token::Client::new(&env, &xlm).balance(&client.address), 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538950)")]
    fn cancel_unknown_lock_fails() {
        let (_, admin, _xlm, _escrow_id, _fee_wallet, client) = setup();
        client.cancel_lock(&admin, &999);
    }

    // ── pause ────────────────────────────────────────────────────────────

    #[test]
    #[should_panic(expected = "Error(Contract, #3538958)")]
    fn paused_locks_are_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        client.set_paused(&admin, &true);
        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
    }

    // ── quote_fee ────────────────────────────────────────────────────────

    #[test]
    fn quote_fee_matches_execution() {
        let (_, _admin, _xlm, _escrow_id, _fee_wallet, client) = setup();
        assert_eq!(client.quote_fee(&1_010_000), 5_050);
        assert_eq!(client.quote_fee(&0), 0);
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

    // ── cross-chain attestation replay protection (#1980) ────────────────────

    const SOURCE_CHAIN_ID: u64 = 1;
    const MIN_CONFIRMATIONS: u64 = 12;

    fn keyed_address(env: &Env, sk: &SigningKey) -> Address {
        let strkey = stellar_strkey::ed25519::PublicKey(sk.verifying_key().to_bytes()).to_string();
        Address::from_string(&String::from_str(env, &strkey))
    }

    fn configure_attestor(env: &Env, admin: &Address, client: &XlmBridgeClient, sk: &SigningKey) {
        let attestor = keyed_address(env, sk);
        client.configure_attestation(admin, &attestor, &SOURCE_CHAIN_ID, &MIN_CONFIRMATIONS);
    }

    fn sign_attestation(
        env: &Env,
        client: &XlmBridgeClient,
        sk: &SigningKey,
        att: &BridgeAttestation,
    ) -> BytesN<64> {
        let digest = client.attestation_digest(att);
        BytesN::from_array(env, &sk.sign(&digest.to_array()).to_bytes())
    }

    fn signed_attestation(
        env: &Env,
        client: &XlmBridgeClient,
        sk: &SigningKey,
        lock_id: u64,
        nonce: u64,
    ) -> (BridgeAttestation, BytesN<64>) {
        let att = BridgeAttestation {
            source_chain_id: SOURCE_CHAIN_ID,
            destination_contract: client.address.clone(),
            nonce,
            payload_hash: client.lock_payload_hash(&lock_id),
            source_block: 2_000,
            finalized_block: 2_000 + MIN_CONFIRMATIONS,
            expires_at: env.ledger().timestamp() + 3_600,
        };
        let sig = sign_attestation(env, client, sk, &att);
        (att, sig)
    }

    #[test]
    fn execute_with_valid_attestation_succeeds_and_consumes_nonce() {
        let (env, admin, xlm, escrow_id, fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let recipient = Address::generate(&env);
        let farmer = Address::generate(&env);
        let lock_id = lock(&client, &sender, &recipient, &farmer, 10_000);
        let (att, sig) = signed_attestation(&env, &client, &sk, lock_id, 42);
        let submitter = Address::generate(&env);

        let trees = client.execute_with_attestation(&submitter, &lock_id, &att, &sig);

        assert_eq!(trees, 10);
        let stored = client.get_lock(&lock_id).unwrap();
        assert_eq!(stored.status, LockStatus::Executed);
        assert_eq!(stored.fee_paid, 50);
        assert_eq!(stored.trees_bought, 10);
        assert_eq!(token::Client::new(&env, &xlm).balance(&fee_wallet), 50);
        assert_eq!(token::Client::new(&env, &xlm).balance(&escrow_id), 9_950);
        assert_eq!(token::Client::new(&env, &xlm).balance(&client.address), 0);
        assert!(client.is_nonce_consumed(&SOURCE_CHAIN_ID, &42));
        let nonce_ttl = env.as_contract(&client.address, || {
            env.storage()
                .persistent()
                .get_ttl(&DataKey::ConsumedNonce(SOURCE_CHAIN_ID, 42))
        });
        assert!(nonce_ttl >= NONCE_TTL_THRESHOLD);
        assert!(nonce_ttl <= NONCE_TTL_EXTEND_TO);
    }

    #[test]
    fn execute_with_invalid_attestation_signature_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (att, sig) = signed_attestation(&env, &client, &sk, lock_id, 7);
        let mut raw = sig.to_array();
        raw[0] ^= 0x01;
        let bad_sig = BytesN::from_array(&env, &raw);
        let submitter = Address::generate(&env);

        let result = client.try_execute_with_attestation(&submitter, &lock_id, &att, &bad_sig);

        assert!(result.is_err());
        assert!(!client.is_nonce_consumed(&SOURCE_CHAIN_ID, &7));
        assert_eq!(
            client.get_lock(&lock_id).unwrap().status,
            LockStatus::Locked
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538964)")]
    fn execute_with_replayed_nonce_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &20_000);
        let lock_a = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let lock_b = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let submitter = Address::generate(&env);

        let (att_a, sig_a) = signed_attestation(&env, &client, &sk, lock_a, 77);
        client.execute_with_attestation(&submitter, &lock_a, &att_a, &sig_a);

        let (att_b, sig_b) = signed_attestation(&env, &client, &sk, lock_b, 77);
        client.execute_with_attestation(&submitter, &lock_b, &att_b, &sig_b);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538962)")]
    fn execute_with_wrong_source_chain_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 1);
        att.source_chain_id = 137;
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538963)")]
    fn execute_for_wrong_destination_contract_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 2);
        att.destination_contract = Address::generate(&env);
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538960)")]
    fn execute_without_enough_finality_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 3);
        att.finalized_block = att.source_block + MIN_CONFIRMATIONS - 1;
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538961)")]
    fn execute_with_expired_attestation_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);
        env.ledger().set_timestamp(10_000);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 4);
        att.expires_at = 9_999;
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538965)")]
    fn execute_with_mismatched_payload_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 5);
        att.payload_hash = BytesN::from_array(&env, &[0xBB; 32]);
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538959)")]
    fn execute_without_attestation_config_is_rejected() {
        let (env, _admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (att, sig) = signed_attestation(&env, &client, &sk, lock_id, 6);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538966)")]
    fn execute_with_overlong_attestation_validity_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 8);
        att.expires_at = env.ledger().timestamp() + MAX_ATTESTATION_VALIDITY_SECS + 1;
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }

    #[test]
    fn execute_with_overlong_attestation_leaves_lock_and_nonce_untouched() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 9);
        att.expires_at = env.ledger().timestamp() + MAX_ATTESTATION_VALIDITY_SECS + 86_400;
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);

        let result = client.try_execute_with_attestation(&submitter, &lock_id, &att, &sig);
        assert!(result.is_err());
        assert!(!client.is_nonce_consumed(&SOURCE_CHAIN_ID, &9));
        assert_eq!(
            client.get_lock(&lock_id).unwrap().status,
            LockStatus::Locked
        );
    }

    #[test]
    fn execute_at_max_attestation_validity_boundary_succeeds() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 10);
        att.expires_at = env.ledger().timestamp() + MAX_ATTESTATION_VALIDITY_SECS;
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
        assert!(client.is_nonce_consumed(&SOURCE_CHAIN_ID, &10));
        assert_eq!(
            client.get_lock(&lock_id).unwrap().status,
            LockStatus::Executed
        );
    }

    #[test]
    fn configure_attestation_rejects_zero_confirmations() {
        let (env, admin, _xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[9u8; 32]);
        let attestor = keyed_address(&env, &sk);

        let result = client.try_configure_attestation(&admin, &attestor, &SOURCE_CHAIN_ID, &0);
        let error: soroban_sdk::Error = result
            .expect_err("zero confirmations must not disable finality checks")
            .unwrap();
        assert_eq!(error, XlmBridgeError::InvalidConfirmations.into());
        assert!(client.get_attestation_config().is_none());
    }

    #[test]
    fn configure_attestation_rejects_non_account_attestor() {
        let (_env, admin, _xlm, _escrow_id, _fee_wallet, client) = setup();

        let result = client.try_configure_attestation(
            &admin,
            &client.address,
            &SOURCE_CHAIN_ID,
            &MIN_CONFIRMATIONS,
        );
        let error: soroban_sdk::Error = result
            .expect_err("contract addresses cannot be used as Ed25519 attestors")
            .unwrap();
        assert_eq!(error, XlmBridgeError::InvalidAttestor.into());
        assert!(client.get_attestation_config().is_none());
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3538961)")]
    fn execute_at_exact_expiry_is_rejected() {
        let (env, admin, xlm, _escrow_id, _fee_wallet, client) = setup();
        let sk = SigningKey::from_bytes(&[11u8; 32]);
        configure_attestor(&env, &admin, &client, &sk);

        let sender = Address::generate(&env);
        token::StellarAssetClient::new(&env, &xlm).mint(&sender, &10_000);
        let lock_id = lock(
            &client,
            &sender,
            &Address::generate(&env),
            &Address::generate(&env),
            10_000,
        );
        let (mut att, _) = signed_attestation(&env, &client, &sk, lock_id, 11);
        att.expires_at = env.ledger().timestamp();
        let sig = sign_attestation(&env, &client, &sk, &att);
        let submitter = Address::generate(&env);
        client.execute_with_attestation(&submitter, &lock_id, &att, &sig);
    }
}
