# ADR 0002: Smart accounts for lenders

Status: accepted, December 28, 2026

## Context

A lender such as a cooperative does not want one key that can spend everything it has. It wants to say who may lend and how much. On Stellar, a smart account can enforce that: it is a contract with its own address (`C...`) that decides which signatures it accepts.

Mudi's contract only asks each address to authorize its part of a call, so it should not matter which kind of account a lender uses.

## Decision

The contract does not change. In the demo and in `npm run e2e`, lenders A and B use smart accounts. Ana keeps a classic account.

We use [OpenZeppelin's account contract](https://docs.openzeppelin.com/stellar-contracts/accounts/authorization-flow), version 0.8.0, with the verifier and the spending limit policy that [Smart Account Kit](https://github.com/stellar/smart-account-kit/blob/main/docs/deployments-stellar-accounts-0.8-2026-10-25.md) already deployed on testnet. We compared the code on the network with the hashes published there. The addresses are in `deployments/testnet.json`.

Lender B's account has three rules:

| Rule | Covers | Key |
|---|---|---|
| 0 | Everything, including changes to these rules | Owner |
| 1 | Calls to Mudi | Lending |
| 2 | Transfers of the asset, up to 6,000 in about 24 hours | Lending |

Opening or taking over a loan needs rules 1 and 2 together. The signature names the rule used for each call, so the lending key cannot use the owner's rule. Lender A has only rule 0.

With open offers, the lending key gets one more rule, for calls to that lender's own `offers` contract. Publishing moves money out of the account, so it counts toward the same limit. What comes back can only go to the lender's account. See [ADR 0003](0003-open-offers.md).

## Consequences

- **The limit belongs to the lender, not to Mudi.** If a loan goes over it, the lender's account refuses and nothing moves.
- **The limit counts every transfer, not only loans.** Someone who steals the lending key can send up to 6,000 a day to any address. They can also use Mudi as that lender, which includes claiming payments held for it, without a limit. They cannot raise the limit, remove it or replace the account's code.
- **Setting up lender B takes a deployment and two more transactions.** The demo does it while Ana deals with lender A.
- **The network fee is higher**, because the account's own code runs in the same transaction.
- **The account code is not ours and we did not audit it.** The deployed version is [newer than the one its authors had audited](https://github.com/stellar/smart-account-kit#security-status).
- **In the demo, the owner's key is discarded after the setup.** A real lender would keep it offline.

## Not included

- Passkeys (fingerprint or face). The account supports them through another verifier. We have not built or tested it.
- Several people approving the same loan.
- A smart account for the borrower.

## Alternatives considered

- **Our own account contract.** It would be more code to review for something that already exists.
- **Smart Account Kit's client.** It is centered on passkeys and wallet sessions, which this demo does not use. We sign for the account with about 60 lines in `client/smart-account.ts`.
- **A limit inside Mudi.** The lender would have to trust Mudi with its own policy, and the limit would not cover the rest of its account.
