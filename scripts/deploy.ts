/**
 * Deploys Mudi to testnet and records it in deployments/testnet.json.
 *
 * The deploying account and the one that receives Mudi's fees are created for
 * this run and then forgotten, so nobody can spend those test fees. Neither has
 * power over the contract, which has no administrator and cannot be upgraded.
 */
import { readFile, writeFile } from "node:fs/promises";
import {
  Asset,
  Operation,
  TransactionBuilder,
  contract,
  hash,
  rpc,
} from "@stellar/stellar-sdk";
import {
  MAX_FEE,
  NETWORK_PASSPHRASE,
  RPC_URL,
  contractUrl,
  createFundedAccount,
  transactionUrl,
} from "../client/network.ts";

const WASM = new URL("../target/wasm32v1-none/release/mudi.wasm", import.meta.url);
const RECORD = new URL("../deployments/testnet.json", import.meta.url);
const PERIOD_SECONDS = 60n;
const FEE_BPS = 200;

/** OpenZeppelin's contracts stay the same between deployments of Mudi. */
const { smartAccount } = JSON.parse(await readFile(RECORD, "utf8"));

const wasm = await readFile(WASM).catch(() => {
  throw new Error("Build the contract first: stellar contract build");
});
const wasmHash = Buffer.from(hash(wasm)).toString("hex");
const server = new rpc.Server(RPC_URL);
const [deployer, treasury] = await Promise.all([createFundedAccount(), createFundedAccount()]);
const signer = contract.basicNodeSigner(deployer, NETWORK_PASSPHRASE);

const upload = await server.prepareTransaction(
  new TransactionBuilder(await server.getAccount(deployer.publicKey()), {
    fee: MAX_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(120)
    .build(),
);
upload.sign(deployer);
const uploaded = await server.sendTransaction(upload);
const uploadResult = await server.pollTransaction(uploaded.hash, { attempts: 30 });
if (uploadResult.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
  throw new Error(`Upload failed: ${transactionUrl(uploaded.hash)}`);
}
console.log(`Uploaded ${wasm.length} bytes, hash ${wasmHash}`);

const token = Asset.native().contractId(NETWORK_PASSPHRASE);
const deployment = await contract.Client.deploy(
  {
    token,
    period_seconds: PERIOD_SECONDS,
    fee_bps: FEE_BPS,
    treasury: treasury.publicKey(),
  },
  {
    wasmHash,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    publicKey: deployer.publicKey(),
    fee: MAX_FEE,
    ...signer,
  },
);
const sent = await deployment.signAndSend();
const contractId = sent.result.options.contractId;
const deployTransaction = sent.sendTransactionResponse?.hash;
if (!deployTransaction) throw new Error("The network did not return a transaction hash");

const record = {
  network: "testnet",
  contractId,
  wasmHash,
  token,
  tokenName: "XLM",
  periodSeconds: Number(PERIOD_SECONDS),
  feeBps: FEE_BPS,
  treasury: treasury.publicKey(),
  uploadTransaction: uploaded.hash,
  deployTransaction,
  smartAccount,
};
await writeFile(RECORD, `${JSON.stringify(record, null, 2)}\n`);
console.log(`Contract ${contractUrl(contractId)}`);
console.log(`Deployed ${transactionUrl(deployTransaction)}`);
