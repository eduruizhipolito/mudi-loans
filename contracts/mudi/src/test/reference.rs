use super::*;
use crate::reference::with_number;
use soroban_sdk::{
    testutils::Events as _,
    xdr::{ContractEventBody, ScVal},
    TryFromVal,
};

/// Every `to_muxed_id` the asset published in the last call, in order.
fn numbers_published(s: &Setup) -> StdVec<Option<u64>> {
    let events = s.env.events().all().filter_by_contract(&s.token.address);
    events
        .events()
        .iter()
        .map(|event| {
            let ContractEventBody::V0(body) = &event.body;
            let ScVal::Map(Some(fields)) = &body.data else {
                return None;
            };
            fields.iter().find_map(|field| {
                let name = ScVal::Symbol("to_muxed_id".try_into().unwrap());
                (field.key == name).then(|| match field.val {
                    ScVal::U64(number) => number,
                    _ => panic!("the number is not a u64"),
                })
            })
        })
        .collect()
}

#[test]
fn each_payment_tells_the_lender_which_loan_it_is_for() {
    let s = Setup::new();
    let first = s.open_default();
    let second = s.open_default();

    for loan_id in [second, first] {
        s.repay(loan_id, 10 * UNIT);
        // The payer's transfer to Mudi has no number. Mudi's to the lender does.
        assert_eq!(numbers_published(&s), [None, Some(loan_id)]);
    }
    assert_eq!(
        s.token.balance(&s.lender_a),
        FUNDS - 2 * PRINCIPAL + 20 * UNIT
    );
}

#[test]
fn a_refinance_pays_the_previous_lender_with_the_old_loan_number() {
    let s = Setup::new();
    let old_id = s.open_default();

    let new_id = s.refinance(&Refinance::by_lender_b(&s, old_id));

    assert_ne!(old_id, new_id);
    // The third transfer is Mudi's half of the fee.
    assert_eq!(numbers_published(&s), [None, Some(old_id), Some(old_id)]);
}

#[test]
fn a_number_does_not_change_the_address() {
    let env = Env::default();
    let addresses = [
        "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ",
        "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE",
    ];
    for text in addresses {
        let address = Address::from_str(&env, text);
        for number in [0, 1, u64::MAX] {
            let numbered = with_number(&env, &address, number);
            assert_eq!(numbered.address(), address);
            assert_eq!(numbered.id(), Some(number));
            // Survives the trip through a contract call.
            let value: Val = numbered.into_val(&env);
            assert!(Address::try_from_val(&env, &value).is_err());
        }
    }
}
