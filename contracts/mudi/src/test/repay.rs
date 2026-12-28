use super::*;
use crate::LoanStatus;

#[test]
fn a_payment_covers_interest_before_principal() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.advance(PERIOD);

    let left = s.repay(loan_id, ONE_PERIOD_INTEREST - 1);

    let loan = s.mudi.get_loan(&loan_id);
    assert_eq!(left, PRINCIPAL + 1);
    assert_eq!((loan.outstanding, loan.accrued_interest), (PRINCIPAL, 1));

    let left = s.repay(loan_id, 1 + 1_000 * UNIT);

    let loan = s.mudi.get_loan(&loan_id);
    assert_eq!(left, PRINCIPAL - 1_000 * UNIT);
    assert_eq!(
        (loan.outstanding, loan.accrued_interest),
        (PRINCIPAL - 1_000 * UNIT, 0)
    );
}

#[test]
fn a_payment_reaches_the_lender_in_the_same_call() {
    let s = Setup::new();
    let loan_id = s.open_default();
    let [ana, lender_a, lender_b, contract] = s.balances();

    s.repay(loan_id, 700 * UNIT);

    assert_eq!(
        s.balances(),
        [ana - 700 * UNIT, lender_a + 700 * UNIT, lender_b, contract]
    );
}

#[test]
fn interest_after_a_payment_uses_the_lower_principal() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.repay(loan_id, 2_500 * UNIT);

    s.advance(365 * PERIOD);

    assert_eq!(s.mudi.payoff_amount(&loan_id), 2_500 * UNIT + 1_000 * UNIT);
}

#[test]
fn paying_the_exact_balance_closes_the_loan() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.advance(10 * PERIOD);

    let left = s.repay(loan_id, s.mudi.payoff_amount(&loan_id));

    let loan = s.mudi.get_loan(&loan_id);
    assert_eq!(left, 0);
    assert_eq!(loan.status, LoanStatus::Repaid);
    assert_eq!(loan.principal, PRINCIPAL);
    s.advance(10 * PERIOD);
    assert_eq!(s.mudi.payoff_amount(&loan_id), 0);
}

#[test]
fn paying_more_than_the_balance_is_rejected() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.advance(PERIOD);
    let before = s.balances();

    let payment = Repay::by_ana(&s, loan_id, s.mudi.payoff_amount(&loan_id) + 1);

    assert_eq!(payment.rejection(&s), Error::Overpayment);
    assert_eq!(s.balances(), before);
}

#[test]
fn zero_and_negative_payments_are_rejected() {
    let s = Setup::new();
    let loan_id = s.open_default();
    for amount in [0, -1, i128::MIN] {
        let payment = Repay::by_ana(&s, loan_id, amount);
        assert_eq!(payment.rejection(&s), Error::InvalidAmount);
    }
}

#[test]
fn a_repaid_loan_takes_no_more_payments() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.repay(loan_id, PRINCIPAL);

    let payment = Repay::by_ana(&s, loan_id, 1);

    assert_eq!(payment.rejection(&s), Error::LoanNotActive);
}

#[test]
fn a_payment_needs_the_borrower_signature() {
    let s = Setup::new();
    let loan_id = s.open_default();
    let before = s.balances();
    let payment = Repay::by_ana(&s, loan_id, UNIT);

    s.sign(&[]);

    assert!(stopped_outside_mudi(payment.call(&s)));
    assert_eq!(s.balances(), before);
}

#[test]
fn only_the_loan_borrower_can_repay_it() {
    let s = Setup::new();
    let loan_id = s.open_default();

    let payment = Repay {
        borrower: s.lender_b.clone(),
        ..Repay::by_ana(&s, loan_id, UNIT)
    };

    assert_eq!(payment.rejection(&s), Error::NotBorrower);
}
