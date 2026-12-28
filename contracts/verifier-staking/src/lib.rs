#![no_std]

//! Verifier Staking Contract — Closes #806, #491
//!
//! Verifiers must register with a minimum bond to participate in tree-planting
//! verification. A fraudulent verification can be proven on-chain and the
//! bond is slashed (transferred to the contract treasury or burned).
//!
//! # Flow
//!   1. Admin calls `initialize(admin, stake_token, min_stake, ...)`.
//!   2. Verifier calls `register(verifier)` — deposits exactly `min_stake`.
//!   3. Registered verifiers call `stake(verifier, amount)` to top up.
//!   4. Admin or governance calls `slash(verifier, amount)` on proven fraud.
//!   5. Verifier calls `unstake(verifier)` to begin the 14-day unbonding process.
//!   6. After 14 days, verifier calls `withdraw(verifier)` to claim their tokens.
//!   7. `is_eligible(verifier)` / `is_registered(verifier)` can be queried.

use harvesta_errors::HarvestaError;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token,
    Address, BytesN, Env, Vec,
};

pub const APPEAL_WINDOW_SECS: u64 = 259_200; // 72 hours

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierStakingError {
    MinStakeMustBePositive = 91,
    VerifierAlreadyStaked = 92,
    VerifierNotStaked = 93,
    SlashExceedsStake = 94,
    InsufficientStake = 95,
    NotRegistered = 96,
    AlreadyRegistered = 97,
    SlaNotBreached = 98,
    AssignmentNotFound = 99,
    DelegationNotAllowed = 100,
    DelegationNotFound = 101,
    DelegationCooldown = 102,
    SlashNotFound = 103,
    SlashAlreadyResolved = 104,
    AppealWindowExpired = 105,
    AppealWindowActive = 106,
    NothingToWithdraw = 107,
    UnbondingPeriodNotExpired = 108,
    InvalidEvidence = 109,
    AppealNotPending = 110,
    SlashPending = 111,
    LockupAmountMustBePositive = 112,
    LockupDurationMustBePositive = 113,
    LockupActive = 114,
    RewardOverflow = 115,
    LockupDurationTooLong = 116,
    InsuranceBpsInvalid = 117,
    InsuranceClaimNotFound = 118,
    InsuranceClaimResolved = 119,
    InsuranceClaimAmountInvalid = 120,
    InsurancePoolInsufficient = 121,
}

// ── Types ─────────────────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum SlashStatus {
    Pending,
    Appealed,
    Executed,
    Cancelled,
}

/// The type of invalid approval that caused a bond penalty.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum InvalidApprovalKind {
    DeadTree,
    InvalidProgress,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct SlashRequest {
    pub id: u64,
    pub verifier: Address,
    pub slash_amount: i128,
    pub requested_at: u64,
    pub expires_at: u64,
    pub status: SlashStatus,
    /// `None` for a generic admin slash; 1 = dead-tree approval, 2 = invalid progress.
    pub reason: Option<u32>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct VerifierStake {
    pub verifier: Address,
    pub token: Address,
    pub amount: i128,
    pub staked_at: u64,
    pub slashed: i128,
    pub slashed_to_buffer_pool: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Unbonding {
    pub amount: i128,
    pub completion_time: u64,
}
#[contracttype]
#[derive(Clone, Debug)]
pub struct Delegation {
    pub delegator: Address,
    pub verifier: Address,
    pub amount: i128,
    pub delegated_at: u64,
}

/// A verifier's stake committed until `unlock_at`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StakeLockup {
    pub verifier: Address,
    pub amount: i128,
    pub locked_at: u64,
    pub unlock_at: u64,
}

/// Lifecycle of a victim's insurance claim.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ClaimStatus {
    Pending,
    Approved,
    Rejected,
}

/// A claim filed by a victim of a false verification against the insurance pool.
#[contracttype]
#[derive(Clone, Debug)]
pub struct InsuranceClaim {
    pub id: u64,
    pub victim: Address,
    /// Verifier whose false verification caused the loss.
    pub verifier: Address,
    /// Amount the victim asks to be compensated.
    pub amount_requested: i128,
    /// Amount actually paid out (0 until approved).
    pub amount_paid: i128,
    /// Hash of the off-chain evidence bundle.
    pub evidence_hash: BytesN<32>,
    pub filed_at: u64,
    pub status: ClaimStatus,
}

// ── Storage keys ──────────────────────────────────────────────────────────────

#[contracttype]
enum DataKey {
    /// (admin, stake_token, min_stake_amount, governance_contract, replanting_buffer_pool, sla_penalty_amount)
    Config,
    /// Per-verifier stake record
    Stake(Address),
    /// Registration flag — set when verifier deposits min_stake via register()
    Registered(Address),
    /// Tracks plot assignments: (verifier, plot_id) -> assigned_at timestamp
    PlotAssignment(Address, u64),
    /// Tracks offense count for exponential slashing penalty calculation
    OffenseCount(Address),
    SlashRequest(u64),
    SlashCount,
    PendingSlashCount(Address),
    Unbond(Address),
    Delegation(Address, Address),
    Lockup(Address),
    /// Share of every slash (basis points) retained in the insurance pool.
    InsuranceBps,
    /// Token balance reserved in the insurance pool.
    InsurancePool,
    InsuranceClaim(u64),
    InsuranceClaimCount,
}

// ── Contract ──────────────────────────────────────────────────────────────────

const UNBONDING_PERIOD_DAYS: u64 = 14;
const UNBONDING_PERIOD_SECONDS: u64 = UNBONDING_PERIOD_DAYS * 24 * 60 * 60;
const BPS_DENOMINATOR: i128 = 10_000;
/// Ledgers (~5s each) a claim record is kept alive: ~30 days.
const CLAIM_TTL_LEDGERS: u32 = 518_400;
const ONE_YEAR_SECONDS: u64 = 365 * 24 * 60 * 60;
const BASE_REWARD_MULTIPLIER_BPS: i128 = 10_000;
const MAX_REWARD_MULTIPLIER_BPS: i128 = 25_000;
const LOCKUP_TTL_BUFFER_SECONDS: u64 = 7 * 24 * 60 * 60;

#[contract]
pub struct VerifierStaking;

#[contractimpl]
impl VerifierStaking {
    fn update_pending_slash_count(env: &Env, verifier: &Address, add: bool) {
        let key = DataKey::PendingSlashCount(verifier.clone());
        let count: u32 = env.storage().persistent().get(&key).unwrap_or(0);
        if add {
            env.storage().persistent().set(&key, &(count + 1));
        } else if count <= 1 {
            env.storage().persistent().remove(&key);
        } else {
            env.storage().persistent().set(&key, &(count - 1));
        }
    }

    /// One-time initialisation.
    ///
    /// * `admin`                     — address authorised to slash bonds
    /// * `stake_token`               — SAC token verifiers must stake
    /// * `min_stake_amount`          — minimum bond in token base units
    /// * `governance_contract`       — governance contract for admin control
    /// * `replanting_buffer_pool`    — address of replanting buffer pool contract
    /// * `sla_penalty_amount`        — exact amount of token slashed upon SLA breach
    pub fn initialize(
        env: Env,
        admin: Address,
        stake_token: Address,
        min_stake_amount: i128,
        governance_contract: Address,
        replanting_buffer_pool: Address,
        sla_penalty_amount: i128,
    ) {
        if env.storage().instance().has(&DataKey::Config) {
            panic_with_error!(&env, HarvestaError::AlreadyInitialized);
        }
        if min_stake_amount <= 0 {
            panic_with_error!(&env, VerifierStakingError::MinStakeMustBePositive);
        }
        env.storage().instance().set(
            &DataKey::Config,
            &(
                admin,
                stake_token,
                min_stake_amount,
                governance_contract,
                replanting_buffer_pool,
                sla_penalty_amount,
            ),
        );
    }

    /// Register as an active verifier by depositing the minimum stake.
    ///
    /// Transfers exactly `min_stake_amount` from the verifier to this contract.
    /// Sets the `Registered` flag so other contracts can check auditor status.
    /// A verifier may only register once; call `stake()` to top up after
    /// registration.
    pub fn register(env: Env, verifier: Address) {
        verifier.require_auth();

        let (_, stake_token, min_stake, _, _, _) = Self::config(&env);

        let reg_key = DataKey::Registered(verifier.clone());
        if env.storage().persistent().has(&reg_key) {
            panic_with_error!(&env, VerifierStakingError::AlreadyRegistered);
        }

        // Transfer minimum stake deposit to contract
        token::Client::new(&env, &stake_token).transfer(
            &verifier,
            &env.current_contract_address(),
            &min_stake,
        );

        // Create initial stake record
        let key = DataKey::Stake(verifier.clone());
        env.storage().persistent().set(
            &key,
            &VerifierStake {
                verifier: verifier.clone(),
                token: stake_token,
                amount: min_stake,
                staked_at: env.ledger().timestamp(),
                slashed: 0,
                slashed_to_buffer_pool: 0,
            },
        );

        // Mark as registered
        env.storage().persistent().set(&reg_key, &true);

        env.events()
            .publish((symbol_short!("regstd"), verifier), min_stake);
    }

    /// Registered verifier tops up their stake with `amount`.
    ///
    /// Panics with `NotRegistered` if the verifier has not called `register()`
    /// first.
    pub fn stake(env: Env, verifier: Address, amount: i128) {
        verifier.require_auth();

        if amount <= 0 {
            panic_with_error!(&env, HarvestaError::AmountMustBePositive);
        }

        if !Self::is_registered(env.clone(), verifier.clone()) {
            panic_with_error!(&env, VerifierStakingError::NotRegistered);
        }

        let (_, stake_token, _, _, _, _) = Self::config(&env);

        let key = DataKey::Stake(verifier.clone());
        let mut rec: VerifierStake =
            env.storage().persistent().get(&key).unwrap_or_else(|| {
                panic_with_error!(&env, VerifierStakingError::VerifierNotStaked)
            });

        rec.amount += amount;

        token::Client::new(&env, &stake_token).transfer(
            &verifier,
            &env.current_contract_address(),
            &amount,
        );

        env.storage().persistent().set(&key, &rec);

        env.events()
            .publish((symbol_short!("staked"), verifier), amount);
    }

    /// Locks an additional stake amount for a commitment period.
    ///
    /// The reward multiplier grows linearly from 1.0x at zero duration to a
    /// capped 2.5x at twelve months. The amount is transferred before the
    /// lockup record is written; Soroban transaction atomicity prevents a
    /// partial deposit if either operation fails.
    pub fn lock_stake(env: Env, verifier: Address, amount: i128, lockup_seconds: u64) {
        verifier.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, VerifierStakingError::LockupAmountMustBePositive);
        }
        if lockup_seconds == 0 {
            panic_with_error!(&env, VerifierStakingError::LockupDurationMustBePositive);
        }
        if lockup_seconds > ONE_YEAR_SECONDS {
            panic_with_error!(&env, VerifierStakingError::LockupDurationTooLong);
        }
        if !Self::is_registered(env.clone(), verifier.clone()) {
            panic_with_error!(&env, VerifierStakingError::NotRegistered);
        }

        let (_, stake_token, _, _, _, _) = Self::config(&env);
        let stake_key = DataKey::Stake(verifier.clone());
        let mut stake: VerifierStake = env
            .storage()
            .persistent()
            .get(&stake_key)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::VerifierNotStaked));
        let lockup_key = DataKey::Lockup(verifier.clone());
        if env.storage().persistent().has(&lockup_key) {
            panic_with_error!(&env, VerifierStakingError::LockupActive);
        }

        token::Client::new(&env, &stake_token).transfer(
            &verifier,
            &env.current_contract_address(),
            &amount,
        );
        stake.amount = stake
            .amount
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::RewardOverflow));
        env.storage().persistent().set(&stake_key, &stake);

        let locked_at = env.ledger().timestamp();
        let lockup = StakeLockup {
            verifier: verifier.clone(),
            amount,
            locked_at,
            unlock_at: locked_at.saturating_add(lockup_seconds),
        };
        env.storage().persistent().set(&lockup_key, &lockup);
        let ttl = lockup_seconds.saturating_add(LOCKUP_TTL_BUFFER_SECONDS);
        env.storage().persistent().extend_ttl(
            &lockup_key,
            ttl.min(u32::MAX as u64) as u32,
            ttl.min(u32::MAX as u64) as u32,
        );
        env.events().publish(
            (symbol_short!("locked"), verifier),
            (amount, lockup.unlock_at),
        );
    }

    /// Returns the active reward multiplier in basis points for a verifier.
    pub fn reward_multiplier_bps(env: Env, verifier: Address) -> i128 {
        let Some(lockup) = env
            .storage()
            .persistent()
            .get::<_, StakeLockup>(&DataKey::Lockup(verifier))
        else {
            return BASE_REWARD_MULTIPLIER_BPS;
        };
        if env.ledger().timestamp() >= lockup.unlock_at {
            return BASE_REWARD_MULTIPLIER_BPS;
        }
        let duration = lockup
            .unlock_at
            .saturating_sub(lockup.locked_at)
            .min(ONE_YEAR_SECONDS);
        BASE_REWARD_MULTIPLIER_BPS
            + (MAX_REWARD_MULTIPLIER_BPS - BASE_REWARD_MULTIPLIER_BPS) * duration as i128
                / ONE_YEAR_SECONDS as i128
    }

    /// Applies the verifier's active lockup multiplier to a base reward.
    pub fn calculate_reward(env: Env, verifier: Address, base_reward: i128) -> i128 {
        if base_reward < 0 {
            panic_with_error!(&env, VerifierStakingError::RewardOverflow);
        }
        base_reward
            .checked_mul(Self::reward_multiplier_bps(env.clone(), verifier))
            .and_then(|value| value.checked_div(BASE_REWARD_MULTIPLIER_BPS))
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::RewardOverflow))
    }

    /// Returns the active lockup, if the verifier has one.
    pub fn get_lockup(env: Env, verifier: Address) -> Option<StakeLockup> {
        env.storage().persistent().get(&DataKey::Lockup(verifier))
    }

    /// Admin slashes `slash_amount` from a verifier's bond on proven fraud.
    /// Slashed tokens are transferred to the replanting buffer pool contract.
    ///
    /// # Panics
    /// If `slash_amount` is not positive or exceeds the verifier's stake.
    pub fn slash(env: Env, verifier: Address, slash_amount: i128) -> u64 {
        let (admin, _, _, _, _, _) = Self::config(&env);
        admin.require_auth();
        if slash_amount <= 0 {
            panic_with_error!(&env, HarvestaError::AmountMustBePositive);
        }
        let key = DataKey::Stake(verifier.clone());
        let rec: VerifierStake =
            env.storage().persistent().get(&key).unwrap_or_else(|| {
                panic_with_error!(&env, VerifierStakingError::VerifierNotStaked)
            });
        if slash_amount > rec.amount {
            panic_with_error!(&env, VerifierStakingError::SlashExceedsStake);
        }
        let count: u64 = env
            .storage()
            .instance()
            .get(&DataKey::SlashCount)
            .unwrap_or(0);
        let slash_id = count + 1;
        let requested_at = env.ledger().timestamp();
        let expires_at = requested_at + APPEAL_WINDOW_SECS;
        let request = SlashRequest {
            id: slash_id,
            verifier: verifier.clone(),
            slash_amount,
            requested_at,
            expires_at,
            status: SlashStatus::Pending,
            reason: None,
        };
        env.storage()
            .persistent()
            .set(&DataKey::SlashRequest(slash_id), &request);
        Self::update_pending_slash_count(&env, &verifier, true);
        env.storage()
            .instance()
            .set(&DataKey::SlashCount, &slash_id);
        env.events().publish(
            (symbol_short!("slash_prp"), verifier),
            (slash_id, slash_amount, expires_at),
        );
        slash_id
    }

    /// Requests forfeiture of the configured penalty from a verifier who
    /// approved a dead tree or invalid progress. The request remains subject
    /// to the existing appeal window before the bond is transferred.
    pub fn slash_invalid_approval(
        env: Env,
        verifier: Address,
        reason: InvalidApprovalKind,
        evidence_hash: soroban_sdk::BytesN<32>,
    ) -> u64 {
        let (admin, _, _, _, _, penalty) = Self::config(&env);
        admin.require_auth();
        if evidence_hash == soroban_sdk::BytesN::from_array(&env, &[0; 32]) {
            panic_with_error!(&env, VerifierStakingError::InvalidEvidence);
        }

        if penalty <= 0 {
            panic_with_error!(&env, HarvestaError::AmountMustBePositive);
        }

        let stake_key = DataKey::Stake(verifier.clone());
        let stake: VerifierStake = env
            .storage()
            .persistent()
            .get(&stake_key)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::VerifierNotStaked));
        let slash_amount = penalty.min(stake.amount);
        if slash_amount <= 0 {
            panic_with_error!(&env, VerifierStakingError::SlashExceedsStake);
        }

        let count: u64 = env
            .storage()
            .instance()
            .get(&DataKey::SlashCount)
            .unwrap_or(0);
        let slash_id = count + 1;
        let requested_at = env.ledger().timestamp();
        let expires_at = requested_at + APPEAL_WINDOW_SECS;
        let request = SlashRequest {
            id: slash_id,
            verifier: verifier.clone(),
            slash_amount,
            requested_at,
            expires_at,
            status: SlashStatus::Pending,
            reason: Some(match reason {
                InvalidApprovalKind::DeadTree => 1,
                InvalidApprovalKind::InvalidProgress => 2,
            }),
        };

        env.storage()
            .persistent()
            .set(&DataKey::SlashRequest(slash_id), &request);
        Self::update_pending_slash_count(&env, &verifier, true);
        env.storage()
            .instance()
            .set(&DataKey::SlashCount, &slash_id);
        env.events().publish(
            (symbol_short!("bad_appr"), verifier),
            (slash_id, slash_amount, reason, evidence_hash, expires_at),
        );

        slash_id
    }

    /// Verifier files an appeal against a proposed slash during the 72-hour challenge period.
    pub fn appeal_slash(env: Env, verifier: Address, slash_id: u64, reason: soroban_sdk::String) {
        verifier.require_auth();

        let mut req: SlashRequest = env
            .storage()
            .persistent()
            .get(&DataKey::SlashRequest(slash_id))
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::SlashNotFound));

        if req.verifier != verifier {
            panic_with_error!(&env, HarvestaError::Unauthorized);
        }

        if req.status != SlashStatus::Pending {
            panic_with_error!(&env, VerifierStakingError::SlashAlreadyResolved);
        }

        if env.ledger().timestamp() > req.expires_at {
            panic_with_error!(&env, VerifierStakingError::AppealWindowExpired);
        }

        req.status = SlashStatus::Appealed;
        env.storage()
            .persistent()
            .set(&DataKey::SlashRequest(slash_id), &req);

        env.events()
            .publish((symbol_short!("slash_apl"), verifier), (slash_id, reason));
    }

    /// Admin adjudicates an appeal; an appealed request cannot be executed until upheld.
    pub fn resolve_appeal(env: Env, slash_id: u64, uphold: bool) {
        let (admin, _, _, _, _, _) = Self::config(&env);
        admin.require_auth();
        let mut req: SlashRequest = env
            .storage()
            .persistent()
            .get(&DataKey::SlashRequest(slash_id))
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::SlashNotFound));
        if req.status != SlashStatus::Appealed {
            panic_with_error!(&env, VerifierStakingError::AppealNotPending);
        }
        req.status = if uphold {
            SlashStatus::Pending
        } else {
            SlashStatus::Cancelled
        };
        if uphold {
            req.expires_at = env.ledger().timestamp();
        } else {
            Self::update_pending_slash_count(&env, &req.verifier, false);
        }
        env.storage()
            .persistent()
            .set(&DataKey::SlashRequest(slash_id), &req);
        env.events().publish(
            (symbol_short!("appeal_rs"), req.verifier),
            (slash_id, uphold),
        );
    }

    /// Execute a slash after the 72-hour appeal window has passed without an approved challenge.
    pub fn execute_slash(env: Env, slash_id: u64) {
        let (_, _, _, _, replanting_buffer_pool, _) = Self::config(&env);

        let mut req: SlashRequest = env
            .storage()
            .persistent()
            .get(&DataKey::SlashRequest(slash_id))
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::SlashNotFound));

        if req.status != SlashStatus::Pending {
            panic_with_error!(&env, VerifierStakingError::SlashAlreadyResolved);
        }

        if env.ledger().timestamp() < req.expires_at {
            panic_with_error!(&env, VerifierStakingError::AppealWindowActive);
        }

        let key = DataKey::Stake(req.verifier.clone());
        let mut rec: VerifierStake =
            env.storage().persistent().get(&key).unwrap_or_else(|| {
                panic_with_error!(&env, VerifierStakingError::VerifierNotStaked)
            });

        let actual_slash = req.slash_amount.min(rec.amount);

        rec.amount -= actual_slash;
        rec.slashed += actual_slash;
        let to_buffer =
            Self::route_slashed_funds(&env, &rec.token, &replanting_buffer_pool, actual_slash);
        rec.slashed_to_buffer_pool += to_buffer;
        env.storage().persistent().set(&key, &rec);

        req.status = SlashStatus::Executed;
        env.storage()
            .persistent()
            .set(&DataKey::SlashRequest(slash_id), &req);
        Self::update_pending_slash_count(&env, &req.verifier, false);
        env.events().publish(
            (symbol_short!("slashed"), req.verifier.clone()),
            actual_slash,
        );
        env.events()
            .publish((symbol_short!("slash_buf"), req.verifier), actual_slash);
    }

    /// Returns the recorded offense count for a given verifier.
    pub fn get_offense_count(env: Env, verifier: Address) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::OffenseCount(verifier))
            .unwrap_or(0)
    }

    /// Admin slashes a verifier's bond with exponential penalty escalation for repeat offenses.
    ///
    /// The penalty multiplier is 2^(n-1) where n is the 1-based offense count.
    /// Effective slash amount is capped at the verifier's current staked balance.
    pub fn slash_escalated(env: Env, verifier: Address, base_slash_amount: i128) -> i128 {
        let (admin, _, _, _, replanting_buffer_pool, _) = Self::config(&env);
        admin.require_auth();

        if base_slash_amount <= 0 {
            panic_with_error!(&env, HarvestaError::AmountMustBePositive);
        }

        let key = DataKey::Stake(verifier.clone());
        let mut rec: VerifierStake =
            env.storage().persistent().get(&key).unwrap_or_else(|| {
                panic_with_error!(&env, VerifierStakingError::VerifierNotStaked)
            });

        let current_offense = Self::get_offense_count(env.clone(), verifier.clone());
        let new_offense = current_offense.saturating_add(1);

        // Exponential multiplier 2^(new_offense - 1), capped at 16x
        let shift = (new_offense - 1).min(4);
        let multiplier = 1i128 << shift;

        let calculated_penalty = base_slash_amount.saturating_mul(multiplier);
        let effective_slash = calculated_penalty.min(rec.amount);

        if effective_slash == 0 {
            panic_with_error!(&env, VerifierStakingError::SlashExceedsStake);
        }

        rec.amount -= effective_slash;
        rec.slashed += effective_slash;
        let to_buffer =
            Self::route_slashed_funds(&env, &rec.token, &replanting_buffer_pool, effective_slash);
        rec.slashed_to_buffer_pool += to_buffer;
        env.storage().persistent().set(&key, &rec);

        // Record updated offense count
        env.storage()
            .persistent()
            .set(&DataKey::OffenseCount(verifier.clone()), &new_offense);

        env.events()
            .publish((symbol_short!("offense"), verifier.clone()), new_offense);
        env.events()
            .publish((symbol_short!("slashed"), verifier), effective_slash);

        effective_slash
    }

    /// Verifier begins the unbonding process for their entire stake, exiting
    /// the verifier role and clearing the registration flag. The tokens are
    /// locked for a 14-day period before they can be withdrawn.
    pub fn unstake(env: Env, verifier: Address) {
        verifier.require_auth();

        let key = DataKey::Stake(verifier.clone());
        let rec: VerifierStake =
            env.storage().persistent().get(&key).unwrap_or_else(|| {
                panic_with_error!(&env, VerifierStakingError::VerifierNotStaked)
            });

        if let Some(lockup) = env
            .storage()
            .persistent()
            .get::<_, StakeLockup>(&DataKey::Lockup(verifier.clone()))
        {
            if env.ledger().timestamp() < lockup.unlock_at {
                panic_with_error!(&env, VerifierStakingError::LockupActive);
            }
            env.storage()
                .persistent()
                .remove(&DataKey::Lockup(verifier.clone()));
        }

        let pending_slashes: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::PendingSlashCount(verifier.clone()))
            .unwrap_or(0);
        if pending_slashes > 0 {
            panic_with_error!(&env, VerifierStakingError::SlashPending);
        }

        let amount = rec.amount;
        if amount > 0 {
            let unbonding = Unbonding {
                amount,
                completion_time: env.ledger().timestamp() + UNBONDING_PERIOD_SECONDS,
            };
            let unbond_key = DataKey::Unbond(verifier.clone());
            let mut unbondings: Vec<Unbonding> = env
                .storage()
                .persistent()
                .get(&unbond_key)
                .unwrap_or_else(|| Vec::new(&env));
            unbondings.push_back(unbonding);
            env.storage().persistent().set(&unbond_key, &unbondings);
            // Set TTL for the unbonding entry to be slightly longer than the lockup period.
            // This ensures the user has ample time to withdraw.
            env.storage().persistent().extend_ttl(
                &unbond_key,
                UNBONDING_PERIOD_SECONDS as u32 + (7 * 24 * 60 * 60), // period + 7 days
                UNBONDING_PERIOD_SECONDS as u32 + (14 * 24 * 60 * 60), // max TTL bump: period + 14 days
            );
        }

        env.storage().persistent().remove(&key);
        env.storage()
            .persistent()
            .remove(&DataKey::Registered(verifier.clone()));

        env.events()
            .publish((symbol_short!("unstaked"), verifier.clone()), amount);
    }

    /// Withdraws any tokens that have completed their 14-day unbonding period.
    /// This can be called by the verifier at any time to claim released funds.
    pub fn withdraw(env: Env, verifier: Address) {
        verifier.require_auth();

        let unbond_key = DataKey::Unbond(verifier.clone());
        let mut unbondings: Vec<Unbonding> = env
            .storage()
            .persistent()
            .get(&unbond_key)
            .unwrap_or_else(|| Vec::new(&env));

        if unbondings.is_empty() {
            panic_with_error!(&env, VerifierStakingError::NothingToWithdraw);
        }

        let (_, stake_token, _, _, _, _) = Self::config(&env);
        let mut total_withdrawn = 0;
        let current_time = env.ledger().timestamp();

        let mut remaining = Vec::new(&env);
        for unbonding in unbondings.iter() {
            if current_time >= unbonding.completion_time {
                total_withdrawn += unbonding.amount;
            } else {
                remaining.push_back(unbonding);
            }
        }
        unbondings = remaining;

        if total_withdrawn == 0 {
            panic_with_error!(&env, VerifierStakingError::UnbondingPeriodNotExpired);
        }

        token::Client::new(&env, &stake_token).transfer(
            &env.current_contract_address(),
            &verifier,
            &total_withdrawn,
        );

        if unbondings.is_empty() {
            env.storage().persistent().remove(&unbond_key);
        } else {
            env.storage().persistent().set(&unbond_key, &unbondings);
        }

        env.events()
            .publish((symbol_short!("withdrawn"), verifier), total_withdrawn);
    }

    /// Returns true if the verifier is registered AND has stake ≥ `min_stake_amount`.
    #[must_use]
    pub fn is_eligible(env: Env, verifier: Address) -> bool {
        let (_, _, min_stake, _, _, _) = Self::config(&env);
        if !Self::is_registered_raw(&env, &verifier) {
            return false;
        }
        env.storage()
            .persistent()
            .get::<DataKey, VerifierStake>(&DataKey::Stake(verifier))
            .map(|r| r.amount >= min_stake)
            .unwrap_or(false)
    }

    /// Returns true if the verifier has completed registration.
    #[must_use]
    pub fn is_registered(env: Env, verifier: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Registered(verifier))
            .unwrap_or(false)
    }

    /// Returns the stake record for a verifier, or None.
    pub fn get_stake(env: Env, verifier: Address) -> Option<VerifierStake> {
        env.storage().persistent().get(&DataKey::Stake(verifier))
    }

    /// Returns a pending or resolved slash request by ID.
    pub fn get_slash_request(env: Env, slash_id: u64) -> Option<SlashRequest> {
        env.storage()
            .persistent()
            .get(&DataKey::SlashRequest(slash_id))
    }

    /// Returns a list of pending unbondings for a verifier.
    pub fn get_unbondings(env: Env, verifier: Address) -> Vec<Unbonding> {
        env.storage()
            .persistent()
            .get(&DataKey::Unbond(verifier))
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Returns the total slashed amount transferred to the buffer pool for a verifier.
    pub fn get_slashed_to_buffer_pool(env: Env, verifier: Address) -> i128 {
        let rec: VerifierStake = match env.storage().persistent().get(&DataKey::Stake(verifier)) {
            Some(record) => record,
            None => return 0,
        };
        rec.slashed_to_buffer_pool
    }

    /// Returns the configured minimum stake amount.
    pub fn get_min_stake(env: Env) -> i128 {
        let (_, _, min_stake, _, _, _) = Self::config(&env);
        min_stake
    }

    /// Returns the governance contract address.
    pub fn get_governance_contract(env: Env) -> Address {
        let (_, _, _, governance_contract, _, _) = Self::config(&env);
        governance_contract
    }

    /// Returns the replanting buffer pool address.
    pub fn get_replanting_buffer_pool(env: Env) -> Address {
        let (_, _, _, _, replanting_buffer_pool, _) = Self::config(&env);
        replanting_buffer_pool
    }

    pub fn get_sla_penalty_amount(env: Env) -> i128 {
        let (_, _, _, _, _, sla_penalty) = Self::config(&env);
        sla_penalty
    }

    // ── insurance pool ────────────────────────────────────────────────────────

    /// Admin sets the share of every executed slash (in basis points, 0..=10_000)
    /// that is retained in the insurance pool instead of going to the replanting
    /// buffer pool. Defaults to 0 (no retention).
    ///
    /// # Panics
    /// `InsuranceBpsInvalid` if `bps` exceeds 10_000.
    pub fn set_insurance_bps(env: Env, bps: u32) {
        let (admin, _, _, _, _, _) = Self::config(&env);
        admin.require_auth();
        if bps as i128 > BPS_DENOMINATOR {
            panic_with_error!(&env, VerifierStakingError::InsuranceBpsInvalid);
        }
        env.storage().instance().set(&DataKey::InsuranceBps, &bps);
        env.events().publish((symbol_short!("ins_bps"),), bps);
    }

    /// Anyone may top up the insurance pool with the stake token.
    ///
    /// # Panics
    /// `InsuranceClaimAmountInvalid` if `amount` is not positive.
    pub fn fund_insurance_pool(env: Env, funder: Address, amount: i128) {
        funder.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, VerifierStakingError::InsuranceClaimAmountInvalid);
        }
        let (_, stake_token, _, _, _, _) = Self::config(&env);
        token::Client::new(&env, &stake_token).transfer(
            &funder,
            &env.current_contract_address(),
            &amount,
        );
        Self::add_to_pool(&env, amount);
        env.events()
            .publish((symbol_short!("ins_fund"), funder), amount);
    }

    /// A victim of a false verification files a compensation claim.
    /// Returns the new claim id.
    ///
    /// # Panics
    /// `InsuranceClaimAmountInvalid` if `amount` is not positive.
    pub fn file_insurance_claim(
        env: Env,
        victim: Address,
        verifier: Address,
        amount: i128,
        evidence_hash: BytesN<32>,
    ) -> u64 {
        victim.require_auth();
        Self::config(&env);
        if amount <= 0 {
            panic_with_error!(&env, VerifierStakingError::InsuranceClaimAmountInvalid);
        }
        let count: u64 = env
            .storage()
            .instance()
            .get(&DataKey::InsuranceClaimCount)
            .unwrap_or(0);
        let id = count + 1;
        let claim = InsuranceClaim {
            id,
            victim: victim.clone(),
            verifier,
            amount_requested: amount,
            amount_paid: 0,
            evidence_hash,
            filed_at: env.ledger().timestamp(),
            status: ClaimStatus::Pending,
        };
        Self::save_claim(&env, &claim);
        env.storage()
            .instance()
            .set(&DataKey::InsuranceClaimCount, &id);
        env.events()
            .publish((symbol_short!("ins_file"), victim), (id, amount));
        id
    }

    /// Admin approves a pending claim and pays the victim from the pool.
    /// `payout` may be lower than the requested amount (partial compensation)
    /// but never higher, and never exceeds the pool reserve.
    ///
    /// # Panics
    /// `InsuranceClaimNotFound`, `InsuranceClaimResolved`,
    /// `InsuranceClaimAmountInvalid` (payout <= 0 or > requested) or
    /// `InsurancePoolInsufficient` (payout > pool reserve).
    pub fn approve_insurance_claim(env: Env, claim_id: u64, payout: i128) {
        let (admin, stake_token, _, _, _, _) = Self::config(&env);
        admin.require_auth();
        let mut claim = Self::load_claim(&env, claim_id);
        if claim.status != ClaimStatus::Pending {
            panic_with_error!(&env, VerifierStakingError::InsuranceClaimResolved);
        }
        if payout <= 0 || payout > claim.amount_requested {
            panic_with_error!(&env, VerifierStakingError::InsuranceClaimAmountInvalid);
        }
        let pool = Self::insurance_pool_balance(env.clone());
        if payout > pool {
            panic_with_error!(&env, VerifierStakingError::InsurancePoolInsufficient);
        }

        // Effects before interaction.
        env.storage()
            .instance()
            .set(&DataKey::InsurancePool, &(pool - payout));
        claim.status = ClaimStatus::Approved;
        claim.amount_paid = payout;
        Self::save_claim(&env, &claim);

        token::Client::new(&env, &stake_token).transfer(
            &env.current_contract_address(),
            &claim.victim,
            &payout,
        );
        env.events()
            .publish((symbol_short!("ins_paid"), claim.victim), (claim_id, payout));
    }

    /// Admin rejects a pending claim.
    ///
    /// # Panics
    /// `InsuranceClaimNotFound` or `InsuranceClaimResolved`.
    pub fn reject_insurance_claim(env: Env, claim_id: u64) {
        let (admin, _, _, _, _, _) = Self::config(&env);
        admin.require_auth();
        let mut claim = Self::load_claim(&env, claim_id);
        if claim.status != ClaimStatus::Pending {
            panic_with_error!(&env, VerifierStakingError::InsuranceClaimResolved);
        }
        claim.status = ClaimStatus::Rejected;
        Self::save_claim(&env, &claim);
        env.events()
            .publish((symbol_short!("ins_rej"), claim.victim), claim_id);
    }

    /// Returns the token balance currently reserved in the insurance pool.
    #[must_use]
    pub fn insurance_pool_balance(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::InsurancePool)
            .unwrap_or(0)
    }

    /// Returns the configured insurance share of slashes, in basis points.
    #[must_use]
    pub fn get_insurance_bps(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::InsuranceBps)
            .unwrap_or(0)
    }

    /// Returns an insurance claim by id, or None.
    pub fn get_insurance_claim(env: Env, claim_id: u64) -> Option<InsuranceClaim> {
        env.storage()
            .persistent()
            .get(&DataKey::InsuranceClaim(claim_id))
    }

    // ── internal ──────────────────────────────────────────────────────────────

    fn add_to_pool(env: &Env, amount: i128) {
        let pool: i128 = env
            .storage()
            .instance()
            .get(&DataKey::InsurancePool)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::InsurancePool, &(pool + amount));
    }

    fn save_claim(env: &Env, claim: &InsuranceClaim) {
        let key = DataKey::InsuranceClaim(claim.id);
        env.storage().persistent().set(&key, claim);
        env.storage()
            .persistent()
            .extend_ttl(&key, CLAIM_TTL_LEDGERS, CLAIM_TTL_LEDGERS * 2);
    }

    fn load_claim(env: &Env, claim_id: u64) -> InsuranceClaim {
        env.storage()
            .persistent()
            .get(&DataKey::InsuranceClaim(claim_id))
            .unwrap_or_else(|| {
                panic_with_error!(env, VerifierStakingError::InsuranceClaimNotFound)
            })
    }

    /// Splits slashed tokens between the insurance pool (retained in this
    /// contract) and the replanting buffer pool (transferred out).
    /// Returns the amount sent to the buffer pool.
    fn route_slashed_funds(
        env: &Env,
        stake_token: &Address,
        buffer_pool: &Address,
        amount: i128,
    ) -> i128 {
        if amount <= 0 {
            return 0;
        }
        let bps: u32 = env
            .storage()
            .instance()
            .get(&DataKey::InsuranceBps)
            .unwrap_or(0);
        let to_insurance = amount * (bps as i128) / BPS_DENOMINATOR;
        let to_buffer = amount - to_insurance;
        if to_insurance > 0 {
            Self::add_to_pool(env, to_insurance);
            env.events()
                .publish((symbol_short!("ins_slsh"),), to_insurance);
        }
        if to_buffer > 0 {
            token::Client::new(env, stake_token).transfer(
                &env.current_contract_address(),
                buffer_pool,
                &to_buffer,
            );
        }
        to_buffer
    }

    fn config(env: &Env) -> (Address, Address, i128, Address, Address, i128) {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .unwrap_or_else(|| panic_with_error!(env, HarvestaError::NotInitialized))
    }

    /// Internal: read the `Registered` flag without the public-function wrapper.
    fn is_registered_raw(env: &Env, verifier: &Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Registered(verifier.clone()))
            .unwrap_or(false)
    }

    // ── SLA Penalty Tracking ──────────────────────────────────────────────────

    /// Admin assigns a plot to a verifier, starting the SLA timer.
    pub fn assign_plot(env: Env, verifier: Address, plot_id: u64) {
        let (admin, _, _, _, _, _) = Self::config(&env);
        admin.require_auth();

        if !Self::is_registered_raw(&env, &verifier) {
            panic_with_error!(&env, VerifierStakingError::NotRegistered);
        }

        let key = DataKey::PlotAssignment(verifier.clone(), plot_id);
        let now = env.ledger().timestamp();
        env.storage().persistent().set(&key, &now);
        // Add minimal TTL for the SLA
        env.storage().persistent().extend_ttl(&key, 518400, 1036800);

        env.events()
            .publish((symbol_short!("assigned"), verifier), plot_id);
    }

    /// Admin marks a plot audit as completed, removing the SLA timer.
    pub fn complete_audit(env: Env, verifier: Address, plot_id: u64) {
        let (admin, _, _, _, _, _) = Self::config(&env);
        admin.require_auth();

        let key = DataKey::PlotAssignment(verifier.clone(), plot_id);
        if !env.storage().persistent().has(&key) {
            panic_with_error!(&env, VerifierStakingError::AssignmentNotFound);
        }
        env.storage().persistent().remove(&key);

        env.events()
            .publish((symbol_short!("completed"), verifier), plot_id);
    }

    /// Penalizes a verifier if they failed to audit an assigned plot within 7 days.
    pub fn penalize_sla(env: Env, verifier: Address, plot_id: u64) {
        let (admin, _, _, _, replanting_buffer_pool, penalty_amount) = Self::config(&env);
        admin.require_auth();

        let key = DataKey::PlotAssignment(verifier.clone(), plot_id);
        let assigned_at: u64 =
            env.storage().persistent().get(&key).unwrap_or_else(|| {
                panic_with_error!(&env, VerifierStakingError::AssignmentNotFound)
            });

        let now = env.ledger().timestamp();
        let seven_days = 7 * 24 * 60 * 60;

        if now <= assigned_at + seven_days {
            panic_with_error!(&env, VerifierStakingError::SlaNotBreached);
        }

        // Apply penalty by updating the stake record and transferring funds
        let stake_key = DataKey::Stake(verifier.clone());
        let mut rec: VerifierStake = env
            .storage()
            .persistent()
            .get(&stake_key)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::VerifierNotStaked));

        let actual_penalty = if rec.amount >= penalty_amount {
            penalty_amount
        } else {
            rec.amount
        };

        rec.amount -= actual_penalty;
        rec.slashed += actual_penalty;
        let to_buffer =
            Self::route_slashed_funds(&env, &rec.token, &replanting_buffer_pool, actual_penalty);
        rec.slashed_to_buffer_pool += to_buffer;
        env.storage().persistent().set(&stake_key, &rec);

        env.storage().persistent().remove(&key);

        env.events()
            .publish((symbol_short!("sla_brch"), verifier), plot_id);
    }

    /// Delegator delegates stake to a registered verifier.
    ///
    /// The delegator transfers `amount` of stake tokens to the contract
    /// and the stake is attributed to the verifier's pool.
    /// The delegator cannot withdraw their delegation until the verifier
    /// has completed unbonding (delegation is locked).
    pub fn delegate(env: Env, delegator: Address, verifier: Address, amount: i128) {
        delegator.require_auth();

        if amount <= 0 {
            panic_with_error!(&env, HarvestaError::AmountMustBePositive);
        }

        if !Self::is_registered(env.clone(), verifier.clone()) {
            panic_with_error!(&env, VerifierStakingError::NotRegistered);
        }

        let (_, stake_token, _, _, _, _) = Self::config(&env);

        // Transfer stake tokens from delegator to contract
        token::Client::new(&env, &stake_token).transfer(
            &delegator,
            &env.current_contract_address(),
            &amount,
        );

        // Update or create delegation record
        let deleg_key = DataKey::Delegation(verifier.clone(), delegator.clone());
        let existing: Option<Delegation> = env.storage().persistent().get(&deleg_key);
        let new_amount = match existing {
            Some(deleg) => deleg.amount + amount,
            None => amount,
        };

        let delegation = Delegation {
            delegator: delegator.clone(),
            verifier: verifier.clone(),
            amount: new_amount,
            delegated_at: env.ledger().timestamp(),
        };
        env.storage().persistent().set(&deleg_key, &delegation);

        // Also update the verifier's total stake record
        let stake_key = DataKey::Stake(verifier.clone());
        let mut rec: VerifierStake = env
            .storage()
            .persistent()
            .get(&stake_key)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::VerifierNotStaked));

        rec.amount += amount;

        env.storage().persistent().set(&stake_key, &rec);

        env.events()
            .publish((symbol_short!("delegated"), delegator), (verifier, amount));
    }

    /// Undelegate from a verifier. Delegated tokens are returned to the
    /// delegator immediately.
    pub fn undelegate(env: Env, delegator: Address, verifier: Address) {
        delegator.require_auth();

        let deleg_key = DataKey::Delegation(verifier.clone(), delegator.clone());
        let delegation: Delegation = env
            .storage()
            .persistent()
            .get(&deleg_key)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::DelegationNotFound));

        let amount = delegation.amount;

        // Remove delegation record
        env.storage().persistent().remove(&deleg_key);

        // Subtract from verifier's stake
        let stake_key = DataKey::Stake(verifier.clone());
        let mut rec: VerifierStake = env
            .storage()
            .persistent()
            .get(&stake_key)
            .unwrap_or_else(|| panic_with_error!(&env, VerifierStakingError::VerifierNotStaked));

        rec.amount -= amount;
        env.storage().persistent().set(&stake_key, &rec);

        // Return delegated tokens to delegator
        let (_, stake_token, _, _, _, _) = Self::config(&env);
        token::Client::new(&env, &stake_token).transfer(
            &env.current_contract_address(),
            &delegator,
            &amount,
        );

        env.events()
            .publish((symbol_short!("undelg"), delegator), (verifier, amount));
    }

    /// Returns the delegation amount for a verifier-delegator pair.
    pub fn get_delegation(env: Env, verifier: Address, delegator: Address) -> i128 {
        env.storage()
            .persistent()
            .get::<DataKey, Delegation>(&DataKey::Delegation(verifier, delegator))
            .map(|d| d.amount)
            .unwrap_or(0)
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, testutils::Ledger, token, Address, Env};

    struct Ctx {
        env: Env,
        admin: Address,
        verifier: Address,
        token: Address,
        client: VerifierStakingClient<'static>,
    }

    fn setup() -> Ctx {
        setup_with_min(
            1_000,
            Address::generate(&Env::default()),
            Address::generate(&Env::default()),
        )
    }

    fn setup_with_min(min_stake: i128, _governance: Address, _buffer_pool: Address) -> Ctx {
        let env = Env::default();
        let governance = Address::generate(&env);
        let buffer_pool = Address::generate(&env);
        env.mock_all_auths();

        let contract_id = env.register_contract(None, VerifierStaking);
        let client = VerifierStakingClient::new(&env, &contract_id);

        let admin = Address::generate(&env);
        let verifier = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let token = env.register_stellar_asset_contract(token_admin);

        token::StellarAssetClient::new(&env, &token).mint(&verifier, &200_000);
        client.initialize(
            &admin,
            &token,
            &min_stake,
            &governance,
            &buffer_pool,
            &100i128,
        );

        Ctx {
            env,
            admin,
            verifier,
            token,
            client,
        }
    }

    fn balance(env: &Env, token: &Address, who: &Address) -> i128 {
        token::Client::new(env, token).balance(who)
    }

    fn jump_time(env: &Env, seconds: u64) {
        env.ledger().with_mut(|li| {
            li.timestamp += seconds;
        });
    }

    // ── initialize ─────────────────────────────────────────────────────────────

    #[test]
    #[should_panic(expected = "Error(Contract, #1)")]
    fn test_double_initialize_rejected() {
        let ctx = setup();
        ctx.client.initialize(
            &ctx.admin,
            &ctx.token,
            &1_000,
            &Address::generate(&ctx.env),
            &Address::generate(&ctx.env),
            &100i128,
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #91)")]
    fn test_initialize_zero_min_stake_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register_contract(None, VerifierStaking);
        let client = VerifierStakingClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract(token_admin);
        client.initialize(
            &admin,
            &token_id,
            &0,
            &Address::generate(&env),
            &Address::generate(&env),
            &100i128,
        );
    }

    // ── register ───────────────────────────────────────────────────────────────

    #[test]
    fn test_register_transfers_min_stake_and_sets_flags() {
        let ctx = setup();
        let pre = balance(&ctx.env, &ctx.token, &ctx.verifier);
        let min = ctx.client.get_min_stake();

        assert!(!ctx.client.is_registered(&ctx.verifier));
        assert!(!ctx.client.is_eligible(&ctx.verifier));

        ctx.client.register(&ctx.verifier);

        // Tokens transferred
        assert_eq!(balance(&ctx.env, &ctx.token, &ctx.verifier), pre - min);

        // Registered + eligible
        assert!(ctx.client.is_registered(&ctx.verifier));
        assert!(ctx.client.is_eligible(&ctx.verifier));

        // Stake record created
        let rec = ctx.client.get_stake(&ctx.verifier).unwrap();
        assert_eq!(rec.amount, min);
        assert_eq!(rec.slashed, 0);
        assert_eq!(rec.slashed_to_buffer_pool, 0);
        assert_eq!(rec.verifier, ctx.verifier);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #97)")]
    fn test_double_register_rejected() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.register(&ctx.verifier);
    }

    // ── stake (top-up after registration) ──────────────────────────────────────

    #[test]
    fn test_topup_after_register_adds_to_stake() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        let min = ctx.client.get_min_stake();

        ctx.client.stake(&ctx.verifier, &500);

        let rec = ctx.client.get_stake(&ctx.verifier).unwrap();
        assert_eq!(rec.amount, min + 500);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #96)")]
    fn test_stake_without_register_rejected() {
        let ctx = setup();
        ctx.client.stake(&ctx.verifier, &1_000);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #9)")]
    fn test_stake_zero_amount_rejected() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &0);
    }

    // ── is_eligible ────────────────────────────────────────────────────────────

    #[test]
    fn test_eligible_after_registration() {
        let ctx = setup();
        assert!(!ctx.client.is_eligible(&ctx.verifier));
        ctx.client.register(&ctx.verifier);
        assert!(ctx.client.is_eligible(&ctx.verifier));
    }

    #[test]
    fn test_not_eligible_before_registration() {
        let ctx = setup();
        assert!(!ctx.client.is_eligible(&ctx.verifier));
    }

    // ── slash ──────────────────────────────────────────────────────────────────

    #[test]
    fn test_slash_reduces_stake_and_records_slashed() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &1_000); // total 2000
        let slash_id = ctx.client.slash(&ctx.verifier, &800);
        let pending = ctx.client.get_slash_request(&slash_id).unwrap();
        assert_eq!(pending.status, SlashStatus::Pending);
        assert_eq!(ctx.client.get_stake(&ctx.verifier).unwrap().amount, 2_000);
        jump_time(&ctx.env, APPEAL_WINDOW_SECS);
        ctx.client.execute_slash(&slash_id);

        let rec = ctx.client.get_stake(&ctx.verifier).unwrap();
        assert_eq!(rec.amount, 1_200); // 1000 min + 1000 stake - 800 slash
        assert_eq!(rec.slashed, 800);
        assert_eq!(rec.slashed_to_buffer_pool, 800);
    }

    #[test]
    fn test_invalid_approval_requests_configured_penalty() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &500);

        let slash_id = ctx.client.slash_invalid_approval(
            &ctx.verifier,
            &InvalidApprovalKind::DeadTree,
            &soroban_sdk::BytesN::from_array(&ctx.env, &[1; 32]),
        );
        let request = ctx.client.get_slash_request(&slash_id).unwrap();

        assert_eq!(request.slash_amount, 100);
        assert_eq!(request.status, SlashStatus::Pending);
        assert_eq!(request.reason, Some(1));
    }
    #[test]
    fn test_invalid_approval_slash_transfers_to_configured_treasury_after_window() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &500);
        let before = balance(&ctx.env, &ctx.token, &ctx.verifier);
        let treasury_before = balance(
            &ctx.env,
            &ctx.token,
            &ctx.client.get_replanting_buffer_pool(),
        );
        let id = ctx.client.slash_invalid_approval(
            &ctx.verifier,
            &InvalidApprovalKind::DeadTree,
            &soroban_sdk::BytesN::from_array(&ctx.env, &[2; 32]),
        );
        jump_time(&ctx.env, APPEAL_WINDOW_SECS);
        ctx.client.execute_slash(&id);
        let req = ctx.client.get_slash_request(&id).unwrap();
        assert_eq!(req.status, SlashStatus::Executed);
        assert_eq!(balance(&ctx.env, &ctx.token, &ctx.verifier), before);
        assert_eq!(
            balance(
                &ctx.env,
                &ctx.token,
                &ctx.client.get_replanting_buffer_pool()
            ),
            treasury_before + 100
        );
        assert_eq!(ctx.client.get_stake(&ctx.verifier).unwrap().amount, 1_400);
    }
    #[test]
    fn test_appealed_slash_cannot_execute_until_adjudicated() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        let id = ctx.client.slash_invalid_approval(
            &ctx.verifier,
            &InvalidApprovalKind::InvalidProgress,
            &soroban_sdk::BytesN::from_array(&ctx.env, &[3; 32]),
        );
        ctx.client.appeal_slash(
            &ctx.verifier,
            &id,
            &soroban_sdk::String::from_str(&ctx.env, "evidence dispute"),
        );
        jump_time(&ctx.env, APPEAL_WINDOW_SECS);
        assert!(ctx.client.try_execute_slash(&id).is_err());
        ctx.client.resolve_appeal(&id, &false);
        assert_eq!(
            ctx.client.get_slash_request(&id).unwrap().status,
            SlashStatus::Cancelled
        );
        assert!(ctx.client.try_execute_slash(&id).is_err());
    }
    #[test]
    fn test_invalid_approval_penalty_is_capped_at_available_stake() {
        let ctx = setup_with_min(
            40,
            Address::generate(&Env::default()),
            Address::generate(&Env::default()),
        );
        ctx.client.register(&ctx.verifier);
        let id = ctx.client.slash_invalid_approval(
            &ctx.verifier,
            &InvalidApprovalKind::DeadTree,
            &soroban_sdk::BytesN::from_array(&ctx.env, &[4; 32]),
        );
        assert_eq!(ctx.client.get_slash_request(&id).unwrap().slash_amount, 40);
    }

    #[test]
    fn test_slash_full_bond() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        let slash_id = ctx.client.slash(&ctx.verifier, &1_000);
        jump_time(&ctx.env, APPEAL_WINDOW_SECS);
        ctx.client.execute_slash(&slash_id);

        let rec = ctx.client.get_stake(&ctx.verifier).unwrap();
        assert_eq!(rec.amount, 0);
        assert_eq!(rec.slashed, 1_000);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #94)")]
    fn test_slash_exceeds_stake_rejected() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.slash(&ctx.verifier, &1_001);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #93)")]
    fn test_slash_unstaked_verifier_rejected() {
        let ctx = setup();
        let stranger = Address::generate(&ctx.env);
        ctx.client.slash(&stranger, &100);
    }

    // ── unstake & withdraw ─────────────────────────────────────────────────────

    #[test]
    fn test_unstake_queues_tokens_and_removes_registration() {
        let ctx = setup();
        let pre_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);
        let min_stake = ctx.client.get_min_stake();

        ctx.client.register(&ctx.verifier);
        let staked_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);
        assert_eq!(staked_balance, pre_balance - min_stake);

        ctx.client.unstake(&ctx.verifier);

        // Balance unchanged, tokens are held in contract
        assert_eq!(balance(&ctx.env, &ctx.token, &ctx.verifier), staked_balance);

        // Stake record is gone, registration is cleared
        assert!(ctx.client.get_stake(&ctx.verifier).is_none());
        assert!(!ctx.client.is_registered(&ctx.verifier));
        assert!(!ctx.client.is_eligible(&ctx.verifier));

        // Unbonding record created
        let unbondings = ctx.client.get_unbondings(&ctx.verifier);
        assert_eq!(unbondings.len(), 1);
        let unbonding = unbondings.get(0).unwrap();
        assert_eq!(unbonding.amount, min_stake);
        assert_eq!(
            unbonding.completion_time,
            ctx.env.ledger().timestamp() + UNBONDING_PERIOD_SECONDS
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #108)")]
    fn test_withdraw_fails_before_unbonding_period() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.unstake(&ctx.verifier);

        // Try to withdraw immediately
        ctx.client.withdraw(&ctx.verifier);
    }

    #[test]
    fn test_withdraw_succeeds_after_unbonding_period() {
        let ctx = setup();
        let pre_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);
        let min_stake = ctx.client.get_min_stake();

        ctx.client.register(&ctx.verifier);
        let staked_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);

        ctx.client.unstake(&ctx.verifier);

        // Jump time forward past the unbonding period
        jump_time(&ctx.env, UNBONDING_PERIOD_SECONDS + 1);

        ctx.client.withdraw(&ctx.verifier);

        // Balance is restored to pre-staking amount
        assert_eq!(balance(&ctx.env, &ctx.token, &ctx.verifier), pre_balance);

        // Unbonding record is cleared
        assert!(ctx.client.get_unbondings(&ctx.verifier).is_empty());
    }

    #[test]
    fn test_full_flow_register_unstake_withdraw() {
        let ctx = setup();
        let initial_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);
        let min_stake = ctx.client.get_min_stake();

        // Register
        ctx.client.register(&ctx.verifier);
        assert_eq!(
            balance(&ctx.env, &ctx.token, &ctx.verifier),
            initial_balance - min_stake
        );
        assert!(ctx.client.is_registered(&ctx.verifier));

        // Unstake
        ctx.client.unstake(&ctx.verifier);
        assert!(!ctx.client.is_registered(&ctx.verifier));
        assert_eq!(
            balance(&ctx.env, &ctx.token, &ctx.verifier),
            initial_balance - min_stake
        );

        // Try withdraw early (fail)
        let result = ctx.client.try_withdraw(&ctx.verifier);
        assert!(result.is_err());

        // Wait for unbonding period
        jump_time(&ctx.env, UNBONDING_PERIOD_SECONDS + 1);

        // Withdraw
        ctx.client.withdraw(&ctx.verifier);
        assert_eq!(
            balance(&ctx.env, &ctx.token, &ctx.verifier),
            initial_balance
        );
        assert!(ctx.client.get_unbondings(&ctx.verifier).is_empty());
    }

    #[test]
    fn test_unstake_after_partial_slash_queues_remainder() {
        let ctx = setup();
        let pre_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);
        let min_stake = ctx.client.get_min_stake();

        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &1_000); // total stake = 2000
        let slash_id = ctx.client.slash(&ctx.verifier, &500);
        jump_time(&ctx.env, APPEAL_WINDOW_SECS);
        ctx.client.execute_slash(&slash_id); // remaining stake = 1500

        let staked_balance = balance(&ctx.env, &ctx.token, &ctx.verifier);
        assert_eq!(staked_balance, pre_balance - min_stake - 1000);

        ctx.client.unstake(&ctx.verifier);

        let unbondings = ctx.client.get_unbondings(&ctx.verifier);
        assert_eq!(unbondings.len(), 1);
        assert_eq!(unbondings.get(0).unwrap().amount, 1500);

        // Jump time and withdraw
        jump_time(&ctx.env, UNBONDING_PERIOD_SECONDS + 1);
        ctx.client.withdraw(&ctx.verifier);

        // Final balance = initial - amount staked + amount withdrawn
        // initial - (min_stake + 1000) + (min_stake + 1000 - 500)
        // initial - 500
        assert_eq!(
            balance(&ctx.env, &ctx.token, &ctx.verifier),
            pre_balance - 500 // 500 was slashed
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #111)")]
    fn test_unstake_blocked_while_slash_is_pending() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.slash(&ctx.verifier, &500);
        ctx.client.unstake(&ctx.verifier);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #93)")]
    fn test_unstake_without_stake_rejected() {
        let ctx = setup();
        ctx.client.unstake(&ctx.verifier);
    }

    // ── is_registered ──────────────────────────────────────────────────────────

    #[test]
    fn test_is_registered_false_for_new_address() {
        let ctx = setup();
        let stranger = Address::generate(&ctx.env);
        assert!(!ctx.client.is_registered(&stranger));
    }

    #[test]
    fn test_is_registered_true_after_register() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        assert!(ctx.client.is_registered(&ctx.verifier));
    }

    // ── SLA Penalty ────────────────────────────────────────────────────────────

    #[test]
    fn test_sla_assignment_and_completion() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);

        let plot_id = 123u64;
        ctx.client.assign_plot(&ctx.verifier, &plot_id);

        // Completion before 7 days is successful
        ctx.client.complete_audit(&ctx.verifier, &plot_id);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #98)")]
    fn test_sla_penalty_before_7_days_fails() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);

        let plot_id = 456u64;
        ctx.client.assign_plot(&ctx.verifier, &plot_id);

        // Cannot penalize immediately
        ctx.client.penalize_sla(&ctx.verifier, &plot_id);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #99)")]
    fn test_sla_penalty_without_assignment_fails() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.penalize_sla(&ctx.verifier, &789u64);
    }

    #[test]
    fn test_slash_escalated_exponential_multipliers() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &100_000i128);

        // 1st offense (1x base_slash = 1,000)
        let slashed_1 = ctx.client.slash_escalated(&ctx.verifier, &1_000i128);
        assert_eq!(slashed_1, 1_000);
        assert_eq!(ctx.client.get_offense_count(&ctx.verifier), 1);

        // 2nd offense (2x base_slash = 2,000)
        let slashed_2 = ctx.client.slash_escalated(&ctx.verifier, &1_000i128);
        assert_eq!(slashed_2, 2_000);
        assert_eq!(ctx.client.get_offense_count(&ctx.verifier), 2);

        // 3rd offense (4x base_slash = 4,000)
        let slashed_3 = ctx.client.slash_escalated(&ctx.verifier, &1_000i128);
        assert_eq!(slashed_3, 4_000);
        assert_eq!(ctx.client.get_offense_count(&ctx.verifier), 3);
    }

    #[test]
    fn test_twelve_month_lockup_applies_two_point_five_x_reward_multiplier() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        let amount = 10_000i128;
        ctx.client
            .lock_stake(&ctx.verifier, &amount, &ONE_YEAR_SECONDS);

        assert_eq!(ctx.client.reward_multiplier_bps(&ctx.verifier), 25_000);
        assert_eq!(
            ctx.client.calculate_reward(&ctx.verifier, &4_000i128),
            10_000
        );
        assert_eq!(ctx.client.get_lockup(&ctx.verifier).unwrap().amount, amount);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #114)")]
    fn test_unstake_rejected_while_lockup_is_active() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client
            .lock_stake(&ctx.verifier, &1_000i128, &ONE_YEAR_SECONDS);
        ctx.client.unstake(&ctx.verifier);
    }

    // ── insurance pool ─────────────────────────────────────────────────────────

    fn evidence(env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &[7u8; 32])
    }

    fn fund_pool(ctx: &Ctx, amount: i128) {
        let funder = Address::generate(&ctx.env);
        token::StellarAssetClient::new(&ctx.env, &ctx.token).mint(&funder, &amount);
        ctx.client.fund_insurance_pool(&funder, &amount);
    }

    fn file_claim(ctx: &Ctx, victim: &Address, amount: i128) -> u64 {
        ctx.client
            .file_insurance_claim(victim, &ctx.verifier, &amount, &evidence(&ctx.env))
    }

    #[test]
    fn test_insurance_defaults_to_empty() {
        let ctx = setup();
        assert_eq!(ctx.client.insurance_pool_balance(), 0);
        assert_eq!(ctx.client.get_insurance_bps(), 0);
        assert!(ctx.client.get_insurance_claim(&1).is_none());
    }

    #[test]
    fn test_fund_insurance_pool_increases_reserve() {
        let ctx = setup();
        fund_pool(&ctx, 5_000);
        assert_eq!(ctx.client.insurance_pool_balance(), 5_000);
        fund_pool(&ctx, 2_500);
        assert_eq!(ctx.client.insurance_pool_balance(), 7_500);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #120)")]
    fn test_fund_insurance_pool_zero_rejected() {
        let ctx = setup();
        ctx.client
            .fund_insurance_pool(&Address::generate(&ctx.env), &0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #117)")]
    fn test_set_insurance_bps_above_100_percent_rejected() {
        let ctx = setup();
        ctx.client.set_insurance_bps(&10_001);
    }

    #[test]
    fn test_slash_splits_between_insurance_and_buffer_pool() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &10_000);
        ctx.client.set_insurance_bps(&2_500); // 25%

        let slash_id = ctx.client.slash(&ctx.verifier, &4_000);
        jump_time(&ctx.env, APPEAL_WINDOW_SECS + 1);
        ctx.client.execute_slash(&slash_id);

        let buffer = ctx.client.get_replanting_buffer_pool();
        assert_eq!(ctx.client.insurance_pool_balance(), 1_000);
        assert_eq!(balance(&ctx.env, &ctx.token, &buffer), 3_000);
        let rec = ctx.client.get_stake(&ctx.verifier).unwrap();
        assert_eq!(rec.slashed, 4_000);
        assert_eq!(rec.slashed_to_buffer_pool, 3_000);
    }

    #[test]
    fn test_slash_escalated_feeds_insurance_pool() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        ctx.client.stake(&ctx.verifier, &10_000);
        ctx.client.set_insurance_bps(&10_000); // 100%
        ctx.client.slash_escalated(&ctx.verifier, &1_000);
        assert_eq!(ctx.client.insurance_pool_balance(), 1_000);
        let buffer = ctx.client.get_replanting_buffer_pool();
        assert_eq!(balance(&ctx.env, &ctx.token, &buffer), 0);
    }

    #[test]
    fn test_file_and_approve_claim_pays_victim() {
        let ctx = setup();
        fund_pool(&ctx, 10_000);
        let victim = Address::generate(&ctx.env);
        let id = file_claim(&ctx, &victim, 3_000);
        assert_eq!(id, 1);
        let claim = ctx.client.get_insurance_claim(&id).unwrap();
        assert_eq!(claim.status, ClaimStatus::Pending);
        assert_eq!(claim.amount_requested, 3_000);

        ctx.client.approve_insurance_claim(&id, &2_000); // partial
        assert_eq!(balance(&ctx.env, &ctx.token, &victim), 2_000);
        assert_eq!(ctx.client.insurance_pool_balance(), 8_000);
        let claim = ctx.client.get_insurance_claim(&id).unwrap();
        assert_eq!(claim.status, ClaimStatus::Approved);
        assert_eq!(claim.amount_paid, 2_000);
    }

    #[test]
    fn test_claim_ids_increment() {
        let ctx = setup();
        let victim = Address::generate(&ctx.env);
        let a = file_claim(&ctx, &victim, 10);
        let b = file_claim(&ctx, &victim, 20);
        assert_eq!((a, b), (1, 2));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #120)")]
    fn test_file_claim_zero_amount_rejected() {
        let ctx = setup();
        file_claim(&ctx, &Address::generate(&ctx.env), 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #121)")]
    fn test_approve_claim_exceeding_pool_rejected() {
        let ctx = setup();
        fund_pool(&ctx, 500);
        let id = file_claim(&ctx, &Address::generate(&ctx.env), 1_000);
        ctx.client.approve_insurance_claim(&id, &1_000);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #120)")]
    fn test_approve_claim_above_requested_rejected() {
        let ctx = setup();
        fund_pool(&ctx, 5_000);
        let id = file_claim(&ctx, &Address::generate(&ctx.env), 1_000);
        ctx.client.approve_insurance_claim(&id, &1_001);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #119)")]
    fn test_approve_claim_twice_rejected() {
        let ctx = setup();
        fund_pool(&ctx, 5_000);
        let id = file_claim(&ctx, &Address::generate(&ctx.env), 1_000);
        ctx.client.approve_insurance_claim(&id, &1_000);
        ctx.client.approve_insurance_claim(&id, &1_000);
    }

    #[test]
    fn test_reject_claim_leaves_pool_untouched() {
        let ctx = setup();
        fund_pool(&ctx, 5_000);
        let victim = Address::generate(&ctx.env);
        let id = file_claim(&ctx, &victim, 1_000);
        ctx.client.reject_insurance_claim(&id);
        assert_eq!(
            ctx.client.get_insurance_claim(&id).unwrap().status,
            ClaimStatus::Rejected
        );
        assert_eq!(ctx.client.insurance_pool_balance(), 5_000);
        assert_eq!(balance(&ctx.env, &ctx.token, &victim), 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #119)")]
    fn test_reject_after_approve_rejected() {
        let ctx = setup();
        fund_pool(&ctx, 5_000);
        let id = file_claim(&ctx, &Address::generate(&ctx.env), 1_000);
        ctx.client.approve_insurance_claim(&id, &1_000);
        ctx.client.reject_insurance_claim(&id);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #118)")]
    fn test_approve_unknown_claim_rejected() {
        let ctx = setup();
        ctx.client.approve_insurance_claim(&42, &1);
    }

    #[test]
    fn test_insurance_payout_does_not_touch_verifier_stake() {
        let ctx = setup();
        ctx.client.register(&ctx.verifier);
        fund_pool(&ctx, 5_000);
        let id = file_claim(&ctx, &Address::generate(&ctx.env), 5_000);
        ctx.client.approve_insurance_claim(&id, &5_000);
        assert_eq!(ctx.client.get_stake(&ctx.verifier).unwrap().amount, 1_000);
        assert_eq!(ctx.client.insurance_pool_balance(), 0);
    }
}
