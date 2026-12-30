//! Cryptographic seal verification tests for `contracts/public-seal`.
//!
//! Covers seal issuance, finalisation, verification lookup (`verify_seal`),
//! tampered evidence hashes, revocation status checks, and the interaction
//! between signer revocation and pending/finalised approvals.

use harvesta_errors::HarvestaError;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    vec, Address, BytesN, Env,
};

use crate::{PolicyState, PublicSeal, PublicSealClient, RequestState};

struct SealFixture {
    env: Env,
    admin: Address,
    signers: [Address; 3],
    client: PublicSealClient<'static>,
}

impl SealFixture {
    fn new(threshold: u32, window_secs: u64) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000_000);

        let admin = Address::generate(&env);
        let sa = Address::generate(&env);
        let sb = Address::generate(&env);
        let sc = Address::generate(&env);

        let contract_id = env.register(PublicSeal, ());
        let client = PublicSealClient::new(&env, &contract_id);
        client.initialize(
            &admin,
            &vec![&env, sa.clone(), sb.clone(), sc.clone()],
            &threshold,
            &window_secs,
        );

        Self {
            env,
            admin,
            signers: [sa, sb, sc],
            client,
        }
    }

    fn hash(&self, seed: u8) -> BytesN<32> {
        let mut bytes = [0u8; 32];
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = seed.wrapping_add(i as u8);
        }
        BytesN::from_array(&self.env, &bytes)
    }
}

fn expected_error(err: HarvestaError) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(err.into())
}

#[test]
fn seal_issuance_is_looked_up_and_verified_after_threshold() {
    let fx = SealFixture::new(2, 3_600);
    let evidence = fx.hash(0x42);

    let request_id = fx.client.propose(&fx.signers[0], &evidence);
    assert_eq!(request_id, 0);

    let pending = fx.client.get_request(&request_id);
    assert_eq!(pending.id, 0);
    assert_eq!(pending.policy_version, 1);
    assert_eq!(pending.evidence_hash, evidence);
    assert_eq!(pending.requester, fx.signers[0]);
    assert_eq!(pending.state, RequestState::Open);
    assert_eq!(pending.approval_count, 1);
    assert_eq!(pending.threshold, 2);
    assert_eq!(pending.proposed_at, 1_000_000);
    assert_eq!(pending.expires_at, 1_003_600);
    assert_eq!(fx.client.open_request_count(), 1);

    // Not yet sealed.
    assert!(!fx.client.verify_seal(&request_id, &evidence));

    fx.client.approve(&fx.signers[1], &request_id);

    let sealed = fx.client.get_request(&request_id);
    assert_eq!(sealed.state, RequestState::Finalised);
    assert_eq!(sealed.approval_count, 2);
    assert_eq!(fx.client.open_request_count(), 0);

    // Verification lookup succeeds for the sealed evidence hash.
    assert!(fx.client.verify_seal(&request_id, &evidence));
    assert!(fx.client.has_approved(&request_id, &fx.signers[0]));
    assert!(fx.client.has_approved(&request_id, &fx.signers[1]));
    assert!(!fx.client.has_approved(&request_id, &fx.signers[2]));
}

#[test]
fn tampered_evidence_hash_fails_seal_verification() {
    let fx = SealFixture::new(2, 0);
    let evidence = fx.hash(0x10);
    let tampered = fx.hash(0x99);
    assert_ne!(evidence, tampered);

    let request_id = fx.client.propose(&fx.signers[0], &evidence);
    fx.client.approve(&fx.signers[2], &request_id);
    assert!(fx.client.verify_seal(&request_id, &evidence));

    // Any single-byte change to the evidence hash fails verification.
    let mut tampered_bytes = evidence.to_array();
    tampered_bytes[17] ^= 0x01;
    let single_bit_flip = BytesN::from_array(&fx.env, &tampered_bytes);
    assert!(!fx.client.verify_seal(&request_id, &single_bit_flip));
    assert!(!fx.client.verify_seal(&request_id, &tampered));
}

#[test]
fn verify_seal_rejects_open_cancelled_and_unknown_requests() {
    let fx = SealFixture::new(2, 0);
    let evidence = fx.hash(0x55);

    // Unknown request id.
    assert!(!fx.client.verify_seal(&999u32, &evidence));

    // Open request (below threshold).
    let open_id = fx.client.propose(&fx.signers[0], &evidence);
    assert!(!fx.client.verify_seal(&open_id, &evidence));

    // Cancelled request.
    fx.client.cancel(&fx.signers[0], &open_id);
    assert_eq!(fx.client.get_request(&open_id).state, RequestState::Cancelled);
    assert!(!fx.client.verify_seal(&open_id, &evidence));

    // A different evidence hash for a finalised request is rejected.
    let other_evidence = fx.hash(0x77);
    let sealed_id = fx.client.propose(&fx.signers[0], &other_evidence);
    fx.client.approve(&fx.signers[1], &sealed_id);
    assert!(fx.client.verify_seal(&sealed_id, &other_evidence));
    assert!(!fx.client.verify_seal(&sealed_id, &evidence));
}

#[test]
fn revocation_status_checks_and_pending_approval_invalidation() {
    let fx = SealFixture::new(2, 0);
    let evidence = fx.hash(0x21);

    let request_id = fx.client.propose(&fx.signers[0], &evidence);
    assert!(!fx.client.is_signer_revoked(&fx.signers[0]));
    assert!(fx.client.has_approved(&request_id, &fx.signers[0]));

    fx.client.revoke_signer(&fx.signers[0]);

    assert!(fx.client.is_signer_revoked(&fx.signers[0]));
    assert!(!fx.client.is_signer_revoked(&fx.signers[1]));
    // Pending approval from the revoked signer is invalidated on the open request.
    assert!(!fx.client.has_approved(&request_id, &fx.signers[0]));
    assert_eq!(fx.client.get_request(&request_id).approval_count, 0);
    assert_eq!(fx.client.get_request(&request_id).state, RequestState::Open);
    assert!(!fx.client.verify_seal(&request_id, &evidence));

    // Revoked proposer cannot propose again.
    assert_eq!(
        fx.client
            .try_propose(&fx.signers[0], &fx.hash(0x22))
            .unwrap_err(),
        expected_error(HarvestaError::NotAPolicySigner)
    );

    // Revoked signer cannot approve an open request.
    assert_eq!(
        fx.client
            .try_approve(&fx.signers[0], &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::NotAPolicySigner)
    );

    // The remaining signers can still seal the request with a fresh approval.
    fx.client.approve(&fx.signers[1], &request_id);
    assert!(!fx.client.verify_seal(&request_id, &evidence));
    fx.client.approve(&fx.signers[2], &request_id);
    assert!(fx.client.verify_seal(&request_id, &evidence));
}

#[test]
fn revocation_after_finalisation_does_not_unseal() {
    let fx = SealFixture::new(2, 0);
    let evidence = fx.hash(0x33);

    let request_id = fx.client.propose(&fx.signers[0], &evidence);
    fx.client.approve(&fx.signers[1], &request_id);
    assert!(fx.client.verify_seal(&request_id, &evidence));

    fx.client.revoke_signer(&fx.signers[0]);
    assert!(fx.client.is_signer_revoked(&fx.signers[0]));
    // Recorded revocation does not undo an already-finalised seal.
    assert_eq!(fx.client.get_request(&request_id).state, RequestState::Finalised);
    assert!(fx.client.verify_seal(&request_id, &evidence));

    // Un-revoking restores signer eligibility for new requests.
    fx.client.unrevoke_signer(&fx.signers[0]);
    assert!(!fx.client.is_signer_revoked(&fx.signers[0]));
    let next_id = fx.client.propose(&fx.signers[0], &fx.hash(0x34));
    assert_eq!(fx.client.get_request(&next_id).approval_count, 1);
}

#[test]
fn non_signers_and_duplicate_approvals_are_rejected() {
    let fx = SealFixture::new(2, 0);
    let evidence = fx.hash(0x44);
    let stranger = Address::generate(&fx.env);

    assert_eq!(
        fx.client.try_propose(&stranger, &evidence).unwrap_err(),
        expected_error(HarvestaError::NotAPolicySigner)
    );

    let request_id = fx.client.propose(&fx.signers[0], &evidence);

    assert_eq!(
        fx.client
            .try_approve(&stranger, &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::NotAPolicySigner)
    );
    // Proposer already approved as part of proposing.
    assert_eq!(
        fx.client
            .try_approve(&fx.signers[0], &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::AlreadyApproved)
    );
}

#[test]
fn expired_request_approval_rejected_but_verification_remains_by_state() {
    let fx = SealFixture::new(2, 60);
    let evidence = fx.hash(0x66);

    let request_id = fx.client.propose(&fx.signers[0], &evidence);
    fx.env.ledger().with_mut(|l| l.timestamp = 1_000_000 + 61);

    assert_eq!(
        fx.client
            .try_approve(&fx.signers[1], &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::RequestExpired)
    );
    assert_eq!(fx.client.get_request(&request_id).state, RequestState::Open);
    assert!(!fx.client.verify_seal(&request_id, &evidence));
}

#[test]
fn policy_replacement_and_admin_guards() {
    let fx = SealFixture::new(2, 0);
    assert_eq!(fx.client.get_admin(), fx.admin);

    let request_id = fx.client.propose(&fx.signers[0], &fx.hash(0x11));
    let new_signers = vec![
        &fx.env,
        fx.signers[0].clone(),
        fx.signers[1].clone(),
        fx.signers[2].clone(),
    ];
    fx.client.replace_policy(&new_signers, &3, &120);
    assert_eq!(fx.client.current_policy_version(), 2);
    assert_eq!(fx.client.get_policy(&1).state, PolicyState::Superseded);
    assert_eq!(fx.client.get_policy(&2).state, PolicyState::Active);

    // The pending request is bound to policy version 1 and its 2-of-3 threshold.
    fx.client.approve(&fx.signers[1], &request_id);
    assert!(fx.client.verify_seal(&request_id, &fx.hash(0x11)));

    // Cancelling a finalised request is rejected with an explicit error.
    assert_eq!(
        fx.client
            .try_cancel(&fx.signers[0], &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::CannotCancelFinalised)
    );
}

#[test]
fn cancellation_is_restricted_to_requester_or_admin() {
    let fx = SealFixture::new(2, 0);
    let request_id = fx.client.propose(&fx.signers[0], &fx.hash(0x77));
    let stranger = Address::generate(&fx.env);

    assert_eq!(
        fx.client
            .try_cancel(&stranger, &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::NotPolicyAdmin)
    );

    // Admin (not a policy signer) may cancel any open request.
    fx.client.cancel(&fx.admin, &request_id);
    assert_eq!(fx.client.get_request(&request_id).state, RequestState::Cancelled);
}

#[test]
fn single_signer_policy_finalises_on_propose() {
    let fx = SealFixture::new(1, 0);
    let evidence = fx.hash(0x12);
    let tampered = fx.hash(0x13);

    let request_id = fx.client.propose(&fx.signers[0], &evidence);
    let snapshot = fx.client.get_request(&request_id);
    assert_eq!(snapshot.state, RequestState::Finalised);
    assert_eq!(snapshot.approval_count, 1);
    assert_eq!(snapshot.threshold, 1);
    assert_eq!(fx.client.open_request_count(), 0);
    assert!(fx.client.has_approved(&request_id, &fx.signers[0]));

    assert!(fx.client.verify_seal(&request_id, &evidence));
    assert!(!fx.client.verify_seal(&request_id, &tampered));
    assert_eq!(
        fx.client
            .try_approve(&fx.signers[1], &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::RequestNotOpen)
    );
    assert_eq!(
        fx.client
            .try_cancel(&fx.signers[0], &request_id)
            .unwrap_err(),
        expected_error(HarvestaError::CannotCancelFinalised)
    );
}

#[test]
fn revoking_signer_invalidates_only_their_approvals_across_open_requests() {
    let fx = SealFixture::new(3, 0);
    let first_evidence = fx.hash(0x31);
    let second_evidence = fx.hash(0x32);

    // Request 1: s0 proposed, s1 approved (2 of 3).
    let first_id = fx.client.propose(&fx.signers[0], &first_evidence);
    fx.client.approve(&fx.signers[1], &first_id);
    // Request 2: s1 proposed, s2 approved (2 of 3).
    let second_id = fx.client.propose(&fx.signers[1], &second_evidence);
    fx.client.approve(&fx.signers[2], &second_id);
    assert_eq!(fx.client.open_request_count(), 2);

    fx.client.revoke_signer(&fx.signers[1]);

    assert!(fx.client.is_signer_revoked(&fx.signers[1]));
    assert!(!fx.client.is_signer_revoked(&fx.signers[0]));
    assert!(!fx.client.is_signer_revoked(&fx.signers[2]));

    // s1's approval is removed from both open requests while other approvals
    // and the open-request count remain intact.
    let first = fx.client.get_request(&first_id);
    assert_eq!(first.state, RequestState::Open);
    assert_eq!(first.approval_count, 1);
    assert!(fx.client.has_approved(&first_id, &fx.signers[0]));
    assert!(!fx.client.has_approved(&first_id, &fx.signers[1]));
    let second = fx.client.get_request(&second_id);
    assert_eq!(second.state, RequestState::Open);
    assert_eq!(second.approval_count, 1);
    assert!(fx.client.has_approved(&second_id, &fx.signers[2]));
    assert!(!fx.client.has_approved(&second_id, &fx.signers[1]));
    assert!(!fx.client.verify_seal(&first_id, &first_evidence));
    assert!(!fx.client.verify_seal(&second_id, &second_evidence));
    assert_eq!(fx.client.open_request_count(), 2);

    // Un-revoking allows s1 to approve again and complete both seals.
    fx.client.unrevoke_signer(&fx.signers[1]);
    assert!(!fx.client.is_signer_revoked(&fx.signers[1]));

    fx.client.approve(&fx.signers[1], &first_id);
    assert_eq!(fx.client.get_request(&first_id).state, RequestState::Open);
    fx.client.approve(&fx.signers[2], &first_id);
    assert!(fx.client.verify_seal(&first_id, &first_evidence));

    fx.client.approve(&fx.signers[0], &second_id);
    fx.client.approve(&fx.signers[1], &second_id);
    assert!(fx.client.verify_seal(&second_id, &second_evidence));
    assert_eq!(fx.client.open_request_count(), 0);
}
