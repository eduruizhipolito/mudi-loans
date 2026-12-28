import type { Keypair } from "@stellar/stellar-sdk";
import {
  BalanceChanged,
  FailedOnNetwork,
  type Loan,
  Mudi,
  RejectedInSimulation,
  type Stage,
} from "../../client/mudi.ts";
import { UNIT, createFundedAccount, transactionUrl } from "../../client/network.ts";
import deployment from "../../deployments/testnet.json";
import { units } from "./format.ts";

export const PRINCIPAL = 5_000n * UNIT;
export const RATE_A = 4_000;
export const RATE_B = 2_500;
export const MIN_PAYMENT = 1;
export const MAX_PAYMENT = 4_000;
const PERIODS_UNTIL_DUE = 730;

export type Step = "start" | "open" | "pay" | "offer" | "closed";
export type Person = "ana" | "lenderA" | "lenderB";

export interface Receipt {
  title: string;
  detail: string;
  /** Missing when the contract stopped the call before a transaction existed. */
  url?: string;
}

export interface Notice {
  tone: "problem" | "attention";
  title: string;
  detail: string;
  url?: string;
}

export interface LoanView {
  id: bigint;
  loan: Loan;
  payoff: bigint;
}

export type Busy = Stage | "funding" | "checking";

/** Everything the page shows, and the only place that changes it. */
export class Story {
  step: Step = "start";
  busy: Busy | undefined;
  notice: Notice | undefined;
  current: LoanView | undefined;
  previous: LoanView | undefined;
  readonly receipts: Receipt[] = [];
  readonly #onChange: () => void;
  #mudi: Mudi | undefined;
  #accounts: Record<Person, Keypair> | undefined;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  address(person: Person): string | undefined {
    return this.#accounts?.[person].publicKey();
  }

  begin = () =>
    this.#run("funding", async () => {
      const [mudi, ana, lenderA, lenderB] = await Promise.all([
        Mudi.connect(deployment.contractId),
        createFundedAccount(),
        createFundedAccount(),
        createFundedAccount(),
      ]);
      mudi.onStage = (stage) => this.#set({ busy: stage });
      this.#mudi = mudi;
      this.#accounts = { ana, lenderA, lenderB };
      this.step = "open";
    });

  openLoan = () =>
    this.#run("preparing", async () => {
      const { mudi, ana, lenderA } = this.#ready();
      const { result, hash } = await mudi.openLoan(lenderA, ana, PRINCIPAL, {
        rateBps: RATE_A,
        dueAt: dueDate(),
      });
      this.current = await this.#look(result);
      this.#receipt("Loan opened", `Lender A sent ${units(PRINCIPAL)} to Ana`, hash);
      this.step = "pay";
    });

  pay = (amount: bigint) =>
    this.#run("preparing", async () => {
      const { mudi, ana, current } = this.#ready();
      const { hash } = await mudi.repay(ana, current.id, amount);
      this.current = await this.#look(current.id);
      this.#receipt("Payment made", `Ana sent ${units(amount)} to Lender A`, hash);
      this.step = "offer";
    });

  acceptOffer = () =>
    this.#run("preparing", async () => {
      const { mudi, ana, lenderB, current } = this.#ready();
      const reviewed = current.payoff;
      const sent = await mudi
        .refinance(lenderB, ana, current.id, { rateBps: RATE_B, dueAt: dueDate() }, reviewed)
        .catch(async (error: unknown) => {
          // The balance grew after Ana read it, so she has to see the new one.
          if (error instanceof RejectedInSimulation && error.reason === "PayoffExceedsMax") {
            throw new BalanceChanged(reviewed, await mudi.payoff(current.id));
          }
          throw error;
        });
      [this.previous, this.current] = await Promise.all([
        this.#look(current.id),
        this.#look(sent.result),
      ]);
      this.#receipt("Lender changed", `Lender B sent ${units(sent.payoff)} to Lender A`, sent.hash);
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
        this.receipts.push({
          title: "Payment to the old loan refused",
          detail: `The contract answered ${error.reason ?? error.message}. It stopped the attempt in simulation, so no transaction exists.`,
        });
      }
    });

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
    return { id, loan, payoff };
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

  #set(change: Partial<Pick<Story, "busy" | "current" | "notice">>) {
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
    this.#set({ busy: undefined });
  }
}

function dueDate(): bigint {
  return BigInt(Math.floor(Date.now() / 1_000) + PERIODS_UNTIL_DUE * deployment.periodSeconds);
}

/** Every message says whether money moved and what to do next. */
function explain(error: unknown, during: Busy): Notice {
  if (error instanceof BalanceChanged) {
    return {
      tone: "attention",
      title: "The balance changed before the payment went through",
      detail: `It went from ${units(error.signed)} to ${units(error.current)}. Nothing was paid. Check the new amount and accept again.`,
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
  if (during === "funding") {
    return {
      tone: "problem",
      title: "The test accounts could not be created",
      detail: "No loan exists yet. Wait a minute and try again.",
    };
  }
  return {
    tone: "problem",
    title: "Stellar testnet stopped answering",
    detail:
      "The transaction may still have gone through. Compare the balance shown here with your last step before trying again, or reload to start over with new accounts.",
  };
}
