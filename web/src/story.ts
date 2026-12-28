import type { Keypair } from "@stellar/stellar-sdk";
import type { Lender } from "../../client/lender.ts";
import { type Fee, Mudi, feeOn } from "../../client/mudi.ts";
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
import { UNIT, createFundedAccount, transactionUrl } from "../../client/network.ts";
import deployment from "../../deployments/testnet.json";
import { units } from "./format.ts";

export const PRINCIPAL = 5_000n * UNIT;
export const RATE_A = 4_000;
export const RATE_B = 2_500;
export const MIN_PAYMENT = 1;
export const MAX_PAYMENT = 2_900;
/** What Lender B's account lets its lending key pay in a day. */
export const LIMIT_B = 6_000n * UNIT;
/**
 * A second loan that Lender B has the funds for, out of its 10,000, but not the
 * limit: Ana still owes at least 2,100 when she switches.
 */
export const EXTRA_LOAN = 4_000n * UNIT;
const PERIODS_UNTIL_DUE = 730;
/** Basis points times periods in a year, as in the contract. */
const INTEREST_DENOMINATOR = 10_000n * 365n;

export type Step = "start" | "open" | "pay" | "offer" | "review" | "closed";
export type Person = "ana" | "lenderA" | "lenderB";

export interface Receipt {
  title: string;
  detail: string;
  url: string;
}

export interface Notice {
  tone: "problem" | "attention";
  title: string;
  detail: string;
  url?: string;
}

export interface LoanView {
  id: bigint;
  rateBps: number;
  outstanding: bigint;
  payoff: bigint;
}

/** The fee Lender B pays if Ana switches now. */
export const switchFee = (payoff: bigint) => feeOn(payoff, deployment.feeBps);

/** The most Ana accepts: the balance she reviewed plus one period of interest. */
export function payoffLimit({ rateBps, outstanding, payoff }: LoanView): bigint {
  const onePeriod = outstanding * BigInt(rateBps);
  return payoff + (onePeriod + INTEREST_DENOMINATOR - 1n) / INTEREST_DENOMINATOR;
}

export type Busy = Stage | "funding" | "limiting" | "checking";

/**
 * Everything the page shows, and the only place that changes it.
 *
 * Each step moves on with what the confirmed transaction returned. `refresh`
 * reads the contract again later, so a failed read cannot hide a payment.
 */
export class Story {
  step: Step = "start";
  busy: Busy | undefined;
  notice: Notice | undefined;
  /** The transaction on its way, once the network accepts it. */
  sentUrl: string | undefined;
  /** What Ana is paying Lender A in the current payment. */
  payment = 0n;
  /** The balance Lender B paid off. */
  paidOff = 0n;
  /** The fee it paid on top. */
  fee: Fee = { toLender: 0n, toMudi: 0n };
  /** The contract refused a payment to the closed loan. */
  oldLoanRefused = false;
  /** How Lender B's account answered when asked for more than its limit. */
  extraLoan: "refused" | "opened" | undefined;
  current: LoanView | undefined;
  previous: LoanView | undefined;
  readonly receipts: Receipt[] = [];
  readonly #onChange: () => void;
  #mudi: Mudi | undefined;
  #accounts: { ana: Keypair; lenderA: Lender } | undefined;
  #lenderB: Lender | undefined;
  /** Lender B sets up its account while Ana deals with Lender A. */
  #settingUpB: Promise<Lender> | undefined;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  address(person: Person): string | undefined {
    if (person === "ana") return this.#accounts?.ana.publicKey();
    return (person === "lenderA" ? this.#accounts?.lenderA : this.#lenderB)?.address;
  }

  review = () => this.#goTo("review");
  backToOffer = () => this.#goTo("offer");

  begin = () =>
    this.#run("funding", async () => {
      const [mudi, ana, lenderA] = await Promise.all([
        Mudi.connect(deployment.contractId),
        createFundedAccount(),
        createSmartAccount(),
      ]);
      mudi.onStage = (stage) => this.#set({ busy: stage, sentUrl: undefined });
      mudi.onSubmitted = (hash) => this.#set({ sentUrl: transactionUrl(hash) });
      this.#mudi = mudi;
      this.#accounts = { ana, lenderA };
      this.#setUpB().catch(() => {});
      this.step = "open";
    });

  openLoan = () =>
    this.#run("preparing", async () => {
      const { mudi, ana, lenderA } = this.#ready();
      const { result, hash } = await mudi.openLoan(lenderA, ana, PRINCIPAL, {
        rateBps: RATE_A,
        dueAt: dueDate(),
      });
      this.current = { id: result, rateBps: RATE_A, outstanding: PRINCIPAL, payoff: PRINCIPAL };
      this.#receipt("Loan opened", `Lender A sent ${units(PRINCIPAL)} to Ana`, hash);
      this.step = "pay";
    });

  pay = (amount: bigint) =>
    this.#run("preparing", async () => {
      const { mudi, ana, current } = this.#ready();
      this.payment = amount;
      const { result: left, hash } = await mudi.repay(ana, current.id, amount);
      this.current = { ...current, outstanding: left, payoff: left };
      this.#receipt("Payment made", `Ana sent ${units(amount)} to Lender A for loan ${current.id}`, hash);
      this.step = "offer";
    });

  acceptOffer = () =>
    this.#run("preparing", async () => {
      const { mudi, ana, current } = this.#ready();
      if (!this.#lenderB) this.#set({ busy: "limiting" });
      const lenderB = await this.#setUpB();
      const reviewed = current.payoff;
      const limit = payoffLimit(current);
      const sent = await mudi
        .refinance(lenderB, ana, current.id, { rateBps: RATE_B, dueAt: dueDate() }, limit)
        .catch(async (error: unknown) => {
          // The balance went past what Ana accepted, so she has to see the new one.
          if (error instanceof RejectedInSimulation && error.reason === "PayoffExceedsMax") {
            throw new BalanceChanged(reviewed, await mudi.payoff(current.id));
          }
          throw error;
        });
      this.previous = current;
      this.current = {
        id: sent.result,
        rateBps: RATE_B,
        outstanding: sent.payoff,
        payoff: sent.payoff,
      };
      this.paidOff = sent.payoff;
      this.fee = sent.fee;
      this.#receipt(
        "Lender changed",
        `Lender B sent ${units(sent.payoff + sent.fee.toLender)} to Lender A for loan ${current.id}, and ${units(sent.fee.toMudi)} to Mudi`,
        sent.hash,
      );
      this.step = "closed";
    });

  tryOldLoan = () =>
    this.#run("checking", async () => {
      const { mudi, ana } = this.#ready();
      const old = this.previous;
      if (!old) return;
      try {
        await mudi.repay(ana, old.id, UNIT);
      } catch (error) {
        if (!(error instanceof RejectedInSimulation)) throw error;
        if (error.reason !== "LoanNotActive") throw error;
        this.oldLoanRefused = true;
      }
    });

  askForMore = () =>
    this.#run("checking", async () => {
      const { mudi, ana } = this.#ready();
      const terms = { rateBps: RATE_B, dueAt: dueDate() };
      try {
        const { hash } = await mudi.openLoan(await this.#setUpB(), ana, EXTRA_LOAN, terms);
        // A day after the switch, the limit is available again.
        this.#receipt("Second loan opened", `Lender B sent ${units(EXTRA_LOAN)} to Ana`, hash);
        this.extraLoan = "opened";
      } catch (error) {
        if (!(error instanceof LimitExceeded)) throw error;
        this.extraLoan = "refused";
      }
    });

  /** Starts once. After a failure, the next call starts again. */
  #setUpB(): Promise<Lender> {
    this.#settingUpB ??= createLimitedAccount(LIMIT_B).then(
      (lender) => {
        this.#lenderB = lender;
        this.#onChange();
        return lender;
      },
      (cause: unknown) => {
        this.#settingUpB = undefined;
        throw new Error("Lender B's account is not ready", { cause });
      },
    );
    return this.#settingUpB;
  }

  /** Reads the balance again. Keeps the last one if the network is busy. */
  refresh = async () => {
    const shown = this.current;
    if (!shown || this.busy) return;
    const latest = await this.#look(shown.id).catch(() => undefined);
    if (latest && !this.busy && this.current === shown) this.#set({ current: latest });
  };

  async #look(id: bigint): Promise<LoanView> {
    const { mudi } = this.#ready();
    const [loan, payoff] = await Promise.all([mudi.loan(id), mudi.payoff(id)]);
    return { id, rateBps: loan.rateBps, outstanding: loan.outstanding, payoff };
  }

  #ready() {
    if (!this.#mudi || !this.#accounts) throw new Error("The test accounts are not ready");
    const { current } = this;
    return {
      mudi: this.#mudi,
      ...this.#accounts,
      get current() {
        if (!current) throw new Error("There is no open loan");
        return current;
      },
    };
  }

  #receipt(title: string, detail: string, hash: string) {
    this.receipts.push({ title, detail, url: transactionUrl(hash) });
  }

  #goTo(step: Step) {
    if (this.busy) return;
    this.step = step;
    this.#set({ notice: undefined });
  }

  #set(change: Partial<Pick<Story, "busy" | "current" | "notice" | "sentUrl">>) {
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
      if (error instanceof BalanceChanged && this.current) {
        this.current = { ...this.current, payoff: error.current };
      }
    }
    this.#set({ busy: undefined, sentUrl: undefined });
  }
}

function dueDate(): bigint {
  return BigInt(Math.floor(Date.now() / 1_000) + PERIODS_UNTIL_DUE * deployment.periodSeconds);
}

/** Every message says whether money moved and what to do next. */
function explain(error: unknown, during: Busy): Notice {
  if (during === "funding") {
    return {
      tone: "problem",
      title: "The test accounts could not be created",
      detail: "No loan exists yet. Wait a minute and try again.",
    };
  }
  if (error instanceof BalanceChanged) {
    return {
      tone: "attention",
      title: "The balance changed before the payment went through",
      detail: `It went from ${units(error.signed)} to ${units(error.current)}. Nothing was paid. Check the new amount and accept again.`,
    };
  }
  if (error instanceof LimitExceeded) {
    return {
      tone: "problem",
      title: "Lender B's account refused this",
      detail: `It is over its limit of ${units(LIMIT_B)} a day. No money moved. Reload the page to start over.`,
    };
  }
  if (error instanceof TransferRefused) {
    return {
      tone: "problem",
      title: "The payment could not be made",
      detail:
        "Either the payer has too little, or the receiver's account cannot take that amount. No money moved.",
    };
  }
  if (error instanceof RejectedInSimulation) {
    return {
      tone: "problem",
      title: "The contract refused this",
      detail: `It answered ${error.message}. No money moved.`,
    };
  }
  if (error instanceof FailedOnNetwork) {
    return {
      tone: "problem",
      title: "The network undid this transaction",
      detail: "The loan did not change and no loan money moved. You can try again.",
      url: transactionUrl(error.hash),
    };
  }
  if (error instanceof Unconfirmed) {
    return {
      tone: "attention",
      title: "We do not know yet if this went through",
      detail: "Open the transaction before trying again. If it succeeded, start over instead.",
      url: transactionUrl(error.hash),
    };
  }
  if (error instanceof NotAccepted) {
    return {
      tone: "problem",
      title: "Stellar did not accept the transaction",
      detail: "Nothing changed and no money moved. You can try again.",
    };
  }
  return {
    tone: "problem",
    title: "Stellar testnet stopped answering",
    detail: "Nothing was sent and no money moved. Wait a moment and try again.",
  };
}
