use crate::{Error, Loan};

const BPS: i128 = 10_000;
const PERIODS_PER_YEAR: i128 = 365;
const DENOMINATOR: i128 = BPS * PERIODS_PER_YEAR;

impl Loan {
    /// Adds the interest of every whole period completed since the last count.
    ///
    /// The clock moves by whole periods, not to `now`. Otherwise a tiny payment
    /// just before each period ends would keep interest from ever accruing.
    pub(crate) fn accrue(&mut self, now: u64, period_seconds: u64) -> Result<(), Error> {
        let elapsed = now.saturating_sub(self.accrued_until);
        let periods = elapsed / period_seconds;

        let interest = simple_interest(self.outstanding, self.rate_bps, periods)?;
        self.accrued_interest = self
            .accrued_interest
            .checked_add(interest)
            .ok_or(Error::Overflow)?;
        self.accrued_until += periods * period_seconds;
        Ok(())
    }

    pub(crate) fn balance(&self) -> Result<i128, Error> {
        self.outstanding
            .checked_add(self.accrued_interest)
            .ok_or(Error::Overflow)
    }
}

/// Simple interest rounded up, so the lender never loses a fraction of a unit.
fn simple_interest(principal: i128, rate_bps: u32, periods: u64) -> Result<i128, Error> {
    principal
        .checked_mul(i128::from(rate_bps))
        .and_then(|value| value.checked_mul(i128::from(periods)))
        .and_then(|value| value.checked_add(DENOMINATOR - 1))
        .map(|value| value / DENOMINATOR)
        .ok_or(Error::Overflow)
}
