use soroban_sdk::{contractevent, Address};

/// Anyone can find every offer for a loan by its number, whichever contract
/// published it.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferPublished {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub lender: Address,
    pub max_payoff: i128,
    pub rate_bps: u32,
    pub due_at: u64,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferCancelled {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub lender: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferAccepted {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub lender: Address,
    pub new_loan_id: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub lender: Address,
    pub amount: i128,
}
