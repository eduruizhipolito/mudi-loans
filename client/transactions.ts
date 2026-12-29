import { Address, type Keypair, TransactionBuilder, contract, rpc, scValToNative } from "@stellar/stellar-sdk";
import deployment from "../deployments/testnet.json" with { type: "json" };
import type { Lender } from "./lender.ts";
import { MAX_FEE, NETWORK_PASSPHRASE } from "./network.ts";

/** Ledgers a signature stays valid for: about 5 minutes. */
const SIGNATURE_LEDGERS = 60;
/** After this, a transaction that was not included can no longer run. */
const SECONDS_TO_CONFIRM = 60;

/** `SpendingLimitExceeded` in OpenZeppelin's spending limit policy. */
const LIMIT_EXCEEDED = 3221;

/** What a call is doing right now, in order. */
export type Stage = "preparing" | "signing" | "sending";

/** Who wants to know how a transaction is going. */
export interface Progress {
  onStage: (stage: Stage) => void;
  onSubmitted: (hash: string) => void;
}

export interface Sent<T> {
  result: T;
  hash: string;
}

/** Names of Mudi's own errors, in the order of their codes. */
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

/** The same for the contract that holds a lender's offers. */
const OFFER_ERROR_NAMES = [
  "LoanNotActive",
  "PayoffExceedsMax",
  "InvalidExpiry",
  "AlreadyOffered",
  "NoOffer",
  "OfferExpired",
  "NothingToWithdraw",
  "Overflow",
] as const;

export type ContractErrorName =
  | (typeof ERROR_NAMES)[number]
  | (typeof OFFER_ERROR_NAMES)[number];

/** The call was refused during simulation, so no transaction exists. */
export class RejectedInSimulation extends Error {
  /** Missing when the refusal is not one of our contracts' own errors. */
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

/** The lender's smart account refused: the amount is over its own limit. */
export class LimitExceeded extends RejectedInSimulation {
  constructor() {
    super("The amount is over the limit of the lender's account");
    this.name = "LimitExceeded";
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

export type Call<T> = contract.AssembledTransaction<T>;

export const sentBy = (account: Keypair): contract.MethodOptions => ({
  publicKey: account.publicKey(),
  fee: MAX_FEE,
  timeoutInSeconds: SECONDS_TO_CONFIRM,
});

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Collects the lenders' signatures, checks them, and sends the transaction
 * signed by `sender`. Reports each stage to `progress`.
 */
export async function sendCall<T>(
  call: Call<T>,
  sender: Keypair,
  lenders: Lender[],
  progress?: Progress,
): Promise<Sent<T>> {
  requireSimulated(call);
  progress?.onStage("signing");
  const expiration = call.simulation.latestLedger + SIGNATURE_LEDGERS;
  for (const { address, signing } of lenders) {
    await call.signAuthEntries({ address, expiration, ...signing });
  }
  if (lenders.length > 0) {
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
        progress?.onStage("sending");
        return signed;
      },
      watcher: { onSubmitted: () => progress?.onSubmitted(hash) },
    })
    .catch((error: unknown) => {
      if (error instanceof contract.SentTransaction.Errors.SendFailed) throw new NotAccepted();
      throw hash ? new Unconfirmed(hash) : error;
    });
  if (sent.getTransactionResponse?.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new FailedOnNetwork(hash);
  }
  return { result: sent.result, hash };
}

export function requireSimulated<T>(call: Call<T>): asserts call is Call<T> & {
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
  calledId: string,
): RejectedInSimulation {
  const first = events
    .map(({ event }) => ({ id: event.contractId, topics: event.body.v0.topics }))
    .find(({ topics: [kind] }) => kind !== undefined && scValToNative(kind) === "error");
  const source = first?.id && Address.contract(first.id.value).toString();
  // The account answers for its policy, so the message only says "InvalidAction".
  if (source === deployment.smartAccount.spendingLimitPolicy) {
    const raised = first?.topics[1];
    if (raised && scValToNative(raised).code === LIMIT_EXCEEDED) return new LimitExceeded();
  }
  const code = /Error\(Contract, #(\d+)\)/.exec(error)?.[1];
  if (!code) return new RejectedInSimulation(error);
  const raisedBy = source || calledId;
  if (raisedBy === deployment.contractId) {
    return new RejectedInSimulation(error, ERROR_NAMES[Number(code) - 1]);
  }
  if (raisedBy !== calledId) return new TransferRefused();
  return new RejectedInSimulation(error, OFFER_ERROR_NAMES[Number(code) - 1]);
}
