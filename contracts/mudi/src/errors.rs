use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidPeriod = 1,
    InvalidAmount = 2,
    InvalidRate = 3,
    InvalidDueDate = 4,
    SameParty = 5,
    SameLender = 6,
    LoanNotFound = 7,
    LoanNotActive = 8,
    NotBorrower = 9,
    Overpayment = 10,
    PayoffExceedsMax = 11,
    Overflow = 12,
    NothingToClaim = 13,
    InvalidRecipient = 14,
    InvalidFee = 15,
}
