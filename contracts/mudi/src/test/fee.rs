use super::*;
use crate::{fee::Fee, PaymentHeld};
use soroban_sdk::{testutils::Events as _, Event as _};

#[test]
fn the_new_lender_pays_the_fee_and_both_sides_share_it() {
    let s = Setup::new();
    let old_id = s.open_default();

    let new_id = s.refinance(&Refinance::by_lender_b(&s, old_id));

    // 2% of 5,000 is 100: 50 for lender A and 50 for Mudi.
    assert_eq!(
        s.balances(),
        [
            FUNDS + PRINCIPAL,
            FUNDS + 50 * UNIT,
            FUNDS - 5_100 * UNIT,
            0
        ]
    );
    assert_eq!(s.token.balance(&s.treasury), 50 * UNIT);
    assert_eq!(s.mudi.fee_bps(), FEE_BPS);
    // The fee is not part of what Ana owes.
    assert_eq!(s.mudi.payoff_amount(&new_id), PRINCIPAL);
}

#[test]
fn opening_and_repaying_have_no_fee() {
    let s = Setup::new();
    let loan_id = s.open_default();
    s.repay(loan_id, PRINCIPAL);

    assert_eq!(s.balances(), [FUNDS, FUNDS, FUNDS, 0]);
    assert_eq!(s.token.balance(&s.treasury), 0);
}

#[test]
fn max_payoff_limits_the_balance_without_the_fee() {
    let s = Setup::new();
    let old_id = s.open_default();

    s.refinance(&Refinance {
        max_payoff: PRINCIPAL,
        ..Refinance::by_lender_b(&s, old_id)
    });
}

#[test]
fn a_new_lender_that_signs_only_the_balance_moves_nothing() {
    let s = Setup::new();
    let old_id = s.open_default();
    let before = s.balances();
    let terms = Refinance {
        signed_total: PRINCIPAL,
        ..Refinance::by_lender_b(&s, old_id)
    };

    s.sign(&[terms.by_new_lender(&s), terms.by_borrower(&s)]);

    assert!(stopped_outside_mudi(terms.call(&s)));
    assert_eq!(s.balances(), before);
}

#[test]
fn a_new_lender_with_enough_for_the_balance_but_not_the_fee_moves_nothing() {
    let s = Setup::new();
    let old_id = s.open_default();
    let new_lender = Address::generate(&s.env);
    s.fund(&new_lender, 5_100 * UNIT - 1);
    let terms = Refinance {
        new_lender: new_lender.clone(),
        ..Refinance::by_lender_b(&s, old_id)
    };

    s.sign(&[terms.by_new_lender(&s), terms.by_borrower(&s)]);
    assert!(terms.call(&s).is_err());
    assert_eq!(s.token.balance(&s.treasury), 0);
    assert_eq!(s.mudi.payoff_amount(&old_id), PRINCIPAL);

    s.fund(&new_lender, 1);
    s.refinance(&terms);
    assert_eq!(s.token.balance(&new_lender), 0);
}

#[test]
fn a_fee_account_that_refuses_payment_cannot_stop_a_refinance() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.set_can_receive(&s.treasury, false);

    s.refinance(&Refinance::by_lender_b(&s, old_id));

    let held = PaymentHeld {
        loan_id: old_id,
        lender: s.treasury.clone(),
        amount: 50 * UNIT,
    };
    let events = s.env.events().all().filter_by_contract(&s.mudi.address);
    assert_eq!(
        events.events().first(),
        Some(&held.to_xdr(&s.env, &s.mudi.address))
    );
    assert_eq!(s.token.balance(&s.lender_a), FUNDS + 50 * UNIT);
    assert_eq!(s.mudi.held_amount(&s.treasury), 50 * UNIT);
    assert_eq!(s.token.balance(&s.mudi.address), 50 * UNIT);

    let to = Address::generate(&s.env);
    s.sign(&[Signature {
        signer: s.treasury.clone(),
        function: "claim",
        args: (s.treasury.clone(), to.clone()).into_val(&s.env),
        transfer: None,
    }]);
    s.mudi.claim(&s.treasury, &to);
    assert_eq!(s.token.balance(&to), 50 * UNIT);
    assert_eq!(s.token.balance(&s.mudi.address), 0);
}

#[test]
fn both_receivers_can_refuse_and_each_keeps_its_own_part() {
    let s = Setup::new();
    let old_id = s.open_default();
    s.set_can_receive(&s.lender_a, false);
    s.set_can_receive(&s.treasury, false);

    s.refinance(&Refinance::by_lender_b(&s, old_id));

    assert_eq!(s.mudi.held_amount(&s.lender_a), 5_050 * UNIT);
    assert_eq!(s.mudi.held_amount(&s.treasury), 50 * UNIT);
    assert_eq!(s.token.balance(&s.mudi.address), 5_100 * UNIT);
}

#[test]
fn a_lender_that_wins_a_borrower_and_loses_it_gets_a_share_back() {
    let s = Setup::new();
    let first = s.open_default();
    let second = s.refinance(&Refinance::by_lender_b(&s, first));

    s.refinance(&Refinance {
        new_lender: s.lender_a.clone(),
        ..Refinance::by_lender_b(&s, second)
    });

    assert_eq!(s.token.balance(&s.lender_b), FUNDS - 50 * UNIT);
    assert_eq!(s.token.balance(&s.treasury), 100 * UNIT);
}

#[test]
fn a_contract_without_fee_moves_only_the_balance() {
    let s = Setup::with_fee(0);
    let old_id = s.open_default();

    s.refinance(&Refinance {
        signed_total: PRINCIPAL,
        ..Refinance::by_lender_b(&s, old_id)
    });

    assert_eq!(
        s.balances(),
        [FUNDS + PRINCIPAL, FUNDS, FUNDS - PRINCIPAL, 0]
    );
    assert_eq!(s.token.balance(&s.treasury), 0);
}

#[test]
fn small_fees_round_down_and_the_lender_gets_the_extra_unit() {
    // Balance, lender's part, Mudi's part. The fee is 2%.
    for (payoff, to_lender, to_mudi) in [
        (0, 0, 0),
        (49, 0, 0),
        (50, 1, 0),
        (100, 1, 1),
        (150, 2, 1),
        (199, 2, 1),
    ] {
        let fee = Fee::on(payoff, FEE_BPS).ok().unwrap();
        assert_eq!((fee.to_lender, fee.to_mudi), (to_lender, to_mudi));
    }
    assert_eq!(
        Fee::on(i128::MAX / 100, FEE_BPS).err(),
        Some(Error::Overflow)
    );
}

#[test]
fn deploying_accepts_a_fee_of_up_to_5_percent() {
    Setup::with_fee(500);
}

#[test]
#[should_panic(expected = "Error(Contract, #15)")]
fn deploying_rejects_a_higher_fee() {
    Setup::with_fee(501);
}

#[test]
#[should_panic(expected = "Error(Contract, #14)")]
fn deploying_rejects_mudi_as_its_own_fee_account() {
    let s = Setup::new();
    let itself = Address::generate(&s.env);
    s.env.register_at(
        &itself,
        Mudi,
        (s.token.address.clone(), PERIOD, FEE_BPS, itself.clone()),
    );
}
