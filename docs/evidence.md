# Testnet evidence

One run of `npm run e2e` on December 27, 2026 (Lima time), with accounts created for that run. Run the command to produce your own set.

Contract: [`CCZKJVUVJNNHUOHCVTZ7UBREXSJ5SZV4I6QD63U6S3M4LJLKYGX7AFK5`](https://stellar.expert/explorer/testnet/contract/CCZKJVUVJNNHUOHCVTZ7UBREXSJ5SZV4I6QD63U6S3M4LJLKYGX7AFK5)

| Step | Result | Transaction |
|---|---|---|
| Deploy | 60-second interest period, XLM as the asset | [980a474f](https://stellar.expert/explorer/testnet/tx/980a474f979fbdf37b03f68b22cbcca14c252a1c7c8e6adbd44bc2cdbdcc3ff6) |
| Lender A lends Ana 5,000 at 40% | Loan 6 opens and the money goes straight to Ana | [45037b9d](https://stellar.expert/explorer/testnet/tx/45037b9d81d713ec181529a97fdb8bd0a7acd8d7c0f6054087d342c0f659ab13) |
| One period passes and Ana pays 1,000 | The balance goes from 5,005.4794521 to 4,005.4794521 | [d2c1a091](https://stellar.expert/explorer/testnet/tx/d2c1a0914eb08ce5e96f2507b6e15f99a22edc3a764a767dcada782490b4a169) |
| Lender B refinances at 25% | Lender A receives 4,005.4794521, loan 6 closes and loan 9 opens | [861ccfdc](https://stellar.expert/explorer/testnet/tx/861ccfdcd412ff2dbb2fd002b78d53fadfa23adbc2bf1112e44894f2e29c36dd) |

The refinance carries two signatures: Ana's, as the account that sends the transaction, and lender B's, in the authorization entry. Lender A signed nothing.

## Rejected calls

These stop in simulation, before a transaction exists, so there is no link to show. `npm run e2e` checks each one.

| Attempt | Contract error |
|---|---|
| Refinance when the balance is above the most Ana accepted | `PayoffExceedsMax` |
| Pay the old loan after the refinance | `LoanNotActive` |
| Refinance the old loan again | `LoanNotActive` |

## Two loans in the same ledger

Loan ids are sequential, so two loans opened in the same ledger compete for one id. [This transaction](https://stellar.expert/explorer/testnet/tx/7b5bff303049190483556a6fb359835ce43374d8cd3f0dfce8b287dcb724e708) lost that race in an earlier run. The network undid it and no funds moved except the fee. The client now signs again with the same terms. See [ADR 0001](adr/0001-loan-contract.md#consequences).
