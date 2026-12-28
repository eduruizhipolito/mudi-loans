# Mudi

Your right to leave a loan shouldn't depend on the lender who loses when you leave.

Ana owes 5,000 at 40% a year and finds a lender at 25%. She may repay early, but she depends on her current lender to state the balance, take the payment and confirm the cancellation, and that lender has no incentive to hurry. With Mudi, the balance lives in a Stellar contract. The new lender pays it and takes over in one transaction, and the current lender signs nothing at that point because it accepted the rule when it opened the loan.

**Status:** hackathon prototype. Testnet only, unaudited, not for real money.

## Try it

- **[Open the demo](https://eduruizhipolito.github.io/mudi-loans/)**. You play Ana and both lenders with throwaway testnet accounts. No wallet needed.
- Contract: [`CAB2YOBN…XD5KUZMDK`](https://stellar.expert/explorer/testnet/contract/CAB2YOBNVPBUPAEANTQDLOIP3PTNALGMJSI556QVHJ5P7H7XD5KUZMDK)
- [A transaction for each step](docs/evidence.md), and the calls the contract refuses

The demo adds interest every 60 seconds so the balance moves while you watch. In production a period would be one day. Amounts are testnet XLM, shown as test units.

## How to run

Requires Node.js 22.12 or later. There are no keys or environment variables to set.

```sh
git clone https://github.com/eduruizhipolito/mudi-loans
cd mudi-loans
npm ci
npm run demo
```

Open the address it prints. For the same story in the terminal, with a check at every step and a link for every transaction, use `npm run e2e`. It takes a few minutes.

To test and build the contract you need the Rust toolchain pinned in `rust-toolchain.toml` and [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.0.1:

```sh
cargo test
stellar contract build
```

`npm run deploy` puts your own build on testnet and records it in `deployments/testnet.json`.

## How it works

| Function | Who signs | What it does |
|---|---|---|
| `open_loan` | Lender and borrower | Sends the principal straight to the borrower and records the loan |
| `repay` | Borrower | Pays the lender, interest first |
| `payoff_amount` | Nobody | Returns the full balance today |
| `refinance` | New lender and borrower | Pays the current lender in full, closes the loan and opens the new one |
| `claim` | A lender | Takes the payments its own account refused, to the address it picks |
| `held_amount` | Nobody | Returns what a lender can claim |
| `get_loan` | Nobody | Returns the terms, the status and the loan it replaced |

A refinance happens completely or not at all. If the balance is above the most the borrower accepted, nothing moves. There is no administrator and no upgrade function.

Payments to a lender pass through the contract and reach the lender in the same transaction. Mudi keeps one only if the lender's account refuses it. Then the loan is still paid, and only that lender can claim the money. Without this, a lender could trap a borrower by making its own account unable to receive.

[ADR 0001](docs/adr/0001-loan-contract.md) covers storage, interest, authorization and the alternatives we discarded.

## Who it is for

People with an uncollateralized loan who find a better rate, and the lenders who want to win them over.

- **The right exists.** Peru regulates early repayment, with interest reduced to the day of payment ([SBS Resolution 3274-2017, article 29](https://www.bn.com.pe/transparenciabn/transparencia-financiera/Res-SBS-3274-2017-Reglamento-Gestion-Conducta-Mercado.pdf), in Spanish).
- **Moving a loan is already a product in Brazil.** In February 2026 its open finance system launched digital portability, starting with uncollateralized personal loans. It can take up to five business days, and three of them are for the original bank to make a counteroffer ([Agência Brasil](https://agenciabrasil.ebc.com.br/economia/noticia/2026-02/portabilidade-de-credito-ja-pode-ser-feita-de-forma-digital), in Portuguese).
- **What we have not proven.** That a cooperative or a fintech would offer loans on these terms is a hypothesis.

In our example, moving 5,000 over 24 equal payments from 40% to 25% nominal saves 938.04 in interest, with no fees or insurance. `npm test` checks that number. It is a calculation, not market data.

## How is this different?

- **From DeFi lending.** In a protocol such as [Blend](https://docs.blend.capital/blend-whitepaper), you borrow from a pool against collateral you deposit. Mudi loans have no collateral. Each one is between a borrower and a lender that decided to trust that person.
- **From loan portability between banks.** There, the original lender takes part in the process. In Mudi it agrees once, when it opens the loan, and has no step to delay later.

## Security model

| If this key leaks | The attacker can | The attacker cannot |
|---|---|---|
| Borrower | Spend the borrower's funds, including through `repay`. Together with a willing lender, open a loan or refinance on bad terms, up to 50% a year | Reduce or erase what is owed without paying it |
| Lender | Spend the lender's funds, including on new loans, and take the payments it receives or can claim | Change the balance, the rate or the date of a loan |
| Deployer | Nothing in Mudi. It has no special power | Pause, change or empty the contract |

The demo creates its keys in the browser and keeps them in memory only.

The contract's tests cover missing signatures, accounts that refuse payments, unauthorized borrowers, insufficient funds, repeated refinances and overflow. CI runs them on every push, and the deployed code is [the file CI built](docs/evidence.md).

## Limitations

- **Payments a lender refuses stay in the contract until it claims them.** We checked this on testnet with [an account that really refuses XLM](docs/evidence.md#a-lender-cannot-block-the-exit). A lender that keeps changing its account at the right moment could still delay a payment.
- **Other assets need their own review.** The issuer of an asset such as USDC could freeze the contract's address, which would stop every payment. The demo uses XLM, which has no issuer. [ADR 0001](docs/adr/0001-loan-contract.md#consequences) has the details.
- It works only for loans opened in Mudi, not for existing debts.
- The legal agreement would have to recognize this record as the valid balance.
- It does not stop a borrower from defaulting. The lender carries that risk.
- Payments made outside Mudi are not reflected.
- Amounts and addresses are public. The contract stores no names or documents.
- Interest is simple, with no fees, insurance or late charges.
- Two loans opened in the same ledger compete for the same number. One fails without moving the loan's funds and the client signs it again.

## License

[MIT](LICENSE)
