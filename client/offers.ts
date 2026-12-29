/**
 * Open offers to take over a loan. Each lender has its own copy of the
 * contract, which holds the money for its offers and becomes the lender in Mudi.
 */
import { Address, type Keypair, contract, nativeToScVal, scValToNative, type xdr } from "@stellar/stellar-sdk";
import deployment from "../deployments/testnet.json" with { type: "json" };
import type { Lender } from "./lender.ts";
import { type Terms, signAgainIfUndone } from "./mudi.ts";
import { NETWORK_PASSPHRASE, RPC_URL, server } from "./network.ts";
import { type Call, type Progress, type Sent, requireSimulated, sendCall, sentBy } from "./transactions.ts";

export interface OfferTerms extends Terms {
  /** The highest balance the lender takes over. */
  maxPayoff: bigint;
  expiresAt: bigint;
}

export interface Offer extends OfferTerms {
  /** The lender's copy of the contract, which would hold the new loan. */
  contractId: string;
  lender: string;
}

interface RawOffer {
  max_payoff: bigint;
  rate_bps: number;
  due_at: bigint;
  expires_at: bigint;
  reserved: bigint;
}

type Checked<T> = Call<contract.Result<T>>;
type Method<Args, T> = (args: Args, options: contract.MethodOptions) => Promise<Checked<T>>;

interface ContractMethods {
  publish: Method<
    { loan_id: bigint; max_payoff: bigint; rate_bps: number; due_at: bigint; expires_at: bigint },
    bigint
  >;
  accept: Method<{ borrower: string; loan_id: bigint; max_payoff: bigint }, bigint>;
  cancel: Method<{ loan_id: bigint }, bigint>;
  withdraw: (options: contract.MethodOptions) => Promise<Checked<bigint>>;
  get_offer: (args: { loan_id: bigint }) => Promise<Call<RawOffer | undefined>>;
  available: () => Promise<Call<bigint>>;
  lender: () => Promise<Call<string>>;
}

/** Creates a lender's copy of the contract. `payer` gets no power over it. */
export async function deployOffers(lender: string, payer: Keypair): Promise<string> {
  const call = await contract.Client.deploy(
    { lender, mudi: deployment.contractId, token: deployment.token },
    {
      wasmHash: deployment.offers.wasmHash,
      networkPassphrase: NETWORK_PASSPHRASE,
      rpcUrl: RPC_URL,
      server,
      ...sentBy(payer),
    },
  );
  const { result } = await sendCall(call, payer, []);
  return result.options.contractId;
}

/** Every open offer for a loan, best rate first, from any lender. */
export async function findOffers(loanId: bigint, sinceLedger: number): Promise<Offer[]> {
  const topics = [
    nativeToScVal("offer_published", { type: "symbol" }).toXdr("base64"),
    nativeToScVal(loanId, { type: "u64" }).toXdr("base64"),
    "*",
  ];
  const { events } = await server.getEvents({
    startLedger: sinceLedger,
    filters: [{ type: "contract", topics: [topics] }],
  });
  const ids = new Set(events.flatMap(({ contractId }) => contractId?.toString() ?? []));
  const found = await Promise.all(
    [...ids].map(async (id) => (await Offers.connect(id)).offer(loanId).catch(() => undefined)),
  );
  const now = BigInt(Math.floor(Date.now() / 1_000));
  return found
    .filter((offer) => offer !== undefined)
    .filter(({ expiresAt }) => expiresAt > now)
    .sort((a, b) => a.rateBps - b.rateBps);
}

export class Offers {
  readonly contractId: string;
  readonly #client: ContractMethods;
  /** Hears about each stage while the borrower accepts. */
  progress: Progress | undefined;

  private constructor(contractId: string, client: ContractMethods) {
    this.contractId = contractId;
    this.#client = client;
  }

  static async connect(contractId: string): Promise<Offers> {
    const client = await contract.Client.from<ContractMethods>({
      contractId,
      networkPassphrase: NETWORK_PASSPHRASE,
      rpcUrl: RPC_URL,
      server,
    });
    return new Offers(contractId, client);
  }

  async offer(loanId: bigint): Promise<Offer | undefined> {
    const [{ result: raw }, { result: lender }] = await Promise.all([
      this.#client.get_offer({ loan_id: loanId }),
      this.#client.lender(),
    ]);
    return raw && {
      contractId: this.contractId,
      lender,
      maxPayoff: raw.max_payoff,
      rateBps: raw.rate_bps,
      dueAt: raw.due_at,
      expiresAt: raw.expires_at,
    };
  }

  /** What the lender can take with `withdraw`. */
  async available(): Promise<bigint> {
    return (await this.#client.available()).result;
  }

  /** The lender signs, and the money for the offer moves into the contract. */
  async publish(lender: Lender, payer: Keypair, loanId: bigint, terms: OfferTerms) {
    const args = {
      loan_id: loanId,
      max_payoff: terms.maxPayoff,
      rate_bps: terms.rateBps,
      due_at: terms.dueAt,
      expires_at: terms.expiresAt,
    };
    return send(await this.#client.publish(args, sentBy(payer)), payer, lender);
  }

  /**
   * Only the borrower signs, and only for the terms of `offer`. If the contract
   * asks for anything else, this stops first.
   */
  async accept(borrower: Keypair, loanId: bigint, offer: OfferTerms, maxPayoff: bigint) {
    const args = { borrower: borrower.publicKey(), loan_id: loanId, max_payoff: maxPayoff };
    return signAgainIfUndone(async () => {
      this.progress?.onStage("preparing");
      const call = await this.#client.accept(args, sentBy(borrower));
      requireOnlyRefinance(call, this.contractId, [
        this.contractId,
        borrower.publicKey(),
        loanId,
        offer.rateBps,
        offer.dueAt,
        maxPayoff,
      ]);
      return send(call, borrower, undefined, this.progress);
    });
  }

  /** Withdraws the offer, expired or not. The lender gets its money back. */
  async cancel(lender: Lender, payer: Keypair, loanId: bigint) {
    return send(await this.#client.cancel({ loan_id: loanId }, sentBy(payer)), payer, lender);
  }

  /** Sends the lender everything that is not set aside for an open offer. */
  async withdraw(lender: Lender, payer: Keypair) {
    return send(await this.#client.withdraw(sentBy(payer)), payer, lender);
  }
}

/** A lender that sends the transaction itself has already signed for its part. */
async function send<T>(
  call: Checked<T>,
  sender: Keypair,
  lender?: Lender,
  progress?: Progress,
): Promise<Sent<T>> {
  const signers = lender && lender.address !== sender.publicKey() ? [lender] : [];
  const { result, hash } = await sendCall(call, sender, signers, progress);
  return { result: result.unwrap(), hash };
}

/**
 * Anyone can publish an offer from a contract of their own, so the borrower
 * should not sign whatever it asks for. This allows one thing: accepting, with
 * Mudi's `refinance` on these terms inside and nothing else.
 */
function requireOnlyRefinance<T>(call: Call<T>, offersId: string, terms: unknown[]) {
  requireSimulated(call);
  const [entry, ...others] = call.simulation.result?.auth ?? [];
  const accept = entry?.rootInvocation;
  const [refinance, ...more] = accept?.subInvocations ?? [];
  const asExpected =
    accept &&
    refinance &&
    others.length + more.length + refinance.subInvocations.length === 0 &&
    describe(accept).startsWith(`${offersId} accept `) &&
    describe(refinance) === `${deployment.contractId} refinance ${terms.join()}`;
  if (!asExpected) throw new Error("The offer asks the borrower to sign something else");
}

function describe({ function: called }: xdr.SorobanAuthorizedInvocation): string {
  if (called.type !== "sorobanAuthorizedFunctionTypeContractFn") return called.type;
  const { contractAddress, functionName, args } = called.contractFn;
  const values = args.map((arg) => String(scValToNative(arg)));
  return `${Address.fromScAddress(contractAddress)} ${functionName} ${values.join()}`;
}
