//! Edge cases for cliffs, top-ups, pause, cancellation and rounding, run
//! against a real Stellar asset contract. Expected amounts are literals or
//! computed here, never read from the contract's own vesting functions.

use super::*;
use core::fmt::Debug;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec,
    xdr::{ScErrorCode, ScErrorType},
    Address, Env, IntoVal, InvokeError, Symbol, Val,
};

const T0: u64 = 1_700_000_000;
const FUNDS: i128 = 1_000_000_000_000;

struct Ctx {
    env: Env,
    admin: Address,
    funder: Address,
    recipient: Address,
    token: Address,
    contract: Address,
    client: EndowmentStreamClient<'static>,
}

impl Ctx {
    fn new() -> Self {
        Self::funded(FUNDS)
    }

    fn funded(funds: i128) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(T0);
        let admin = Address::generate(&env);
        let funder = Address::generate(&env);
        let recipient = Address::generate(&env);
        let token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        StellarAssetClient::new(&env, &token).mint(&funder, &funds);
        let contract = env.register(EndowmentStream, ());
        let client = EndowmentStreamClient::new(&env, &contract);
        client.initialize(&admin);
        client.add_supported_token(&token);
        Ctx {
            env,
            admin,
            funder,
            recipient,
            token,
            contract,
            client,
        }
    }

    /// Set the ledger to `T0 + offset` seconds.
    fn at(&self, offset: u64) {
        self.env.ledger().set_timestamp(T0 + offset);
    }

    fn stream(&self, total: i128, duration: u64) -> u64 {
        self.cliff_stream(total, 0, duration)
    }

    fn cliff_stream(&self, total: i128, cliff: u64, duration: u64) -> u64 {
        self.client.create_stream_with_cliff(
            &self.funder,
            &self.recipient,
            &self.token,
            &total,
            &T0,
            &(T0 + cliff),
            &(T0 + duration),
        )
    }

    fn claim(&self, id: u64) -> i128 {
        self.client.claim(&self.recipient, &id)
    }

    fn cancel(&self, id: u64) -> i128 {
        self.client.cancel(&self.funder, &id)
    }

    fn top_up(&self, id: u64, amount: i128) -> i128 {
        self.client.top_up(&self.funder, &id, &amount)
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(who)
    }

    /// Funder, recipient and contract balances.
    fn balances(&self) -> (i128, i128, i128) {
        (
            self.balance(&self.funder),
            self.balance(&self.recipient),
            self.balance(&self.contract),
        )
    }

    fn assert_claim_err(&self, id: u64, error: EndowmentError) {
        assert_err(self.client.try_claim(&self.recipient, &id), error);
    }
}

fn assert_err<T: Debug, C: Debug>(
    result: Result<Result<T, C>, Result<soroban_sdk::Error, InvokeError>>,
    error: EndowmentError,
) {
    assert_eq!(result.unwrap_err(), Ok(error.into()));
}

#[test]
fn cancel_splits_exactly_at_any_timestamp() {
    let start = T0 as i64;
    for (total, duration) in [(1_000_003_i128, 97_i64), (7, 1_000), (999_999_999, 86_401)] {
        let offsets = [
            -1,
            0,
            1,
            duration / 7,
            duration / 3,
            duration / 2,
            duration - 1,
            duration,
            duration + 1,
            duration * 1_000,
        ];
        for offset in offsets {
            let c = Ctx::new();
            let id = c.stream(total, duration as u64);
            c.env.ledger().set_timestamp((start + offset) as u64);
            let vested = total * i128::from(offset.clamp(0, duration)) / i128::from(duration);

            assert_eq!(c.cancel(id), total - vested);
            if vested > 0 {
                assert_eq!(c.claim(id), vested);
            }
            c.assert_claim_err(id, EndowmentError::StreamClosed);
            assert_eq!(c.balances(), (FUNDS - vested, vested, 0));
        }
    }
}

#[test]
fn incremental_claims_then_cancel_leave_no_dust() {
    let total = 1_000_003_i128;
    for cancel_at in [1, 2, 13, 29, 30, 53, 71, 88, 96, 97, 150] {
        let c = Ctx::new();
        let id = c.stream(total, 97);
        let mut paid = 0;
        for t in [1_u64, 2, 5, 13, 29, 30, 53, 71, 88, 96] {
            if t > cancel_at {
                break;
            }
            c.at(t);
            let vested = total * i128::from(t) / 97;
            assert_eq!(c.claim(id), vested - paid);
            paid = vested;
        }
        c.at(cancel_at);
        let vested = total * i128::from(cancel_at.min(97)) / 97;
        assert_eq!(c.cancel(id), total - vested);
        if vested > paid {
            assert_eq!(c.claim(id), vested - paid);
        }
        c.assert_claim_err(id, EndowmentError::StreamClosed);
        assert_eq!(c.balances(), (FUNDS - vested, vested, 0));
    }
}

#[test]
fn incremental_claims_to_the_end_pay_the_exact_total() {
    let c = Ctx::new();
    let id = c.stream(1_000, 7);
    // floor(1000 * t / 7) for t = 1..=7 is 142 285 428 571 714 857 1000.
    for (t, amount) in (1..).zip([142, 143, 143, 143, 143, 143, 143]) {
        c.at(t);
        assert_eq!(c.claim(id), amount);
        c.assert_claim_err(
            id,
            if t < 7 {
                EndowmentError::NothingToClaim
            } else {
                EndowmentError::StreamClosed
            },
        );
    }
    assert_eq!(c.balances(), (FUNDS - 1_000, 1_000, 0));
}

#[test]
fn cancel_before_start_and_after_end() {
    let c = Ctx::new();
    let early = c.client.create_stream(
        &c.funder,
        &c.recipient,
        &c.token,
        &500,
        &(T0 + 100),
        &(T0 + 200),
    );
    assert_eq!(c.cancel(early), 500);
    c.assert_claim_err(early, EndowmentError::StreamClosed);
    assert_eq!(c.balances(), (FUNDS, 0, 0));

    let late = c.stream(500, 100);
    c.at(1_000);
    assert_eq!(c.cancel(late), 0);
    assert_eq!(c.claim(late), 500);
    c.assert_claim_err(late, EndowmentError::StreamClosed);
    assert_eq!(c.balances(), (FUNDS - 500, 500, 0));
}

#[test]
fn cancelled_stream_keeps_the_vested_claim_and_rejects_misuse() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(40);
    let stranger = Address::generate(&c.env);
    assert_err(
        c.client.try_cancel(&stranger, &id),
        EndowmentError::Unauthorized,
    );
    assert_eq!(c.cancel(id), 600);
    assert_err(
        c.client.try_cancel(&c.funder, &id),
        EndowmentError::StreamClosed,
    );
    assert_err(
        c.client.try_claim(&stranger, &id),
        EndowmentError::Unauthorized,
    );
    c.at(1_000_000);
    assert_eq!(c.client.get_stream(&id).unwrap().total_amount, 400);
    assert_eq!(c.claim(id), 400);
    c.assert_claim_err(id, EndowmentError::StreamClosed);
    assert_eq!(c.balances(), (FUNDS - 400, 400, 0));
}

#[test]
fn cancel_right_after_a_claim_leaves_nothing_to_claim() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(33);
    assert_eq!(c.claim(id), 330);
    assert_eq!(c.cancel(id), 670);
    c.assert_claim_err(id, EndowmentError::StreamClosed);
    assert_eq!(c.balances(), (FUNDS - 330, 330, 0));
}

#[test]
fn unknown_stream_is_rejected() {
    let c = Ctx::new();
    let missing = EndowmentError::StreamNotFound;
    c.assert_claim_err(99, missing);
    assert_err(c.client.try_cancel(&c.funder, &99), missing);
    assert_err(c.client.try_top_up(&c.funder, &99, &1), missing);
}

#[test]
fn cliff_releases_everything_accrued_since_start() {
    // (cliff, time, vested) for 1_000 over 100 s.
    let cases = [
        (40, 39, 0),
        (40, 40, 400),
        (40, 41, 410),
        (0, 0, 0),
        (0, 1, 10),
        (100, 99, 0),
        (100, 100, 1_000),
    ];
    for (cliff, time, vested) in cases {
        let c = Ctx::new();
        let claimed = c.cliff_stream(1_000, cliff, 100);
        let cancelled = c.cliff_stream(1_000, cliff, 100);
        c.at(time);
        if vested > 0 {
            assert_eq!(c.claim(claimed), vested);
        } else {
            c.assert_claim_err(claimed, EndowmentError::NothingToClaim);
        }
        assert_eq!(c.cancel(cancelled), 1_000 - vested);
        if vested > 0 {
            assert_eq!(c.claim(cancelled), vested);
        }
        c.assert_claim_err(cancelled, EndowmentError::StreamClosed);
    }
}

#[test]
fn invalid_streams_and_a_second_initialize_are_rejected() {
    let c = Ctx::new();
    let (f, r, t) = (&c.funder, &c.recipient, &c.token);
    let end = T0 + 100;
    for amount in [0, -1] {
        assert_err(
            c.client.try_create_stream(f, r, t, &amount, &T0, &end),
            EndowmentError::InvalidAmount,
        );
    }
    let unsupported = Address::generate(&c.env);
    assert_err(
        c.client
            .try_create_stream(f, r, &unsupported, &5, &T0, &end),
        EndowmentError::UnsupportedToken,
    );
    let stranger = Address::generate(&c.env);
    assert_err(
        c.client.try_initialize(&stranger),
        EndowmentError::AlreadyInitialized,
    );
    assert_eq!(c.client.get_stream(&1), None);
    assert_eq!(c.balances(), (FUNDS, 0, 0));
}

#[test]
fn cliff_outside_the_schedule_is_rejected() {
    let c = Ctx::new();
    for (cliff, end) in [(T0 - 1, T0 + 100), (T0 + 101, T0 + 100), (T0, T0)] {
        let result = c.client.try_create_stream_with_cliff(
            &c.funder,
            &c.recipient,
            &c.token,
            &1_000,
            &T0,
            &cliff,
            &end,
        );
        assert_err(result, EndowmentError::InvalidSchedule);
    }
    assert_eq!(c.balances(), (FUNDS, 0, 0));
}

#[test]
fn top_up_keeps_vested_and_spreads_new_money_over_time_left() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(40);
    assert_eq!(c.top_up(id, 600), 1_600);
    assert_eq!(c.claim(id), 400);
    c.at(70);
    // 400 + 1200 * 30 / 60
    assert_eq!(c.claim(id), 600);
    c.at(99);
    // 400 + floor(1200 * 59 / 60) = 1580
    assert_eq!(c.claim(id), 580);
    assert_eq!(c.top_up(id, 50), 1_650);
    c.assert_claim_err(id, EndowmentError::NothingToClaim);
    c.at(100);
    assert_eq!(c.claim(id), 70);
    assert_eq!(c.balances(), (FUNDS - 1_650, 1_650, 0));
}

#[test]
fn top_up_before_start_and_before_cliff() {
    let c = Ctx::new();
    let future = c.client.create_stream(
        &c.funder,
        &c.recipient,
        &c.token,
        &1_000,
        &(T0 + 100),
        &(T0 + 200),
    );
    assert_eq!(c.top_up(future, 1_000), 2_000);
    c.at(150);
    assert_eq!(c.claim(future), 1_000);

    c.at(0);
    let cliffed = c.cliff_stream(1_000, 50, 100);
    c.at(20);
    c.top_up(cliffed, 800);
    c.at(49);
    c.assert_claim_err(cliffed, EndowmentError::NothingToClaim);
    c.at(50);
    // 200 accrued at 20 s, then 1600 * 30 / 80 = 600.
    assert_eq!(c.claim(cliffed), 800);
}

#[test]
fn two_top_ups_with_claims_and_cancel_leave_no_dust() {
    let c = Ctx::new();
    let id = c.stream(1_000_003, 97);
    c.at(10);
    assert_eq!(c.claim(id), 103_093);
    c.top_up(id, 7);
    c.at(31);
    // The top-up rounds 103_093.09 up to 103_094.
    // 103_094 + floor(896_916 * 21 / 87) = 319_590
    assert_eq!(c.claim(id), 216_497);
    c.top_up(id, 500_000);
    c.at(60);
    // 319_591 + floor(1_180_419 * 29 / 66) = 838_259
    assert_eq!(c.claim(id), 518_669);
    c.at(61);
    // 319_591 + floor(1_180_419 * 30 / 66) = 856_145
    assert_eq!(c.cancel(id), 1_500_010 - 856_145);
    assert_eq!(c.claim(id), 856_145 - 838_259);
    assert_eq!(c.balances(), (FUNDS - 856_145, 856_145, 0));
}

#[test]
fn cancel_in_the_same_second_returns_the_whole_top_up() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(25);
    c.top_up(id, 5_000);
    assert_eq!(c.cancel(id), 5_750);
    assert_eq!(c.claim(id), 250);
    assert_eq!(c.balances(), (FUNDS - 250, 250, 0));
}

#[test]
fn repeated_small_top_ups_never_hold_vesting_back() {
    // 100 units over 10_000 s vest one unit per 100 s. The funder adds one unit
    // every `step` seconds, often before a whole unit has accrued.
    for step in [1, 7, 99, 100, 101, 333] {
        let c = Ctx::new();
        let id = c.stream(100, 10_000);
        let mut paid = 0;
        for i in 1..=60 {
            let time = i * step;
            c.at(time);
            c.top_up(id, 1);
            if i % 20 == 0 {
                let untouched = 100 * i128::from(time.min(10_000)) / 10_000;
                paid += match c.client.try_claim(&c.recipient, &id) {
                    Ok(amount) => amount.unwrap(),
                    Err(error) => {
                        assert_eq!(error, Ok(EndowmentError::NothingToClaim.into()));
                        0
                    }
                };
                assert!(paid >= untouched, "step {step}, time {time}: {paid}");
            }
            if time + step >= 10_000 {
                break;
            }
        }
        c.cancel(id);
        if c.balance(&c.contract) > 0 {
            paid += c.claim(id);
        }
        assert_eq!(c.balances(), (FUNDS - paid, paid, 0));
    }
}

#[test]
fn rejected_top_ups_change_nothing() {
    let c = Ctx::new();
    let live = c.stream(1_000, 100);
    let cancelled = c.stream(1_000, 100);
    c.cancel(cancelled);
    c.at(10);

    let check = |funder: &Address, id: u64, amount: i128, error: EndowmentError| {
        let before = (c.balances(), c.client.get_stream(&id));
        assert_err(c.client.try_top_up(funder, &id, &amount), error);
        assert_eq!((c.balances(), c.client.get_stream(&id)), before);
    };
    let stranger = Address::generate(&c.env);
    check(&stranger, live, 1, EndowmentError::Unauthorized);
    check(&c.funder, live, 0, EndowmentError::InvalidAmount);
    check(&c.funder, live, -1, EndowmentError::InvalidAmount);
    check(&c.funder, live, i128::MAX, EndowmentError::InvalidAmount);
    check(&c.funder, cancelled, 1, EndowmentError::StreamClosed);
    c.client.remove_supported_token(&c.token);
    check(&c.funder, live, 1, EndowmentError::UnsupportedToken);
    c.client.add_supported_token(&c.token);
    c.at(100);
    check(&c.funder, live, 1, EndowmentError::StreamClosed);
}

#[test]
fn pause_blocks_money_movement_but_not_accrual() {
    let c = Ctx::new();
    assert!(!c.client.is_paused());
    let id = c.stream(1_000, 100);
    c.at(10);
    c.client.pause();
    c.client.pause();
    assert!(c.client.is_paused());

    let before = (c.balances(), c.client.get_stream(&id));
    let paused = EndowmentError::ContractPaused;
    let (f, r, t) = (&c.funder, &c.recipient, &c.token);
    assert_err(
        c.client.try_create_stream(f, r, t, &5, &T0, &(T0 + 100)),
        paused,
    );
    assert_err(
        c.client
            .try_create_stream_with_cliff(f, r, t, &5, &T0, &T0, &(T0 + 100)),
        paused,
    );
    assert_err(c.client.try_top_up(f, &id, &5), paused);
    assert_err(c.client.try_claim(r, &id), paused);
    assert_err(c.client.try_cancel(f, &id), paused);
    assert_eq!((c.balances(), c.client.get_stream(&id)), before);
    assert_eq!(c.client.get_stream(&(id + 1)), None);

    c.client.remove_supported_token(&c.token);
    assert!(!c.client.is_supported_token(&c.token));
    c.client.add_supported_token(&c.token);
    assert!(c.client.is_supported_token(&c.token));

    c.at(60);
    c.client.unpause();
    c.client.unpause();
    assert!(!c.client.is_paused());
    assert_eq!(c.claim(id), 600);
}

#[test]
fn removing_a_token_does_not_lock_running_streams() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(30);
    c.client.remove_supported_token(&c.token);
    assert_eq!(c.claim(id), 300);
    c.at(50);
    assert_eq!(c.cancel(id), 500);
    assert_eq!(c.claim(id), 200);
    assert_eq!(c.balances(), (FUNDS - 500, 500, 0));
}

#[test]
fn a_new_stream_is_stored_in_full_and_persistently() {
    let c = Ctx::new();
    let id = c.cliff_stream(1_000, 40, 100);
    let expected = Stream {
        id,
        funder: c.funder.clone(),
        recipient: c.recipient.clone(),
        token: c.token.clone(),
        total_amount: 1_000,
        claimed_amount: 0,
        start_time: T0,
        end_time: T0 + 100,
        cancelled: false,
        cliff_time: T0 + 40,
        accrued_amount: 0,
        accrued_at: T0,
    };
    assert_eq!(c.client.get_stream(&id), Some(expected));
    // A temporary entry would expire and lock the deposit.
    c.env.as_contract(&c.contract, || {
        assert!(c.env.storage().persistent().has(&DataKey::Stream(id)));
    });
}

#[test]
fn removing_one_token_keeps_the_others() {
    let c = Ctx::new();
    let other = Address::generate(&c.env);
    c.client.add_supported_token(&other);
    c.client.remove_supported_token(&other);
    assert!(!c.client.is_supported_token(&other));
    assert!(c.client.is_supported_token(&c.token));
}

#[test]
fn every_action_publishes_its_event() {
    let c = Ctx::new();
    // Events of the last call, as published by this contract only.
    let assert_event = |topics: Vec<Val>, data: Val| {
        assert_eq!(
            c.env.events().all().filter_by_contract(&c.contract),
            vec![&c.env, (c.contract.clone(), topics, data)]
        );
    };
    let name = |text: &str| Symbol::new(&c.env, text);
    let now: Val = (T0 + 10,).into_val(&c.env);

    let id = c.stream(1_000, 100);
    assert_event(
        (name("created"), id).into_val(&c.env),
        (c.funder.clone(), c.recipient.clone(), 1_000_i128).into_val(&c.env),
    );
    c.at(10);
    c.top_up(id, 7);
    assert_event(
        (name("topped_up"), id).into_val(&c.env),
        (c.funder.clone(), 7_i128).into_val(&c.env),
    );
    c.claim(id);
    assert_event(
        (name("claimed"), id).into_val(&c.env),
        (c.recipient.clone(), 100_i128).into_val(&c.env),
    );
    c.cancel(id);
    assert_event(
        (name("cancelled"), id).into_val(&c.env),
        907_i128.into_val(&c.env),
    );
    c.client.pause();
    assert_event((name("paused"),).into_val(&c.env), now);
    c.client.unpause();
    assert_event((name("unpaused"),).into_val(&c.env), now);
}

#[test]
fn every_protected_call_needs_a_signature() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(50);
    let before = (c.balances(), c.client.get_stream(&id));
    c.env.set_auths(&[]);
    let (f, r, t) = (&c.funder, &c.recipient, &c.token);
    // The host rejects a call that lacks the signature it requires.
    let rejected: Result<soroban_sdk::Error, InvokeError> = Ok(
        soroban_sdk::Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction),
    );
    let end = T0 + 100;
    assert_eq!(
        c.client.try_create_stream(f, r, t, &5, &T0, &end),
        Err(rejected)
    );
    assert_eq!(
        c.client
            .try_create_stream_with_cliff(f, r, t, &5, &T0, &T0, &end),
        Err(rejected)
    );
    assert_eq!(c.client.try_top_up(f, &id, &5), Err(rejected));
    assert_eq!(c.client.try_claim(r, &id), Err(rejected));
    assert_eq!(c.client.try_cancel(f, &id), Err(rejected));
    let other = Address::generate(&c.env);
    assert_eq!(c.client.try_add_supported_token(&other), Err(rejected));
    assert_eq!(c.client.try_remove_supported_token(t), Err(rejected));
    assert_eq!(c.client.try_pause(), Err(rejected));
    assert_eq!(c.client.try_unpause(), Err(rejected));
    assert_eq!((c.balances(), c.client.get_stream(&id)), before);
    assert!(!c.client.is_paused());
    assert!(!c.client.is_supported_token(&other));
    assert!(c.client.is_supported_token(t));
}

#[test]
fn the_right_party_signs_each_call() {
    let c = Ctx::new();
    let id = c.stream(1_000, 100);
    c.at(50);
    let signer = || c.env.auths()[0].0.clone();
    c.top_up(id, 10);
    assert_eq!(signer(), c.funder);
    c.claim(id);
    assert_eq!(signer(), c.recipient);
    c.cancel(id);
    assert_eq!(signer(), c.funder);
    c.client.pause();
    assert_eq!(signer(), c.admin);
}

#[test]
fn large_amounts_prorate_without_overflow() {
    // total = i128::MAX / 4 = 2^125 - 1, so total * elapsed does not fit.
    let total = i128::MAX / 4;
    let c = Ctx::funded(total);
    let id = c.stream(total, 1_000);
    c.at(250);
    let quarter = (1_i128 << 123) - 1;
    assert_eq!(c.claim(id), quarter);
    c.at(750);
    let three_quarters = 3 * (1_i128 << 123) - 1;
    assert_eq!(c.cancel(id), total - three_quarters);
    assert_eq!(c.claim(id), three_quarters - quarter);
    assert_eq!(
        c.balances(),
        (total - three_quarters, three_quarters, 0_i128)
    );
}

#[test]
fn very_long_schedule_does_not_overflow() {
    // The remainder term here exceeds i128::MAX before the division.
    let duration = u64::MAX - T0;
    let total = i128::from(duration) - 1;
    let c = Ctx::funded(total);
    let id = c.stream(total, duration);
    c.at(duration - 1);
    assert_eq!(c.claim(id), total - 1);
    assert_eq!(c.cancel(id), 1);
    assert_eq!(c.balances(), (1, total - 1, 0));
}

#[test]
fn draining_one_stream_leaves_another_whole() {
    let c = Ctx::new();
    let first = c.stream(1_000, 100);
    let second = c.stream(5_000, 100);
    c.at(30);
    assert_eq!(c.cancel(first), 700);
    assert_eq!(c.claim(first), 300);
    assert_eq!(c.balance(&c.contract), 5_000);
    c.at(100);
    assert_eq!(c.claim(second), 5_000);
    assert_eq!(c.balances(), (FUNDS - 5_300, 5_300, 0));
}

/// Independent model of one stream. All times are offsets from `T0`.
struct Model {
    total: i128,
    claimed: i128,
    accrued: i128,
    accrued_at: u64,
    cliff: u64,
    end: u64,
    cancelled: bool,
}

impl Model {
    fn accrued(&self, now: u64) -> i128 {
        let elapsed = i128::from(now.min(self.end).saturating_sub(self.accrued_at));
        let duration = i128::from(self.end - self.accrued_at);
        self.accrued + (self.total - self.accrued) * elapsed / duration
    }

    fn accrued_rounded_up(&self, now: u64) -> i128 {
        let elapsed = i128::from(now - self.accrued_at);
        let duration = i128::from(self.end - self.accrued_at);
        self.accrued + ((self.total - self.accrued) * elapsed + duration - 1) / duration
    }

    fn vested(&self, now: u64) -> i128 {
        if self.cancelled {
            self.total
        } else if now < self.cliff {
            0
        } else {
            self.accrued(now)
        }
    }
}

#[test]
fn random_sequences_match_an_independent_model() {
    let c = Ctx::new();
    let mut seed = 0x5eed_u64;
    let mut random = move |bound: u64| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
        (seed >> 33) % bound
    };
    let (mut in_funder, mut in_recipient) = (FUNDS, 0);

    for _ in 0..200 {
        // Each sequence starts where the previous one stopped the clock.
        let start = c.env.ledger().timestamp() - T0;
        let total = i128::from(random(10_000) + 1);
        let duration = random(500) + 1;
        let mut m = Model {
            total,
            claimed: 0,
            accrued: 0,
            accrued_at: start,
            cliff: start + random(duration + 1),
            end: start + duration,
            cancelled: false,
        };
        let id = c.client.create_stream_with_cliff(
            &c.funder,
            &c.recipient,
            &c.token,
            &total,
            &(T0 + start),
            &(T0 + m.cliff),
            &(T0 + m.end),
        );
        in_funder -= total;
        let mut now = start;

        for _ in 0..12 {
            match random(8) {
                0..=2 => {
                    now += random(duration / 4 + 2);
                    c.at(now);
                }
                3..=4 => {
                    let due = m.vested(now) - m.claimed;
                    if m.claimed >= m.total {
                        c.assert_claim_err(id, EndowmentError::StreamClosed);
                    } else if due == 0 {
                        c.assert_claim_err(id, EndowmentError::NothingToClaim);
                    } else {
                        assert_eq!(c.claim(id), due);
                        m.claimed += due;
                        in_recipient += due;
                    }
                }
                5..=6 => {
                    let amount = i128::from(random(1_000) + 1);
                    if m.cancelled || now >= m.end {
                        assert_err(
                            c.client.try_top_up(&c.funder, &id, &amount),
                            EndowmentError::StreamClosed,
                        );
                    } else {
                        if now > m.accrued_at {
                            m.accrued = m.accrued_rounded_up(now);
                            m.accrued_at = now;
                        }
                        m.total += amount;
                        in_funder -= amount;
                        assert_eq!(c.top_up(id, amount), m.total);
                    }
                }
                _ => {
                    if !m.cancelled {
                        let vested = m.vested(now);
                        assert_eq!(c.cancel(id), m.total - vested);
                        in_funder += m.total - vested;
                        m.total = vested;
                        m.cancelled = true;
                    }
                }
            }
            assert_eq!(c.balances(), (in_funder, in_recipient, m.total - m.claimed));
        }

        // Drain the stream so that each sequence ends at zero.
        now = now.max(m.end);
        c.at(now);
        let due = m.vested(now) - m.claimed;
        if due > 0 {
            assert_eq!(c.claim(id), due);
            in_recipient += due;
        }
        assert_eq!(c.balances(), (in_funder, in_recipient, 0));
        assert_eq!(in_funder + in_recipient, FUNDS);
    }
}
