# Testnet evidence

One run of `npm run e2e` on December 27, 2026 (Lima time), with accounts created for that run. Run the command to produce your own set.

Contract: [`CAB2YOBNVPBUPAEANTQDLOIP3PTNALGMJSI556QVHJ5P7H7XD5KUZMDK`](https://stellar.expert/explorer/testnet/contract/CAB2YOBNVPBUPAEANTQDLOIP3PTNALGMJSI556QVHJ5P7H7XD5KUZMDK)

The deployed code has the SHA-256 hash `a043b4a9c2d5686a6eec2c83f79e5174a4d51902055069dd9ea2aebba44c6410`. It is the file that [this CI run](https://github.com/eduruizhipolito/mudi-loans/actions/runs/52225468192) built from the source.

| Step | Result | Transaction |
|---|---|---|
| Deploy | 60-second interest period, XLM as the asset | [b349d9d1](https://stellar.expert/explorer/testnet/tx/b349d9d1cd44a1c1421c0cecc7a842dc60815fb07ec6d5157903382bfe372cd6) |
| Lender A lends Ana 5,000 at 40% | Loan 1 opens and the money goes straight to Ana | [419582fa](https://stellar.expert/explorer/testnet/tx/419582fa0a7647b99511a22a063079c9349eaa635134cf255227c257cfe6113a) |
| One period passes and Ana pays 1,000 | The balance goes from 5,005.4794521 to 4,005.4794521 | [e9087c26](https://stellar.expert/explorer/testnet/tx/e9087c26130a2345c0d2594e32bf4cb8ade448e476722c73bde75af22dc6b276) |
| Lender B refinances at 25% | Lender A receives 4,005.4794521, loan 1 closes and loan 2 opens | [57897fb0](https://stellar.expert/explorer/testnet/tx/57897fb05a429166f823760b9f6bb702f988d38ef389485423d5359162fd8bd9) |

The refinance carries two signatures: Ana's, as the account that sends the transaction, and lender B's, in the authorization entry. Lender A signed nothing.

## Rejected calls

These stop in simulation, before a transaction exists, so there is no link to show. `npm run e2e` checks each one.

| Attempt | Contract error |
|---|---|
| Refinance when the balance is above the most Ana accepted | `PayoffExceedsMax` |
| Pay the old loan after the refinance | `LoanNotActive` |
| Refinance the old loan again | `LoanNotActive` |
| Claim the same money twice | `NothingToClaim` |

## A lender cannot block the exit

In the same run, lender C lends Ana 1,000 and then makes its account refuse payments, by offering to buy almost all the XLM an account can hold.

| Step | Result | Transaction |
|---|---|---|
| Lender C lends Ana 1,000 | Loan 3 opens | [f0d147d5](https://stellar.expert/explorer/testnet/tx/f0d147d5a551fd6fe08916f1af4aec36c525be0d271c0b88f082d39176eadde2) |
| Lender C places the offer | Its account has room for about 10 XLM more | [2b794147](https://stellar.expert/explorer/testnet/tx/2b7941476e67f6af0ac2ad74595fb58186ed656dd55b7f891fbc3db2ef8915c2) |
| Ana pays 100 | The debt goes down and Mudi keeps the 100 for lender C | [cadb20be](https://stellar.expert/explorer/testnet/tx/cadb20bed63b5a51b9e219dd7838602413b6f1cc0af7eddcc1997a7208e1cff7) |
| Lender B refinances | Loan 3 closes, loan 4 opens and Mudi keeps the 900 for lender C | [6a2dfae9](https://stellar.expert/explorer/testnet/tx/6a2dfae91531ee7ff920a3466531df9ed05642e393443f3249e2a3d13b2ae6ca) |
| Lender C claims | Its 1,000 goes to another account it chose | [ead0b886](https://stellar.expert/explorer/testnet/tx/ead0b8861c215865f387534d284fe615d2d055d3c8f58f7c1a3dbb80f4196506) |

If the lender changes its account after the others have signed, the network undoes the transaction and the client signs again. We forced that on testnet: [dbc79fd1](https://stellar.expert/explorer/testnet/tx/dbc79fd19df1b5853089cec9c11b4a42e4d40f87f9ab4df2cf02e6267921d70a) is the second attempt of a refinance whose lender blocked its account in between.

## Lenders with smart accounts

Another run of `npm run e2e`, on December 28, 2026, with the same contract. Lender A is the smart account [`CB4SK7NL…E2PXGCKW`](https://stellar.expert/explorer/testnet/contract/CB4SK7NLNC4RXI5BXJDEXWDOYROSVEP3ZKHULCDEXXURORTPE2PXGCKW). Lender B is [`CBTG23EO…NJG6Q3R4`](https://stellar.expert/explorer/testnet/contract/CBTG23EOC6X7YOBMNYJCHKLHHP6IKHOSDD6ODGVAUYVQH44QNJG6Q3R4), whose lending key can pay out up to 6,000 a day.

| Step | Result | Transaction |
|---|---|---|
| Lender A lends Ana 5,000 at 40% | Loan 25 opens | [2ff06688](https://stellar.expert/explorer/testnet/tx/2ff066884a865cc5080fe512e1e43979e0026332abc372b064d7fb0669e6e9a1) |
| Ana pays 1,000 | Lender A's smart account receives it | [be8b9a29](https://stellar.expert/explorer/testnet/tx/be8b9a29fc39d268d004b64e201d69a132bb4d7c7dc74e5b5d3593b0f8a0fb52) |
| Lender B refinances at 25% | Lender A receives 4,005.4794521, loan 25 closes and loan 26 opens | [af36d0c5](https://stellar.expert/explorer/testnet/tx/af36d0c5f7ed775ca834446a0c3ec6e4aa67f95d79fe7479f41bb6a112dc1f55) |
| Lender B is asked for 5,000 more | Its account refuses with `SpendingLimitExceeded` | None. It stops in simulation |

## Two loans in the same ledger

Loan ids are sequential, so two loans opened in the same ledger compete for one id. [This transaction](https://stellar.expert/explorer/testnet/tx/7b5bff303049190483556a6fb359835ce43374d8cd3f0dfce8b287dcb724e708) lost that race on an earlier deployment. The network undid it and no funds moved except the fee. The client now signs again with the same terms. See [ADR 0001](adr/0001-loan-contract.md#consequences).
