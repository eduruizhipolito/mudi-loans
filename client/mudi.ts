import {
  Address,
  type Keypair,
  TransactionBuilder,
  type xdr,
  contract,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { MAX_FEE, NETWORK_PASSPHRASE, RPC_URL, server } from "./network.ts";

/** Ledgers a signature stays valid for: about 5 minutes. */
const SIGNATURE_LEDGERS = 60;
/** After this, a transaction that was not included can no longer run. */
const SECONDS_TO_CONFIRM = 60;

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

/** What a call is doing right now, in order. */
export type Stage = "preparing" | "signing" | "sending";

export interface Sent<T> {
  result: T;
  hash: string;
}

/** Names of the contract's own errors, in the order of their codes. */
const ERROR_NAMES = [
  "InvalidPeriod",
  "InvalidAmount",
  "InvalidRate",
  "InvalidDueDate",
  "SameParty",
  "SameLender",
  "LoanNotFound",
  "LoanNotActive",
  "NotBorrower",
  "Overpayment",
  "PayoffExceedsMax",
  "Overflow",
  "NothingToClaim",
  "InvalidRecipient",
] as const;

export type ContractErrorName = (typeof ERROR_NAMES)[number];

/** The call was refused during simulation, so no transaction exists. */
export class RejectedInSimulation extends Error {
  /** Missing when the refusal is not one of Mudi's own errors. */
  readonly reason: ContractErrorName | undefined;

  constructor(detail: string, reason?: ContractErrorName) {
    super(reason ?? detail.split("\n")[0]);
    this.name = "RejectedInSimulation";
    this.reason = reason;
  }
}

/**
 * The asset refused the transfer: the payer has too little, or the receiver
 * cannot take that much.
 */
export class TransferRefused extends RejectedInSimulation {
  constructor() {
    super("The asset refused the transfer");
    this.name = "TransferRefused";
  }
}

/** The balance moved after the new lender signed. Nothing was paid. */
export class BalanceChanged extends Error {
  readonly signed: bigint;
  readonly current: bigint;

  constructor(signed: bigint, current: bigint) {
    super("The balance changed after it was signed");
    this.name = "BalanceChanged";
    this.signed = signed;
    this.current = current;
  }
}

/** The network ran the transaction and undid it. Only the fee was charged. */
export class FailedOnNetwork extends Error {
  readonly hash: string;

  constructor(hash: string) {
    super("The network rejected the transaction");
    this.name = "FailedOnNetwork";
    this.hash = hash;
  }
}

/** The network did not take the transaction, so nothing changed. */
export class NotAccepted extends Error {
  constructor() {
    super("The network did not accept the transaction");
    this.name = "NotAccepted";
  }
}

/** The transaction was sent and its outcome is not known yet. */
export class Unconfirmed extends Error {
  readonly hash: string;

  constructor(hash: string) {
    super("The network did not confirm the transaction in time");
    this.name = "Unconfirmed";
    this.hash = hash;
  }
}

type Call<T> = contract.AssembledTransaction<contract.Result<T>>;
type Method<Args, T> = (args: Args, options?: contract.MethodOptions) => Promise<Call<T>>;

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
  held_amount: (args: { lender: string }) => Promise<contract.AssembledTransaction<bigint>>;
  get_loan: Method<{ loan_id: bigint }, RawLoan>;
}

export class Mudi {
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
    lender: Keypair,
    borrower: Keypair,
    principal: bigint,
    terms: Terms,
  ): Promise<Sent<bigint>> {
    const args = {
      lender: lender.publicKey(),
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
   * payoff. The previous lender takes no part.
   */
  async refinance(
    newLender: Keypair,
    borrower: Keypair,
    loanId: bigint,
    terms: Terms,
    maxPayoff: bigint,
  ): Promise<Sent<bigint> & { payoff: bigint }> {
    const args = {
      new_lender: newLender.publicKey(),
      borrower: borrower.publicKey(),
      loan_id: loanId,
      new_rate_bps: terms.rateBps,
      new_due_at: terms.dueAt,
      max_payoff: maxPayoff,
    };
    return signAgainIfUndone(async () => {
      this.onStage("preparing");
      const call = await this.#client.refinance(args, sentBy(borrower));
      const payoff = signedTransferAmount(call, newLender.publicKey());
      try {
        return { ...(await this.#send(call, borrower, [newLender])), payoff };
      } catch (error) {
        const current = await this.payoff(loanId).catch(() => payoff);
        if (current !== payoff && current > 0n) throw new BalanceChanged(payoff, current);
        throw error;
      }
    });
  }

  /** Takes the payments the lender's account refused, to the address it picks. */
  async claim(lender: Keypair, to: string): Promise<Sent<bigint>> {
    this.onStage("preparing");
    const args = { lender: lender.publicKey(), to };
    const call = await this.#client.claim(args, sentBy(lender));
    return this.#send(call, lender, []);
  }

  /** What a lender can take with `claim`. */
  async heldAmount(lender: string): Promise<bigint> {
    return (await this.#client.held_amount({ lender })).result;
  }

  async #send<T>(call: Call<T>, sender: Keypair, others: Keypair[]): Promise<Sent<T>> {
    requireSimulated(call);
    this.onStage("signing");
    const expiration = call.simulation.latestLedger + SIGNATURE_LEDGERS;
    for (const signer of others) {
      const { signAuthEntry } = contract.basicNodeSigner(signer, NETWORK_PASSPHRASE);
      await call.signAuthEntries({ address: signer.publicKey(), signAuthEntry, expiration });
    }
    if (others.length > 0) {
      // Checks the signatures against the current balance before paying a fee.
      await call.simulate();
      requireSimulated(call);
    }
    const { signTransaction } = contract.basicNodeSigner(sender, NETWORK_PASSPHRASE);
    let hash = "";
    const sent = await call
      .signAndSend({
        signTransaction: async (transaction, options) => {
          const signed = await signTransaction(transaction, options);
          hash = hex(TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE).hash());
          this.onStage("sending");
          return signed;
        },
        watcher: { onSubmitted: () => this.onSubmitted(hash) },
      })
      .catch((error: unknown) => {
        if (error instanceof contract.SentTransaction.Errors.SendFailed) throw new NotAccepted();
        throw hash ? new Unconfirmed(hash) : error;
      });
    if (sent.getTransactionResponse?.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new FailedOnNetwork(hash);
    }
    return { result: sent.result.unwrap(), hash };
  }
}

/**
 * A transaction names the entries it will write. The network undoes it if
 * someone else's loan takes the expected id first, or if a lender's account
 * starts or stops accepting payments in between. Nothing moved, so sign it
 * again with the same terms.
 */
async function signAgainIfUndone<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof FailedOnNetwork) || tries === 4) throw error;
    }
  }
}

const sentBy = (account: Keypair): contract.MethodOptions => ({
  publicKey: account.publicKey(),
  fee: MAX_FEE,
  timeoutInSeconds: SECONDS_TO_CONFIRM,
});

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function read<T>(call: Call<T>): T {
  requireSimulated(call);
  return call.result.unwrap();
}

function requireSimulated<T>(call: Call<T>): asserts call is Call<T> & {
  simulation: rpc.Api.SimulateTransactionSuccessResponse;
} {
  const { simulation } = call;
  if (!simulation) throw new Error("The call was not simulated");
  if (rpc.Api.isSimulationError(simulation)) {
    throw rejection(simulation, call.options.contractId);
  }
}

/**
 * Error codes repeat between contracts: 10 is Overpayment in Mudi and a balance
 * problem in the asset. The first error event tells which contract raised it.
 */
function rejection(
  { error, events }: rpc.Api.SimulateTransactionErrorResponse,
  mudiId: string,
): RejectedInSimulation {
  const code = /Error\(Contract, #(\d+)\)/.exec(error)?.[1];
  if (!code) return new RejectedInSimulation(error);
  const first = events.find(({ event }) => {
    const [topic] = event.body.v0.topics;
    return topic !== undefined && scValToNative(topic) === "error";
  });
  const source = first?.event.contractId;
  if (source && Address.contract(source.value).toString() !== mudiId) return new TransferRefused();
  return new RejectedInSimulation(error, ERROR_NAMES[Number(code) - 1]);
}

/** Reads the token amount that `signer` is about to authorize in this call. */
function signedTransferAmount<T>(call: Call<T>, signer: string): bigint {
  requireSimulated(call);
  const entries: xdr.SorobanAuthorizationEntry[] = call.simulation.result?.auth ?? [];
  for (const entry of entries) {
    const transfer = entry.rootInvocation.subInvocations[0];
    if (transfer?.function.type !== "sorobanAuthorizedFunctionTypeContractFn") continue;
    const [from, , amount] = transfer.function.contractFn.args.map((arg) => scValToNative(arg));
    if (from === signer) return BigInt(amount);
  }
  throw new Error("The call does not include a transfer from the new lender");
}
