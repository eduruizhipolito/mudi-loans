use super::*;
use crate::{Loan, LoanStatus};

#[test]
fn opening_moves_the_principal_from_lender_to_borrower() {
    let s = Setup::new();

    let loan_id = s.open_default();

    assert_eq!(
        s.balances(),
        [FUNDS + PRINCIPAL, FUNDS - PRINCIPAL, FUNDS, 0]
    );
    assert_eq!(
        s.mudi.get_loan(&loan_id),
        Loan {
            lender: s.lender_a.clone(),
            borrower: s.ana.clone(),
            principal: PRINCIPAL,
            outstanding: PRINCIPAL,
            accrued_interest: 0,
            rate_bps: RATE_A,
            opened_at: START,
            due_at: DUE,
            accrued_until: START,
            status: LoanStatus::Active,
            previous_loan_id: None,
        }
    );
}

#[test]
fn each_loan_gets_its_own_id() {
    let s = Setup::new();
    let terms = Open {
        principal: UNIT,
        ..Open::default_for(&s)
    };

    assert_eq!(s.open(&terms), 1);
    assert_eq!(s.open(&terms), 2);
}

#[test]
fn opening_needs_the_borrower_signature() {
    let s = Setup::new();
    let terms = Open::default_for(&s);
    let before = s.balances();

    s.sign(&[terms.by_lender(&s)]);

    assert!(stopped_outside_mudi(terms.call(&s)));
    assert_eq!(s.balances(), before);
}

#[test]
fn opening_needs_the_lender_signature() {
    let s = Setup::new();
    let terms = Open::default_for(&s);
    let before = s.balances();

    s.sign(&[terms.by_borrower(&s)]);

    assert!(stopped_outside_mudi(terms.call(&s)));
    assert_eq!(s.balances(), before);
}

#[test]
fn opening_rejects_zero_and_negative_amounts() {
    let s = Setup::new();
    for principal in [0, -1, i128::MIN] {
        let terms = Open {
            principal,
            ..Open::default_for(&s)
        };
        assert_eq!(terms.rejection(&s), Error::InvalidAmount);
    }
}

#[test]
fn opening_accepts_only_rates_from_1_to_5000_bps() {
    let s = Setup::new();
    let at = |rate_bps| Open {
        principal: UNIT,
        rate_bps,
        ..Open::default_for(&s)
    };

    assert_eq!(at(0).rejection(&s), Error::InvalidRate);
    assert_eq!(at(5_001).rejection(&s), Error::InvalidRate);
    s.open(&at(1));
    s.open(&at(5_000));
}

#[test]
fn opening_rejects_a_due_date_that_is_not_in_the_future() {
    let s = Setup::new();
    for due_at in [0, START - 1, START] {
        let terms = Open {
            due_at,
            ..Open::default_for(&s)
        };
        assert_eq!(terms.rejection(&s), Error::InvalidDueDate);
    }
}

#[test]
fn opening_rejects_a_lender_that_is_also_the_borrower() {
    let s = Setup::new();
    let terms = Open {
        borrower: s.lender_a.clone(),
        ..Open::default_for(&s)
    };

    s.sign(&[terms.by_lender(&s)]);

    assert_eq!(terms.call(&s).unwrap_err().unwrap(), Error::SameParty);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn deploying_rejects_a_zero_length_period() {
    let s = Setup::new();
    s.env.register(
        Mudi,
        (s.token.address.clone(), 0u64, FEE_BPS, s.treasury.clone()),
    );
}
