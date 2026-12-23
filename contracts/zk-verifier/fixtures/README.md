# Circuit 1 Groth16 fixtures

These files are the provenance for the verification key embedded in
`src/groth16.rs` and the real proof fixtures used by the contract tests.

- `circuit1.circom` — Circuit 1 source. Public inputs are `commitment`,
  `nullifierHash`, and `proofTimestamp` (big-endian scalar encoding), matching
  the on-chain `ProofInputs` layout.
- `verification_key.json` — snarkjs verification key exported from the
  finalized zkey. The `vk_alpha_1`, `vk_beta_2`, `vk_gamma_2`, `vk_delta_2`,
  and `IC` values are embedded verbatim in `src/groth16.rs`, except that G2
  coordinates are converted from snarkjs `[c0, c1]` order to Soroban host
  `c1 || c0` order.
- `proofs.json` — `lib_a`, `lib_b` (Circuit 1 inputs) and `range_0..2`
  (Circuit 2 range-check inputs) generated with snarkjs.

## Reproduction

```bash
# In a scratch directory, not in the repository
npm init -y
npm install circom2@0.2.23 snarkjs@0.7.6

npx circom2 circuit1.circom --r1cs --wasm --sym

npx snarkjs powersoftau new bn128 8 pot8_0000.ptau -v
npx snarkjs powersoftau contribute pot8_0000.ptau pot8_0001.ptau \
  --name="dev" -v -e="fixture-entropy"
npx snarkjs powersoftau prepare phase2 pot8_0001.ptau pot8_final.ptau -v

npx snarkjs groth16 setup circuit1.r1cs pot8_final.ptau circuit1_0000.zkey
npx snarkjs zkey contribute circuit1_0000.zkey circuit1_final.zkey \
  --name="dev" -v -e="fixture-entropy-2"
npx snarkjs zkey export verificationkey circuit1_final.zkey verification_key.json
```

For each entry in `proofs.json`, write an `input.json` containing the values
from `inputHex` and generate the proof:

```bash
node circuit1_js/generate_witness.js circuit1_js/circuit1.wasm input.json witness.wtns
npx snarkjs groth16 prove circuit1_final.zkey witness.wtns proof.json public.json
npx snarkjs groth16 verify verification_key.json public.json proof.json
```

`proofs.json` stores the snarkjs proof components and `publicSignals`. The
Rust test fixtures in `src/groth16.rs` contain the same proofs with G2 points
in Soroban host byte order. Fixture timestamps are `1699999000`, so the tests
use ledger timestamps around `1700000000`; range fixtures use bounds
`100..5000` and tree IDs ending in `30`, `40`, and `41`.

Note: `lib_a`/`lib_b` public inputs are large hashes that may exceed the BN254
base field modulus `p`; snarkjs and `Bn254Fr::from_bytes` reduce public inputs
modulo the scalar field `r`, so the verifier must not reject public inputs
with a `< p` check.
