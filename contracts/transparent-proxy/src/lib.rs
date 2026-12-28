#![no_std]

//! Soroban's transparent upgrade boundary.
//!
//! Soroban does not provide EVM-style `delegatecall`: a contract invocation
//! always reads and writes the callee's storage. Consequently, a separate
//! forwarding contract cannot preserve the implementation's state. This
//! contract uses Soroban's native WASM replacement instead. The contract ID
//! and all instance/persistent storage remain unchanged while the executable
//! is replaced, which gives callers transparent upgrades without state loss.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, Address,
    BytesN, Env,
};

const ADMIN: soroban_sdk::Symbol = symbol_short!("ADMIN");
const IMPLEMENTATION: soroban_sdk::Symbol = symbol_short!("WASM");
const VERSION: soroban_sdk::Symbol = symbol_short!("VERSION");
const PENDING: soroban_sdk::Symbol = symbol_short!("PENDING");
const APPLIED: soroban_sdk::Symbol = symbol_short!("APPLIED");

/// Minimum delay between scheduling an upgrade and activating it.
pub const MIN_UPGRADE_DELAY_SECONDS: u64 = 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
pub enum ProxyError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    SameImplementation = 4,
    DelayNotElapsed = 5,
    UpgradeAlreadyPending = 6,
    NoPendingUpgrade = 7,
    UpgradeCancelled = 8,
    UpgradeAlreadyApplied = 9,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ProxyConfig {
    pub admin: Address,
    pub implementation: BytesN<32>,
    pub version: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PendingUpgrade {
    pub implementation: BytesN<32>,
    pub executable_at: u64,
    pub cancelled: bool,
}

#[contract]
pub struct TransparentProxy;

#[contractimpl]
impl TransparentProxy {
    /// Initializes the stable upgrade boundary once.
    ///
    /// `implementation` is the hash of the WASM currently installed at this
    /// contract address. The admin must authorize initialization.
    pub fn initialize(env: Env, admin: Address, implementation: BytesN<32>) {
        if env.storage().instance().has(&ADMIN) {
            panic_with_error!(&env, ProxyError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&ADMIN, &admin);
        env.storage()
            .instance()
            .set(&IMPLEMENTATION, &implementation);
        env.storage().instance().set(&VERSION, &1_u32);
        env.events().publish((symbol_short!("Init"),), admin);
    }

    /// Queues an upgrade to `new_implementation` after the timelock delay.
    ///
    /// Only the admin may schedule an upgrade. The upgrade becomes executable
    /// at `ledger timestamp + MIN_UPGRADE_DELAY_SECONDS`.
    pub fn schedule_upgrade(env: Env, new_implementation: BytesN<32>) {
        let admin = Self::admin(&env);
        admin.require_auth();

        let current: BytesN<32> = env
            .storage()
            .instance()
            .get(&IMPLEMENTATION)
            .unwrap_or_else(|| panic_with_error!(&env, ProxyError::NotInitialized));
        if current == new_implementation {
            panic_with_error!(&env, ProxyError::SameImplementation);
        }
        if env.storage().instance().has(&PENDING) {
            panic_with_error!(&env, ProxyError::UpgradeAlreadyPending);
        }
        if let Some(applied) = env
            .storage()
            .instance()
            .get::<_, BytesN<32>>(&APPLIED)
        {
            if applied == new_implementation {
                panic_with_error!(&env, ProxyError::UpgradeAlreadyApplied);
            }
        }

        let executable_at = env
            .ledger()
            .timestamp()
            .saturating_add(MIN_UPGRADE_DELAY_SECONDS);
        let pending = PendingUpgrade {
            implementation: new_implementation.clone(),
            executable_at,
            cancelled: false,
        };
        env.storage().instance().set(&PENDING, &pending);
        env.events().publish(
            (symbol_short!("Scheduled"),),
            (new_implementation, executable_at),
        );
    }

    /// Activates the queued upgrade once the timelock delay has elapsed.
    ///
    /// Soroban applies this replacement only after the invocation succeeds;
    /// therefore the metadata update and executable change are atomic.
    pub fn activate_upgrade(env: Env) {
        let pending: PendingUpgrade = env
            .storage()
            .instance()
            .get(&PENDING)
            .unwrap_or_else(|| panic_with_error!(&env, ProxyError::NoPendingUpgrade));
        if pending.cancelled {
            panic_with_error!(&env, ProxyError::UpgradeCancelled);
        }
        if env.ledger().timestamp() < pending.executable_at {
            panic_with_error!(&env, ProxyError::DelayNotElapsed);
        }

        let current: BytesN<32> = env
            .storage()
            .instance()
            .get(&IMPLEMENTATION)
            .unwrap_or_else(|| panic_with_error!(&env, ProxyError::NotInitialized));
        if current == pending.implementation {
            panic_with_error!(&env, ProxyError::SameImplementation);
        }
        if let Some(applied) = env
            .storage()
            .instance()
            .get::<_, BytesN<32>>(&APPLIED)
        {
            if applied == pending.implementation {
                panic_with_error!(&env, ProxyError::UpgradeAlreadyApplied);
            }
        }

        let version: u32 = env.storage().instance().get(&VERSION).unwrap_or(1);
        let next_version = version.saturating_add(1);
        env.storage()
            .instance()
            .set(&IMPLEMENTATION, &pending.implementation);
        env.storage().instance().set(&VERSION, &next_version);
        env.storage()
            .instance()
            .set(&APPLIED, &pending.implementation);
        env.storage().instance().remove(&PENDING);
        env.events().publish(
            (symbol_short!("Upgraded"), current),
            (pending.implementation.clone(), next_version),
        );
        env.deployer()
            .update_current_contract_wasm(pending.implementation);
    }

    /// Cancels a queued upgrade so it can never be activated.
    pub fn cancel_upgrade(env: Env) {
        let admin = Self::admin(&env);
        admin.require_auth();

        let mut pending: PendingUpgrade = env
            .storage()
            .instance()
            .get(&PENDING)
            .unwrap_or_else(|| panic_with_error!(&env, ProxyError::NoPendingUpgrade));
        if pending.cancelled {
            panic_with_error!(&env, ProxyError::UpgradeCancelled);
        }
        pending.cancelled = true;
        env.storage().instance().set(&PENDING, &pending);
        env.events()
            .publish((symbol_short!("Cancelled"),), pending.implementation);
    }

    pub fn get_pending_upgrade(env: Env) -> Option<PendingUpgrade> {
        env.storage().instance().get(&PENDING)
    }

    pub fn get_config(env: Env) -> ProxyConfig {
        ProxyConfig {
            admin: Self::admin(&env),
            implementation: env
                .storage()
                .instance()
                .get(&IMPLEMENTATION)
                .unwrap_or_else(|| panic_with_error!(&env, ProxyError::NotInitialized)),
            version: env.storage().instance().get(&VERSION).unwrap_or(1),
        }
    }

    pub fn get_admin(env: Env) -> Address {
        Self::admin(&env)
    }

    fn admin(env: &Env) -> Address {
        env.storage()
            .instance()
            .get(&ADMIN)
            .unwrap_or_else(|| panic_with_error!(env, ProxyError::NotInitialized))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, Address, BytesN, Env};

    fn hash(env: &Env, value: u8) -> BytesN<32> {
        BytesN::from_array(env, &[value; 32])
    }

    #[test]
    fn initialization_persists_proxy_metadata() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        let wasm = hash(&env, 1);

        client.initialize(&admin, &wasm);

        assert_eq!(client.get_admin(), admin);
        assert_eq!(
            client.get_config(),
            ProxyConfig {
                admin,
                implementation: wasm,
                version: 1
            }
        );
    }

    #[test]
    fn initialization_is_one_time() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        client.initialize(&admin, &hash(&env, 1));

        let result = client.try_initialize(&admin, &hash(&env, 2));
        assert!(result.is_err());
    }

    #[test]
    fn schedule_then_activate_after_delay_updates_implementation() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        let initial = hash(&env, 1);
        let next = hash(&env, 2);
        client.initialize(&admin, &initial);

        env.ledger().set_timestamp(1_000);
        client.schedule_upgrade(&next);

        let pending = client.get_pending_upgrade().unwrap();
        assert_eq!(pending.implementation, next);
        assert_eq!(pending.executable_at, 1_000 + MIN_UPGRADE_DELAY_SECONDS);
        assert!(!pending.cancelled);

        env.ledger()
            .set_timestamp(1_000 + MIN_UPGRADE_DELAY_SECONDS);
        client.activate_upgrade();

        let config = client.get_config();
        assert_eq!(config.implementation, next);
        assert_eq!(config.version, 2);
        assert!(client.get_pending_upgrade().is_none());
    }

    #[test]
    fn activation_before_eta_is_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        client.initialize(&admin, &hash(&env, 1));

        env.ledger().set_timestamp(1_000);
        client.schedule_upgrade(&hash(&env, 2));

        env.ledger()
            .set_timestamp(1_000 + MIN_UPGRADE_DELAY_SECONDS - 1);
        let result = client.try_activate_upgrade();
        assert!(result.is_err());
        assert_eq!(client.get_config().version, 1);
    }

    #[test]
    fn activation_cannot_be_replayed_after_execution() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        client.initialize(&admin, &hash(&env, 1));

        env.ledger().set_timestamp(1_000);
        client.schedule_upgrade(&hash(&env, 2));
        env.ledger()
            .set_timestamp(1_000 + MIN_UPGRADE_DELAY_SECONDS);
        client.activate_upgrade();

        let replay = client.try_activate_upgrade();
        assert!(replay.is_err());
        assert_eq!(client.get_config().version, 2);
    }

    #[test]
    fn activation_after_cancel_is_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        client.initialize(&admin, &hash(&env, 1));

        env.ledger().set_timestamp(1_000);
        client.schedule_upgrade(&hash(&env, 2));
        client.cancel_upgrade();

        env.ledger()
            .set_timestamp(1_000 + MIN_UPGRADE_DELAY_SECONDS);
        let result = client.try_activate_upgrade();
        assert!(result.is_err());
        assert_eq!(client.get_config().version, 1);
    }

    #[test]
    fn non_admin_cannot_schedule_or_cancel() {
        let env = Env::default();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        let attacker = Address::generate(&env);

        env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: &admin,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract: &id,
                fn_name: "initialize",
                args: (admin.clone(), hash(&env, 1)).into_val(&env),
                sub_invokes: &[],
            },
        }]);
        client.initialize(&admin, &hash(&env, 1));

        env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: &attacker,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract: &id,
                fn_name: "schedule_upgrade",
                args: (hash(&env, 2),).into_val(&env),
                sub_invokes: &[],
            },
        }]);
        let schedule = client.try_schedule_upgrade(&hash(&env, 2));
        assert!(schedule.is_err());

        env.mock_all_auths();
        env.ledger().set_timestamp(1_000);
        client.schedule_upgrade(&hash(&env, 2));

        env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: &attacker,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract: &id,
                fn_name: "cancel_upgrade",
                args: ().into_val(&env),
                sub_invokes: &[],
            },
        }]);
        let cancel = client.try_cancel_upgrade();
        assert!(cancel.is_err());
    }

    #[test]
    fn scheduling_same_implementation_is_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        let wasm = hash(&env, 1);
        client.initialize(&admin, &wasm);

        let result = client.try_schedule_upgrade(&wasm);
        assert!(result.is_err());
    }

    #[test]
    fn scheduling_while_pending_is_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register_contract(None, TransparentProxy);
        let client = TransparentProxyClient::new(&env, &id);
        let admin = Address::generate(&env);
        client.initialize(&admin, &hash(&env, 1));

        env.ledger().set_timestamp(1_000);
        client.schedule_upgrade(&hash(&env, 2));

        let result = client.try_schedule_upgrade(&hash(&env, 3));
        assert!(result.is_err());
    }
}
