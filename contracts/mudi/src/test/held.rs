use super::*;
use crate::{LoanStatus, PaymentClaimed, PaymentHeld};
use soroban_sdk::{testutils::Events as _, Event as _};

/// What lender A is owed when its 5,000 loan moves at once: 5,000 and half of
/// the 100 fee.
const OWED_A: i128 = 5_050 * UNIT;

fn claim(s: &Setup, lender: &Address, to: &Address) -> CallResult<i128> {
    s.sign(&[Signature {
        signer: lender.clone(),
        function: "claim",
        args: (lender.clone(), to.clone()).into_val(&s.env),
        transfer: None,
    }]);
    s.mudi.try_claim(lender, to)
}

#[test]
fn a_lender_that_refuses_payment_cannot_stop_a_refinance() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.advance(10 * PERIOD);
    let payoff = s.mudi.payoff_amount(&old_id);
    let owed = payoff + lender_fee(payoff);
    let [ana, lender_a, lender_b, _] = s.balances();
    s.set_can_receive(&s.lender_a, false);

    let new_id = s.refinance(&Refinance::by_lender_b(&s, old_id));

    let held = PaymentHeld {
        loan_id: old_id,
        lender: s.lender_a.clone(),
        amount: owed,
    };
    let events = s.env.events().all().filter_by_contract(&s.mudi.address);
    assert_eq!(
        events.events().first(),
        Some(&held.to_xdr(&s.env, &s.mudi.address))
    );
    assert_eq!(
        s.balances(),
        [ana, lender_a, lender_b - payoff - whole_fee(payoff), owed]
    );
    assert_eq!(s.mudi.held_amount(&s.lender_a), owed);
    assert_eq!(s.mudi.get_loan(&old_id).status, LoanStatus::Refinanced);
    assert_eq!(s.mudi.payoff_amount(&old_id), 0);
    assert_eq!(s.mudi.get_loan(&new_id).lender, s.lender_b);
    assert_eq!(s.mudi.payoff_amount(&new_id), payoff);
}

#[test]
fn a_lender_that_refuses_payment_cannot_stop_repayments() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);

    for amount in [1_000 * UNIT, 4_000 * UNIT] {
        s.repay(loan_id, amount);
    }

    assert_eq!(s.mudi.get_loan(&loan_id).status, LoanStatus::Repaid);
    assert_eq!(s.mudi.held_amount(&s.lender_a), PRINCIPAL);
    assert_eq!(s.token.balance(&s.mudi.address), PRINCIPAL);
}

#[test]
fn a_lender_claims_its_money_once_at_the_address_it_picks() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);
    s.refinance(&Refinance::by_lender_b(&s, loan_id));
    let to = Address::generate(&s.env);

    assert_eq!(claim(&s, &s.lender_a, &to), Ok(Ok(OWED_A)));

    assert_eq!(
        s.env.events().all().filter_by_contract(&s.mudi.address),
        std::vec![PaymentClaimed {
            lender: s.lender_a.clone(),
            to: to.clone(),
            amount: OWED_A,
        }
        .to_xdr(&s.env, &s.mudi.address)]
    );
    assert_eq!(s.token.balance(&to), OWED_A);
    assert_eq!(s.token.balance(&s.mudi.address), 0);
    assert_eq!(s.mudi.held_amount(&s.lender_a), 0);
    assert_eq!(
        claim(&s, &s.lender_a, &to).unwrap_err().unwrap(),
        Error::NothingToClaim
    );
}

#[test]
fn only_the_lender_can_claim_its_money() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);
    s.refinance(&Refinance::by_lender_b(&s, loan_id));

    s.env.set_auths(&[]);
    assert!(stopped_outside_mudi(
        s.mudi.try_claim(&s.lender_a, &s.lender_b)
    ));
    assert_eq!(
        claim(&s, &s.lender_b, &s.lender_b).unwrap_err().unwrap(),
        Error::NothingToClaim
    );
    assert_eq!(s.mudi.held_amount(&s.lender_a), OWED_A);
}

#[test]
fn a_claim_that_cannot_be_delivered_stays_held() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);
    s.refinance(&Refinance::by_lender_b(&s, loan_id));

    assert!(claim(&s, &s.lender_a, &s.lender_a).is_err());

    assert_eq!(s.mudi.held_amount(&s.lender_a), OWED_A);
    s.set_can_receive(&s.lender_a, true);
    assert_eq!(claim(&s, &s.lender_a, &s.lender_a), Ok(Ok(OWED_A)));
    assert_eq!(s.token.balance(&s.lender_a), FUNDS - PRINCIPAL + OWED_A);
}

#[test]
fn the_same_signatures_work_whether_or_not_the_lender_can_receive() {
    for can_receive in [true, false] {
        let s = Setup::new();
        let loan_id = s.open_default();
        let terms = Refinance::by_lender_b(&s, loan_id);
        let signatures = [terms.by_new_lender(&s), terms.by_borrower(&s)];

        // The lender changes its account after the others have signed.
        s.set_can_receive(&s.lender_a, can_receive);
        s.sign(&signatures);
        terms.call(&s).unwrap().unwrap();

        let held = if can_receive { 0 } else { OWED_A };
        assert_eq!(s.mudi.held_amount(&s.lender_a), held);
        assert_eq!(s.token.balance(&s.mudi.address), held);
    }
}

#[test]
fn a_claim_cannot_send_the_money_back_to_mudi() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);
    s.refinance(&Refinance::by_lender_b(&s, loan_id));

    let result = claim(&s, &s.lender_a, &s.mudi.address);

    assert_eq!(result.unwrap_err().unwrap(), Error::InvalidRecipient);
    assert_eq!(s.mudi.held_amount(&s.lender_a), OWED_A);
}

#[test]
fn a_payer_without_funds_leaves_nothing_held() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);
    let terms = Refinance {
        new_lender: Address::generate(&s.env),
        ..Refinance::by_lender_b(&s, loan_id)
    };

    s.sign(&[terms.by_new_lender(&s), terms.by_borrower(&s)]);
    assert!(terms.call(&s).is_err());

    assert_eq!(s.mudi.held_amount(&s.lender_a), 0);
    assert_eq!(s.mudi.payoff_amount(&loan_id), PRINCIPAL);
}

#[test]
fn money_held_from_several_loans_adds_up_per_lender() {
    let s = Setup::new();
    let first = s.open_default();
    let second = s.open(&Open {
        lender: s.lender_b.clone(),
        ..Open::default_for(&s)
    });
    s.set_can_receive(&s.lender_a, false);
    s.set_can_receive(&s.lender_b, false);

    for (loan_id, amount) in [(first, 10), (first, 20), (second, 5)] {
        s.repay(loan_id, amount * UNIT);
    }

    assert_eq!(s.mudi.held_amount(&s.lender_a), 30 * UNIT);
    assert_eq!(s.mudi.held_amount(&s.lender_b), 5 * UNIT);
    let to = Address::generate(&s.env);
    assert_eq!(claim(&s, &s.lender_a, &to), Ok(Ok(30 * UNIT)));
    assert_eq!(s.token.balance(&s.mudi.address), 5 * UNIT);
}
