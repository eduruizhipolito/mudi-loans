# Mudi

Your right to leave a loan shouldn't depend on the lender who loses when you leave.

Mudi is a Stellar smart contract for uncollateralized loans. The balance lives in the contract, so a new lender can pay it off and take over in one transaction, without a signature from the previous lender.

**Status:** in development. Testnet only, unaudited, not for real money.

## Live on testnet

- [Open the demo](https://eduruizhipolito.github.io/mudi-loans/)
- Contract: [`CABSJLZR…XJVYJQUG`](https://stellar.expert/explorer/testnet/contract/CABSJLZRBWOA6WJYYWKQWQH2HO56MF6LFA32PH5T4CE56U6IXJVYJQUG)
- [Transactions for each step](docs/evidence.md)

The demo contract uses a 60-second interest period so the balance moves while you watch. In production a period would be one day.

## How to run

Requires Node.js 22.12 or later. No keys or environment variables: the demo creates its own testnet accounts.

```sh
npm ci
npm run demo
```

Open the address it prints and play the three people in the browser.

To run the same story in the terminal, with a check at every step, use `npm run e2e`. It takes about two minutes and prints a link for every transaction.

## Build and test the contract

Requires the Rust toolchain pinned in `rust-toolchain.toml` and [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.0.1.

```sh
cargo test
stellar contract build
```

`npm run deploy` puts your own build on testnet and records it in `deployments/testnet.json`.

## Design

[ADR 0001: loan contract](docs/adr/0001-loan-contract.md)

## License

[MIT](LICENSE)
