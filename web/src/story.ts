import type { Keypair } from "@stellar/stellar-sdk";
import { type Lender, classicAccount } from "../../client/lender.ts";
import { type Fee, Mudi, feeOn } from "../../client/mudi.ts";
import { type Offer, Offers, deployOffers, findOffers } from "../../client/offers.ts";
import { createLimitedAccount, createSmartAccount } from "../../client/smart-account.ts";
import {
  BalanceChanged,
  FailedOnNetwork,
  LimitExceeded,
  NotAccepted,
  RejectedInSimulation,
  type Stage,
  TransferRefused,
  Unconfirmed,
} from "../../client/transactions.ts";
import { UNIT, createFundedAccount, pause, server, transactionUrl } from "../../client/network.ts";
import deployment from "../../deployments/testnet.json";
import { amount } from "./format.ts";

export const PRINCIPAL = 5_000n * UNIT;
export const RATE_A = 4_000;
/** What Lender B starts from. The person playing can change it. */
export const RATE_B = 2_500;
const RATE_C = 3_000;
/** The highest balance that Lender B and Lender C offer to take over. */
export const MAX_OFFER = 5_500n * UNIT;
export const OFFER_DAYS = 3;
/** What Lender B's account lets its lending key pay in a day. */
export const LIMIT_B = 6_000n * UNIT;
/**
 * A second loan that Lender B has the funds for, out of its 10,000, but not the
 * limit: its offer already set 5,610 aside.
 */
export const EXTRA_LOAN = 4_000n * UNIT;
const PERIODS_UNTIL_DUE = 730;
const SECONDS_PER_DAY = 86_400;
/** Basis points times periods in a year, as in the contract. */
const INTEREST_DENOMINATOR = 10_000n * 365n;

export type View = "ana" | "lenderB";
export type LenderName = "Lender A" | "Lender B" | "Lender C";

export interface Loan {
  id: bigint;
  lender: LenderName;
  rateBps: number;
  outstanding: bigint;
  payoff: bigint;
}

export interface PastLoan {
  id: bigint;
  lender: LenderName;
  /** The contract refused a payment to it. */
  refused: boolean;
}

/** An offer found on the network, and which of the lenders made it. */
export interface NamedOffer extends Offer {
  from: LenderName;
}

export interface Switched {
  from: LenderName;
  to: LenderName;
  payoff: bigint;
  fee: Fee;
  rateBps: number;
  url: string;
}

export interface Activity {
  title: string;
  detail: string;
  url: string;
  at: Date;
}

export interface Notice {
  title: string;
  detail: string;
  url?: string;
}

/** What a lender sets aside: the balance it offers to pay and the fee on it. */
export const SET_ASIDE = MAX_OFFER + (MAX_OFFER * BigInt(deployment.feeBps)) / 10_000n;

/** What Ana has to leave unpaid here, so there is a loan to move. */
export const MIN_LEFT = 1_000n * UNIT;

/** The fee a new lender pays if Ana switches now. */
export const switchFee = (payoff: bigint) => feeOn(payoff, deployment.feeBps);

/** The most Ana accepts: the balance she reviewed plus one period of interest. */
export function payoffLimit({ rateBps, outstanding, payoff }: Loan): bigint {
  const onePeriod = outstanding * BigInt(rateBps);
  return payoff + (onePeriod + INTEREST_DENOMINATOR - 1n) / INTEREST_DENOMINATOR;
}

export type Busy = Stage | "funding" | "publishing" | "withdrawing" | "cancelling" | "checking";

/** A lender that competes for Ana's loan, and the contract with its offers. */
interface Competitor {
  lender: Lender;
  /** Pays for the transactions of its offers. */
  payer: Keypair;
  offers: Offers;
}

/**
 * Everything the page shows, and the only place that changes it.
 *
 * Each action moves on with what the confirmed transaction returned. `refresh`
 * reads the contract again later, so a failed read cannot hide a payment.
 */
export class Story {
  started = false;
  view: View = "ana";
  busy: Busy | undefined;
  notice: Notice | undefined;
  /** The transaction on its way, once the network accepts it. */
  sentUrl: string | undefined;
  loan: Loan | undefined;
  readonly pastLoans: PastLoan[] = [];
  /** The offers for the current loan, best rate first. */
  offers: NamedOffer[] = [];
  /** The offer that Ana is about to accept. */
  reviewing: NamedOffer | undefined;
  /** What the last switch did, until Ana closes it. */
  switched: Switched | undefined;
  /** Lender B's offer, while its money is set aside. */
  offerFromB: { loanId: bigint; rateBps: number; expiresAt: bigint } | undefined;
  /** What Lender B's account has paid out today, against its limit. */
  spentByB = 0n;
  /** What Lender B can withdraw from its contract. */
  availableToB = 0n;
  /** Lender B's account refused to go over its limit. */
  limitRefused = false;
  /** The accounts and contracts on the network, by the name the page gives them. */
  readonly addresses = new Map<string, string>();
  /** Newest first. */
  readonly activity: Activity[] = [];
  readonly #onChange: () => void;
  #mudi: Mudi | undefined;
  #accounts: { ana: Keypair; lenderA: Lender } | undefined;
  /** Both get ready while Ana deals with Lender A. */
  readonly #lenderB = once(setUpB);
  readonly #lenderC = once(setUpC);
  readonly #offerFromC = once(() => this.#publishFromC());
  readonly #names = new Map<string, LenderName>();
  #sinceLedger = 0;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  show = (view: View) => {
    this.view = view;
    this.#set({ notice: undefined });
    void this.refresh();
  };

  dismiss = () => this.#set({ notice: undefined });

  review = (offer: NamedOffer | undefined) => {
    if (this.busy) return;
    this.reviewing = offer;
    this.switched = undefined;
    this.#set({ notice: undefined });
  };

  begin = () =>
    this.#run("funding", async () => {
      const [mudi, ana, lenderA, ledger] = await Promise.all([
        Mudi.connect(deployment.contractId),
        createFundedAccount(),
        createSmartAccount(),
        server.getLatestLedger(),
      ]);
      mudi.onStage = (stage) => this.#set({ busy: stage, sentUrl: undefined });
      mudi.onSubmitted = (hash) => this.#set({ sentUrl: transactionUrl(hash) });
      this.#mudi = mudi;
      this.#accounts = { ana, lenderA };
      this.#sinceLedger = ledger.sequence;
      this.addresses.set("Ana", ana.publicKey());
      this.addresses.set("Lender A", lenderA.address);
      this.#lenderB().catch(() => {});
      this.#lenderC().catch(() => {});
      this.started = true;
    });

  openLoan = () =>
    this.#run("preparing", async () => {
      const { mudi, ana, lenderA } = this.#ready();
      const { result, hash } = await mudi.openLoan(lenderA, ana, PRINCIPAL, {
        rateBps: RATE_A,
        dueAt: dueDate(),
      });
      this.loan = {
        id: result,
        lender: "Lender A",
        rateBps: RATE_A,
        outstanding: PRINCIPAL,
        payoff: PRINCIPAL,
      };
      this.#record("Loan received", `Lender A sent ${amount(PRINCIPAL)} to Ana`, hash);
      this.#offerFromC().catch(() => {});
    });

  pay = (value: bigint) =>
    this.#run("preparing", async () => {
      const { mudi, ana, loan } = this.#ready();
      const { result: left, hash } = await mudi.repay(ana, loan.id, value);
      this.#record("Payment", `Ana paid ${amount(value)} of loan ${loan.id} to ${loan.lender}`, hash);
      this.loan = { ...loan, outstanding: left, payoff: left };
      await this.#readAvailable();
    });

  acceptOffer = () =>
    this.#run("preparing", async () => {
      const { mudi, ana, loan } = this.#ready();
      const offer = this.reviewing;
      if (!offer) return;
      const { offers } = await (offer.from === "Lender B" ? this.#lenderB() : this.#lenderC());
      offers.progress = mudi;
      const { result, hash } = await offers
        .accept(ana, loan.id, offer, payoffLimit(loan))
        .catch(async (error: unknown) => {
          // The balance went past what Ana accepted, so she has to see the new one.
          if (error instanceof RejectedInSimulation && error.reason === "PayoffExceedsMax") {
            throw new BalanceChanged(loan.payoff, await mudi.payoff(loan.id));
          }
          throw error;
        });
      // Interest may have been added between the last read and the switch.
      const payoff = await mudi.loan(result).then(
        ({ principal }) => principal,
        () => loan.payoff,
      );
      const fee = switchFee(payoff);
      const { from: to, rateBps } = offer;
      this.#close(loan, { id: result, lender: to, rateBps, outstanding: payoff, payoff });
      if (to === "Lender B") this.offerFromB = undefined;
      this.switched = { from: loan.lender, to, payoff, fee, rateBps, url: transactionUrl(hash) };
      this.#record(
        "Lender changed",
        `${to} paid ${amount(payoff + fee.toLender)} to ${loan.lender} for loan ${loan.id}, and ${amount(fee.toMudi)} to Mudi`,
        hash,
      );
      await this.#readAvailable();
    });

  /** Pays 1 unit of a closed loan, which the contract should refuse. */
  tryPastLoan = (past: PastLoan) =>
    this.#run("checking", async () => {
      const { mudi, ana } = this.#ready();
      try {
        await mudi.repay(ana, past.id, UNIT);
      } catch (error) {
        if (!(error instanceof RejectedInSimulation)) throw error;
        if (error.reason !== "LoanNotActive") throw error;
        past.refused = true;
      }
    });

  publishFromB = (rateBps: number) =>
    this.#run("publishing", async () => {
      const { loan } = this.#ready();
      const competitor = await this.#lenderB();
      const expiresAt = await this.#publish("Lender B", competitor, loan.id, rateBps);
      this.offerFromB = { loanId: loan.id, rateBps, expiresAt };
      this.spentByB += SET_ASIDE;
      await this.#findOffer(competitor, loan.id);
    });

  cancelFromB = () =>
    this.#run("cancelling", async () => {
      const offer = this.offerFromB;
      if (!offer) return;
      const { lender, payer, offers } = await this.#lenderB();
      const { result, hash } = await offers.cancel(lender, payer, offer.loanId);
      this.offerFromB = undefined;
      this.offers = this.offers.filter(({ from }) => from !== "Lender B");
      this.#record("Offer cancelled", `Lender B got its ${amount(result)} back`, hash);
    });

  withdrawFromB = () =>
    this.#run("withdrawing", async () => {
      const { lender, payer, offers } = await this.#lenderB();
      const { result, hash } = await offers.withdraw(lender, payer);
      this.availableToB = 0n;
      this.#record("Withdrawal", `Lender B withdrew ${amount(result)} from its contract`, hash);
    });

  lendMoreFromB = () =>
    this.#run("checking", async () => {
      const { mudi, ana } = this.#ready();
      const { lender } = await this.#lenderB();
      const terms = { rateBps: RATE_B, dueAt: dueDate() };
      try {
        const { hash } = await mudi.openLoan(lender, ana, EXTRA_LOAN, terms);
        // A day after the offer, the limit is available again.
        this.spentByB = EXTRA_LOAN;
        this.#record("Second loan", `Lender B sent ${amount(EXTRA_LOAN)} to Ana`, hash);
      } catch (error) {
        if (!(error instanceof LimitExceeded)) throw error;
        this.limitRefused = true;
      }
    });

  /** Reads the balance again. Keeps the last one if the network is busy. */
  refresh = async () => {
    const shown = this.loan;
    if (!shown || this.busy) return;
    if (this.pastLoans.length === 0) this.#offerFromC().catch(() => {});
    const latest = await this.#look(shown).catch(() => undefined);
    if (latest && !this.busy && this.loan === shown) this.#set({ loan: latest });
  };

  async #look(shown: Loan): Promise<Loan> {
    const { mudi } = this.#ready();
    const [loan, payoff] = await Promise.all([mudi.loan(shown.id), mudi.payoff(shown.id)]);
    return { ...shown, outstanding: loan.outstanding, payoff };
  }

  /** A failed read leaves the last amount. The money is there either way. */
  async #readAvailable() {
    if (this.spentByB === 0n) return;
    const { offers } = await this.#lenderB();
    this.availableToB = await offers.available().catch(() => this.availableToB);
  }

  async #publishFromC() {
    const { loan } = this.#ready();
    const competitor = await this.#lenderC();
    if (!(await competitor.offers.offer(loan.id))) {
      await this.#publish("Lender C", competitor, loan.id, RATE_C);
    }
    await this.#findOffer(competitor, loan.id);
  }

  async #publish(from: LenderName, competitor: Competitor, loanId: bigint, rateBps: number) {
    const { lender, payer, offers } = competitor;
    this.#names.set(offers.contractId, from);
    this.addresses.set(from, lender.address);
    this.addresses.set(`${from}’s offers`, offers.contractId);
    const now = Math.floor(Date.now() / 1_000);
    const expiresAt = BigInt(now + OFFER_DAYS * SECONDS_PER_DAY);
    const { hash } = await offers.publish(lender, payer, loanId, {
      maxPayoff: MAX_OFFER,
      rateBps,
      dueAt: BigInt(now + 30 * SECONDS_PER_DAY),
      expiresAt,
    });
    this.#record("Offer published", `${from} set ${amount(SET_ASIDE)} aside for loan ${loanId}`, hash);
    return expiresAt;
  }

  /**
   * Looks on the network for every offer for this loan, as any borrower could.
   * The page only lists the lenders it knows the name of.
   */
  async #findOffer({ offers }: Competitor, loanId: bigint) {
    for (let attempt = 1; ; attempt++) {
      const found = await findOffers(loanId, this.#sinceLedger);
      if (found.some(({ contractId }) => contractId === offers.contractId)) {
        if (this.loan?.id !== loanId) return;
        this.offers = found.flatMap((offer) => {
          const from = this.#names.get(offer.contractId);
          return from ? [{ ...offer, from }] : [];
        });
        this.#onChange();
        return;
      }
      if (attempt === 5) throw new Error("The network does not show the offer yet");
      await pause(2_000);
    }
  }

  #close({ id, lender }: Loan, next: Loan) {
    this.pastLoans.unshift({ id, lender, refused: false });
    this.loan = next;
    this.offers = [];
    this.reviewing = undefined;
  }

  #ready() {
    if (!this.#mudi || !this.#accounts) throw new Error("The test accounts are not ready");
    const { loan } = this;
    return {
      mudi: this.#mudi,
      ...this.#accounts,
      get loan() {
        if (!loan) throw new Error("There is no open loan");
        return loan;
      },
    };
  }

  #record(title: string, detail: string, hash: string) {
    this.activity.unshift({ title, detail, url: transactionUrl(hash), at: new Date() });
    this.#onChange();
  }

  #set(change: Partial<Pick<Story, "busy" | "loan" | "notice" | "sentUrl">>) {
    Object.assign(this, change);
    this.#onChange();
  }

  /** One operation at a time, so nothing can be sent twice. */
  async #run(first: Busy, action: () => Promise<void>) {
    if (this.busy) return;
    this.#set({ busy: first, notice: undefined });
    try {
      await action();
    } catch (error) {
      this.notice = explain(error, first);
      if (error instanceof BalanceChanged && this.loan) {
        this.loan = { ...this.loan, payoff: error.current };
      }
    }
    this.#set({ busy: undefined, sentUrl: undefined });
  }
}

/** A smart account with a daily limit. */
async function setUpB(): Promise<Competitor> {
  const payer = await createFundedAccount();
  const { contractId, ...lender } = await createLimitedAccount(LIMIT_B, (account) =>
    deployOffers(account, payer),
  );
  if (!contractId) throw new Error("Lender B has no contract for its offers");
  return { lender, payer, offers: await Offers.connect(contractId) };
}

/** A classic account. */
async function setUpC(): Promise<Competitor> {
  const payer = await createFundedAccount();
  const contractId = await deployOffers(payer.publicKey(), payer);
  return { lender: classicAccount(payer), payer, offers: await Offers.connect(contractId) };
}

/** Starts once. After a failure, the next call starts again. */
function once<T>(start: () => Promise<T>): () => Promise<T> {
  let started: Promise<T> | undefined;
  return () => {
    started ??= start().catch((error: unknown) => {
      started = undefined;
      throw error;
    });
    return started;
  };
}

function dueDate(): bigint {
  return BigInt(Math.floor(Date.now() / 1_000) + PERIODS_UNTIL_DUE * deployment.periodSeconds);
}

/** Every message says whether money moved and what to do next. */
function explain(error: unknown, during: Busy): Notice {
  if (during === "funding") {
    return {
      title: "The test accounts could not be created",
      detail: "No loan exists yet. Wait a minute and try again.",
    };
  }
  if (error instanceof LimitExceeded) {
    return {
      title: "Lender B’s own account refused",
      detail: `This goes over its limit of ${amount(LIMIT_B)} a day. No money moved.`,
    };
  }
  if (error instanceof BalanceChanged) {
    return {
      title: "The balance changed before the payment went through",
      detail: `It went from ${amount(error.signed)} to ${amount(error.current)}. Nothing was paid. Check the new amount and sign again.`,
    };
  }
  if (error instanceof TransferRefused) {
    return {
      title: "The payment could not be made",
      detail:
        "Either the payer has too little, or the receiver's account cannot take that amount. No money moved.",
    };
  }
  if (error instanceof RejectedInSimulation) {
    return {
      title: "The contract refused this",
      detail: `It answered ${error.message}. No money moved.`,
    };
  }
  if (error instanceof FailedOnNetwork) {
    return {
      title: "The network undid this transaction",
      detail: "The loan did not change and no loan money moved. You can try again.",
      url: transactionUrl(error.hash),
    };
  }
  if (error instanceof Unconfirmed) {
    return {
      title: "We do not know yet if this went through",
      detail: "Open the transaction before trying again. If it succeeded, start over instead.",
      url: transactionUrl(error.hash),
    };
  }
  if (error instanceof NotAccepted) {
    return {
      title: "Stellar did not accept the transaction",
      detail: "Nothing changed and no money moved. You can try again.",
    };
  }
  return {
    title: "Stellar testnet stopped answering",
    detail: "Nothing was sent and no money moved. Wait a moment and try again.",
  };
}
