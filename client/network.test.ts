import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createFundedAccount, server } from "./network.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Answers each request in turn and repeats the last answer. */
function answerWith(...answers: (() => Response)[]) {
  let requests = 0;
  globalThis.fetch = async () => {
    const answer = answers[Math.min(requests, answers.length - 1)];
    requests++;
    if (!answer) throw new Error("No answer prepared");
    return answer();
  };
  return () => requests;
}

const dropped = () => {
  throw new TypeError("fetch failed");
};
const busy = () =>
  json({ jsonrpc: "2.0", id: 1, error: { code: -32004, message: "preflight queue full" } });
const notFound = () =>
  json({
    jsonrpc: "2.0",
    id: 1,
    result: { status: "NOT_FOUND", latestLedger: 1, latestLedgerCloseTime: "0", oldestLedger: 1, oldestLedgerCloseTime: "0" },
  });

test("a status check survives a dropped connection and a busy server", async () => {
  const requests = answerWith(dropped, busy, notFound);

  const { status } = await server.getTransaction("ab".repeat(32));

  assert.equal(status, "NOT_FOUND");
  assert.equal(requests(), 3);
});

test("an error that is not temporary is not repeated", async () => {
  const requests = answerWith(() =>
    json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid params" } }),
  );

  await assert.rejects(server.getTransaction("ab".repeat(32)));
  assert.equal(requests(), 1);
});

test("an account counts as funded when only Friendbot's answer was lost", async (t) => {
  t.mock.method(server, "getAccount", async () => ({}));
  answerWith(dropped);

  const account = await createFundedAccount();

  assert.match(account.publicKey(), /^G/);
});
