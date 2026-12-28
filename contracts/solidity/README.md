# Solidity contract development

The Solidity sources live in this directory and use Foundry for compilation and
tests. The currently present contract is `CarbonCreditNFT.sol`.

## Prerequisites

- Foundry (the CI workflow pins v1.3.1)
- OpenZeppelin Contracts v5.0.2
- forge-std v1.9.7

Install the pinned test dependencies from this directory:

```sh
forge install OpenZeppelin/openzeppelin-contracts@v5.0.2 --no-commit
forge install foundry-rs/forge-std@v1.9.7 --no-commit
```

## Commands

From the repository root:

```sh
pnpm solidity:test
pnpm solidity:abi
```

The ABI command compiles the contract and writes the TypeScript-consumable ABI
to `contracts/solidity/abi/CarbonCreditNFT.json`. CI also uploads this file as
the `carbon-credit-nft-abi` artifact.

## Scope note

The repository's current `contracts/solidity/` directory contains
`CarbonCreditNFT.sol`; the issue description's `AfforestationProject.sol`
and `CarbonCredit.sol` are not present on `main`. The current Solidity
contract has no bridge-locking entry point. Tests therefore cover the actual
minting, certification, role-control, metadata, and retirement behavior rather
than introducing speculative bridge functionality. Bridge-locking coverage
requires the intended Solidity bridge contract or an explicit interface from
the maintainers.
