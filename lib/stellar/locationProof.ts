import {
  Contract,
  SorobanRpc,
  TransactionBuilder,
  Networks,
  Keypair,
  xdr,
  nativeToScVal,
  Address,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';
import type { LocationProof } from '@/lib/types/location';

function getRpcUrl(network: NetworkType): string {
  return network === 'mainnet'
    ? 'https://mainnet.sorobanrpc.com'
    : 'https://soroban-testnet.stellar.org';
}

function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

/**
 * Build, simulate, and submit a `submit_proof` invocation on the
 * location-proof Soroban contract.
 *
 * The server signs with the LOCATION_PROOF_SIGNER_SECRET env var
 * (the admin/verifier keypair that was passed to `initialize`).
 *
 * @returns Stellar transaction hash
 */
export async function submitLocationProofToContract(
  proof: LocationProof,
  farmerId: string,
  contractId: string,
  network: NetworkType
): Promise<string> {
  const signerSecret = process.env.LOCATION_PROOF_SIGNER_SECRET;
  if (!signerSecret) {
    throw new Error('LOCATION_PROOF_SIGNER_SECRET env var is required');
  }

  const signer = Keypair.fromSecret(signerSecret);
  const rpcUrl = getRpcUrl(network);
  const server = new SorobanRpc.Server(rpcUrl, { allowHttp: false });
  const passphrase = getNetworkPassphrase(network);

  // Load signer account
  const account = await server.getAccount(signer.publicKey());

  // Build the contract call arguments
  const contract = new Contract(contractId);

  // commitment as Bytes (32 bytes from hex)
  const commitmentBytes = xdr.ScVal.scvBytes(Buffer.from(proof.commitment, 'hex'));

  const tx = new TransactionBuilder(account, {
    fee: '1000000', // 0.1 XLM max fee for Soroban
    networkPassphrase: passphrase,
  })
    .addOperation(
      contract.call(
        'submit_proof',
        // farmer_id: Address
        nativeToScVal(Address.fromString(farmerId), { type: 'address' }),
        // commitment: BytesN<32>
        commitmentBytes,
        // in_region: bool
        nativeToScVal(proof.inRegion, { type: 'bool' }),
        // nonce: u64
        nativeToScVal(BigInt(proof.nonce), { type: 'u64' })
      )
    )
    .setTimeout(300)
    .build();

  // Simulate to get the footprint / resource fee
  const simResult = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(simResult)) {
    throw new Error(`Soroban simulation failed: ${simResult.error}`);
  }

  // Assemble (applies resource fee + footprint)
  const assembled = SorobanRpc.assembleTransaction(tx, simResult).build();
  assembled.sign(signer);

  // Submit
  const sendResult = await server.sendTransaction(assembled);
  if (sendResult.status === 'ERROR') {
    throw new Error(`Transaction submission failed: ${JSON.stringify(sendResult.errorResult)}`);
  }

  // Poll for confirmation
  const hash = sendResult.hash;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const status = await server.getTransaction(hash);
    if (status.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      return hash;
    }
    if (status.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed on-chain: ${hash}`);
    }
  }

  throw new Error(`Transaction not confirmed after 60s: ${hash}`);
}

/**
 * Submit a complete parsed flight-log perimeter to the polygon-gated contract
 * entry point. Coordinates are encoded as a flat [lat, lon, ...] i32 vector
 * in microdegrees; the contract independently checks containment.
 */
export async function submitPerimeterProofToContract(
  commitmentHex: string,
  perimeter: Array<{ lat: number; lng: number }>,
  farmerId: string,
  nonce: number,
  zoneId: number,
  contractId: string,
  network: NetworkType
): Promise<string> {
  if (!/^[0-9a-f]{64}$/i.test(commitmentHex)) {
    throw new Error('Perimeter commitment must be a 32-byte SHA-256 hex digest');
  }
  if (!Number.isSafeInteger(nonce) || nonce < 0) {
    throw new Error('Nonce must be a non-negative safe integer');
  }
  if (!Number.isInteger(zoneId) || zoneId < 0 || zoneId > 0xffffffff) {
    throw new Error('Zone ID must be a valid u32');
  }
  if (perimeter.length < 4 || perimeter.length > 65) {
    throw new Error('Perimeter must be a closed ring with 3 to 64 vertices');
  }
  const first = perimeter[0];
  const last = perimeter[perimeter.length - 1];
  if (first.lat !== last.lat || first.lng !== last.lng) {
    throw new Error('Perimeter ring must be closed');
  }
  const flatCoordinates = perimeter.flatMap(({ lat, lng }) => {
    const scaledLat = Math.round(lat * 1_000_000);
    const scaledLng = Math.round(lng * 1_000_000);
    if (
      !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180
    ) {
      throw new Error('Perimeter contains invalid coordinates');
    }
    return [scaledLat, scaledLng];
  });

  const signerSecret = process.env.LOCATION_PROOF_SIGNER_SECRET;
  if (!signerSecret) {
    throw new Error('LOCATION_PROOF_SIGNER_SECRET env var is required');
  }
  const signer = Keypair.fromSecret(signerSecret);
  const server = new SorobanRpc.Server(getRpcUrl(network), { allowHttp: false });
  const account = await server.getAccount(signer.publicKey());
  const contract = new Contract(contractId);
  const commitmentBytes = xdr.ScVal.scvBytes(Buffer.from(commitmentHex, 'hex'));
  const perimeterScVal = xdr.ScVal.scvVec(
    flatCoordinates.map((coordinate) => nativeToScVal(coordinate, { type: 'i32' }))
  );

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(network),
  })
    .addOperation(
      contract.call(
        'submit_perimeter_proof',
        nativeToScVal(Address.fromString(farmerId), { type: 'address' }),
        commitmentBytes,
        perimeterScVal,
        nativeToScVal(BigInt(nonce), { type: 'u64' }),
        nativeToScVal(zoneId, { type: 'u32' })
      )
    )
    .setTimeout(300)
    .build();

  const simResult = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(simResult)) {
    throw new Error(`Soroban perimeter verification failed: ${simResult.error}`);
  }
  const assembled = SorobanRpc.assembleTransaction(tx, simResult).build();
  assembled.sign(signer);
  const sendResult = await server.sendTransaction(assembled);
  if (sendResult.status === 'ERROR') {
    throw new Error(`Transaction submission failed: ${JSON.stringify(sendResult.errorResult)}`);
  }

  const hash = sendResult.hash;
  for (let i = 0; i < 30; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const status = await server.getTransaction(hash);
    if (status.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) return hash;
    if (status.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Perimeter verification failed on-chain: ${hash}`);
    }
  }
  throw new Error(`Perimeter transaction not confirmed after 60s: ${hash}`);
}
