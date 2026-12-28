use crate::Error;

const BPS: i128 = 10_000;

/// What a new lender pays on top of the balance when a loan moves.
pub struct Fee {
    /// For the lender that loses the borrower.
    pub to_lender: i128,
    /// For Mudi.
    pub to_mudi: i128,
}

impl Fee {
    /// Rounds the fee down. If it does not split evenly, the lender gets the
    /// extra unit.
    pub fn on(payoff: i128, fee_bps: u32) -> Result<Self, Error> {
        let total = payoff
            .checked_mul(i128::from(fee_bps))
            .ok_or(Error::Overflow)?
            / BPS;
        let to_mudi = total / 2;
        Ok(Self {
            to_lender: total - to_mudi,
            to_mudi,
        })
    }
}
