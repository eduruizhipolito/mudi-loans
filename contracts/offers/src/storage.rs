use soroban_sdk::{contracttype, Address, Env};

use crate::{Error, Offer};

const LEDGERS_PER_DAY: u32 = 17_280;
const EXTEND_BELOW: u32 = 90 * LEDGERS_PER_DAY;
const EXTEND_TO: u32 = 120 * LEDGERS_PER_DAY;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Lender,
    Mudi,
    Token,
    /// Money set aside for all the open offers.
    Reserved,
    Offer(u64),
}

pub fn initialize(env: &Env, lender: &Address, mudi: &Address, token: &Address) {
    let instance = env.storage().instance();
    instance.set(&DataKey::Lender, lender);
    instance.set(&DataKey::Mudi, mudi);
    instance.set(&DataKey::Token, token);
    instance.set(&DataKey::Reserved, &0i128);
    extend_instance(env);
}

pub fn lender(env: &Env) -> Address {
    from_constructor(env, &DataKey::Lender)
}

pub fn mudi(env: &Env) -> Address {
    from_constructor(env, &DataKey::Mudi)
}

pub fn token(env: &Env) -> Address {
    from_constructor(env, &DataKey::Token)
}

pub fn reserved(env: &Env) -> i128 {
    from_constructor(env, &DataKey::Reserved)
}

pub fn offer(env: &Env, loan_id: u64) -> Option<Offer> {
    env.storage().persistent().get(&DataKey::Offer(loan_id))
}

/// Saves the offer and sets its money aside.
pub fn add_offer(env: &Env, loan_id: u64, offer: &Offer) -> Result<(), Error> {
    let total = reserved(env)
        .checked_add(offer.reserved)
        .ok_or(Error::Overflow)?;
    env.storage().instance().set(&DataKey::Reserved, &total);
    let key = DataKey::Offer(loan_id);
    let persistent = env.storage().persistent();
    persistent.set(&key, offer);
    persistent.extend_ttl(&key, EXTEND_BELOW, EXTEND_TO);
    extend_instance(env);
    Ok(())
}

/// Removes the offer and frees its money.
pub fn take_offer(env: &Env, loan_id: u64) -> Result<Offer, Error> {
    let offer = offer(env, loan_id).ok_or(Error::NoOffer)?;
    env.storage().persistent().remove(&DataKey::Offer(loan_id));
    let left = reserved(env) - offer.reserved;
    env.storage().instance().set(&DataKey::Reserved, &left);
    extend_instance(env);
    Ok(offer)
}

/// The constructor writes these keys and nothing removes them.
fn from_constructor<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(
    env: &Env,
    key: &DataKey,
) -> T {
    env.storage().instance().get(key).unwrap()
}

/// Covers the contract code as well as the instance.
fn extend_instance(env: &Env) {
    env.storage().instance().extend_ttl(EXTEND_BELOW, EXTEND_TO);
}
