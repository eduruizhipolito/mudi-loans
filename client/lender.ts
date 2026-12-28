import { type Keypair, type authorizeEntry, contract } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "./network.ts";

/** Someone who lends through Mudi, and how their account signs. */
export interface Lender {
  address: string;
  signing:
    | { signAuthEntry: contract.SignAuthEntry }
    /** For smart accounts, which decide what counts as a signature. */
    | { authorizeEntry: typeof authorizeEntry };
}

/** A classic Stellar account, with one key that can do everything. */
export function classicAccount(keypair: Keypair): Lender {
  const { signAuthEntry } = contract.basicNodeSigner(keypair, NETWORK_PASSPHRASE);
  return { address: keypair.publicKey(), signing: { signAuthEntry } };
}
