# ADR 0003: open offers from lenders

- Status: accepted
- Date: 2026-12-28

## Context

In `refinance` the new lender and the borrower sign the same transaction, and the lender's signature lasts about five minutes. That works when both are present. It does not let a borrower compare lenders, and a lender cannot leave an offer and go away.

## Decision

A second contract, `offers`. Mudi's contract does not change.

**One copy for each lender.** The copy holds the lender's money and is the `new_lender` in Mudi. A contract approves its own calls, so it can take over a loan without anyone signing for it at that moment. In a shared contract we would have to work out which lender each payment belongs to, and Mudi sends payments without calling the receiver. With one copy each, all the money in it belongs to one lender.

**An offer is for one loan.** These loans have no collateral, so the lender must choose who to lend to. A loan has one borrower for life, so its number is enough.

**The money is there from the start.** `publish` moves in the highest balance the lender accepts plus the fee on it. `withdraw` never touches that amount. Only `accept` and `cancel` free it.

**The borrower signs the terms.** `accept` asks only for the borrower's signature. It includes the inner call to `refinance`, with the rate, the due date and the highest balance the borrower accepts. If the offer changes after that, the signature no longer matches and nothing moves.

**Anyone can find the offers for a loan.** Each copy publishes an event with the loan's number. The client looks for that number in all contracts, reads the offer from each one and, before the borrower signs, checks that the contract asks for `refinance` on those terms and nothing else.

## Alternatives we discarded

- **A signature that lasts for days.** It approves an exact amount, and the balance changes when interest is added.
- **A rule in the lender's smart account that accepts for it.** No money would be tied up, but it would only work for smart accounts, and a mistake in the rule would expose the whole account.
- **Changing `refinance`.** It already accepts a contract as the lender.

## Consequences

- The money of an open offer earns nothing until it is used or cancelled.
- The new loan's lender is the copy, not the lender's own account. The copy says who is behind it with `lender`.
- The lender collects with `withdraw` instead of receiving each payment directly.
- An offer with a rate Mudi does not allow can be published but never accepted. The lender can cancel it.
- A copy has no administrator and cannot be upgraded, like Mudi.
- If a loan is closed some other way, its offers stay open until each lender cancels.
