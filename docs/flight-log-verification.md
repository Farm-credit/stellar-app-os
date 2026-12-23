# Drone flight-log perimeter verification

The KML/GeoJSON parser produces a deterministic SHA-256 digest of the uploaded
flight-log geometry. The digest is an opaque perimeter commitment; it is **not**
the same payload as the existing location-proof contract's coordinate proof.

The current `location-proof` contract exposes two submission paths:

- `submit_proof(farmer_id, commitment, in_region, nonce)` uses the legacy
  verifier-supplied boolean.
- `submit_proof_in_zone(farmer_id, commitment, lat, lon, nonce, zone_id)`
  checks one coordinate against a previously registered on-chain zone.

Neither entry point validates an uploaded perimeter ring or proves that every
flight-log boundary vertex lies inside a registered zone. In particular, passing
the parser's perimeter digest to the existing `submitLocationProofToContract`
helper does not make it a valid coordinate commitment: that helper's documented
commitment scheme is based on latitude, longitude, farmer address, and nonce.

For that reason, `BoundaryVisualizer` keeps blockchain submission behind the
explicit `onVerifyPerimeter` integration callback. When no callback is supplied,
the UI only prepares the perimeter commitment and clearly reports that no
transaction was submitted. It must never display an on-chain success state.

A production adapter requires a contract/API contract that binds the complete
perimeter digest to a registered plot/zone and validates the uploaded geometry
server-side before the trusted verifier signs and submits the transaction.
Until that binding exists, the client-side digest must not be treated as proof
of ecological impact or as an authoritative geofence result.

## Callback contract

The host application can provide `onVerifyPerimeter(payload)` to the visualizer.
The callback receives the parsed log, its deterministic digest, the plot/project
context, and the expected-boundary comparison result. It must:

1. Authenticate and authorize the farmer/project server-side.
2. Re-parse or otherwise validate the original uploaded geometry on the server;
   never trust a client-provided `inExpectedBoundary` value.
3. Bind the full perimeter digest to a registered on-chain plot/zone using a
   contract method whose semantics cover the complete perimeter.
4. Return a transaction hash only after Soroban confirms the transaction.

The component treats callback resolution as success and callback rejection as
failure. Without the callback, it reports a prepared commitment only.
