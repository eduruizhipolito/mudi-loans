use super::*;
use crate::{LoanOpened, LoanRefinanced, LoanRepaid, PaymentMade};
use soroban_sdk::{testutils::Events as _, Event as _};

#[test]
fn the_contract_holds_nothing_while_lenders_can_receive() {
    let s = Setup::new();
    let held = || s.token.balance(&s.mudi.address);

    let first = s.open_default();
    assert_eq!(held(), 0);
    s.advance(5 * PERIOD);
    s.repay(first, 800 * UNIT);
    assert_eq!(held(), 0);
    let second = s.refinance(&Refinance::by_lender_b(&s, first));
    assert_eq!(held(), 0);
    s.advance(5 * PERIOD);
    s.repay(second, s.mudi.payoff_amount(&second));
    assert_eq!(held(), 0);
}

#[test]
fn every_operation_emits_its_event() {
    let s = Setup::new();
    let contract = &s.mudi.address;
    let emitted = || s.env.events().all().filter_by_contract(contract);

    let first = s.open_default();
    assert_eq!(
        emitted(),
        std::vec![LoanOpened {
            loan_id: first,
            lender: s.lender_a.clone(),
            borrower: s.ana.clone(),
            principal: PRINCIPAL,
            rate_bps: RATE_A,
            due_at: DUE,
        }
        .to_xdr(&s.env, contract)]
    );

    s.advance(PERIOD);
    s.repay(first, ONE_PERIOD_INTEREST + UNIT);
    assert_eq!(
        emitted(),
        std::vec![PaymentMade {
            loan_id: first,
            amount: ONE_PERIOD_INTEREST + UNIT,
            interest_paid: ONE_PERIOD_INTEREST,
            principal_paid: UNIT,
        }
        .to_xdr(&s.env, contract)]
    );

    let payoff = PRINCIPAL - UNIT;
    let second = s.refinance(&Refinance::by_lender_b(&s, first));
    assert_eq!(
        emitted(),
        std::vec![LoanRefinanced {
            previous_loan_id: first,
            loan_id: second,
            previous_lender: s.lender_a.clone(),
            lender: s.lender_b.clone(),
            borrower: s.ana.clone(),
            payoff,
            fee_to_lender: lender_fee(payoff),
            fee_to_mudi: whole_fee(payoff) - lender_fee(payoff),
            rate_bps: RATE_B,
            due_at: DUE,
        }
        .to_xdr(&s.env, contract)]
    );

    s.repay(second, payoff);
    assert_eq!(
        emitted(),
        std::vec![
            PaymentMade {
                loan_id: second,
                amount: payoff,
                interest_paid: 0,
                principal_paid: payoff,
            }
            .to_xdr(&s.env, contract),
            LoanRepaid { loan_id: second }.to_xdr(&s.env, contract),
        ]
    );
}

#[test]
fn a_balance_too_large_to_calculate_is_an_error_not_a_wrong_number() {
    let s = Setup::new();
    let huge = i128::MAX / 2;
    s.fund(&s.lender_a, huge);
    let loan_id = s.open(&Open {
        principal: huge,
        ..Open::default_for(&s)
    });

    s.advance(PERIOD);

    assert_eq!(
        s.mudi.try_payoff_amount(&loan_id).unwrap_err().unwrap(),
        Error::Overflow
    );
}

#[test]
fn a_loan_and_the_contract_stay_live_for_months() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    let s = Setup::new();
    let loan_id = s.open_default();
    let ninety_days = 90 * 17_280;

    s.env.as_contract(&s.mudi.address, || {
        let storage = s.env.storage();
        assert!(storage.instance().get_ttl() >= ninety_days);
        assert!(
            storage
                .persistent()
                .get_ttl(&crate::storage::DataKey::Loan(loan_id))
                >= ninety_days
        );
    });
}
