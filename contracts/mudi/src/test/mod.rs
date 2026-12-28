extern crate std;

mod fee;
mod held;
mod interest;
mod invariants;
mod open;
mod reference;
mod refinance;
mod repay;

use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, InvokeError, Val, Vec,
};
use std::vec::Vec as StdVec;

use crate::{Error, Mudi, MudiClient};

pub const UNIT: i128 = 10_000_000;
pub const PERIOD: u64 = 60;
pub const START: u64 = 1_800_000_000;
pub const DUE: u64 = START + 730 * PERIOD;
pub const PRINCIPAL: i128 = 5_000 * UNIT;
pub const FUNDS: i128 = 10_000 * UNIT;
pub const RATE_A: u32 = 4_000;
pub const RATE_B: u32 = 2_500;
pub const FEE_BPS: u32 = 200;
/// ceil(5,000 units * 40% / 365), worked out by hand: 5.4794520547... units.
pub const ONE_PERIOD_INTEREST: i128 = 54_794_521;

type CallResult<T> = Result<Result<T, soroban_sdk::Error>, Result<Error, InvokeError>>;

/// One signature over a Mudi call and, when given, the token transfer inside it.
pub struct Signature {
    signer: Address,
    function: &'static str,
    args: Vec<Val>,
    transfer: Option<(Address, Address, i128)>,
}

pub struct Setup {
    pub env: Env,
    pub mudi: MudiClient<'static>,
    pub token: TokenClient<'static>,
    pub ana: Address,
    pub lender_a: Address,
    pub lender_b: Address,
    /// Receives Mudi's half of each fee.
    pub treasury: Address,
}

impl Setup {
    pub fn new() -> Self {
        Self::with_fee(FEE_BPS)
    }

    pub fn with_fee(fee_bps: u32) -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(START);

        let issuer = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(issuer);
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let asset = sac.address();
        let treasury = Address::generate(&env);
        let contract = env.register(Mudi, (asset.clone(), PERIOD, fee_bps, treasury.clone()));
        let setup = Self {
            mudi: MudiClient::new(&env, &contract),
            token: TokenClient::new(&env, &asset),
            ana: Address::generate(&env),
            lender_a: Address::generate(&env),
            lender_b: Address::generate(&env),
            treasury,
            env,
        };
        setup.fund(&setup.ana, FUNDS);
        setup.fund(&setup.lender_a, FUNDS);
        setup.fund(&setup.lender_b, FUNDS);
        setup
    }

    /// Mints test funds, then clears every approval so later calls need real ones.
    pub fn fund(&self, to: &Address, amount: i128) {
        self.env.mock_all_auths();
        StellarAssetClient::new(&self.env, &self.token.address).mint(to, &amount);
        self.env.set_auths(&[]);
    }

    /// Makes an account refuse incoming funds, or accept them again.
    pub fn set_can_receive(&self, account: &Address, can_receive: bool) {
        self.env.mock_all_auths();
        StellarAssetClient::new(&self.env, &self.token.address)
            .set_authorized(account, &can_receive);
        self.env.set_auths(&[]);
    }

    pub fn advance(&self, seconds: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + seconds);
    }

    /// Balances of Ana, lender A, lender B and the contract.
    pub fn balances(&self) -> [i128; 4] {
        [
            self.token.balance(&self.ana),
            self.token.balance(&self.lender_a),
            self.token.balance(&self.lender_b),
            self.token.balance(&self.mudi.address),
        ]
    }

    /// Approves exactly these signatures and nothing else.
    pub fn sign(&self, signatures: &[Signature]) {
        let transfers: StdVec<StdVec<MockAuthInvoke>> = signatures
            .iter()
            .map(|signature| {
                signature
                    .transfer
                    .iter()
                    .map(|transfer| MockAuthInvoke {
                        contract: &self.token.address,
                        fn_name: "transfer",
                        args: transfer.clone().into_val(&self.env),
                        sub_invokes: &[],
                    })
                    .collect()
            })
            .collect();
        let calls: StdVec<MockAuthInvoke> = signatures
            .iter()
            .zip(&transfers)
            .map(|(signature, sub_invokes)| MockAuthInvoke {
                contract: &self.mudi.address,
                fn_name: signature.function,
                args: signature.args.clone(),
                sub_invokes,
            })
            .collect();
        let auths: StdVec<MockAuth> = signatures
            .iter()
            .zip(&calls)
            .map(|(signature, invoke)| MockAuth {
                address: &signature.signer,
                invoke,
            })
            .collect();
        self.env.mock_auths(&auths);
    }

    pub fn open(&self, terms: &Open) -> u64 {
        self.sign(&[terms.by_lender(self), terms.by_borrower(self)]);
        terms.call(self).unwrap().unwrap()
    }

    /// Ana borrows 5,000 at 40% from lender A.
    pub fn open_default(&self) -> u64 {
        self.open(&Open::default_for(self))
    }

    pub fn repay(&self, loan_id: u64, amount: i128) -> i128 {
        let payment = Repay::by_ana(self, loan_id, amount);
        self.sign(&[payment.by_borrower(self)]);
        payment.call(self).unwrap().unwrap()
    }

    pub fn refinance(&self, terms: &Refinance) -> u64 {
        self.sign(&[terms.by_new_lender(self), terms.by_borrower(self)]);
        terms.call(self).unwrap().unwrap()
    }
}

#[derive(Clone)]
pub struct Open {
    pub lender: Address,
    pub borrower: Address,
    pub principal: i128,
    pub rate_bps: u32,
    pub due_at: u64,
}

impl Open {
    pub fn default_for(s: &Setup) -> Self {
        Self {
            lender: s.lender_a.clone(),
            borrower: s.ana.clone(),
            principal: PRINCIPAL,
            rate_bps: RATE_A,
            due_at: DUE,
        }
    }

    fn args(&self, s: &Setup) -> Vec<Val> {
        let terms = self.clone();
        (
            terms.lender,
            terms.borrower,
            terms.principal,
            terms.rate_bps,
            terms.due_at,
        )
            .into_val(&s.env)
    }

    pub fn by_lender(&self, s: &Setup) -> Signature {
        Signature {
            signer: self.lender.clone(),
            function: "open_loan",
            args: self.args(s),
            transfer: Some((self.lender.clone(), self.borrower.clone(), self.principal)),
        }
    }

    pub fn by_borrower(&self, s: &Setup) -> Signature {
        Signature {
            signer: self.borrower.clone(),
            function: "open_loan",
            args: self.args(s),
            transfer: None,
        }
    }

    pub fn call(&self, s: &Setup) -> CallResult<u64> {
        s.mudi.try_open_loan(
            &self.lender,
            &self.borrower,
            &self.principal,
            &self.rate_bps,
            &self.due_at,
        )
    }

    /// Calls with both signatures and returns the contract error.
    pub fn rejection(&self, s: &Setup) -> Error {
        s.sign(&[self.by_lender(s), self.by_borrower(s)]);
        self.call(s).unwrap_err().unwrap()
    }
}

#[derive(Clone)]
pub struct Repay {
    pub borrower: Address,
    pub loan_id: u64,
    pub amount: i128,
}

impl Repay {
    pub fn by_ana(s: &Setup, loan_id: u64, amount: i128) -> Self {
        Self {
            borrower: s.ana.clone(),
            loan_id,
            amount,
        }
    }

    pub fn by_borrower(&self, s: &Setup) -> Signature {
        Signature {
            signer: self.borrower.clone(),
            function: "repay",
            args: (self.borrower.clone(), self.loan_id, self.amount).into_val(&s.env),
            transfer: Some((self.borrower.clone(), s.mudi.address.clone(), self.amount)),
        }
    }

    pub fn call(&self, s: &Setup) -> CallResult<i128> {
        s.mudi
            .try_repay(&self.borrower, &self.loan_id, &self.amount)
    }

    pub fn rejection(&self, s: &Setup) -> Error {
        s.sign(&[self.by_borrower(s)]);
        self.call(s).unwrap_err().unwrap()
    }
}

#[derive(Clone)]
pub struct Refinance {
    pub new_lender: Address,
    pub borrower: Address,
    pub loan_id: u64,
    pub rate_bps: u32,
    pub due_at: u64,
    pub max_payoff: i128,
    /// The exact amount the new lender agrees to pay, with the fee.
    pub signed_total: i128,
}

impl Refinance {
    /// Lender B offers 25%, signing for the balance as of now plus the fee.
    pub fn by_lender_b(s: &Setup, loan_id: u64) -> Self {
        let payoff = s.mudi.payoff_amount(&loan_id);
        Self {
            new_lender: s.lender_b.clone(),
            borrower: s.ana.clone(),
            loan_id,
            rate_bps: RATE_B,
            due_at: DUE,
            max_payoff: payoff + UNIT * 100,
            signed_total: payoff + whole_fee(payoff),
        }
    }

    fn args(&self, s: &Setup) -> Vec<Val> {
        let terms = self.clone();
        (
            terms.new_lender,
            terms.borrower,
            terms.loan_id,
            terms.rate_bps,
            terms.due_at,
            terms.max_payoff,
        )
            .into_val(&s.env)
    }

    pub fn by_new_lender(&self, s: &Setup) -> Signature {
        Signature {
            signer: self.new_lender.clone(),
            function: "refinance",
            args: self.args(s),
            transfer: Some((
                self.new_lender.clone(),
                s.mudi.address.clone(),
                self.signed_total,
            )),
        }
    }

    pub fn by_borrower(&self, s: &Setup) -> Signature {
        Signature {
            signer: self.borrower.clone(),
            function: "refinance",
            args: self.args(s),
            transfer: None,
        }
    }

    pub fn call(&self, s: &Setup) -> CallResult<u64> {
        s.mudi.try_refinance(
            &self.new_lender,
            &self.borrower,
            &self.loan_id,
            &self.rate_bps,
            &self.due_at,
            &self.max_payoff,
        )
    }

    pub fn rejection(&self, s: &Setup) -> Error {
        s.sign(&[self.by_new_lender(s), self.by_borrower(s)]);
        self.call(s).unwrap_err().unwrap()
    }
}

/// The 2% fee on a balance, worked out without the contract's code.
pub fn whole_fee(payoff: i128) -> i128 {
    payoff / 50
}

/// The part of that fee for the lender that loses the borrower.
pub fn lender_fee(payoff: i128) -> i128 {
    whole_fee(payoff) - whole_fee(payoff) / 2
}

/// The host or the token stopped the call: a missing signature or missing
/// funds, not one of Mudi's own rules.
pub fn stopped_outside_mudi<T>(result: CallResult<T>) -> bool {
    matches!(result, Err(Err(_)))
}
