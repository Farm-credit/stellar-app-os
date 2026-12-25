//! Reusable M-of-N signer policy for contracts that gate critical operations.
//!
//! This module validates policy configuration and approval lists; contract
//! entry points remain responsible for storing proposals and performing effects.
use soroban_sdk::{contracterror, panic_with_error, Address, Env, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MultisigError {
    EmptySignerSet = 1,
    InvalidThreshold = 2,
    TooManySigners = 3,
    DuplicateSigner = 4,
    NotPolicySigner = 5,
    AlreadyApproved = 6,
}

/// Contract-specific authorization policies can implement this small trait and
/// delegate signer checks to the helpers below.
pub trait AdminAuthorization {
    fn policy_signers(env: &Env) -> Vec<Address>;
    fn policy_threshold(env: &Env) -> u32;
}

/// Validate a distinct, non-empty signer set and an M-of-N threshold.
pub fn validate_policy(env: &Env, signers: &Vec<Address>, threshold: u32, max_signers: u32) {
    if signers.is_empty() {
        panic_with_error!(env, MultisigError::EmptySignerSet);
    }
    if signers.len() > max_signers {
        panic_with_error!(env, MultisigError::TooManySigners);
    }
    if threshold == 0 || threshold > signers.len() {
        panic_with_error!(env, MultisigError::InvalidThreshold);
    }
    for i in 0..signers.len() {
        let signer = signers.get(i).unwrap();
        for j in 0..i {
            if signers.get(j).unwrap() == signer {
                panic_with_error!(env, MultisigError::DuplicateSigner);
            }
        }
    }
}

/// Authenticate a caller and require it to belong to the configured signer set.
pub fn require_policy_signer(env: &Env, signers: &Vec<Address>, caller: &Address) {
    caller.require_auth();
    for i in 0..signers.len() {
        if signers.get(i).unwrap() == *caller {
            return;
        }
    }
    panic_with_error!(env, MultisigError::NotPolicySigner);
}

/// Authenticate and append a unique policy signer approval; returns whether
/// the proposal has reached its threshold after adding this approval.
pub fn record_approval(
    env: &Env,
    signers: &Vec<Address>,
    threshold: u32,
    approvals: &mut Vec<Address>,
    caller: &Address,
) -> bool {
    require_policy_signer(env, signers, caller);
    for i in 0..approvals.len() {
        if approvals.get(i).unwrap() == *caller {
            panic_with_error!(env, MultisigError::AlreadyApproved);
        }
    }
    approvals.push_back(caller.clone());
    approvals.len() >= threshold
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{contract, contractimpl, testutils::Address as _};

    #[contract]
    struct MultisigHarness;

    #[contractimpl]
    impl MultisigHarness {
        pub fn noop(_env: Env) {}
    }

    #[test]
    fn validates_m_of_n_and_reaches_threshold_only_after_unique_signoffs() {
        let env = Env::default();
        let a = Address::generate(&env);
        let b = Address::generate(&env);
        let c = Address::generate(&env);
        let signers = Vec::from_array(&env, [a.clone(), b.clone(), c.clone()]);
        let contract = env.register(MultisigHarness, ());
        env.mock_all_auths();
        env.as_contract(&contract, || {
            validate_policy(&env, &signers, 2, 7);
            let mut approvals = Vec::new(&env);
            assert!(!record_approval(&env, &signers, 2, &mut approvals, &a));
            assert!(record_approval(&env, &signers, 2, &mut approvals, &b));
            assert_eq!(approvals.len(), 2);
        });
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #2)")]
    fn rejects_zero_threshold() {
        let env = Env::default();
        let signers = Vec::from_array(&env, [Address::generate(&env)]);
        let contract = env.register(MultisigHarness, ());
        env.as_contract(&contract, || validate_policy(&env, &signers, 0, 7));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn rejects_duplicate_signers_in_policy() {
        let env = Env::default();
        let signer = Address::generate(&env);
        let signers = Vec::from_array(&env, [signer.clone(), signer]);
        let contract = env.register(MultisigHarness, ());
        env.as_contract(&contract, || validate_policy(&env, &signers, 1, 7));
    }
}
