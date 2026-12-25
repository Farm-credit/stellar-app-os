# Drone flight-log perimeter verification

The KML/GeoJSON parser produces a deterministic SHA-256 digest over the
uploaded flight-log geometry. This digest is an opaque commitment to the file;
it is not the legacy coordinate-based location-proof commitment.

## On-chain perimeter validation

The location-proof contract exposes `submit_perimeter_proof`. It accepts a
closed, flat `[lat, lon, ...]` microdegree ring, checks every vertex against
the registered zone, and rejects proper intersections between perimeter edges
and zone edges. It stores the commitment with the farmer, nonce, and zone ID.
The contract enforces a 3-to-64 unique-vertex limit.

## Server endpoint

The endpoint is `POST /api/flight-log/verify`. Its JSON request includes
`content`, optional `fileName`, `farmerId`, `signature`, `nonce`,
`zoneId`, `contractId`, and `network`.

The server reparses the uploaded KML/GeoJSON and recomputes the commitment. It
rejects multiple separate polygons and interior holes rather than silently
verifying only part of a file. It then submits the selected closed perimeter
using the server-side verifier key configured by
`LOCATION_PROOF_SIGNER_SECRET`. The contract independently checks the full
ring against the registered zone.

The farmer signature must be the base64-encoded SEP-53 signature returned by
Freighter (verified using the repository's shared SEP-53 wallet verifier) over
this exact UTF-8 payload:

```text
FARM-CREDIT-FLIGHT-LOG-PERIMETER-V1:<farmerId>:<contractId>:<network>:<zoneId>:<nonce>:<commitmentHex>
```

The farmer signature authorizes the request; the verifier key remains the
contract admin. The contract also rejects replayed commitments.

## Visualizer integration

The visualizer's `onVerifyPerimeter(payload)` callback is the host-app
integration point. It should submit the original file content and the signed
request to the endpoint, then return a receipt containing the transaction hash
only after the endpoint reports a confirmed Soroban transaction. The
visualizer must not treat the client-side expected-boundary comparison as
authorization; it is display information only.

The host application must pass a connected farmer's public key, a registered
zone ID, the deployed contract ID, and a signature created by that farmer's
wallet. The server requires `LOCATION_PROOF_SIGNER_SECRET` to be configured
with the contract's authorized verifier/admin key.

A single contract call represents one perimeter. Files containing multiple
separate polygons or holes are explicitly rejected for now and must be
submitted as separate supported perimeters rather than partially verified.

The client adapter is exported from
`lib/stellar/flightLogVerificationClient`:

```ts
const onVerifyPerimeter = createFlightLogVerificationHandler({
  farmerId: connectedWallet.publicKey,
  zoneId: registeredPlot.zoneId,
  getNextNonce: () => nonceStore.next(),
  signMessage: (message) =>
    signFlightLogMessageWithFreighter(connectedWallet.publicKey, message),
});

<BoundaryVisualizer
  contractId={LOCATION_PROOF_CONTRACT_ID}
  network="testnet"
  onVerifyPerimeter={onVerifyPerimeter}
/>
```

The wallet adapter's `signMessage` must return Freighter's `signedMessage`
value encoded as base64; the server verifies it using the existing SEP-53
wallet-message verification helper. Configure the deployed
contract's verifier/admin secret on the server; never expose it to the browser.

Configure `LOCATION_PROOF_SIGNER_SECRET` and the allowed contract ID on the
server. Testnet uses `LOCATION_PROOF_CONTRACT_ID_TESTNET` (falling back to
the repository's `NEXT_PUBLIC_CONTRACT_LOCATION_PROOF`); mainnet requires
`LOCATION_PROOF_CONTRACT_ID_MAINNET`. The API rejects contract IDs that do
not match the configured network-specific value, so a wallet signature cannot
redirect the verifier key to an arbitrary contract.

## Testnet deployment

The repository's `.github/workflows/contracts.yml` deploys the updated
location-proof WASM to Stellar testnet on a push to `main` and now initializes
it with the deployer account as admin. The workflow summary exposes the new
contract ID. After that deployment, configure the application server with:

- `LOCATION_PROOF_CONTRACT_ID_TESTNET`: the newly deployed contract ID.
- `LOCATION_PROOF_SIGNER_SECRET`: the same deployer secret used to initialize
  the contract (store it only in the server's secret manager).

The testnet contract ID and verifier secret are deployment outputs/configuration;
they cannot be safely hardcoded in this source change. The feature's CI runs
contract unit tests and client tests, but a live testnet transaction still
requires the post-merge deployment and server configuration above.
