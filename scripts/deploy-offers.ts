/**
 * Uploads the code for open offers to testnet and records it in
 * deployments/testnet.json. Each lender then creates its own copy of it.
 */
import { readFile, writeFile } from "node:fs/promises";
import { createFundedAccount } from "../client/network.ts";
import { uploadContract } from "./upload.ts";

const RECORD = new URL("../deployments/testnet.json", import.meta.url);

const record = JSON.parse(await readFile(RECORD, "utf8"));
record.offers = await uploadContract("offers", await createFundedAccount());
await writeFile(RECORD, `${JSON.stringify(record, null, 2)}\n`);
