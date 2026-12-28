#![no_std]

mod errors;
mod events;
mod fee;
mod interest;
mod reference;
mod storage;
#[cfg(test)]
mod test;
mod types;

pub use errors::Error;
pub use events::{
    LoanOpened, LoanRefinanced, LoanRepaid, PaymentClaimed, PaymentHeld, PaymentMade,
};
pub use types::{Loan, LoanStatus};

use fee::Fee;
use soroban_sdk::{contract, contractimpl, panic_with_error, token::TokenClient, Address, Env};

const MAX_RATE_BPS: u32 = 5_000;
const MAX_FEE_BPS: u32 = 500;

#[contract]
pub struct Mudi;

#[contractimpl]
impl Mudi {
    /// Sets the asset every loan uses, the length of one interest period and
    /// the fee for moving a loan. None of them can change later.
    ///
    /// `treasury` receives Mudi's half of each fee. It has no other power.
    pub fn __constructor(
        env: Env,
        token: Address,
        period_seconds: u64,
        fee_bps: u32,
        treasury: Address,
    ) {
        if period_seconds == 0 {
            panic_with_error!(&env, Error::InvalidPeriod);
        }
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::InvalidFee);
        }
        if treasury == env.current_contract_address() {
            panic_with_error!(&env, Error::InvalidRecipient);
        }
        storage::initialize(&env, &token, period_seconds, fee_bps, &treasury);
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
        if principal <= 0 {
            return Err(Error::InvalidAmount);
        }
        check_terms(&env, &lender, &borrower, rate_bps, due_at)?;
        lender.require_auth();
        borrower.require_auth();

        let loan = new_loan(&env, &lender, &borrower, principal, rate_bps, due_at, None);
        let loan_id = storage::add_loan(&env, &loan)?;
        pay(&env, &lender, &borrower, principal);

        LoanOpened {
            loan_id,
            lender,
            borrower,
            principal,
            rate_bps,
            due_at,
        }
        .publish(&env);
        Ok(loan_id)
    }

    /// Pays the lender, interest first. Returns the balance left.
    pub fn repay(env: Env, borrower: Address, loan_id: u64, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        borrower.require_auth();

        let mut loan = active_loan(&env, loan_id, &borrower)?;
        let balance = loan.balance()?;
        if amount > balance {
            return Err(Error::Overpayment);
        }

        let interest_paid = amount.min(loan.accrued_interest);
        let principal_paid = amount - interest_paid;
        loan.accrued_interest -= interest_paid;
        loan.outstanding -= principal_paid;
        let left = balance - amount;
        if left == 0 {
            loan.status = LoanStatus::Repaid;
        }
        storage::save_loan(&env, loan_id, &loan);
        pay(&env, &borrower, &env.current_contract_address(), amount);
        deliver(&env, loan_id, &loan.lender, amount)?;

        PaymentMade {
            loan_id,
            amount,
            interest_paid,
            principal_paid,
        }
        .publish(&env);
        if left == 0 {
            LoanRepaid { loan_id }.publish(&env);
        }
        Ok(left)
    }

    /// Full balance as of the current ledger. Zero once the loan is closed.
    pub fn payoff_amount(env: Env, loan_id: u64) -> Result<i128, Error> {
        up_to_date_loan(&env, loan_id)?.balance()
    }

    /// The part of the balance, in basis points, that a new lender pays as a
    /// fee in `refinance`.
    pub fn fee_bps(env: Env) -> u32 {
        storage::fee_bps(&env)
    }

    /// Pays the current lender in full, closes the loan and opens a new one
    /// with `new_lender`. The current lender signs nothing.
    ///
    /// `new_lender` also pays the fee, half to the current lender and half to
    /// Mudi. The fee never becomes debt: the new loan is for the balance, which
    /// is what `max_payoff` limits.
    pub fn refinance(
        env: Env,
        new_lender: Address,
        borrower: Address,
        loan_id: u64,
        new_rate_bps: u32,
        new_due_at: u64,
        max_payoff: i128,
    ) -> Result<u64, Error> {
        check_terms(&env, &new_lender, &borrower, new_rate_bps, new_due_at)?;
        new_lender.require_auth();
        borrower.require_auth();

        let mut old = active_loan(&env, loan_id, &borrower)?;
        if old.lender == new_lender {
            return Err(Error::SameLender);
        }
        let payoff = old.balance()?;
        if payoff > max_payoff {
            return Err(Error::PayoffExceedsMax);
        }

        let fee = Fee::on(payoff, storage::fee_bps(&env))?;

        old.outstanding = 0;
        old.accrued_interest = 0;
        old.status = LoanStatus::Refinanced;
        storage::save_loan(&env, loan_id, &old);
        let new = new_loan(
            &env,
            &new_lender,
            &borrower,
            payoff,
            new_rate_bps,
            new_due_at,
            Some(loan_id),
        );
        let new_loan_id = storage::add_loan(&env, &new)?;
        let to_lender = payoff.checked_add(fee.to_lender).ok_or(Error::Overflow)?;
        let total = to_lender.checked_add(fee.to_mudi).ok_or(Error::Overflow)?;
        pay(&env, &new_lender, &env.current_contract_address(), total);
        deliver(&env, loan_id, &old.lender, to_lender)?;
        if fee.to_mudi > 0 {
            deliver(&env, loan_id, &storage::treasury(&env), fee.to_mudi)?;
        }

        LoanRefinanced {
            previous_loan_id: loan_id,
            loan_id: new_loan_id,
            previous_lender: old.lender,
            lender: new_lender,
            borrower,
            payoff,
            fee_to_lender: fee.to_lender,
            fee_to_mudi: fee.to_mudi,
            rate_bps: new_rate_bps,
            due_at: new_due_at,
        }
        .publish(&env);
        Ok(new_loan_id)
    }

    /// Sends a lender the payments its account refused, to the address it picks.
    pub fn claim(env: Env, lender: Address, to: Address) -> Result<i128, Error> {
        lender.require_auth();
        let mudi = env.current_contract_address();
        if to == mudi {
            return Err(Error::InvalidRecipient);
        }
        let amount = storage::held(&env, &lender);
        if amount == 0 {
            return Err(Error::NothingToClaim);
        }
        storage::clear_held(&env, &lender);
        pay(&env, &mudi, &to, amount);

        PaymentClaimed { lender, to, amount }.publish(&env);
        Ok(amount)
    }

    /// What a lender can take with `claim`.
    pub fn held_amount(env: Env, lender: Address) -> i128 {
        storage::held(&env, &lender)
    }

    /// The loan as last written. Interest since then shows in `payoff_amount`.
    pub fn get_loan(env: Env, loan_id: u64) -> Result<Loan, Error> {
        storage::load_loan(&env, loan_id)
    }
}

fn check_terms(
    env: &Env,
    lender: &Address,
    borrower: &Address,
    rate_bps: u32,
    due_at: u64,
) -> Result<(), Error> {
    if lender == borrower {
        return Err(Error::SameParty);
    }
    if rate_bps == 0 || rate_bps > MAX_RATE_BPS {
        return Err(Error::InvalidRate);
    }
    if due_at <= env.ledger().timestamp() {
        return Err(Error::InvalidDueDate);
    }
    Ok(())
}

fn new_loan(
    env: &Env,
    lender: &Address,
    borrower: &Address,
    principal: i128,
    rate_bps: u32,
    due_at: u64,
    previous_loan_id: Option<u64>,
) -> Loan {
    let now = env.ledger().timestamp();
    Loan {
        lender: lender.clone(),
        borrower: borrower.clone(),
        principal,
        outstanding: principal,
        accrued_interest: 0,
        rate_bps,
        opened_at: now,
        due_at,
        accrued_until: now,
        status: LoanStatus::Active,
        previous_loan_id,
    }
}

fn up_to_date_loan(env: &Env, loan_id: u64) -> Result<Loan, Error> {
    let mut loan = storage::load_loan(env, loan_id)?;
    if loan.status == LoanStatus::Active {
        loan.accrue(env.ledger().timestamp(), storage::period_seconds(env))?;
    }
    Ok(loan)
}

/// A signature only proves control of an address, so the borrower who signed
/// must also be the one who owes this loan.
fn active_loan(env: &Env, loan_id: u64, borrower: &Address) -> Result<Loan, Error> {
    let loan = up_to_date_loan(env, loan_id)?;
    if loan.status != LoanStatus::Active {
        return Err(Error::LoanNotActive);
    }
    if loan.borrower != *borrower {
        return Err(Error::NotBorrower);
    }
    Ok(loan)
}

/// Passes on money that Mudi received earlier in this same call. If the
/// account refuses it, Mudi keeps it for that account instead of failing, so
/// nobody can trap a borrower by making an account unable to receive.
///
/// The transfer carries the loan's number, so a lender with many loans can
/// match each payment from the asset's events alone.
///
/// The payer always signs a transfer to Mudi. If it signed one to the lender,
/// a refusal would need a different signature.
fn deliver(env: &Env, loan_id: u64, to: &Address, amount: i128) -> Result<(), Error> {
    let delivered = TokenClient::new(env, &storage::token(env)).try_transfer(
        &env.current_contract_address(),
        reference::with_number(env, to, loan_id),
        &amount,
    );
    if let Ok(Ok(())) = delivered {
        return Ok(());
    }

    storage::add_held(env, to, amount)?;
    PaymentHeld {
        loan_id,
        lender: to.clone(),
        amount,
    }
    .publish(env);
    Ok(())
}

fn pay(env: &Env, from: &Address, to: &Address, amount: i128) {
    TokenClient::new(env, &storage::token(env)).transfer(from, to, &amount);
}
