import { readFile } from "node:fs/promises";
import { type Keypair, Operation, TransactionBuilder, hash, rpc } from "@stellar/stellar-sdk";
import { MAX_FEE, NETWORK_PASSPHRASE, server, transactionUrl } from "../client/network.ts";

/** Puts the code of a built contract on testnet, ready to be deployed. */
export async function uploadContract(name: "mudi" | "offers", payer: Keypair) {
  const file = new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);
  const wasm = await readFile(file).catch(() => {
    throw new Error("Build the contract first: stellar contract build");
  });
  const wasmHash = Buffer.from(hash(wasm)).toString("hex");
  const upload = await server.prepareTransaction(
    new TransactionBuilder(await server.getAccount(payer.publicKey()), {
      fee: MAX_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(Operation.uploadContractWasm({ wasm }))
      .setTimeout(120)
      .build(),
  );
  upload.sign(payer);
  const { hash: uploadTransaction } = await server.sendTransaction(upload);
  const { status } = await server.pollTransaction(uploadTransaction, { attempts: 30 });
  if (status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Upload failed: ${transactionUrl(uploadTransaction)}`);
  }
  console.log(`Uploaded ${name}.wasm, ${wasm.length} bytes, hash ${wasmHash}`);
  return { wasmHash, uploadTransaction };
}
