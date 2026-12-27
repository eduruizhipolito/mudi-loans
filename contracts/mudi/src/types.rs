use soroban_sdk::{contracttype, Address};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum LoanStatus {
    Active,
    Repaid,
    Refinanced,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Loan {
    pub lender: Address,
    pub borrower: Address,
    /// Amount the loan was opened with. Never changes.
    pub principal: i128,
    /// Principal still owed.
    pub outstanding: i128,
    /// Interest already added to the balance and not yet paid.
    pub accrued_interest: i128,
    /// Nominal annual rate in basis points.
    pub rate_bps: u32,
    pub opened_at: u64,
    pub due_at: u64,
    /// End of the last whole period already counted in `accrued_interest`.
    pub accrued_until: u64,
    pub status: LoanStatus,
    /// The loan this one paid off, if it was opened by `refinance`.
    pub previous_loan_id: Option<u64>,
}
