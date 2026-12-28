# ADR 0001: Loan contract

Status: accepted, December 27, 2026

## Context

A borrower who finds a cheaper loan still needs the current lender to state the balance, take the payment and confirm the cancellation. That lender has no incentive to hurry. Mudi keeps the balance in a contract so a new lender can pay it and take over in one transaction.

Mudi does not lend or assess borrowers. It keeps money only when an account refuses a payment, and only for that account.

## Decision

One Soroban contract with no administrator and no upgrade function.

### Storage

| Data | Storage | Reason |
|---|---|---|
| Token, period length, fee, fee account, next loan id | instance | Small and global |
| `Loan(id)` | persistent, one entry per loan | Must not be lost, and loans do not contend with each other |
| `Held(address)` | persistent, one entry per lender, or fee account, with money to claim | Must not be lost. `claim` deletes it |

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
| `repay` | Borrower | The payment, and its transfer to Mudi |
| `refinance` | New lender | The new terms, and the transfer of the exact payoff plus the fee to Mudi |
| | Borrower | The new terms, including `max_payoff` |
| | Previous lender | Nothing. It accepted this rule in `open_loan` |
| `claim` | Lender, or the fee account | The address that receives its money |

The `borrower` argument must match the borrower stored in the loan. A valid signature only proves control of an address, not that the address owes the loan.

### Paying a lender

`repay` and `refinance` move the payment from the payer to the contract and from there to the lender, in one call. If the second transfer fails, the contract records the amount under that lender and the call continues. The debt is settled either way, because the payer has paid. The lender takes the money later with `claim`.

The payer signs the same transfer in both cases. The entries the transaction writes do differ, and Stellar fixes them before it runs. If the lender's account starts or stops accepting payments between the simulation and the execution, the network undoes the transaction and no funds move except the fee. The client simulates and signs again.

The transfer to the lender carries the loan's number. Stellar lets a transfer name an address together with a number, for accounts ([CAP-67](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0067.md)) and for contracts ([CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md), since Protocol 30). The money reaches the same balance and the asset publishes the number as `to_muxed_id`. A lender with many loans can match each payment from the asset's events alone, without following Mudi. The previous lender receives a refinance with the number of the loan it closes. Nobody signs anything different, because Mudi makes that transfer.

The SDK only builds these addresses from text, so `reference.rs` writes their serialized form. An asset that does not accept them would refuse every transfer and Mudi would hold all the payments. The Stellar Asset Contract, which the demo uses, accepts them.

### The fee for moving a loan

```text
fee     = floor(payoff * fee_bps / 10,000)
to Mudi = floor(fee / 2)
to the previous lender = fee - to Mudi
```

The new lender pays the payoff and the fee in one transfer. The contract sends the payoff and the lender's half to the previous lender together, and the other half to Mudi's fee account. `open_loan` and `repay` have no fee.

- **The borrower does not owe the fee.** The new loan's principal is the payoff alone, and `max_payoff` limits only that. The new lender's cost is bounded too, because it signs the exact total. It could still ask for a higher rate to recover the fee.
- **The fee cannot change.** The constructor sets it, up to 5%, together with the account that receives Mudi's half. A lender can read `fee_bps` before it opens a loan. Another fee needs another deployment, so the contract still has no administrator.
- **The fee account cannot stop a refinance.** If it refuses its half, Mudi keeps it to be claimed, as with a lender.

Half goes to the previous lender because it found and assessed the borrower, and because a lender needs a reason to open a loan that others can take.

### Balance changes between signing and execution

The new lender signs the transfer of an exact amount. If a period ends, or the borrower makes a payment, before the transaction executes, the amount no longer matches and the whole transaction fails. Nothing moves. The client must simulate again and ask for new signatures.

This is why interest accrues by whole periods and not by the second. `max_payoff` protects the borrower, whose signature does not include the transfer amount.

### Events

`loan_opened`, `payment_made`, `loan_repaid`, `loan_refinanced`, `payment_held` and `payment_claimed`. A refinance emits one event that carries both loan ids.

## Consequences

- **A lender cannot stop a payment by making its account refuse it.** A classic account (`G...`) can do that. With an issued asset such as USDC it can delete its trustline or lower its limit. With XLM it can place an offer to buy so much XLM that there is no room for the payment. In both cases Mudi keeps the payment and the loan moves on. A lender that changes its account again and again, at the right moment each time, could still delay a payment. We [checked the XLM case on testnet](../evidence.md#a-lender-cannot-block-the-exit).
- **The contract can hold funds.** Only `claim` takes them out, only with the signature of the account they belong to, and it can send them to any address except the contract. Tokens that someone sends directly to the contract address are lost.
- **An asset with an issuer needs its own review.** The issuer could freeze the contract's address, which would stop all payments. If the asset requires authorization, the issuer must first authorize the contract. A lender that the issuer froze could still claim at another address. XLM has no issuer, so none of this applies to the demo.
- Loan ids are sequential, and a Stellar transaction declares the entries it will write before it runs. If two loans open in the same ledger, one takes the id that both expected and the other fails without moving funds. The client simulates and signs again. A busy production deployment would need ids that do not depend on a shared counter.
- **The fee can be avoided.** The new lender can send a loan to the borrower with `open_loan`, who then repays the old one. It saves the fee and gives up the guarantee that the old loan is paid.
- The contract does not enforce an installment schedule. Equal monthly payments through `repay` amortize the loan as the French method does, because interest is charged on the outstanding principal and each payment covers interest first.

## Alternatives considered

- **Let the new lender approve a maximum and have the contract pull the payoff with `transfer_from`.** This avoids signing again when a period ends, but leaves the contract with an open spending allowance.
- **Pay the lender directly and use the contract only if that fails.** The payer signs the destination of the transfer, so the two cases need different signatures, and the contract could not tell a refusal from a missing signature.
- **Fail when the lender cannot receive.** This was the first version. The contract never touched funds, but a lender could trap a borrower, which is the problem Mudi exists to solve.
- **Require lenders to collect at a contract address (`C...`).** Those have no trustlines and no offers, but it would exclude most wallets.

## References

- [State archival](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival)
- [Contract authorization](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization)
- [Transfers that a recipient can't receive](https://developers.stellar.org/docs/build/guides/tokens/pay-out-from-a-contract#recipient-states)
