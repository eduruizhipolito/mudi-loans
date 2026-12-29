import { type Keypair, contract, scValToNative } from "@stellar/stellar-sdk";
import type { Lender } from "./lender.ts";
import { NETWORK_PASSPHRASE, RPC_URL, server } from "./network.ts";
import {
  BalanceChanged,
  type Call,
  FailedOnNetwork,
  type Progress,
  type Sent,
  type Stage,
  requireSimulated,
  sendCall,
  sentBy,
} from "./transactions.ts";

export type LoanStatus = "Active" | "Repaid" | "Refinanced";

export interface Loan {
  lender: string;
  borrower: string;
  principal: bigint;
  outstanding: bigint;
  accruedInterest: bigint;
  rateBps: number;
  openedAt: bigint;
  dueAt: bigint;
  status: LoanStatus;
  previousLoanId: bigint | undefined;
}

export interface Terms {
  rateBps: number;
  dueAt: bigint;
}

/** What the new lender pays on top of the balance, to each of the two. */
export interface Fee {
  toLender: bigint;
  toMudi: bigint;
}

/** The fee on a balance, split and rounded as the contract does. */
export function feeOn(payoff: bigint, feeBps: number): Fee {
  const total = (payoff * BigInt(feeBps)) / 10_000n;
  const toMudi = total / 2n;
  return { toLender: total - toMudi, toMudi };
}

type Checked<T> = Call<contract.Result<T>>;
type Method<Args, T> = (args: Args, options?: contract.MethodOptions) => Promise<Checked<T>>;

interface RawLoan {
  lender: string;
  borrower: string;
  principal: bigint;
  outstanding: bigint;
  accrued_interest: bigint;
  rate_bps: number;
  opened_at: bigint;
  due_at: bigint;
  status: { tag: LoanStatus };
  previous_loan_id: bigint | undefined;
}

interface ContractMethods {
  open_loan: Method<
    { lender: string; borrower: string; principal: bigint; rate_bps: number; due_at: bigint },
    bigint
  >;
  repay: Method<{ borrower: string; loan_id: bigint; amount: bigint }, bigint>;
  payoff_amount: Method<{ loan_id: bigint }, bigint>;
  refinance: Method<
    {
      new_lender: string;
      borrower: string;
      loan_id: bigint;
      new_rate_bps: number;
      new_due_at: bigint;
      max_payoff: bigint;
    },
    bigint
  >;
  claim: Method<{ lender: string; to: string }, bigint>;
  fee_bps: () => Promise<Call<number>>;
  held_amount: (args: { lender: string }) => Promise<Call<bigint>>;
  get_loan: Method<{ loan_id: bigint }, RawLoan>;
}

export class Mudi implements Progress {
  readonly #client: ContractMethods;
  /** Called as each transaction moves forward. */
  onStage: (stage: Stage) => void = () => {};
  /** Called when the network accepts a transaction, before it confirms it. */
  onSubmitted: (hash: string) => void = () => {};

  private constructor(client: ContractMethods) {
    this.#client = client;
  }

  static async connect(contractId: string): Promise<Mudi> {
    const client = await contract.Client.from<ContractMethods>({
      contractId,
      networkPassphrase: NETWORK_PASSPHRASE,
      rpcUrl: RPC_URL,
      server,
    });
    return new Mudi(client);
  }

  async loan(loanId: bigint): Promise<Loan> {
    const raw = read(await this.#client.get_loan({ loan_id: loanId }));
    return {
      lender: raw.lender,
      borrower: raw.borrower,
      principal: raw.principal,
      outstanding: raw.outstanding,
      accruedInterest: raw.accrued_interest,
      rateBps: raw.rate_bps,
      openedAt: raw.opened_at,
      dueAt: raw.due_at,
      status: raw.status.tag,
      previousLoanId: raw.previous_loan_id,
    };
  }

  async payoff(loanId: bigint): Promise<bigint> {
    return read(await this.#client.payoff_amount({ loan_id: loanId }));
  }

  /** The borrower sends the transaction. The lender signs its part of it. */
  async openLoan(
    lender: Lender,
    borrower: Keypair,
    principal: bigint,
    terms: Terms,
  ): Promise<Sent<bigint>> {
    const args = {
      lender: lender.address,
      borrower: borrower.publicKey(),
      principal,
      rate_bps: terms.rateBps,
      due_at: terms.dueAt,
    };
    return signAgainIfUndone(async () => {
      this.onStage("preparing");
      const call = await this.#client.open_loan(args, sentBy(borrower));
      return this.#send(call, borrower, [lender]);
    });
  }

  async repay(borrower: Keypair, loanId: bigint, amount: bigint): Promise<Sent<bigint>> {
    const args = { borrower: borrower.publicKey(), loan_id: loanId, amount };
    return signAgainIfUndone(async () => {
      this.onStage("preparing");
      const call = await this.#client.repay(args, sentBy(borrower));
      return this.#send(call, borrower, []);
    });
  }

  /**
   * The borrower sends the transaction and the new lender signs the exact
   * payoff plus the fee. The previous lender takes no part.
   */
  async refinance(
    newLender: Lender,
    borrower: Keypair,
    loanId: bigint,
    terms: Terms,
    maxPayoff: bigint,
  ): Promise<Sent<bigint> & { payoff: bigint; fee: Fee }> {
    const args = {
      new_lender: newLender.address,
      borrower: borrower.publicKey(),
      loan_id: loanId,
      new_rate_bps: terms.rateBps,
      new_due_at: terms.dueAt,
      max_payoff: maxPayoff,
    };
    return signAgainIfUndone(async () => {
      this.onStage("preparing");
      const call = await this.#client.refinance(args, sentBy(borrower));
      const { payoff, fee } = amountsToSign(call);
      try {
        return { ...(await this.#send(call, borrower, [newLender])), payoff, fee };
      } catch (error) {
        const current = await this.payoff(loanId).catch(() => payoff);
        if (current !== payoff && current > 0n) throw new BalanceChanged(payoff, current);
        throw error;
      }
    });
  }

  /** Takes the payments a classic account refused, to the address it picks. */
  async claim(lender: Keypair, to: string): Promise<Sent<bigint>> {
    this.onStage("preparing");
    const args = { lender: lender.publicKey(), to };
    const call = await this.#client.claim(args, sentBy(lender));
    return this.#send(call, lender, []);
  }

  /** The fee for moving a loan, in basis points of its balance. */
  async feeBps(): Promise<number> {
    return (await this.#client.fee_bps()).result;
  }

  /** What a lender can take with `claim`. */
  async heldAmount(lender: string): Promise<bigint> {
    return (await this.#client.held_amount({ lender })).result;
  }

  async #send<T>(call: Checked<T>, sender: Keypair, lenders: Lender[]): Promise<Sent<T>> {
    const { result, hash } = await sendCall(call, sender, lenders, this);
    return { result: result.unwrap(), hash };
  }
}

/**
 * A transaction names the entries it will write. The network undoes it if
 * someone else's loan takes the expected id first, or if a lender's account
 * starts or stops accepting payments in between. Nothing moved, so sign it
 * again with the same terms.
 */
export async function signAgainIfUndone<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof FailedOnNetwork) || tries === 4) throw error;
    }
  }
}

function read<T>(call: Checked<T>): T {
  requireSimulated(call);
  return call.result.unwrap();
}

/**
 * Reads what the new lender is about to sign for from the event that the
 * simulated call published. The signature covers their exact sum, so a
 * different balance needs a new one.
 */
function amountsToSign<T>(call: Call<T>): { payoff: bigint; fee: Fee } {
  requireSimulated(call);
  for (const { event } of call.simulation.events) {
    const { topics, data } = event.body.v0;
    if (!topics[0] || scValToNative(topics[0]) !== "loan_refinanced") continue;
    const { payoff, fee_to_lender, fee_to_mudi } = scValToNative(data);
    return { payoff, fee: { toLender: fee_to_lender, toMudi: fee_to_mudi } };
  }
  throw new Error("The call does not refinance a loan");
}
