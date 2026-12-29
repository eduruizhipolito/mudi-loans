extern crate std;

use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, InvokeError, Val, Vec,
};

use crate::{mudi, Error, Offers, OffersClient};

const UNIT: i128 = 10_000_000;
const PERIOD: u64 = 60;
const START: u64 = 1_800_000_000;
const DUE: u64 = START + 730 * PERIOD;
const EXPIRES: u64 = START + 10 * PERIOD;
const FUNDS: i128 = 10_000 * UNIT;
const PRINCIPAL: i128 = 5_000 * UNIT;
/// Lender B takes over up to 5,500, which needs 110 more for the 2% fee.
const MAX: i128 = 5_500 * UNIT;
const RESERVED: i128 = 5_610 * UNIT;
const RATE_A: u32 = 4_000;
const RATE_B: u32 = 2_500;
const FEE_BPS: u32 = 200;
/// ceil(5,000 units * 40% / 365), worked out by hand.
const ONE_PERIOD_INTEREST: i128 = 54_794_521;

type CallResult<T> = Result<Result<T, soroban_sdk::Error>, Result<Error, InvokeError>>;

struct Setup {
    env: Env,
    mudi: mudi::Client<'static>,
    token: TokenClient<'static>,
    /// Lender B's own copy of the contract.
    offers: OffersClient<'static>,
    ana: Address,
    lender_a: Address,
    lender_b: Address,
    treasury: Address,
    /// Ana owes lender A 5,000 at 40%.
    loan_id: u64,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(START);
        env.mock_all_auths();
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let asset = sac.address();
        let [ana, lender_a, lender_b, treasury] = [(); 4].map(|()| Address::generate(&env));
        let contract = env.register(
            mudi::WASM,
            (asset.clone(), PERIOD, FEE_BPS, treasury.clone()),
        );
        let mudi = mudi::Client::new(&env, &contract);
        for account in [&ana, &lender_a, &lender_b] {
            StellarAssetClient::new(&env, &asset).mint(account, &FUNDS);
        }
        let loan_id = mudi.open_loan(&lender_a, &ana, &PRINCIPAL, &RATE_A, &DUE);
        env.set_auths(&[]);
        let offers = OffersClient::new(
            &env,
            &env.register(Offers, (lender_b.clone(), contract, asset.clone())),
        );
        Self {
            mudi,
            token: TokenClient::new(&env, &asset),
            offers,
            ana,
            lender_a,
            lender_b,
            treasury,
            loan_id,
            env,
        }
    }

    fn advance(&self, seconds: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + seconds);
    }

    /// Approves one call by lender B and, when given, the transfer inside it.
    fn lender_b_signs(&self, fn_name: &str, args: Vec<Val>, transfer: Option<i128>) {
        let transfer = transfer.map(|amount| MockAuthInvoke {
            contract: &self.token.address,
            fn_name: "transfer",
            args: (&self.lender_b, &self.offers.address, amount).into_val(&self.env),
            sub_invokes: &[],
        });
        self.env.mock_auths(&[MockAuth {
            address: &self.lender_b,
            invoke: &MockAuthInvoke {
                contract: &self.offers.address,
                fn_name,
                args,
                sub_invokes: transfer.as_slice(),
            },
        }]);
    }

    fn try_publish(&self, max: i128, due_at: u64, expires_at: u64) -> CallResult<i128> {
        let args = (self.loan_id, max, RATE_B, due_at, expires_at).into_val(&self.env);
        self.lender_b_signs("publish", args, Some(max + max / 50));
        self.offers
            .try_publish(&self.loan_id, &max, &RATE_B, &due_at, &expires_at)
    }

    fn publish(&self) {
        let reserved = self.try_publish(MAX, DUE, EXPIRES).unwrap().unwrap();
        assert_eq!(reserved, RESERVED);
        self.env.set_auths(&[]);
    }

    /// Ana accepts, with these terms in the call to Mudi. Nobody else signs.
    fn ana_signs(&self, rate_bps: u32, max_payoff: i128) {
        self.env.mock_auths(&[MockAuth {
            address: &self.ana,
            invoke: &MockAuthInvoke {
                contract: &self.offers.address,
                fn_name: "accept",
                args: (&self.ana, self.loan_id, max_payoff).into_val(&self.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &self.mudi.address,
                    fn_name: "refinance",
                    args: (
                        &self.offers.address,
                        &self.ana,
                        self.loan_id,
                        rate_bps,
                        DUE,
                        max_payoff,
                    )
                        .into_val(&self.env),
                    sub_invokes: &[],
                }],
            },
        }]);
    }

    fn try_accept(&self) -> CallResult<u64> {
        self.ana_signs(RATE_B, MAX);
        self.offers.try_accept(&self.ana, &self.loan_id, &MAX)
    }

    fn accept(&self) -> u64 {
        let loan_id = self.try_accept().unwrap().unwrap();
        self.env.set_auths(&[]);
        loan_id
    }

    fn try_withdraw(&self) -> CallResult<i128> {
        self.lender_b_signs("withdraw", ().into_val(&self.env), None);
        self.offers.try_withdraw()
    }

    fn try_cancel(&self) -> CallResult<i128> {
        self.lender_b_signs("cancel", (self.loan_id,).into_val(&self.env), None);
        self.offers.try_cancel(&self.loan_id)
    }

    fn balance(&self, account: &Address) -> i128 {
        self.token.balance(account)
    }

    /// The offer is still there and no money left the contract.
    fn assert_untouched(&self) {
        assert_eq!(self.balance(&self.offers.address), RESERVED);
        assert_eq!(self.offers.available(), 0);
        assert!(self.offers.get_offer(&self.loan_id).is_some());
        let loan = self.mudi.get_loan(&self.loan_id);
        assert_eq!(loan.status, mudi::LoanStatus::Active);
        assert_eq!(loan.lender, self.lender_a);
    }
}

fn error<T>(result: CallResult<T>) -> Error {
    result.err().unwrap().unwrap()
}

/// Mudi, the asset or the network refused, not one of this contract's rules.
fn stopped_elsewhere<T>(result: CallResult<T>) -> bool {
    matches!(result, Err(Err(_)))
}

#[test]
fn ana_accepts_alone_while_lender_b_is_away() {
    let s = Setup::new();
    s.publish();
    assert_eq!(s.balance(&s.lender_b), FUNDS - RESERVED);
    s.advance(PERIOD);

    let new_id = s.accept();

    let payoff = PRINCIPAL + ONE_PERIOD_INTEREST;
    let fee = payoff / 50;
    assert_eq!(
        s.balance(&s.lender_a),
        FUNDS - PRINCIPAL + payoff + fee - fee / 2
    );
    assert_eq!(s.balance(&s.treasury), fee / 2);
    assert_eq!(s.offers.available(), RESERVED - payoff - fee);
    assert_eq!(s.offers.get_offer(&s.loan_id), None);
    assert_eq!(s.mudi.payoff_amount(&s.loan_id), 0);
    let loan = s.mudi.get_loan(&new_id);
    assert_eq!(loan.lender, s.offers.address);
    assert_eq!(
        (loan.principal, loan.rate_bps, loan.due_at),
        (payoff, RATE_B, DUE)
    );
}

#[test]
fn what_ana_pays_later_reaches_lender_b() {
    let s = Setup::new();
    s.publish();
    let new_id = s.accept();

    s.env.mock_all_auths();
    s.mudi.repay(&s.ana, &new_id, &PRINCIPAL);
    s.env.set_auths(&[]);

    // The 5,610 set aside, less 5,100 for lender A and Mudi, plus Ana's 5,000.
    assert_eq!(s.try_withdraw(), Ok(Ok(5_510 * UNIT)));
    assert_eq!(s.balance(&s.lender_b), FUNDS - 100 * UNIT);
    assert_eq!(s.balance(&s.offers.address), 0);
    assert_eq!(error(s.try_withdraw()), Error::NothingToWithdraw);
}

#[test]
fn ana_can_leave_an_offer_contract_like_any_other_lender() {
    let s = Setup::new();
    s.publish();
    let new_id = s.accept();

    s.env.mock_all_auths();
    s.mudi
        .refinance(&s.lender_a, &s.ana, &new_id, &1_000, &DUE, &PRINCIPAL);

    assert_eq!(s.offers.available(), RESERVED - 5_100 * UNIT + 5_050 * UNIT);
}

#[test]
fn nobody_accepts_without_ana() {
    let s = Setup::new();
    s.publish();

    assert!(stopped_elsewhere(
        s.offers.try_accept(&s.ana, &s.loan_id, &MAX)
    ));
    s.assert_untouched();
}

#[test]
fn someone_else_cannot_take_an_offer_made_for_anas_loan() {
    let s = Setup::new();
    s.publish();

    s.env.mock_all_auths();
    let result = s.offers.try_accept(&s.lender_a, &s.loan_id, &MAX);

    assert!(stopped_elsewhere(result));
    s.assert_untouched();
}

#[test]
fn lender_b_cannot_change_the_rate_ana_signed() {
    let s = Setup::new();
    s.publish();

    s.ana_signs(RATE_B - 1, MAX);
    let result = s.offers.try_accept(&s.ana, &s.loan_id, &MAX);

    assert!(stopped_elsewhere(result));
    s.assert_untouched();
}

#[test]
fn ana_sets_her_own_limit_on_the_balance() {
    let s = Setup::new();
    s.publish();
    s.advance(PERIOD);

    s.ana_signs(RATE_B, PRINCIPAL);
    let result = s.offers.try_accept(&s.ana, &s.loan_id, &PRINCIPAL);

    assert!(stopped_elsewhere(result));
    s.assert_untouched();
}

#[test]
fn an_offer_can_be_used_until_it_expires() {
    let s = Setup::new();
    s.publish();

    s.env.ledger().set_timestamp(EXPIRES);
    assert_eq!(error(s.try_accept()), Error::OfferExpired);
    s.assert_untouched();

    s.env.ledger().set_timestamp(EXPIRES - 1);
    s.accept();
}

#[test]
fn an_offer_works_once() {
    let s = Setup::new();
    s.publish();
    s.accept();

    assert_eq!(error(s.try_accept()), Error::NoOffer);
}

#[test]
fn an_offer_does_not_cover_a_balance_above_its_limit() {
    let s = Setup::new();
    s.try_publish(PRINCIPAL, DUE, EXPIRES).unwrap().unwrap();
    s.advance(PERIOD);

    assert_eq!(error(s.try_accept()), Error::PayoffExceedsMax);
    assert_eq!(s.balance(&s.offers.address), 5_100 * UNIT);
}

#[test]
fn an_offer_for_the_exact_balance_is_enough() {
    let s = Setup::new();
    s.try_publish(PRINCIPAL, DUE, EXPIRES).unwrap().unwrap();

    s.accept();

    assert_eq!(s.balance(&s.offers.address), 0);
}

#[test]
fn lender_b_recovers_everything_by_cancelling() {
    let s = Setup::new();
    s.publish();
    assert_eq!(s.try_cancel(), Ok(Ok(RESERVED)));
    assert_eq!(s.balance(&s.lender_b), FUNDS);
    assert_eq!(error(s.try_accept()), Error::NoOffer);
    assert_eq!(error(s.try_cancel()), Error::NoOffer);

    // Also after it expires, and after Ana repays the loan some other way.
    s.publish();
    s.env.mock_all_auths();
    let payoff = s.mudi.payoff_amount(&s.loan_id);
    s.mudi.repay(&s.ana, &s.loan_id, &payoff);
    s.env.ledger().set_timestamp(EXPIRES + PERIOD);
    assert_eq!(s.try_cancel(), Ok(Ok(RESERVED)));
    assert_eq!(s.balance(&s.lender_b), FUNDS);
}

#[test]
fn withdrawing_never_touches_an_open_offer() {
    let s = Setup::new();
    s.publish();
    assert_eq!(error(s.try_withdraw()), Error::NothingToWithdraw);

    s.env.mock_all_auths();
    s.token.transfer(&s.ana, &s.offers.address, &UNIT);
    assert_eq!(s.try_withdraw(), Ok(Ok(UNIT)));
    s.assert_untouched();
}

#[test]
fn only_lender_b_manages_its_offers_and_money() {
    let s = Setup::new();
    let unsigned = s
        .offers
        .try_publish(&s.loan_id, &MAX, &RATE_B, &DUE, &EXPIRES);
    assert!(stopped_elsewhere(unsigned));
    s.publish();

    assert!(stopped_elsewhere(s.offers.try_cancel(&s.loan_id)));
    assert!(stopped_elsewhere(s.offers.try_withdraw()));
    assert!(s.offers.try_claim().is_err());
    s.assert_untouched();
}

#[test]
fn an_offer_needs_an_active_loan_and_sensible_terms() {
    let s = Setup::new();
    let now = s.env.ledger().timestamp();
    assert_eq!(error(s.try_publish(MAX, DUE, now)), Error::InvalidExpiry);
    assert_eq!(error(s.try_publish(MAX, DUE, DUE)), Error::InvalidExpiry);
    assert_eq!(
        error(s.try_publish(PRINCIPAL - 1, DUE, EXPIRES)),
        Error::PayoffExceedsMax
    );
    s.publish();
    assert_eq!(
        error(s.try_publish(MAX, DUE, EXPIRES)),
        Error::AlreadyOffered
    );

    s.env.mock_all_auths();
    s.mudi.repay(&s.ana, &s.loan_id, &PRINCIPAL);
    s.try_cancel().unwrap().unwrap();
    assert_eq!(
        error(s.try_publish(MAX, DUE, EXPIRES)),
        Error::LoanNotActive
    );
    assert_eq!(s.balance(&s.lender_b), FUNDS);
}

#[test]
fn lender_b_recovers_payments_its_contract_could_not_receive() {
    let s = Setup::new();
    s.publish();
    let new_id = s.accept();
    let before = s.balance(&s.lender_b);

    s.env.mock_all_auths();
    let asset = StellarAssetClient::new(&s.env, &s.token.address);
    asset.set_authorized(&s.offers.address, &false);
    s.mudi.repay(&s.ana, &new_id, &UNIT);
    s.env.set_auths(&[]);
    s.lender_b_signs("claim", ().into_val(&s.env), None);

    assert_eq!(s.offers.claim(), UNIT);
    assert_eq!(s.balance(&s.lender_b), before + UNIT);
}
