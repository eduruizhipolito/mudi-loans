# Testnet evidence

One run of `npm run e2e` on December 27, 2026 (Lima time), with accounts created for that run. Run the command to produce your own set.

Contract: [`CABSJLZRBWOA6WJYYWKQWQH2HO56MF6LFA32PH5T4CE56U6IXJVYJQUG`](https://stellar.expert/explorer/testnet/contract/CABSJLZRBWOA6WJYYWKQWQH2HO56MF6LFA32PH5T4CE56U6IXJVYJQUG)

The deployed code has the SHA-256 hash `81efbfc2fc9415fd3e77515baae783e1640f90d274e6fef9582ca4bd51b88364`. It is the file that [this CI run](https://github.com/eduruizhipolito/mudi-loans/actions/runs/52196872936) built from the source.

| Step | Result | Transaction |
|---|---|---|
| Deploy | 60-second interest period, XLM as the asset | [35ce738d](https://stellar.expert/explorer/testnet/tx/35ce738dc8301c12d044db490ca0b56c7abb2cf06b951dbbb6c6f3b60a7e1f0f) |
| Lender A lends Ana 5,000 at 40% | Loan 1 opens and the money goes straight to Ana | [a44394ef](https://stellar.expert/explorer/testnet/tx/a44394efa4be8f1d851164012c4375fb64cfcd9e9b278be4842bec824decf4c6) |
| One period passes and Ana pays 1,000 | The balance goes from 5,005.4794521 to 4,005.4794521 | [61717d81](https://stellar.expert/explorer/testnet/tx/61717d816a1bea57ac3c6d848f969e5156dc84594a5e51ac3c122c9b981292a5) |
| Lender B refinances at 25% | Lender A receives 4,005.4794521, loan 1 closes and loan 3 opens | [aa7e8120](https://stellar.expert/explorer/testnet/tx/aa7e81202dfa692a12876a6bf13a9b7232e02d9cd12ec1760b71db81c23bd725) |

The refinance carries two signatures: Ana's, as the account that sends the transaction, and lender B's, in the authorization entry. Lender A signed nothing.

## Rejected calls

These stop in simulation, before a transaction exists, so there is no link to show. `npm run e2e` checks each one.

| Attempt | Contract error |
|---|---|
| Refinance when the balance is above the most Ana accepted | `PayoffExceedsMax` |
| Pay the old loan after the refinance | `LoanNotActive` |
| Refinance the old loan again | `LoanNotActive` |

## A lender can still block its own account

The previous lender signs nothing in a refinance, but a classic account can refuse incoming funds. On a separate loan, the lender placed [an offer to buy almost all the XLM an account can hold](https://stellar.expert/explorer/testnet/tx/df9b5cb8d95afff944e85549d38ade1c1aa81bf1be4fbe2d6fc94d52c9163631). After that, `refinance` and `repay` were both refused in simulation with `resulting balance is not within the allowed range`. Removing the offer is up to that lender.

Deleting the account does not block the payment. [This lender closed its account](https://stellar.expert/explorer/testnet/tx/a10e50dcb6f125a3eec18a3ee527f89066b8e59e0dcd6468055b41c0ad4ccdbd) and [the refinance went through](https://stellar.expert/explorer/testnet/tx/aeb4539800f90a61e83f2d9a0b7d96ab27a230a21fcfda6f618c23f125255185).

[ADR 0001](adr/0001-loan-contract.md#consequences) explains what a production deployment would need.

## Two loans in the same ledger

Loan ids are sequential, so two loans opened in the same ledger compete for one id. [This transaction](https://stellar.expert/explorer/testnet/tx/7b5bff303049190483556a6fb359835ce43374d8cd3f0dfce8b287dcb724e708) lost that race on an earlier deployment. The network undid it and no funds moved except the fee. The client now signs again with the same terms. See [ADR 0001](adr/0001-loan-contract.md#consequences).
