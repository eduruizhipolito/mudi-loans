# ADR 0001: Loan contract

Status: accepted, December 27, 2026

## Context

A borrower who finds a cheaper loan still needs the current lender to state the balance, take the payment and confirm the cancellation. That lender has no incentive to hurry. Mudi keeps the balance in a contract so a new lender can pay it and take over in one transaction.

Mudi does not lend, assess borrowers or hold funds. Every transfer goes straight from one party to another.

## Decision

One Soroban contract with no administrator and no upgrade function.

### Storage

| Data | Storage | Reason |
|---|---|---|
| Token, period length, next loan id | instance | Small and global |
| `Loan(id)` | persistent, one entry per loan | Must not be lost, and loans do not contend with each other |

A closed loan keeps its original `principal` for history. Its `outstanding` and `accrued_interest` are zero, so `payoff_amount` returns 0.

### Time to live

Every write extends the loan it touches, the contract instance and its code to about 120 days when less than 90 days remain. The constructor extends the instance too, because new entries on testnet start with about 7 days.

A loan that goes longer without activity is archived, not deleted. Since Protocol 23, the next transaction that uses it can restore it. Time to live never decides a loan rule: dates stored in the loan do.

### Interest

```text
periods  = (now - accrued_until) / period_seconds            (integer division)
interest = ceil(outstanding * rate_bps * periods / (10,000 * 365))
payoff   = outstanding + accrued_interest + interest
```

- `rate_bps` is a nominal annual rate, from 1 to 5,000 (0.01% to 50%).
- Interest is simple. Unpaid interest earns no interest.
- All values are `i128` integers with checked arithmetic.
- Rounding favors the lender by at most one smallest unit per operation.
- A period is one day in production. The demo deployment uses 60 seconds so the balance moves while you watch.

`accrued_until` advances by whole periods, not to the current time. Otherwise a borrower could pay one unit just before each period ended and never accrue interest.

A period in progress is not charged when a loan is repaid or refinanced. The lender gives up less than one period of interest, which is less than one day in production.

The new loan's principal is the full payoff, so interest owed on the old loan becomes principal on the new one.

`due_at` must be in the future when a loan opens. After that date the loan can still be repaid or refinanced and interest accrues at the same rate. There are no late fees.

### Authorization

| Call | Signer | What the signature covers |
|---|---|---|
| `open_loan` | Lender | The terms, and the transfer of the principal |
| | Borrower | The terms |
| `repay` | Borrower | The payment, and its transfer to the lender |
| `refinance` | New lender | The new terms, and the transfer of the exact payoff |
| | Borrower | The new terms, including `max_payoff` |
| | Previous lender | Nothing. It accepted this rule in `open_loan` |

The `borrower` argument must match the borrower stored in the loan. A valid signature only proves control of an address, not that the address owes the loan.

### Balance changes between signing and execution

The new lender signs the transfer of an exact amount. If a period ends, or the borrower makes a payment, before the transaction executes, the amount no longer matches and the whole transaction fails. Nothing moves. The client must simulate again and ask for new signatures.

This is why interest accrues by whole periods and not by the second. `max_payoff` protects the borrower, whose signature does not include the transfer amount.

### Events

`loan_opened`, `payment_made`, `loan_repaid` and `loan_refinanced`. A refinance emits one event that carries both loan ids.

## Consequences

- **The previous lender signs nothing, but its account must be able to receive the payment.** A lender that uses a classic account (`G...`) can make its account refuse funds, which blocks both `refinance` and `repay` on that loan. With an issued asset such as USDC it can delete its trustline or lower its limit. With XLM it can place an offer to buy so much XLM that there is no room for the payment. We [reproduced this on testnet](../evidence.md#a-lender-can-still-block-its-own-account). The contract does not prevent it. A production deployment should require lenders to collect at a contract address (`C...`), whose balance has no trustline and no offers. The issuer of an asset could still freeze an address.
- **No Mudi function moves funds into the contract**, and there is no function to take them out. Tokens that someone sends directly to the contract address are lost.
- Loan ids are sequential, and a Stellar transaction declares the entries it will write before it runs. If two loans open in the same ledger, one takes the id that both expected and the other fails without moving funds. The client simulates and signs again. A busy production deployment would need ids that do not depend on a shared counter.
- The contract does not enforce an installment schedule. Equal monthly payments through `repay` amortize the loan as the French method does, because interest is charged on the outstanding principal and each payment covers interest first.

## Alternatives considered

- **Let the new lender approve a maximum and have the contract pull the payoff with `transfer_from`.** This avoids signing again when a period ends, but leaves the contract with an open spending allowance.
- **Hold the payoff in the contract until the previous lender claims it.** This removes the problem of a lender that cannot receive, but the contract would hold funds.

## References

- [State archival](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival)
- [Contract authorization](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization)
- [Transfers that a recipient can't receive](https://developers.stellar.org/docs/build/guides/tokens/pay-out-from-a-contract#recipient-states)
