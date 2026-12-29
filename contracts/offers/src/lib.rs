#![no_std]
//! Open offers to take over a loan in Mudi.
//!
//! Each lender deploys its own copy, which holds only that lender's money. The
//! copy is the lender that Mudi sees, so it can take over a loan while the
//! person or company behind it is away. The borrower does not need to trust this
//! contract: their signature covers the exact call to Mudi, which still checks
//! the terms and pays the previous lender in full.

mod errors;
mod events;
mod storage;
#[cfg(test)]
mod test;

/// The code of Mudi on testnet. The build fails if the file changes.
mod mudi {
    soroban_sdk::contractimport!(
        file = "../../deployments/mudi.wasm",
        sha256 = "c7d41a7b1c355e6e74ccdec22aaf605a41ae7f458d574033ce3725ca120a8752"
    );
}

pub use errors::Error;
pub use events::{OfferAccepted, OfferCancelled, OfferPublished, Withdrawn};

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractimpl, contracttype, symbol_short,
    token::TokenClient,
    vec, Address, Env, IntoVal,
};

const BPS: i128 = 10_000;

/// Terms that stay open until `expires_at`, or until the lender cancels.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    /// The highest balance the lender will take over.
    pub max_payoff: i128,
    pub rate_bps: u32,
    /// When the new loan is due.
    pub due_at: u64,
    pub expires_at: u64,
    /// `max_payoff` and the fee on it, already in this contract.
    pub reserved: i128,
}

#[contract]
pub struct Offers;

#[contractimpl]
impl Offers {
    /// Sets whose offers these are, for which Mudi and in which asset. None of
    /// them can change later.
    pub fn __constructor(env: Env, lender: Address, mudi: Address, token: Address) {
        storage::initialize(&env, &lender, &mudi, &token);
    }

    /// Offers to take over one loan, and moves in the money for it.
    ///
    /// A loan has one borrower for life, so choosing the loan is choosing who
    /// to lend to. Returns the amount set aside.
    pub fn publish(
        env: Env,
        loan_id: u64,
        max_payoff: i128,
        rate_bps: u32,
        due_at: u64,
        expires_at: u64,
    ) -> Result<i128, Error> {
        let lender = storage::lender(&env);
        lender.require_auth();
        if expires_at <= env.ledger().timestamp() || due_at <= expires_at {
            return Err(Error::InvalidExpiry);
        }
        if storage::offer(&env, loan_id).is_some() {
            return Err(Error::AlreadyOffered);
        }
        let mudi = mudi::Client::new(&env, &storage::mudi(&env));
        let payoff = mudi.payoff_amount(&loan_id);
        if payoff == 0 {
            return Err(Error::LoanNotActive);
        }
        if payoff > max_payoff {
            return Err(Error::PayoffExceedsMax);
        }

        let reserved = with_fee(max_payoff, mudi.fee_bps())?;
        let offer = Offer {
            max_payoff,
            rate_bps,
            due_at,
            expires_at,
            reserved,
        };
        storage::add_offer(&env, loan_id, &offer)?;
        TokenClient::new(&env, &storage::token(&env)).transfer(
            &lender,
            env.current_contract_address(),
            &reserved,
        );

        OfferPublished {
            loan_id,
            lender,
            max_payoff,
            rate_bps,
            due_at,
            expires_at,
        }
        .publish(&env);
        Ok(reserved)
    }

    /// Moves the borrower's loan here on the offered terms. Returns the number
    /// of the new loan.
    ///
    /// Only the borrower signs. The signature includes the call to Mudi inside
    /// this one, with the rate, the due date and `max_payoff`, the highest
    /// balance the borrower accepts.
    pub fn accept(
        env: Env,
        borrower: Address,
        loan_id: u64,
        max_payoff: i128,
    ) -> Result<u64, Error> {
        borrower.require_auth();
        let offer = storage::take_offer(&env, loan_id)?;
        if env.ledger().timestamp() >= offer.expires_at {
            return Err(Error::OfferExpired);
        }
        let address = storage::mudi(&env);
        let mudi = mudi::Client::new(&env, &address);
        let payoff = mudi.payoff_amount(&loan_id);
        if payoff > offer.max_payoff {
            return Err(Error::PayoffExceedsMax);
        }

        let this = env.current_contract_address();
        let total = with_fee(payoff, mudi.fee_bps())?;
        // Mudi collects the money itself, so this approves that one transfer.
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: storage::token(&env),
                    fn_name: symbol_short!("transfer"),
                    args: (this.clone(), address, total).into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);
        let new_loan_id = mudi.refinance(
            &this,
            &borrower,
            &loan_id,
            &offer.rate_bps,
            &offer.due_at,
            &max_payoff,
        );

        OfferAccepted {
            loan_id,
            lender: storage::lender(&env),
            new_loan_id,
        }
        .publish(&env);
        Ok(new_loan_id)
    }

    /// Withdraws an offer, expired or not, and returns its money.
    pub fn cancel(env: Env, loan_id: u64) -> Result<i128, Error> {
        let lender = storage::lender(&env);
        lender.require_auth();
        let offer = storage::take_offer(&env, loan_id)?;
        pay_lender(&env, &lender, offer.reserved);

        OfferCancelled { loan_id, lender }.publish(&env);
        Ok(offer.reserved)
    }

    /// Sends the lender everything that is not set aside for an open offer:
    /// what borrowers have paid and what accepted offers did not use.
    pub fn withdraw(env: Env) -> Result<i128, Error> {
        let lender = storage::lender(&env);
        lender.require_auth();
        let amount = available(&env);
        if amount == 0 {
            return Err(Error::NothingToWithdraw);
        }
        pay_lender(&env, &lender, amount);

        Withdrawn { lender, amount }.publish(&env);
        Ok(amount)
    }

    /// Sends the lender the payments that this contract could not receive and
    /// Mudi kept for it.
    pub fn claim(env: Env) -> i128 {
        let lender = storage::lender(&env);
        lender.require_auth();
        mudi::Client::new(&env, &storage::mudi(&env))
            .claim(&env.current_contract_address(), &lender)
    }

    /// The open offer for a loan. It may have expired.
    pub fn get_offer(env: Env, loan_id: u64) -> Option<Offer> {
        storage::offer(&env, loan_id)
    }

    /// What the lender can take with `withdraw`.
    pub fn available(env: Env) -> i128 {
        available(&env)
    }

    pub fn lender(env: Env) -> Address {
        storage::lender(&env)
    }
}

/// A balance plus the fee on it, rounded down as Mudi does.
fn with_fee(payoff: i128, fee_bps: u32) -> Result<i128, Error> {
    let fee = payoff
        .checked_mul(i128::from(fee_bps))
        .ok_or(Error::Overflow)?
        / BPS;
    payoff.checked_add(fee).ok_or(Error::Overflow)
}

fn available(env: &Env) -> i128 {
    TokenClient::new(env, &storage::token(env)).balance(&env.current_contract_address())
        - storage::reserved(env)
}

fn pay_lender(env: &Env, lender: &Address, amount: i128) {
    TokenClient::new(env, &storage::token(env)).transfer(
        &env.current_contract_address(),
        lender,
        &amount,
    );
}
