use soroban_sdk::contracttype;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Token,
    PeriodSeconds,
    NextLoanId,
    Loan(u64),
}
