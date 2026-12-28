import { Asset, Keypair, Networks, rpc, type Transaction, type FeeBumpTransaction } from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const EXPLORER_URL = "https://stellar.expert/explorer/testnet";

/** XLM amounts use 7 decimals. */
export const UNIT = 10_000_000n;

export const transactionUrl = (hash: string) => `${EXPLORER_URL}/tx/${hash}`;
export const contractUrl = (id: string) => `${EXPLORER_URL}/contract/${id}`;

/**
 * The most a transaction offers to be included, in stroops: 1 test XLM. The
 * network charges less unless it is busy. With the minimum fee, a transaction
 * can wait for minutes while others pay more.
 */
export const MAX_FEE = "10000000";

export const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const REQUEST_TIMEOUT_MS = 15_000;
const RPC_BUSY = -32004;

/** The public RPC is busy, or the connection failed or took too long. */
function isTemporary(error: unknown): boolean {
  const { code, response, isAxiosError } = error as {
    code?: unknown;
    response?: { status: number };
    isAxiosError?: boolean;
  };
  if (response) return response.status === 429 || response.status >= 500;
  return code === RPC_BUSY || isAxiosError === true;
}

async function repeatRead<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt === 5 || !isTemporary(error)) throw error;
      await pause(500 * 2 ** attempt);
    }
  }
}

/**
 * Repeats reads and simulations after a temporary failure. It never repeats
 * `sendTransaction`, so one signature is sent once.
 */
class PatientServer extends rpc.Server {
  override getAccount(address: string) {
    return repeatRead(() => super.getAccount(address));
  }

  override getTransaction(hash: string) {
    return repeatRead(() => super.getTransaction(hash));
  }

  override simulateTransaction(
    transaction: Transaction | FeeBumpTransaction,
    ...options: SimulateOptions
  ) {
    return repeatRead(() => super.simulateTransaction(transaction, ...options));
  }
}

type SimulateOptions =
  Parameters<rpc.Server["simulateTransaction"]> extends [unknown, ...infer Rest] ? Rest : never;

export const server: rpc.Server = new PatientServer(RPC_URL, { timeout: REQUEST_TIMEOUT_MS });

/** Creates a throwaway account with 10,000 test XLM. The key stays in memory. */
export async function createFundedAccount(): Promise<Keypair> {
  const account = Keypair.random();
  await askFriendbot(account.publicKey(), () => server.getAccount(account.publicKey()));
  return account;
}

/** Gives 10,000 test XLM to a contract. */
export async function fundContract(address: string): Promise<void> {
  await askFriendbot(address, async () => {
    const { balanceEntry } = await server.getAssetBalance(address, Asset.native(), NETWORK_PASSPHRASE);
    if (!balanceEntry) throw new Error("Not funded yet");
  });
}

/** `requireFunds` fails while the address has no funds. */
async function askFriendbot(address: string, requireFunds: () => Promise<unknown>) {
  const url = `${FRIENDBOT_URL}?addr=${address}`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch(
      () => undefined,
    );
    if (response?.ok) return;
    // Friendbot may have funded it even though its answer was lost.
    const funded = await requireFunds().then(
      () => true,
      () => false,
    );
    if (funded) return;
    if (attempt === 4) {
      throw new Error(
        `Friendbot could not fund a test account (${response?.status ?? "no response"}). Try again in a minute.`,
      );
    }
    await pause(1_000 * 2 ** attempt);
  }
}
