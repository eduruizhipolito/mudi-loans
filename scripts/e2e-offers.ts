/**
 * Two lenders leave offers for Ana's loan on testnet and she takes the best one
 * alone. Uses new accounts and checks every step against the network.
 */
import assert from "node:assert/strict";
import { Transaction, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import { classicAccount } from "../client/lender.ts";
import { Mudi, feeOn } from "../client/mudi.ts";
import {
  NETWORK_PASSPHRASE,
  RPC_URL,
  UNIT,
  contractUrl,
  createFundedAccount,
  server,
  transactionUrl,
} from "../client/network.ts";
import { Offers, deployOffers, findOffers } from "../client/offers.ts";
import { createLimitedAccount, createSmartAccount } from "../client/smart-account.ts";
import {
  type ContractErrorName,
  LimitExceeded,
  RejectedInSimulation,
} from "../client/transactions.ts";
import deployment from "../deployments/testnet.json" with { type: "json" };

const { contractId, token, feeBps, treasury } = deployment;
const PRINCIPAL = 4_000n * UNIT;
/** Lender B takes over up to 4,500, and sets 90 more aside for the fee. */
const MAX_PAYOFF = 4_500n * UNIT;
const RESERVED = 4_590n * UNIT;
const DAILY_LIMIT = 6_000n * UNIT;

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
  server,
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

console.log(`Open offers on testnet, for Mudi\n${contractUrl(contractId)}\n`);
const courier = await createFundedAccount();
const [mudi, ana, lenderA, lenderB, lenderC] = await Promise.all([
  Mudi.connect(contractId),
  createFundedAccount(),
  createSmartAccount(),
  createLimitedAccount(DAILY_LIMIT, (account) => deployOffers(account, courier)),
  createFundedAccount(),
]);
assert(lenderB.contractId);
const [offersB, offersC] = await Promise.all([
  Offers.connect(lenderB.contractId),
  deployOffers(lenderC.publicKey(), lenderC).then(Offers.connect),
]);
step(`Ana: ${ana.publicKey()}`);
step(`Lender A, a smart account: ${lenderA.address}`);
step(`Lender B, a smart account that pays up to ${xlm(DAILY_LIMIT)} a day: ${lenderB.address}`);
step(`Lender B's offers: ${contractUrl(offersB.contractId)}`);
step(`Lender C, a classic account: ${lenderC.publicKey()}`);
step(`Lender C's offers: ${contractUrl(offersC.contractId)}`);

const now = BigInt(Math.floor(Date.now() / 1_000));
const dueAt = now + BigInt(30 * 86_400);
const expiresAt = now + BigInt(3 * 86_400);

console.log("\n1. Lender A lends Ana 4,000 at 40%");
const { sequence: sinceLedger } = await server.getLatestLedger();
const opened = await mudi.openLoan(lenderA, ana, PRINCIPAL, { rateBps: 4_000, dueAt });
const loan = opened.result;
step(`Loan ${loan} opened`, opened.hash);

console.log("\n2. Two lenders leave offers that stay open for three days");
const terms = { maxPayoff: MAX_PAYOFF, dueAt, expiresAt };
const [beforeB, beforeC] = await Promise.all([
  balance(lenderB.address),
  balance(lenderC.publicKey()),
]);
const fromC = await offersC.publish(classicAccount(lenderC), courier, loan, { ...terms, rateBps: 3_000 });
step(`Lender C offers 30% for up to ${xlm(MAX_PAYOFF)}`, fromC.hash);
const fromB = await offersB.publish(lenderB, courier, loan, { ...terms, rateBps: 2_500 });
step(`Lender B offers 25% for up to ${xlm(MAX_PAYOFF)}`, fromB.hash);
assert.equal(beforeB - (await balance(lenderB.address)), RESERVED);
assert.equal(beforeC - (await balance(lenderC.publicKey())), RESERVED);
step(`Each set ${xlm(RESERVED)} aside, with the fee included`);
const otherLoan = await mudi.openLoan(lenderA, ana, UNIT, { rateBps: 4_000, dueAt });
await assert.rejects(
  offersB.publish(lenderB, courier, otherLoan.result, { ...terms, rateBps: 2_500 }),
  LimitExceeded,
);
step("Refused: a second offer from lender B, over the daily limit of its account");
await rejected("withdrawing the money of an open offer", "NothingToWithdraw", offersB.withdraw(lenderB, courier));

console.log("\n3. Ana compares the offers and accepts the best one, alone");
const found = await findOffers(loan, sinceLedger);
assert.deepEqual(found.map(({ rateBps }) => rateBps), [2_500, 3_000]);
const [best] = found;
assert(best);
assert.equal(best.lender, lenderB.address);
step(`Ana finds ${found.length} offers by the number of her loan: ${found.map(({ rateBps }) => `${rateBps / 100}%`).join(" and ")}`);
const [beforeA, beforeMudi] = await Promise.all([balance(lenderA.address), balance(treasury)]);
await assert.rejects(
  offersB.accept(ana, loan, { ...best, rateBps: 1_000 }, MAX_PAYOFF),
  /sign something else/,
);
step("Ana's client refuses to sign when the contract asks for other terms than the offer shows");
const accepted = await offersB.accept(ana, loan, best, MAX_PAYOFF);
const [closed, current] = await Promise.all([mudi.loan(loan), mudi.loan(accepted.result)]);
const payoff = current.principal;
const fee = feeOn(payoff, feeBps);
assert.equal(closed.status, "Refinanced");
assert.equal(current.status, "Active");
assert.equal(current.rateBps, 2_500);
assert.equal(current.lender, offersB.contractId);
assert.equal((await balance(lenderA.address)) - beforeA, payoff + fee.toLender);
assert.equal((await balance(treasury)) - beforeMudi, fee.toMudi);
step(`Loan ${loan} closed and loan ${accepted.result} opened at 25%`, accepted.hash);
step(`Lender A received its ${xlm(payoff)} plus ${xlm(fee.toLender)}, and Mudi ${xlm(fee.toMudi)}`);
await onlySignedBy(ana.publicKey(), accepted.hash);
step("Ana's is the only signature in that transaction");
await rejected("accepting the same offer again", "NoOffer", offersB.accept(ana, loan, best, MAX_PAYOFF));
await rejected(
  "accepting lender C's offer for the closed loan",
  "LoanNotActive",
  offersC.accept(ana, loan, { ...best, rateBps: 3_000 }, MAX_PAYOFF),
);

console.log("\n4. The money comes back to each lender");
const payment = 1_000n * UNIT;
const paid = await mudi.repay(ana, accepted.result, payment);
step(`Ana paid ${xlm(payment)} of the new loan`, paid.hash);
const unused = RESERVED - payoff - fee.toLender - fee.toMudi;
assert.equal(await offersB.available(), unused + payment);
const beforeWithdraw = await balance(lenderB.address);
const withdrawn = await offersB.withdraw(lenderB, courier);
assert.equal(withdrawn.result, unused + payment);
assert.equal((await balance(lenderB.address)) - beforeWithdraw, unused + payment);
step(`Lender B withdrew ${xlm(withdrawn.result)}: that payment and what its offer did not use`, withdrawn.hash);
const cancelled = await offersC.cancel(classicAccount(lenderC), courier, loan);
assert.equal(cancelled.result, RESERVED);
assert.equal(await balance(lenderC.publicKey()), beforeC);
step(`Lender C cancelled and got its ${xlm(RESERVED)} back`, cancelled.hash);

console.log("\nAll checks passed.");

/** Fails unless `account` sent the transaction and nobody else approved any part of it. */
async function onlySignedBy(account: string, hash: string) {
  const found = await server.getTransaction(hash);
  assert(found.status === rpc.Api.GetTransactionStatus.SUCCESS);
  const transaction = TransactionBuilder.fromXDR(found.envelopeXdr, NETWORK_PASSPHRASE);
  assert(transaction instanceof Transaction);
  const [operation] = transaction.operations;
  assert(operation?.type === "invokeHostFunction");
  assert.equal(transaction.source, account);
  assert.equal(transaction.signatures.length, 1);
  assert.deepEqual(
    (operation.auth ?? []).map(({ credentials }) => credentials.type),
    ["sorobanCredentialsSourceAccount"],
  );
}
