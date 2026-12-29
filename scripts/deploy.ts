/**
 * Deploys Mudi to testnet and records it in deployments/testnet.json.
 *
 * The deploying account and the one that receives Mudi's fees are created for
 * this run and then forgotten, so nobody can spend those test fees. Neither has
 * power over the contract, which has no administrator and cannot be upgraded.
 */
import { readFile, writeFile } from "node:fs/promises";
import { Asset, contract } from "@stellar/stellar-sdk";
import {
  MAX_FEE,
  NETWORK_PASSPHRASE,
  RPC_URL,
  contractUrl,
  createFundedAccount,
  transactionUrl,
} from "../client/network.ts";
import { uploadContract } from "./upload.ts";

const RECORD = new URL("../deployments/testnet.json", import.meta.url);
const PERIOD_SECONDS = 60n;
const FEE_BPS = 200;

/** The other contracts stay the same between deployments of Mudi. */
const { smartAccount, offers } = JSON.parse(await readFile(RECORD, "utf8"));

const [deployer, treasury] = await Promise.all([createFundedAccount(), createFundedAccount()]);
const signer = contract.basicNodeSigner(deployer, NETWORK_PASSPHRASE);
const { wasmHash, uploadTransaction } = await uploadContract("mudi", deployer);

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
  uploadTransaction,
  deployTransaction,
  smartAccount,
  offers,
};
await writeFile(RECORD, `${JSON.stringify(record, null, 2)}\n`);
console.log(`Contract ${contractUrl(contractId)}`);
console.log(`Deployed ${transactionUrl(deployTransaction)}`);
