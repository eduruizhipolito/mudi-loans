# Testnet evidence

One run of `npm run e2e` on December 28, 2026, with accounts created for that run. Run the command to produce your own set.

Contract: [`CBXBNVSEMJJJ3KB7UBSOME2WIKOZFV3LGUE3Y4G36P653HXJYMDCYNWR`](https://stellar.expert/explorer/testnet/contract/CBXBNVSEMJJJ3KB7UBSOME2WIKOZFV3LGUE3Y4G36P653HXJYMDCYNWR)

The deployed code has the SHA-256 hash `46ebe6a8a114b2d940520f1fa9db4652600a8e1f395fede6b77f5237174dce91`. It is the file that [this CI run](https://github.com/eduruizhipolito/mudi-loans/actions/runs/52347487946) built from the source.

| Step | Result | Transaction |
|---|---|---|
| Deploy | 60-second interest period, XLM as the asset | [82eb61cd](https://stellar.expert/explorer/testnet/tx/82eb61cd83c91f1938aa937bf70bc84c7756b10b52783b69372a997ef0f5dbda) |
| Lender A lends Ana 5,000 at 40% | Loan 1 opens and the money goes straight to Ana | [092dc6ab](https://stellar.expert/explorer/testnet/tx/092dc6ab82a11cf786dab8765cbef98905b7f11ef19a173b4e55f8c485adc2ae) |
| One period passes and Ana pays 1,000 | The balance goes from 5,005.4794521 to 4,005.4794521 | [1e71cf5f](https://stellar.expert/explorer/testnet/tx/1e71cf5fecfb0cd7103519b0dd5fb3844dc7951d31ad139d5a0136097d994cd6) |
| Lender B refinances at 25% | Lender A receives 4,005.4794521, loan 1 closes and loan 2 opens | [d8e7601b](https://stellar.expert/explorer/testnet/tx/d8e7601b154961e8bf0f7f361398413e1b8409ae18092d46c6a84c2273dd1831) |

The refinance carries two signatures: Ana's, as the account that sends the transaction, and lender B's, in the authorization entry. Lender A signed nothing.

## Each payment carries its loan number

In the payment and the refinance above, the asset's event for the transfer to lender A has `to_muxed_id: 1`, the number of the loan. Lender A is a smart account, so its address is a contract. Classic accounts get the number too: [5acc8d7a](https://stellar.expert/explorer/testnet/tx/5acc8d7a0c99e503fa603efece70ab69fcef35faa9628502d87ddd07041da9ad) is a payment to lender C with the number 3. `npm run e2e` reads the three from the network.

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
| Lender C lends Ana 1,000 | Loan 3 opens | [d1a672b7](https://stellar.expert/explorer/testnet/tx/d1a672b7f8e3391b2cf70dc4a55c375a5ed7da702a794ddf6de041670a6e13e3) |
| Ana pays 1 | Lender C receives it | [5acc8d7a](https://stellar.expert/explorer/testnet/tx/5acc8d7a0c99e503fa603efece70ab69fcef35faa9628502d87ddd07041da9ad) |
| Lender C places the offer | Its account has room for about 10 XLM more | [7898fd82](https://stellar.expert/explorer/testnet/tx/7898fd826c9d894de009d1be8e45ca3f7b0534eee2279d20f6983cc3565802c3) |
| Ana pays 100 | The debt goes down and Mudi keeps the 100 for lender C | [fb7f6042](https://stellar.expert/explorer/testnet/tx/fb7f6042de353f4e9988d78c87e1b308ba3ce31d663f7b7613b9b2471ddc3755) |
| Lender B refinances | Loan 3 closes, loan 4 opens and Mudi keeps the 899 for lender C | [f1add286](https://stellar.expert/explorer/testnet/tx/f1add286d84b5073ac4dc17705711aac50911b40e39e2583c643457c031b1fc4) |
| Lender C claims | Its 999 goes to another account it chose | [6ff1c1bf](https://stellar.expert/explorer/testnet/tx/6ff1c1bfc12e29f8cdc60d21670b41691b0b30b9e28545c64e59021699219e86) |

If the lender changes its account after the others have signed, the network undoes the transaction and the client signs again. We forced that on an earlier deployment: [dbc79fd1](https://stellar.expert/explorer/testnet/tx/dbc79fd19df1b5853089cec9c11b4a42e4d40f87f9ab4df2cf02e6267921d70a) is the second attempt of a refinance whose lender blocked its account in between.

## Lenders with smart accounts

In the same run, lender A is the smart account [`CCQR3PEB…NOYG3BPA`](https://stellar.expert/explorer/testnet/contract/CCQR3PEBXON4QJ436EEVFFTYRJDKOLS6N7ZKB5GBOVIWHNVVNOYG3BPA) and lender B is [`CCLJL7KK…IDSRCXPW`](https://stellar.expert/explorer/testnet/contract/CCLJL7KKR5FYJOSYLLZWHRYP6VXNPCBGG3HKFJRJLPSZFVCQIDSRCXPW). They lend, receive and refinance in the first table. Lender B's lending key can pay out up to 6,000 a day. Asked for 5,000 more after the refinance, its account refuses with `SpendingLimitExceeded`. That also stops in simulation.

## Two loans in the same ledger

Loan ids are sequential, so two loans opened in the same ledger compete for one id. [This transaction](https://stellar.expert/explorer/testnet/tx/7b5bff303049190483556a6fb359835ce43374d8cd3f0dfce8b287dcb724e708) lost that race on an earlier deployment. The network undid it and no funds moved except the fee. The client now signs again with the same terms. See [ADR 0001](adr/0001-loan-contract.md#consequences).
