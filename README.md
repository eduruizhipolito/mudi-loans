# Mudi

Your right to leave a loan shouldn't depend on the lender who loses when you leave.

Ana owes 5,000 at 40% a year and finds a lender at 25%. She may repay early, but she depends on her current lender to state the balance, take the payment and confirm the cancellation, and that lender has no incentive to hurry. With Mudi, the balance lives in a Stellar contract. The new lender pays it and takes over in one transaction, and the current lender signs nothing at that point because it accepted the rule when it opened the loan.

**Status:** hackathon prototype. Testnet only, unaudited, not for real money.

## Try it

- **[Open the demo](https://eduruizhipolito.github.io/mudi-loans/)**. You play Ana and both lenders with throwaway testnet accounts. The lenders use smart accounts. No wallet needed.
- Contract: [`CBXBNVSE…YMDCYNWR`](https://stellar.expert/explorer/testnet/contract/CBXBNVSEMJJJ3KB7UBSOME2WIKOZFV3LGUE3Y4G36P653HXJYMDCYNWR)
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

Each payment reaches the lender with the loan's number attached, so a lender with many loans can tell what it is for by watching its own account. This uses numbered addresses, which Stellar has for accounts and, [since Protocol 30](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md), for contracts. [We checked both on testnet](docs/evidence.md#each-payment-carries-its-loan-number). Protocol 30 has been [live on mainnet since November 23](https://developers.stellar.org/docs/networks/software-versions). Payments taken with `claim` arrive as one amount, without a number.

### Lenders with smart accounts

A lender can use a classic Stellar account or a smart account, which is a contract that sets its own rules for signing. In the demo both lenders use [OpenZeppelin's smart account](https://docs.openzeppelin.com/stellar-contracts/accounts/authorization-flow). The key lender B lends with can pay out up to 6,000 a day. Ask it for a second loan that goes over that and [its own account refuses](docs/evidence.md#lenders-with-smart-accounts), not Mudi.

This needed no change in Mudi's contract. [ADR 0002](docs/adr/0002-smart-accounts-for-lenders.md) explains the rules and what a stolen key could still do.

## Who it is for

People with an uncollateralized loan who find a better rate, and the lenders who want to win them over.

### Why would a lender open a loan that someone else can take?

Our first customer would be a challenger, such as a cooperative or a fintech, that needs to win borrowers from larger lenders.

- **It is something to sell.** "Leave whenever you want" is a promise a larger lender has little reason to make. Some lenders already advertise part of it: [SoFi](https://www.sofi.com/sofi-vs-happen-personal-loans/), in the United States, tells borrowers it charges no penalty for paying off a personal loan early.
- **It gives up less than it seems.** Peru already regulates early repayment, with interest reduced to the day of payment ([SBS Resolution 3274-2017, article 29](https://www.bn.com.pe/transparenciabn/transparencia-financiera/Res-SBS-3274-2017-Reglamento-Gestion-Conducta-Mercado.pdf), in Spanish). A borrower can already leave. With Mudi, what the lender gives up is its approval step, and the delay that comes with it.
- **It is paid in full when the borrower leaves.** The balance and the interest owed so far arrive in the same transaction, ready to lend again. If its own account refuses them, Mudi keeps the money until the lender claims it.

The cost is real: the lender loses the future interest, and the borrowers with the best offers leave first. That a cooperative or a fintech would accept this trade is a hypothesis. We have not tested it with one.

### Why now?

Open finance in Latin America is moving from sharing data to moving loans.

- **Brazil: live.** In February 2026 its open finance system launched digital loan portability, starting with uncollateralized personal loans. It can take up to five business days, and three of them are for the original bank to make a counteroffer ([Agência Brasil](https://agenciabrasil.ebc.com.br/economia/noticia/2026-02/portabilidade-de-credito-ja-pode-ser-feita-de-forma-digital), in Portuguese). Personal loans with no collateral or payroll deduction added up to R$ 251.9 billion in October 2026 ([Central Bank of Brazil, series 29965](https://api.bcb.gov.br/dados/serie/bcdata.sgs.29965/dados?formato=json)).
- **Colombia: rules issued.** Decree 977 of August 2026 covers moving consumer loans between lenders and gives the original one three business days to certify the debt. The technical standards are still pending ([decree](https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?i=193877&dt=S), in Spanish).
- **Peru: in draft.** The regulator's open finance proposal would take effect in January 2028. It lists loan portability, with no date yet ([Open Finance Institute](https://openfinance.institute/noticias/open-finance-peru-guia), in Spanish). Consumer credit, including cards and vehicle loans, reached S/ 121.4 billion in October 2026, up 13.8% in a year ([Andina, citing the central bank](https://andina.pe/agencia/noticia-bcr-credito-consumo-se-incrementa-138-interanual-octubre-1103529.aspx), in Spanish).

These figures show the size of the credit market, not demand for Mudi. Mudi is not connected to any open finance system. It explores the next step: a loan whose balance any lender can check and pay without waiting for the original one.

In our example, moving 5,000 over 24 equal payments from 40% to 25% nominal saves 938.04 in interest, with no fees or insurance. `npm test` checks that number. It is a calculation, not market data.

## How is this different?

- **From other uncollateralized credit.** Uncollateralized credit already exists on Stellar. Those projects help people get a loan. Mudi helps them leave one for a better rate.
- **From DeFi lending.** In a protocol such as [Blend](https://docs.blend.capital/blend-whitepaper), you borrow from a pool against collateral you deposit. Mudi loans have no collateral. Each one is between a borrower and a lender that decided to trust that person.
- **From loan portability between banks.** There, the original lender takes part in the process. In Mudi it agrees once, when it opens the loan, and has no step to delay later.

## Security model

| If this key leaks | The attacker can | The attacker cannot |
|---|---|---|
| Borrower | Spend the borrower's funds, including through `repay`. Together with a willing lender, open a loan or refinance on bad terms, up to 50% a year | Reduce or erase what is owed without paying it |
| Lender, classic account | Spend the lender's funds, including on new loans, and take the payments it receives or can claim | Change the balance, the rate or the date of a loan |
| Lender, limited key of a smart account | Send up to the daily limit to anyone, lend within it, and claim payments held for that lender | Go over the limit, or change the account's rules or code |
| Deployer | Nothing in Mudi. It has no special power | Pause, change or empty the contract |

The demo creates its keys in the browser and keeps them in memory only.

The contract's tests cover missing signatures, accounts that refuse payments, unauthorized borrowers, insufficient funds, repeated refinances and overflow. CI runs them on every push, and the deployed code is [the file CI built](docs/evidence.md).

## Limitations

- **Payments a lender refuses stay in the contract until it claims them.** We checked this on testnet with [an account that really refuses XLM](docs/evidence.md#a-lender-cannot-block-the-exit). A lender that keeps changing its account at the right moment could still delay a payment.
- **The smart account code is not ours.** It is OpenZeppelin's, version 0.8.0. OpenZeppelin [audited a 0.8.0 release candidate](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/audits/Stellar%20Contracts%20Library%20v0.8.0%20Audit.pdf). The released version we use includes later changes. Signing with a fingerprint is possible with it, but we have not built that.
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
