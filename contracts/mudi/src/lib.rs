#![no_std]
#![allow(unused_variables)]

mod errors;
mod events;
mod storage;
#[cfg(test)]
mod test;
mod types;

pub use errors::Error;
pub use events::{LoanOpened, LoanRefinanced, LoanRepaid, PaymentMade};
pub use types::{Loan, LoanStatus};

use soroban_sdk::{contract, contractimpl, Address, Env};

#[contract]
pub struct Mudi;

#[contractimpl]
impl Mudi {
    /// Sets the asset every loan uses and the length of one interest period.
    pub fn __constructor(env: Env, token: Address, period_seconds: u64) {
        todo!()
    }

    /// Moves `principal` from the lender to the borrower and opens a loan.
    ///
    /// By signing, the lender also accepts that any other lender may later pay
    /// the full balance and close this loan without asking again.
    pub fn open_loan(
        env: Env,
        lender: Address,
        borrower: Address,
        principal: i128,
        rate_bps: u32,
        due_at: u64,
    ) -> Result<u64, Error> {
        todo!()
    }

    /// Pays the lender, interest first. Returns the balance left.
    pub fn repay(env: Env, borrower: Address, loan_id: u64, amount: i128) -> Result<i128, Error> {
        todo!()
    }

    /// Full balance as of the current ledger. Zero once the loan is closed.
    pub fn payoff_amount(env: Env, loan_id: u64) -> Result<i128, Error> {
        todo!()
    }

    /// Pays the current lender in full, closes the loan and opens a new one
    /// with `new_lender`. The current lender signs nothing.
    pub fn refinance(
        env: Env,
        new_lender: Address,
        borrower: Address,
        loan_id: u64,
        new_rate_bps: u32,
        new_due_at: u64,
        max_payoff: i128,
    ) -> Result<u64, Error> {
        todo!()
    }

    pub fn get_loan(env: Env, loan_id: u64) -> Result<Loan, Error> {
        todo!()
    }
}
