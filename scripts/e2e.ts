/**
 * Runs the whole story on testnet with new accounts and checks every step
 * against the network. Exits with an error if anything differs.
 */
import assert from "node:assert/strict";
import {
  Asset,
  Horizon,
  type Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
  contract,
  inspectAuthEntry,
  rpc,
} from "@stellar/stellar-sdk";
import deployment from "../deployments/testnet.json" with { type: "json" };
import { BalanceChanged, type ContractErrorName, Mudi, RejectedInSimulation } from "../client/mudi.ts";
import {
  MAX_FEE,
  NETWORK_PASSPHRASE,
  RPC_URL,
  UNIT,
  contractUrl,
  createFundedAccount,
  pause,
  transactionUrl,
} from "../client/network.ts";

const { contractId, token, periodSeconds } = deployment;
const server = new rpc.Server(RPC_URL);
const PRINCIPAL = 5_000n * UNIT;
const PAYMENT = 1_000n * UNIT;

const xlm = (amount: bigint) => `${(Number(amount) / Number(UNIT)).toFixed(7)} XLM`;
const step = (text: string, hash?: string) =>
  console.log(`- ${text}${hash ? `\n  ${transactionUrl(hash)}` : ""}`);

interface Token {
  balance(args: { id: string }): Promise<contract.AssembledTransaction<bigint>>;
}
const tokenClient = await contract.Client.from<Token>({
  contractId: token,
  networkPassphrase: NETWORK_PASSPHRASE,
  rpcUrl: RPC_URL,
});
const balance = async (id: string) => (await tokenClient.balance({ id })).result;

async function rejected(what: string, reason: ContractErrorName, call: Promise<unknown>) {
  const error = await call.then(
    () => assert.fail(`${what}: the contract accepted it`),
    (failure: unknown) => failure,
  );
  assert(error instanceof RejectedInSimulation, String(error));
  assert.equal(error.reason, reason);
  step(`Rejected: ${what} (${reason}). Stopped in simulation, so there is no transaction.`);
}

/** Everyone whose signature the network checked in a transaction. */
async function signersOf(hash: string): Promise<string[]> {
  const found = await server.getTransaction(hash);
  assert(found.status === rpc.Api.GetTransactionStatus.SUCCESS);
  const transaction = TransactionBuilder.fromXDR(found.envelopeXdr, NETWORK_PASSPHRASE);
  assert(transaction instanceof Transaction);
  const [operation] = transaction.operations;
  assert(operation?.type === "invokeHostFunction");
  const entries = (operation.auth ?? []).map(inspectAuthEntry);
  return [transaction.source, ...entries.flatMap(({ address }) => address ?? [])];
}

console.log(`Mudi end to end on testnet\n${contractUrl(contractId)}\n`);
const [mudi, ana, lenderA, lenderB, lenderC] = await Promise.all([
  Mudi.connect(contractId),
  createFundedAccount(),
  createFundedAccount(),
  createFundedAccount(),
  createFundedAccount(),
]);
const people = { ana, lenderA, lenderB, lenderC };
for (const [name, account] of Object.entries(people)) step(`${name}: ${account.publicKey()}`);
const id = (account: Keypair) => account.publicKey();
const dueAt = BigInt(Math.floor(Date.now() / 1_000) + 730 * periodSeconds);

console.log("\n1. Lender A lends Ana 5,000 at 40%");
const beforeLoan = await balance(id(lenderA));
const opened = await mudi.openLoan(lenderA, ana, PRINCIPAL, { rateBps: 4_000, dueAt });
const oldLoan = opened.result;
assert.equal(beforeLoan - (await balance(id(lenderA))), PRINCIPAL);
step(`Loan ${oldLoan} opened, ${xlm(PRINCIPAL)} went straight to Ana`, opened.hash);

console.log("\n2. Interest accrues and Ana pays part of the loan");
let owed = await mudi.payoff(oldLoan);
for (const start = Date.now(); owed === PRINCIPAL; owed = await mudi.payoff(oldLoan)) {
  assert(Date.now() - start < 3 * periodSeconds * 1_000, "The balance never grew");
  await pause(3_000);
}
step(`Balance after a whole period: ${xlm(owed)}`);
const repaid = await mudi.repay(ana, oldLoan, PAYMENT);
step(`Ana paid ${xlm(PAYMENT)}, ${xlm(repaid.result)} left`, repaid.hash);

console.log("\n3. Lender B offers 25% and Ana accepts");
const offer = { rateBps: 2_500, dueAt };
await rejected(
  "the balance is above the most Ana accepted",
  "PayoffExceedsMax",
  mudi.refinance(lenderB, ana, oldLoan, offer, 1n),
);
const beforeRefinance = await balance(id(lenderA));
const refinanced = await withFreshBalance(() =>
  mudi.refinance(lenderB, ana, oldLoan, offer, PRINCIPAL),
);
const newLoan = refinanced.result;
assert.equal((await balance(id(lenderA))) - beforeRefinance, refinanced.payoff);
assert.equal(await mudi.heldAmount(id(lenderA)), 0n);
step(`Lender A received ${xlm(refinanced.payoff)} and loan ${newLoan} opened`, refinanced.hash);

const signers = await signersOf(refinanced.hash);
assert.deepEqual(new Set(signers), new Set([id(ana), id(lenderB)]));
step("Signed by Ana and lender B only. Lender A signed nothing.");

const [before, after] = await Promise.all([mudi.loan(oldLoan), mudi.loan(newLoan)]);
assert.equal(before.status, "Refinanced");
assert.equal(await mudi.payoff(oldLoan), 0n);
assert.equal(after.status, "Active");
assert.equal(after.lender, id(lenderB));
assert.equal(after.principal, refinanced.payoff);
assert.equal(after.previousLoanId, oldLoan);
step(`Loan ${oldLoan} is closed. Loan ${newLoan} points back to it.`);

console.log("\n4. The old loan cannot be used again");
await rejected("paying the old loan", "LoanNotActive", mudi.repay(ana, oldLoan, UNIT));
await rejected(
  "refinancing the old loan again",
  "LoanNotActive",
  mudi.refinance(lenderB, ana, oldLoan, offer, PRINCIPAL),
);

console.log("\n5. Lender C makes its account refuse payments, and Ana leaves anyway");
const trap = await mudi.openLoan(lenderC, ana, PAYMENT, { rateBps: 4_000, dueAt });
step(`Loan ${trap.result} opened with lender C, ${xlm(PAYMENT)}`, trap.hash);
step("Lender C offers to buy so much XLM that its payments do not fit", await refusePayments(lenderC));
const blockedBalance = await balance(id(lenderC));
const smallPayment = 100n * UNIT;
const heldPayment = await mudi.repay(ana, trap.result, smallPayment);
assert.equal(await mudi.heldAmount(id(lenderC)), smallPayment);
step(`Ana paid ${xlm(smallPayment)}. Mudi keeps it for lender C`, heldPayment.hash);
const escaped = await withFreshBalance(() =>
  mudi.refinance(lenderB, ana, trap.result, offer, PRINCIPAL),
);
const held = smallPayment + escaped.payoff;
assert.equal(await mudi.heldAmount(id(lenderC)), held);
assert.equal(await balance(id(lenderC)), blockedBalance);
assert.equal(await mudi.payoff(trap.result), 0n);
assert.equal((await mudi.loan(escaped.result)).lender, id(lenderB));
step(`Loan ${trap.result} closed and loan ${escaped.result} opened with lender B`, escaped.hash);

const beforeClaim = await balance(id(lenderA));
const claimed = await mudi.claim(lenderC, id(lenderA));
assert.equal(claimed.result, held);
assert.equal((await balance(id(lenderA))) - beforeClaim, held);
assert.equal(await mudi.heldAmount(id(lenderC)), 0n);
step(`Lender C sent the ${xlm(held)} it was owed to another account`, claimed.hash);
await rejected("claiming twice", "NothingToClaim", mudi.claim(lenderC, id(lenderA)));

console.log("\nAll checks passed.");

/**
 * An account cannot hold more XLM than an i64 allows, and an offer to buy XLM
 * reserves room for it. This one leaves room for about 10 XLM.
 */
async function refusePayments(lender: Keypair): Promise<string> {
  const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
  const room = 2n ** 63n - 1n - (await balance(id(lender)));
  const buyAmount = room - 10n * UNIT;
  const digits = buyAmount.toString();
  const transaction = new TransactionBuilder(await horizon.loadAccount(id(lender)), {
    fee: MAX_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.manageBuyOffer({
        selling: new Asset("BLOCK", id(lender)),
        buying: Asset.native(),
        buyAmount: `${digits.slice(0, -7)}.${digits.slice(-7)}`,
        price: "0.0000001",
      }),
    )
    .setTimeout(120)
    .build();
  transaction.sign(lender);
  return (await horizon.submitTransaction(transaction)).hash;
}

/** A period can end between signing and sending. Then both sign again. */
async function withFreshBalance<T>(attempt: () => Promise<T>): Promise<T> {
  return attempt().catch((error: unknown) => {
    if (!(error instanceof BalanceChanged)) throw error;
    step(`The balance changed to ${xlm(error.current)} after signing. Signing again.`);
    return attempt();
  });
}
