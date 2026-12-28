use soroban_sdk::{contractevent, Address};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanOpened {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub lender: Address,
    #[topic]
    pub borrower: Address,
    pub principal: i128,
    pub rate_bps: u32,
    pub due_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentMade {
    #[topic]
    pub loan_id: u64,
    pub amount: i128,
    pub interest_paid: i128,
    pub principal_paid: i128,
}

/// An account refused a payment, so Mudi keeps it until `claim`. `lender` is
/// Mudi's own fee account when the payment was its part of a fee.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentHeld {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub lender: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentClaimed {
    #[topic]
    pub lender: Address,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanRepaid {
    #[topic]
    pub loan_id: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanRefinanced {
    #[topic]
    pub previous_loan_id: u64,
    #[topic]
    pub loan_id: u64,
    pub previous_lender: Address,
    pub lender: Address,
    pub borrower: Address,
    pub payoff: i128,
    /// Paid by the new lender on top of `payoff`, to each of the two.
    pub fee_to_lender: i128,
    pub fee_to_mudi: i128,
    pub rate_bps: u32,
    pub due_at: u64,
}
