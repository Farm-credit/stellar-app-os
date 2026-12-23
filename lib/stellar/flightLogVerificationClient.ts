import type {
  PerimeterVerificationPayload,
  PerimeterVerificationReceipt,
} from '@/components/organisms/BoundaryVisualizer/BoundaryVisualizer';
import type { NetworkType } from '@/lib/types/wallet';

export interface FlightLogVerificationClientOptions {
  farmerId: string;
  zoneId: number;
  /** Returns a fresh nonce for this verification request. */
  getNextNonce: () => number | Promise<number>;
  /** Sign the exact UTF-8 message and return the raw 64-byte signature as base64. */
  signMessage: (message: string) => Promise<string>;
}

/**
 * Creates the callback consumed by BoundaryVisualizer. The wallet authorizes
 * the exact server-recomputed commitment; the server then submits the proof
 * with its configured verifier/admin key and waits for Soroban confirmation.
 */
export function createFlightLogVerificationHandler(
  options: FlightLogVerificationClientOptions
): (payload: PerimeterVerificationPayload) => Promise<PerimeterVerificationReceipt> {
  return async (payload) => {
    if (!payload.contractId) {
      throw new Error('A deployed location-proof contract ID is required');
    }
    if (!payload.sourceContent) {
      throw new Error('Original flight-log content is unavailable; upload the file again');
    }
    const nonce = await options.getNextNonce();
    if (!Number.isSafeInteger(nonce) || nonce < 0) {
      throw new Error('A fresh non-negative nonce is required');
    }
    if (!Number.isInteger(options.zoneId) || options.zoneId < 0) {
      throw new Error('A registered on-chain zone ID is required');
    }

    const message = [
      'FARM-CREDIT-FLIGHT-LOG-PERIMETER-V1',
      options.farmerId,
      payload.contractId,
      payload.network as NetworkType,
      String(options.zoneId),
      String(nonce),
      payload.perimeterCommitmentHash,
    ].join(':');
    const signature = await options.signMessage(message);
    if (!signature) {
      throw new Error('Farmer wallet signature is required to submit this perimeter');
    }

    const response = await fetch('/api/flight-log/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: payload.sourceContent,
        fileName: payload.parsedLog.fileName,
        farmerId: options.farmerId,
        signature,
        nonce,
        zoneId: options.zoneId,
        contractId: payload.contractId,
        network: payload.network,
      }),
    });
    const result = (await response.json()) as {
      transactionHash?: string;
      error?: string;
    };
    if (!response.ok || !result.transactionHash) {
      throw new Error(result.error ?? 'Soroban perimeter verification failed');
    }

    return {
      transactionHash: result.transactionHash,
      verifiedAt: new Date().toISOString(),
      message: `Complete perimeter verified on Stellar ${payload.network} (zone ${options.zoneId}).`,
    };
  };
}

/** Sign a flight-log authorization message with the connected Freighter account. */
export async function signFlightLogMessageWithFreighter(
  farmerId: string,
  message: string
): Promise<string> {
  const { signMessage } = await import('@stellar/freighter-api');
  const result = await signMessage(message, { address: farmerId });
  if (result.error || !result.signedMessage || result.signerAddress !== farmerId) {
    throw new Error('Freighter did not approve the flight-log authorization signature');
  }
  return typeof result.signedMessage === 'string'
    ? result.signedMessage
    : result.signedMessage.toString('base64');
}
