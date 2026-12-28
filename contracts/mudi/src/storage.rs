use soroban_sdk::{contracttype, Address, Env};

use crate::{Error, Loan};

const LEDGERS_PER_DAY: u32 = 17_280;
const EXTEND_BELOW: u32 = 90 * LEDGERS_PER_DAY;
const EXTEND_TO: u32 = 120 * LEDGERS_PER_DAY;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Token,
    PeriodSeconds,
    FeeBps,
    Treasury,
    NextLoanId,
    Loan(u64),
    Held(Address),
}

pub fn initialize(
    env: &Env,
    token: &Address,
    period_seconds: u64,
    fee_bps: u32,
    treasury: &Address,
) {
    let instance = env.storage().instance();
    instance.set(&DataKey::Token, token);
    instance.set(&DataKey::PeriodSeconds, &period_seconds);
    instance.set(&DataKey::FeeBps, &fee_bps);
    instance.set(&DataKey::Treasury, treasury);
    instance.set(&DataKey::NextLoanId, &1u64);
    extend_instance(env);
}

pub fn token(env: &Env) -> Address {
    from_constructor(env, &DataKey::Token)
}

pub fn period_seconds(env: &Env) -> u64 {
    from_constructor(env, &DataKey::PeriodSeconds)
}

pub fn fee_bps(env: &Env) -> u32 {
    from_constructor(env, &DataKey::FeeBps)
}

/// The account that receives Mudi's part of each fee.
pub fn treasury(env: &Env) -> Address {
    from_constructor(env, &DataKey::Treasury)
}

pub fn load_loan(env: &Env, loan_id: u64) -> Result<Loan, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Loan(loan_id))
        .ok_or(Error::LoanNotFound)
}

pub fn save_loan(env: &Env, loan_id: u64, loan: &Loan) {
    let key = DataKey::Loan(loan_id);
    let persistent = env.storage().persistent();
    persistent.set(&key, loan);
    persistent.extend_ttl(&key, EXTEND_BELOW, EXTEND_TO);
    extend_instance(env);
}

/// Saves a loan under the next free id and returns that id.
pub fn add_loan(env: &Env, loan: &Loan) -> Result<u64, Error> {
    let loan_id: u64 = from_constructor(env, &DataKey::NextLoanId);
    let next = loan_id.checked_add(1).ok_or(Error::Overflow)?;
    env.storage().instance().set(&DataKey::NextLoanId, &next);
    save_loan(env, loan_id, loan);
    Ok(loan_id)
}

/// Payments kept for a lender whose account refused them.
pub fn held(env: &Env, lender: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Held(lender.clone()))
        .unwrap_or(0)
}

pub fn add_held(env: &Env, lender: &Address, amount: i128) -> Result<(), Error> {
    let total = held(env, lender)
        .checked_add(amount)
        .ok_or(Error::Overflow)?;
    let key = DataKey::Held(lender.clone());
    let persistent = env.storage().persistent();
    persistent.set(&key, &total);
    persistent.extend_ttl(&key, EXTEND_BELOW, EXTEND_TO);
    Ok(())
}

pub fn clear_held(env: &Env, lender: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::Held(lender.clone()));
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
