const PERIODS_PER_YEAR = 365;
export const MONTHS = 24;

export interface Installments {
  monthly: number;
  interest: number;
}

/**
 * Equal monthly payments that clear a balance, as in the French method.
 *
 * It follows the contract's rule: simple daily interest on the principal still
 * owed, with each payment covering interest first. The contract itself does
 * not enforce a schedule. Fees and insurance are not included.
 */
export function installments(balance: number, rateBps: number): Installments {
  const annualRate = rateBps / 10_000;
  let growth = 1;
  let presentValueOfOne = 0;
  for (let month = 1; month <= MONTHS; month++) {
    growth *= 1 + (annualRate * daysIn(month)) / PERIODS_PER_YEAR;
    presentValueOfOne += 1 / growth;
  }
  const monthly = balance / presentValueOfOne;
  return { monthly, interest: monthly * MONTHS - balance };
}

/** Spreads 365 days over 12 months in whole days. */
function daysIn(month: number): number {
  const endOf = (count: number) => Math.round((count * PERIODS_PER_YEAR) / 12);
  return endOf(month) - endOf(month - 1);
}
