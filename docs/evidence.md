# Testnet evidence

One run of `npm run e2e` on December 28, 2026, with accounts created for that run. Run the command to produce your own set.

Contract: [`CC4JSJHX4FAKSGU4PU77N6NK2ELD7D2IZYEP4GKH5NS4DTMJPTFZ6RPC`](https://stellar.expert/explorer/testnet/contract/CC4JSJHX4FAKSGU4PU77N6NK2ELD7D2IZYEP4GKH5NS4DTMJPTFZ6RPC)

The deployed code has the SHA-256 hash `c7d41a7b1c355e6e74ccdec22aaf605a41ae7f458d574033ce3725ca120a8752`. It is the file that [this CI run](https://github.com/eduruizhipolito/mudi-loans/actions/runs/52407954733) built from the source.

| Step | Result | Transaction |
|---|---|---|
| Deploy | 60-second interest period, XLM as the asset, a 2% fee for moving a loan | [aab32bf2](https://stellar.expert/explorer/testnet/tx/aab32bf28c6cb221bb5d30c4bb7b2cdefb0bc18d04a71d7abaea895dd5b5b11e) |
| Lender A lends Ana 5,000 at 40% | Loan 1 opens and the money goes straight to Ana | [6c58ac29](https://stellar.expert/explorer/testnet/tx/6c58ac291aa2134a5f99c97288e7ec75d9a38c5f8e82e8452d65f53f7b52fe57) |
| One period passes and Ana pays 1,000 | The balance goes from 5,005.4794521 to 4,005.4794521 | [b7ed706b](https://stellar.expert/explorer/testnet/tx/b7ed706b322396722514bf17c0fa9ea013b73f304cca52b24bbbc8644366e3fa) |
| Lender B refinances at 25% | Lender A receives its 4,005.4794521 plus 40.0547945, Mudi receives 40.0547945, loan 1 closes and loan 2 opens | [9a254e41](https://stellar.expert/explorer/testnet/tx/9a254e412f453a9e5f319dc22137df136077c00c88551e16d73c77892312c91f) |

The refinance carries two signatures: Ana's, as the account that sends the transaction, and lender B's, in the authorization entry. Lender A signed nothing.

## The fee

In that refinance lender B paid 80.109589 on top of the balance, which is 2% of it. The contract sent half to lender A, together with the balance, and half to Mudi's account. Loan 2 opened for 4,005.4794521, so the fee is not part of what Ana owes. `npm run e2e` checks each amount.

## Each payment carries its loan number

In the payment and the refinance above, the asset's event for the transfer to lender A has `to_muxed_id: 1`, the number of the loan. Lender A is a smart account, so its address is a contract. Classic accounts get the number too: [eb70785d](https://stellar.expert/explorer/testnet/tx/eb70785daa560f507da988702ccdbb2b8c560fee3fd202ce9dc6f075706e71da) is a payment to lender C with the number 3. `npm run e2e` reads the three from the network.

## Rejected calls

These stop in simulation, before a transaction exists, so there is no link to show. `npm run e2e` checks each one.

| Attempt | Error |
|---|---|
| Refinance when the balance is above the most Ana accepted | `PayoffExceedsMax` |
| Pay the old loan after the refinance | `LoanNotActive` |
| Refinance the old loan again | `LoanNotActive` |
| Claim the same money twice | `NothingToClaim` |

## A lender cannot block the exit

In the same run, lender C lends Ana 1,000 and then makes its account refuse payments, by offering to buy almost all the XLM an account can hold.

| Step | Result | Transaction |
|---|---|---|
| Lender C lends Ana 1,000 | Loan 3 opens | [ca30072f](https://stellar.expert/explorer/testnet/tx/ca30072f9c84d580c766aec0b54811f2bda5687ea7a4ff31c364512d3076522b) |
| Ana pays 1 | Lender C receives it | [eb70785d](https://stellar.expert/explorer/testnet/tx/eb70785daa560f507da988702ccdbb2b8c560fee3fd202ce9dc6f075706e71da) |
| Lender C places the offer | Its account has room for about 10 XLM more | [d765d6d6](https://stellar.expert/explorer/testnet/tx/d765d6d661b8611d697f99c4b505647bc1a7f8b215cf21eee0017c226d41052b) |
| Ana pays 100 | The debt goes down and Mudi keeps the 100 for lender C | [9ea565a1](https://stellar.expert/explorer/testnet/tx/9ea565a14d427d6428a05598aba77e0709efad9883a754c0bf7825cbc15ca4c3) |
| Lender B refinances | Loan 3 closes, loan 4 opens and Mudi keeps the 899 and half of the fee, 8.99, for lender C | [6bbf5f5a](https://stellar.expert/explorer/testnet/tx/6bbf5f5a849b37091d73c4e1eb436053414263cc538def0a55c0beaaea86efc3) |
| Lender C claims | Its 1,007.99 goes to another account it chose | [f54054d5](https://stellar.expert/explorer/testnet/tx/f54054d5d10d50fbeada00dbe9f93c62c6683215c59896beed44d2dd14c72720) |

If the lender changes its account after the others have signed, the network undoes the transaction and the client signs again. We forced that on an earlier deployment: [dbc79fd1](https://stellar.expert/explorer/testnet/tx/dbc79fd19df1b5853089cec9c11b4a42e4d40f87f9ab4df2cf02e6267921d70a) is the second attempt of a refinance whose lender blocked its account in between.

## Lenders with smart accounts

In the same run, lender A is the smart account [`CC7Q4XG5…CQV6BIIV`](https://stellar.expert/explorer/testnet/contract/CC7Q4XG5R5VEGXC7AFM5CYZSCXEUHEU6RQEP7LIIZ45XEP52CQV6BIIV) and lender B is [`CBVVBFHL…ZCUPQUFH`](https://stellar.expert/explorer/testnet/contract/CBVVBFHLEQMCSVIVO26XP4RJGNO65PC264RV53ZUWRPB74OMZCUPQUFH). They lend, receive and refinance in the first table. Lender B's lending key can pay out up to 6,000 a day. Asked for 5,000 more after the refinance, its account refuses with `SpendingLimitExceeded`. That also stops in simulation.

## Two loans in the same ledger

Loan ids are sequential, so two loans opened in the same ledger compete for one id. [This transaction](https://stellar.expert/explorer/testnet/tx/7b5bff303049190483556a6fb359835ce43374d8cd3f0dfce8b287dcb724e708) lost that race on an earlier deployment. The network undid it and no funds moved except the fee. The client now signs again with the same terms. See [ADR 0001](adr/0001-loan-contract.md#consequences).
