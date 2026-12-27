# Mudi

Your right to leave a loan shouldn't depend on the lender who loses when you leave.

Mudi is a Stellar smart contract for uncollateralized loans. The balance lives in the contract, so a new lender can pay it off and take over in one transaction, without a signature from the previous lender.

**Status:** in development. Testnet only, unaudited, not for real money.

## Build and test

Requires the Rust toolchain pinned in `rust-toolchain.toml` and [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.0.1.

```sh
cargo test
stellar contract build
```

## Design

[ADR 0001: loan contract](docs/adr/0001-loan-contract.md)

## License

[MIT](LICENSE)
