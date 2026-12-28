# Mudi

Your right to leave a loan shouldn't depend on the lender who loses when you leave.

Mudi is a Stellar smart contract for uncollateralized loans. The balance lives in the contract, so a new lender can pay it off and take over in one transaction, without a signature from the previous lender.

**Status:** in development. Testnet only, unaudited, not for real money.

## Live on testnet

- Contract: [`CCZKJVUV…YGX7AFK5`](https://stellar.expert/explorer/testnet/contract/CCZKJVUVJNNHUOHCVTZ7UBREXSJ5SZV4I6QD63U6S3M4LJLKYGX7AFK5)
- [Transactions for each step](docs/evidence.md)

The demo contract uses a 60-second interest period so the balance moves while you watch. In production a period would be one day.

## How to run

Requires Node.js 22.12 or later. No keys or environment variables: the script creates its own testnet accounts.

```sh
npm ci
npm run e2e
```

It takes about two minutes and prints a link for every transaction.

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
