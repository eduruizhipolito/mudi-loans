import assert from "node:assert/strict";
import { test } from "node:test";
import { MONTHS, installments } from "./compare.ts";

const cents = (value: number) => value.toFixed(2);

test("5,000 over 24 months costs 938.04 less at 25% than at 40%", () => {
  const current = installments(5_000, 4_000);
  const offer = installments(5_000, 2_500);

  assert.deepEqual([cents(current.monthly), cents(current.interest)], ["305.95", "2342.78"]);
  assert.deepEqual([cents(offer.monthly), cents(offer.interest)], ["266.86", "1404.74"]);
  assert.equal(cents(current.interest - offer.interest), "938.04");
});

test("the payments clear the balance under the contract's rule", () => {
  const { monthly } = installments(5_000, 4_000);
  let owed = 5_000;
  for (let month = 1; month <= MONTHS; month++) {
    const days = Math.round((month * 365) / 12) - Math.round(((month - 1) * 365) / 12);
    owed += (owed * 0.4 * days) / 365 - monthly;
  }
  assert.ok(Math.abs(owed) < 1e-6);
});
