import { Keypair, Networks } from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const EXPLORER_URL = "https://stellar.expert/explorer/testnet";

/** XLM amounts use 7 decimals. */
export const UNIT = 10_000_000n;

export const transactionUrl = (hash: string) => `${EXPLORER_URL}/tx/${hash}`;
export const contractUrl = (id: string) => `${EXPLORER_URL}/contract/${id}`;

export const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Creates a throwaway account with 10,000 test XLM. The key stays in memory. */
export async function createFundedAccount(): Promise<Keypair> {
  const account = Keypair.random();
  const url = `${FRIENDBOT_URL}?addr=${account.publicKey()}`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url).catch(() => undefined);
    if (response?.ok) return account;
    if (attempt === 4) {
      throw new Error(
        `Friendbot could not fund a test account (${response?.status ?? "no response"}). Try again in a minute.`,
      );
    }
    await pause(1_000 * 2 ** attempt);
  }
}

const RPC_BUSY = -32004;

/**
 * Repeats a simulation or a read while the public RPC says its queue is full.
 * Never use it to send a transaction.
 */
export async function whenRpcIsFree<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const busy = (error as { code?: unknown } | null)?.code === RPC_BUSY;
      if (!busy || attempt === 5) throw error;
      await pause(500 * 2 ** attempt);
    }
  }
}
