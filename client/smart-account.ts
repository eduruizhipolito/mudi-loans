/**
 * Smart accounts for lenders: OpenZeppelin's account contract, already on
 * testnet. The account, not Mudi, decides which key may sign for what.
 */
import { Address, Keypair, authorizeEntry, contract, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import deployment from "../deployments/testnet.json" with { type: "json" };
import type { Lender } from "./lender.ts";
import { NETWORK_PASSPHRASE, RPC_URL, createFundedAccount, fundContract, server } from "./network.ts";
import { type Call, sendCall, sentBy } from "./transactions.ts";

const { wasmHash, ed25519Verifier, spendingLimitPolicy } = deployment.smartAccount;

/** The rule every account starts with. It covers any action. */
const OWNER_RULE = 0;
/** About 24 hours, at 5 seconds per ledger. */
const DAY_IN_LEDGERS = 17_280;

type Signer = { tag: "External"; values: [verifier: string, key: Uint8Array] };

interface Account {
  add_context_rule: (
    args: {
      context_type: { tag: "CallContract"; values: [string] };
      name: string;
      valid_until: undefined;
      signers: Signer[];
      policies: Map<string, xdr.ScVal>;
    },
    options: contract.MethodOptions,
  ) => Promise<Call<{ id: number }>>;
}

/** An account with one key that can do everything, like a classic one. */
export async function createSmartAccount(): Promise<Lender> {
  const { owner, client } = await deployAccount();
  return signedBy(owner, client.options.contractId);
}

/**
 * An account whose returned key can call Mudi and transfer up to `dailyLimit`
 * in about 24 hours. The limit counts every transfer the account makes, not only
 * loans. It does not cover `claim`, where Mudi pays from what it holds. The
 * owner's key, which could change the rules, is not kept.
 *
 * `createContract` can add one more contract for that key to call, such as the
 * one that holds the lender's offers.
 */
export async function createLimitedAccount(
  dailyLimit: bigint,
  createContract?: (account: string) => Promise<string>,
): Promise<Lender & { contractId: string | undefined }> {
  const { owner, client } = await deployAccount();
  const address = client.options.contractId;
  const lendingKey = Keypair.random();
  const creating = createContract?.(address);
  creating?.catch(() => {});
  const allow = async (called: string, name: string, policies: Map<string, xdr.ScVal>) => {
    const call = await client.add_context_rule(
      {
        context_type: { tag: "CallContract", values: [called] },
        name,
        valid_until: undefined,
        signers: [externalSigner(lendingKey)],
        policies,
      },
      sentBy(owner),
    );
    return (await sendCall(call, owner, [signedBy(owner, address)])).result.id;
  };
  const mudiRule = await allow(deployment.contractId, "use Mudi", new Map());
  const limit = struct({
    period_ledgers: xdr.ScVal.scvU32(DAY_IN_LEDGERS),
    spending_limit: nativeToScVal(dailyLimit, { type: "i128" }),
  });
  const tokenRule = await allow(deployment.token, "daily limit", new Map([[spendingLimitPolicy, limit]]));
  const rules = { [deployment.contractId]: mudiRule, [deployment.token]: tokenRule };
  const contractId = await creating;
  if (contractId) rules[contractId] = await allow(contractId, "use its contract", new Map());
  return { ...signedBy(lendingKey, address, rules), contractId };
}

/** The owner pays for the setup. Test funds arrive while it is confirmed. */
async function deployAccount() {
  const owner = await createFundedAccount();
  const call = await contract.Client.deploy<contract.Client & Account>(
    { signers: [externalSigner(owner)], policies: new Map() },
    { wasmHash, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL, server, ...sentBy(owner) },
  );
  const [{ result: client }] = await Promise.all([
    sendCall(call, owner, []),
    fundContract(call.result.options.contractId),
  ]);
  return { owner, client };
}

const externalSigner = (key: Keypair): Signer => ({
  tag: "External",
  values: [ed25519Verifier, key.rawPublicKey()],
});

/**
 * Signs for the account with `key`. The account wants to know which of its
 * rules covers each contract being called, and the signature includes that
 * choice.
 */
function signedBy(key: Keypair, address: string, rules: Record<string, number> = {}): Lender {
  const sign: typeof authorizeEntry = (entry, _signer, validUntil, passphrase) =>
    authorizeEntry(
      entry,
      async (_preimage, payload) => {
        const ruleIds = xdr.ScVal.scvVec(
          contractsCalled(entry.rootInvocation).map((id) =>
            xdr.ScVal.scvU32(rules[id] ?? OWNER_RULE),
          ),
        );
        const digest = hash(authDigestPreimage(address, payload, ruleIds).toXdr());
        return { signatureScVal: authPayload(key, key.sign(digest), ruleIds) };
      },
      validUntil,
      passphrase,
    );
  return { address, signing: { authorizeEntry: sign } };
}

/** The contracts in a call, in the order the account checks them. */
function contractsCalled(invocation: xdr.SorobanAuthorizedInvocation): string[] {
  const called = invocation.function;
  if (called.type !== "sorobanAuthorizedFunctionTypeContractFn") {
    throw new Error("A lender only signs contract calls");
  }
  return [
    Address.fromScAddress(called.contractFn.contractAddress).toString(),
    ...invocation.subInvocations.flatMap(contractsCalled),
  ];
}

/* The two structures of OpenZeppelin's account, version 0.8.0. */

const authDigestPreimage = (account: string, payload: Uint8Array, ruleIds: xdr.ScVal) =>
  struct({
    account: Address.fromString(account).toScVal(),
    context_rule_ids: ruleIds,
    signature_payload: xdr.ScVal.scvBytes(payload),
  });

function authPayload(key: Keypair, signature: Uint8Array, ruleIds: xdr.ScVal) {
  const signer = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    Address.fromString(ed25519Verifier).toScVal(),
    xdr.ScVal.scvBytes(key.rawPublicKey()),
  ]);
  const signers = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: signer, val: xdr.ScVal.scvBytes(signature) }),
  ]);
  return struct({ context_rule_ids: ruleIds, signers });
}

/** The host needs the fields in alphabetical order. */
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.entries(fields).map(
      ([name, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val }),
    ),
  );
