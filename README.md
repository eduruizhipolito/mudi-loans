# Mudi

Your right to leave a loan shouldn't depend on the lender who loses when you leave.

Most credit projects help people get a loan. Mudi builds the right to leave into the loan itself: from day one, any lender the borrower chooses can pay it off, with no approval from the current one.

Ana owes 5,000 at 40% a year and finds a lender at 25%. She may repay early, but she depends on her current lender to state the balance, take the payment and confirm the cancellation, and that lender has no incentive to hurry. With Mudi, the balance lives in a Stellar contract. Other lenders can see it and leave offers, with the money already set aside. Ana accepts one with her signature alone, and in one transaction her current lender is paid in full and the new one takes over. The current lender signs nothing at that point because it accepted the rule when it opened the loan.

**Status:** hackathon prototype. Testnet only, unaudited, not for real money.

## Try it

- **[Open the demo](https://eduruizhipolito.github.io/mudi-loans/)**. Use it as Ana and as lender B, with throwaway testnet accounts. Lender C leaves an offer for Ana's loan, you can beat it as lender B, and Ana accepts the best one alone. No wallet needed.
- Loans contract: [`CC4JSJHX…PTFZ6RPC`](https://stellar.expert/explorer/testnet/contract/CC4JSJHX4FAKSGU4PU77N6NK2ELD7D2IZYEP4GKH5NS4DTMJPTFZ6RPC). Each lender's offers live in [a contract of its own](docs/evidence.md#open-offers).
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

Open the address it prints. To run it in the terminal, with a check at every step and a link for every transaction, use `npm run e2e:offers` for the story in the demo, where Ana accepts an open offer alone. `npm run e2e` covers the direct way, where Ana and the new lender sign together, and a lender that blocks its own account. Each takes a few minutes.

To test and build the contracts you need the Rust toolchain pinned in `rust-toolchain.toml` and [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.0.1:

```sh
cargo test
stellar contract build
```

On Linux, the hashes it prints should match the ones for Mudi and `offers` in `deployments/testnet.json`, which are the code on testnet. Other systems may produce a different file.

`npm run deploy` and `npm run deploy:offers` put your own build on testnet and record it in `deployments/testnet.json`.

## How it works

| Function | Who signs | What it does |
|---|---|---|
| `open_loan` | Lender and borrower | Sends the principal straight to the borrower and records the loan |
| `repay` | Borrower | Pays the lender, interest first |
| `payoff_amount` | Nobody | Returns the full balance today |
| `refinance` | New lender and borrower | Pays the current lender in full, splits the fee, closes the loan and opens the new one |
| `fee_bps` | Nobody | Returns the fee for moving a loan, which never changes |
| `claim` | A lender | Takes the payments its own account refused, to the address it picks |
| `held_amount` | Nobody | Returns what a lender can claim |
| `get_loan` | Nobody | Returns the terms, the status and the loan it replaced |

A refinance happens completely or not at all. If the balance is above the most the borrower accepted, nothing moves. The new lender pays the fee on top of the balance, so it never becomes part of the debt. There is no administrator and no upgrade function.

Payments to a lender pass through the contract and reach the lender in the same transaction. Mudi keeps one only if the lender's account refuses it. Then the loan is still paid, and only that lender can claim the money. Without this, a lender could trap a borrower by making its own account unable to receive.

[ADR 0001](docs/adr/0001-loan-contract.md) covers storage, interest, authorization and the alternatives we discarded.

Each payment reaches the lender with the loan's number attached, so a lender with many loans can tell what it is for by watching its own account. This uses numbered addresses, which Stellar has for accounts and, [since Protocol 30](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md), for contracts. [We checked both on testnet](docs/evidence.md#each-payment-carries-its-loan-number). Protocol 30 has been [live on mainnet since November 23](https://developers.stellar.org/docs/networks/software-versions). Payments taken with `claim` arrive as one amount, without a number.

### Open offers

The new lender does not have to be there when the borrower decides. It can leave an offer such as "I pay up to 5,500 of this loan and charge 25%, for three days", with the money already set aside. The borrower finds every offer for their loan on the network by its number, compares them and accepts one. [Theirs is the only signature in that transaction](docs/evidence.md#open-offers).

This is a second contract, `offers`. The first one did not change. Each lender has its own copy, which holds only that lender's money and becomes the lender that Mudi sees.

| Function | Who signs | What it does |
|---|---|---|
| `publish` | Lender | Offers to take over one loan, and sets aside the highest balance it accepts plus the fee |
| `accept` | Borrower | Calls `refinance` in Mudi on the offered terms |
| `cancel` | Lender | Withdraws an offer, expired or not, and returns its money |
| `withdraw` | Lender | Takes what borrowers have paid and what accepted offers did not use |
| `claim` | Lender | Takes the payments Mudi kept because this contract could not receive them |
| `get_offer`, `available`, `lender` | Nobody | Return an offer, what `withdraw` would pay and who the lender is |

The borrower does not have to trust a stranger's copy. Mudi still pays the current lender in full or does nothing, and the borrower's signature covers the exact rate and due date. [ADR 0003](docs/adr/0003-open-offers.md) explains the design and its costs.

### Lenders with smart accounts

A lender can use a classic Stellar account or a smart account, which is a contract that sets its own rules for signing. In the demo lenders A and B use [OpenZeppelin's smart account](https://docs.openzeppelin.com/stellar-contracts/accounts/authorization-flow). The key lender B lends with can pay out up to 6,000 a day, and the money it sets aside for offers counts. Ask it for another loan that goes over that and [its own account refuses](docs/evidence.md#lenders-with-smart-accounts), not Mudi.

This needed no change in Mudi's contract. [ADR 0002](docs/adr/0002-smart-accounts-for-lenders.md) explains the rules and what a stolen key could still do.

## Who it is for

People with an uncollateralized loan who find a better rate, and the lenders who want to win them over.

### Why would a lender open a loan that someone else can take?

Our first customer would be a challenger, such as a cooperative or a fintech, that needs to win borrowers from larger lenders.

- **It is something to sell.** "Leave whenever you want" is a promise a larger lender has little reason to make. Some lenders already advertise part of it: [SoFi](https://www.sofi.com/sofi-vs-happen-personal-loans/), in the United States, tells borrowers it charges no penalty for paying off a personal loan early.
- **It gives up less than it seems.** Peru already regulates early repayment, with interest reduced to the day of payment ([SBS Resolution 3274-2017, article 29](https://www.bn.com.pe/transparenciabn/transparencia-financiera/Res-SBS-3274-2017-Reglamento-Gestion-Conducta-Mercado.pdf), in Spanish). A borrower can already leave. With Mudi, what the lender gives up is its approval step, and the delay that comes with it.
- **It is paid in full when the borrower leaves.** The balance and the interest owed so far arrive in the same transaction, ready to lend again. If its own account refuses them, Mudi keeps the money until the lender claims it.
- **It gets half of the fee.** The lender that wins the borrower pays it. See [how Mudi would make money](#how-would-mudi-make-money).

The cost is real: the lender loses the future interest, and the borrowers with the best offers leave first. That a cooperative or a fintech would accept this trade is a hypothesis. We have not tested it with one.

### Why now?

Open finance in Latin America is moving from sharing data to moving loans.

- **Brazil: live.** In February 2026 its open finance system launched digital loan portability, starting with uncollateralized personal loans. It can take up to five business days, and three of them are for the original bank to make a counteroffer ([Agência Brasil](https://agenciabrasil.ebc.com.br/economia/noticia/2026-02/portabilidade-de-credito-ja-pode-ser-feita-de-forma-digital), in Portuguese). Personal loans with no collateral or payroll deduction added up to R$ 251.9 billion in October 2026 ([Central Bank of Brazil, series 29965](https://api.bcb.gov.br/dados/serie/bcdata.sgs.29965/dados?formato=json)).
- **Colombia: rules issued.** Decree 977 of August 2026 covers moving consumer loans between lenders and gives the original one three business days to certify the debt. The technical standards are still pending ([decree](https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?i=193877&dt=S), in Spanish).
- **Peru: in draft.** The regulator's open finance proposal would take effect in January 2028. It lists loan portability, with no date yet ([Open Finance Institute](https://openfinance.institute/noticias/open-finance-peru-guia), in Spanish). Consumer credit, including cards and vehicle loans, reached S/ 121.4 billion in October 2026, up 13.8% in a year ([Andina, citing the central bank](https://andina.pe/agencia/noticia-bcr-credito-consumo-se-incrementa-138-interanual-octubre-1103529.aspx), in Spanish).

These figures show the size of the credit market, not demand for Mudi. Mudi is not connected to any open finance system. It explores the next step: a loan whose balance any lender can check, and that a lender the borrower chooses can pay without waiting for the original one.

In our example, moving 5,000 over 24 equal payments from 40% to 25% nominal saves 938.04 in interest, with no fees or insurance. `npm test` checks that number. It is a calculation, not market data.

### How would Mudi make money?

**The lender that wins the borrower pays one fee, only when the loan moves.** Half goes to Mudi. The other half goes to the lender that loses the borrower, for having found and assessed that person first. The borrower pays Mudi nothing. The contract collects and splits the fee [in the same transaction](docs/evidence.md#the-fee).

The idea has precedent. In Brazil's traditional portability process, the original lender may require the new one to [reimburse its origination costs](https://www2.nuclea.com.br/SAP/INFO-NUCLEA%20CTC-013-2023%20-%20Atualiza%C3%A7%C3%A3o%20do%20RCO%20da%20Portabilidade%20de%20Cr%C3%A9dito.pdf), and the new one [cannot pass that cost on to the borrower](https://www.normasbrasil.com.br/norma/resolucao-5057-2022_439765.html) (both in Portuguese). Fintechs there argue that it [makes switching expensive](https://finsidersbrasil.com.br/reportagem-exclusiva-fintechs/portabilidade-de-credito-no-open-finance-tira-entraves-para-fomentar-concorrencia/), so the rate is fixed when the contract is deployed, cannot be above 5%, and any lender can check it before it signs.

The demo charges 2%. For a balance of 4,005 moving from 40% to 25%, with interest over 24 equal payments calculated like the example above:

| Who | What happens |
|---|---|
| New lender | Pays a fee of 80 and expects 1,125 in interest, before defaults and funding costs |
| Current lender | Receives its 4,005 plus 40 |
| Mudi | Receives 40 |
| Borrower | Pays no fee and saves 751 in interest |

If the new lender passed the whole fee on through a higher rate, the borrower would still save about 649. The 2% is our assumption. For comparison, the Brazilian reimbursement for a personal loan of R$ 5,000 was R$ 94, or 1.9%, in the July 2023 table linked above. There, all of it goes to the original lender. We have not tested the 2% with a lender, or checked with a lawyer what charging it would require in each country.

## How is this different?

- **From other uncollateralized credit.** Uncollateralized credit already exists on Stellar. Those projects help people get a loan. Mudi helps them leave one for a better rate.
- **From DeFi lending.** In a protocol such as [Blend](https://docs.blend.capital/blend-whitepaper), you borrow from a pool against collateral you deposit. Mudi loans have no collateral. Each one is between a borrower and a lender that decided to trust that person.
- **From loan portability between banks.** There, the original lender takes part in the process. In Mudi it agrees once, when it opens the loan, and has no step to delay later.

## Security model

| If this key leaks | The attacker can | The attacker cannot |
|---|---|---|
| Borrower | Spend the borrower's funds, including through `repay`. Together with a willing lender, open a loan or refinance on bad terms, up to 50% a year | Reduce or erase what is owed without paying it |
| Lender, classic account | Spend the lender's funds, including on new loans, and take the payments it receives or can claim | Change the balance, the rate or the date of a loan |
| Lender, limited key of a smart account | Send up to the daily limit to anyone, lend or publish offers within it, cancel that lender's offers, and claim payments held for its account, to any address and without a limit | Pay out more than the daily limit from the account itself, or change the account's rules or code |
| Mudi's fee account | Take the fees it has received or can claim | Change a loan or the fee, or touch money held for a lender |
| Deployer | Nothing in Mudi. It has no special power | Pause, change or empty the contract |

A copy of `offers` has no key of its own. It obeys the lender's account, and it pays only that account or, when a borrower accepts, Mudi.

The demo creates its keys in the browser and keeps them in memory only.

Mudi's tests cover missing signatures, accounts that refuse payments, unauthorized borrowers, insufficient funds, repeated refinances, how the fee splits and overflow. The tests for open offers run against the exact code of Mudi on testnet. CI runs them all on every push, and the deployed code is [the file CI built](docs/evidence.md).

## Limitations

- **Payments a lender refuses stay in the contract until it claims them.** We checked this on testnet with [an account that really refuses XLM](docs/evidence.md#a-lender-cannot-block-the-exit). A lender that keeps changing its account at the right moment could still delay a payment.
- **The smart account code is not ours.** It is OpenZeppelin's, version 0.8.0. OpenZeppelin [audited a 0.8.0 release candidate](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/audits/Stellar%20Contracts%20Library%20v0.8.0%20Audit.pdf). The released version we use includes later changes. Signing with a fingerprint is possible with it, but we have not built that.
- **The fee can be avoided.** A new lender could lend to the borrower with `open_loan` and trust them to repay the old loan. That takes two steps, and the lender carries the risk in between.
- **An open offer ties up the lender's money** until the borrower accepts, or the lender cancels. Without an offer, the new lender signs the exact amount, that signature lasts about five minutes, and it has to sign again if interest is added first.
- **A lender can cancel an offer at any time**, even a moment before the borrower accepts. Then nothing moves.
- **The network keeps events for days, not forever.** Finding offers for older loans in real use would need a service that stores them.
- **Nobody can spend the test fees.** The key of the fee account on testnet was discarded when we deployed.
- **Other assets need their own review.** The issuer of an asset such as USDC could freeze the contract's address, which would stop every payment. The demo uses XLM, which has no issuer. [ADR 0001](docs/adr/0001-loan-contract.md#consequences) has the details.
- It works only for loans opened in Mudi, not for existing debts.
- The legal agreement would have to recognize this record as the valid balance.
- It does not stop a borrower from defaulting. The lender carries that risk.
- Payments made outside Mudi are not reflected.
- Amounts and addresses are public. The contract stores no names or documents.
- Unpaid interest does not earn more interest within a loan. There are no late charges or insurance, and the borrower pays no fee to Mudi.
- Two loans opened in the same ledger compete for the same number. One fails without moving the loan's funds and the client signs it again.

## License

[MIT](LICENSE)
