use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    LoanNotActive = 1,
    PayoffExceedsMax = 2,
    InvalidExpiry = 3,
    AlreadyOffered = 4,
    NoOffer = 5,
    OfferExpired = 6,
    NothingToWithdraw = 7,
    Overflow = 8,
}
