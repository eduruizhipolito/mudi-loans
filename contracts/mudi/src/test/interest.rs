use super::*;

#[test]
fn balance_grows_only_when_a_period_completes() {
    let s = Setup::new();
    let loan_id = s.open_default();

    assert_eq!(s.mudi.payoff_amount(&loan_id), PRINCIPAL);
    s.advance(PERIOD - 1);
    assert_eq!(s.mudi.payoff_amount(&loan_id), PRINCIPAL);
    s.advance(1);
    assert_eq!(
        s.mudi.payoff_amount(&loan_id),
        PRINCIPAL + ONE_PERIOD_INTEREST
    );
    s.advance(PERIOD - 1);
    assert_eq!(
        s.mudi.payoff_amount(&loan_id),
        PRINCIPAL + ONE_PERIOD_INTEREST
    );
}

#[test]
fn a_full_year_adds_exactly_the_annual_rate() {
    let s = Setup::new();
    let loan_id = s.open_default();

    s.advance(365 * PERIOD);

    assert_eq!(s.mudi.payoff_amount(&loan_id), PRINCIPAL + 2_000 * UNIT);
}

#[test]
fn interest_is_simple_and_keeps_accruing_after_the_due_date() {
    let s = Setup::new();
    let loan_id = s.open_default();

    s.advance(3 * 365 * PERIOD);

    assert_eq!(s.mudi.payoff_amount(&loan_id), PRINCIPAL + 6_000 * UNIT);
}

#[test]
fn rounding_favors_the_lender_by_less_than_one_unit() {
    let s = Setup::new();
    let loan_id = s.open(&Open {
        principal: 1,
        rate_bps: 1,
        ..Open::default_for(&s)
    });

    s.advance(PERIOD);

    assert_eq!(s.mudi.payoff_amount(&loan_id), 2);
}

#[test]
fn paying_mid_period_does_not_restart_the_interest_clock() {
    let s = Setup::new();
    let loan_id = s.open_default();

    s.advance(PERIOD - 1);
    s.repay(loan_id, 1);
    s.advance(1);

    assert_eq!(
        s.mudi.payoff_amount(&loan_id),
        PRINCIPAL - 1 + ONE_PERIOD_INTEREST
    );
}

#[test]
fn an_unknown_loan_is_reported() {
    let s = Setup::new();

    assert_eq!(
        s.mudi.try_payoff_amount(&9).unwrap_err().unwrap(),
        Error::LoanNotFound
    );
    assert_eq!(
        s.mudi.try_get_loan(&9).unwrap_err().unwrap(),
        Error::LoanNotFound
    );
}
