use super::*;
use crate::{Loan, LoanStatus};

#[test]
fn refinancing_pays_the_exact_balance_and_opens_the_new_loan() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.advance(10 * PERIOD);
    s.repay(old_id, 1_000 * UNIT);
    s.advance(PERIOD / 2);
    let payoff = s.mudi.payoff_amount(&old_id);
    let [ana, lender_a, lender_b, contract] = s.balances();

    let new_id = s.refinance(&Refinance::by_lender_b(&s, old_id));

    assert_eq!(
        s.balances(),
        [
            ana,
            lender_a + payoff + lender_fee(payoff),
            lender_b - payoff - whole_fee(payoff),
            contract
        ]
    );
    let old = s.mudi.get_loan(&old_id);
    assert_eq!(old.status, LoanStatus::Refinanced);
    assert_eq!(s.mudi.payoff_amount(&old_id), 0);
    let now = s.env.ledger().timestamp();
    assert_eq!(
        s.mudi.get_loan(&new_id),
        Loan {
            lender: s.lender_b.clone(),
            borrower: s.ana.clone(),
            principal: payoff,
            outstanding: payoff,
            accrued_interest: 0,
            rate_bps: RATE_B,
            opened_at: now,
            due_at: DUE,
            accrued_until: now,
            status: LoanStatus::Active,
            previous_loan_id: Some(old_id),
        }
    );
}

#[test]
fn refinancing_works_without_the_previous_lender_signature() {
    let s = Setup::new();
    let old_id = s.open_default();
    let terms = Refinance::by_lender_b(&s, old_id);

    s.sign(&[terms.by_new_lender(&s), terms.by_borrower(&s)]);
    terms.call(&s).unwrap().unwrap();

    let signers: StdVec<Address> = s.env.auths().into_iter().map(|(who, _)| who).collect();
    assert_eq!(signers.len(), 2);
    assert!(signers.contains(&s.lender_b));
    assert!(signers.contains(&s.ana));
}

#[test]
fn refinancing_needs_the_borrower_signature() {
    let s = Setup::new();
    let old_id = s.open_default();
    let terms = Refinance::by_lender_b(&s, old_id);
    let before = s.balances();

    s.sign(&[terms.by_new_lender(&s)]);

    assert!(stopped_outside_mudi(terms.call(&s)));
    assert_eq!(s.balances(), before);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);
}

#[test]
fn refinancing_needs_the_new_lender_signature() {
    let s = Setup::new();
    let old_id = s.open_default();
    let terms = Refinance::by_lender_b(&s, old_id);
    let before = s.balances();

    s.sign(&[terms.by_borrower(&s)]);

    assert!(stopped_outside_mudi(terms.call(&s)));
    assert_eq!(s.balances(), before);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);
}

#[test]
fn a_stranger_cannot_refinance_someone_elses_loan() {
    let s = Setup::new();
    let old_id = s.open_default();
    let stranger = Address::generate(&s.env);

    let terms = Refinance {
        borrower: stranger,
        ..Refinance::by_lender_b(&s, old_id)
    };

    assert_eq!(terms.rejection(&s), Error::NotBorrower);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);
}

#[test]
fn a_balance_above_max_payoff_moves_nothing() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.advance(PERIOD);
    let before = s.balances();
    let payoff = s.mudi.payoff_amount(&old_id);
    let at = |max_payoff| Refinance {
        max_payoff,
        ..Refinance::by_lender_b(&s, old_id)
    };

    assert_eq!(at(payoff - 1).rejection(&s), Error::PayoffExceedsMax);
    assert_eq!(s.balances(), before);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);
    s.refinance(&at(payoff));
}

#[test]
fn a_new_lender_without_funds_moves_nothing() {
    let s = Setup::new();
    let old_id = s.open_default();
    let before = s.balances();
    let terms = Refinance {
        new_lender: Address::generate(&s.env),
        ..Refinance::by_lender_b(&s, old_id)
    };

    s.sign(&[terms.by_new_lender(&s), terms.by_borrower(&s)]);

    assert!(terms.call(&s).is_err());
    assert_eq!(s.balances(), before);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);
    assert_eq!(
        s.mudi.try_get_loan(&(old_id + 1)).unwrap_err().unwrap(),
        Error::LoanNotFound
    );
}

#[test]
fn a_loan_cannot_be_refinanced_twice() {
    let s = Setup::new();
    let old_id = s.open_default();
    let terms = Refinance::by_lender_b(&s, old_id);
    s.refinance(&terms);

    assert_eq!(terms.rejection(&s), Error::LoanNotActive);
}

#[test]
fn a_refinanced_loan_takes_no_more_payments() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.refinance(&Refinance::by_lender_b(&s, old_id));

    let payment = Repay::by_ana(&s, old_id, UNIT);

    assert_eq!(payment.rejection(&s), Error::LoanNotActive);
}

#[test]
fn a_repaid_loan_cannot_be_refinanced() {
    let s = Setup::new();
    let old_id = s.open_default();
    let terms = Refinance::by_lender_b(&s, old_id);
    s.repay(old_id, PRINCIPAL);

    assert_eq!(terms.rejection(&s), Error::LoanNotActive);
}

#[test]
fn the_same_lender_cannot_refinance_its_own_loan() {
    let s = Setup::new();
    let old_id = s.open_default();

    let terms = Refinance {
        new_lender: s.lender_a.clone(),
        ..Refinance::by_lender_b(&s, old_id)
    };

    assert_eq!(terms.rejection(&s), Error::SameLender);
}

#[test]
fn the_borrower_cannot_become_the_lender() {
    let s = Setup::new();
    let old_id = s.open_default();
    let terms = Refinance {
        new_lender: s.ana.clone(),
        ..Refinance::by_lender_b(&s, old_id)
    };

    s.sign(&[terms.by_new_lender(&s)]);

    assert_eq!(terms.call(&s).unwrap_err().unwrap(), Error::SameParty);
}

#[test]
fn the_new_terms_follow_the_same_limits() {
    let s = Setup::new();
    let old_id = s.open_default();
    let offer = Refinance::by_lender_b(&s, old_id);

    for rate_bps in [0, 5_001] {
        let terms = Refinance {
            rate_bps,
            ..offer.clone()
        };
        assert_eq!(terms.rejection(&s), Error::InvalidRate);
    }
    let terms = Refinance {
        due_at: START,
        ..offer
    };
    assert_eq!(terms.rejection(&s), Error::InvalidDueDate);
}

#[test]
fn two_refinances_in_a_row_keep_the_chain() {
    let s = Setup::new();
    let first = s.open_default();
    let second = s.refinance(&Refinance::by_lender_b(&s, first));
    s.advance(PERIOD);

    let third = s.refinance(&Refinance {
        new_lender: s.lender_a.clone(),
        ..Refinance::by_lender_b(&s, second)
    });

    assert_eq!(s.mudi.get_loan(&third).previous_loan_id, Some(second));
    assert_eq!(s.mudi.get_loan(&second).previous_loan_id, Some(first));
    assert_eq!(s.mudi.get_loan(&first).previous_loan_id, None);
}

#[test]
fn a_period_that_ends_after_signing_stops_the_refinance() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.advance(PERIOD - 1);
    let signed_early = Refinance::by_lender_b(&s, old_id);
    let before = s.balances();

    s.sign(&[signed_early.by_new_lender(&s), signed_early.by_borrower(&s)]);
    s.advance(1);

    assert!(stopped_outside_mudi(signed_early.call(&s)));
    assert_eq!(s.balances(), before);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);

    s.refinance(&Refinance::by_lender_b(&s, old_id));
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Refinanced);
}

#[test]
fn a_payment_after_signing_stops_the_refinance() {
    let s = Setup::new();
    let old_id = s.open_default();
    let signed_early = Refinance::by_lender_b(&s, old_id);
    s.repay(old_id, UNIT);

    s.sign(&[signed_early.by_new_lender(&s), signed_early.by_borrower(&s)]);

    assert!(stopped_outside_mudi(signed_early.call(&s)));
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Active);
}
