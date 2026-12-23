import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlightLogVerificationHandler } from './flightLogVerificationClient';
import type { PerimeterVerificationPayload } from '@/components/organisms/BoundaryVisualizer/BoundaryVisualizer';

const payload = {
  contractId: 'C'.padEnd(56, 'A'),
  network: 'testnet',
  perimeterCommitmentHash: 'a'.repeat(64),
  sourceContent: '{"type":"FeatureCollection","features":[]}',
  parsedLog: { fileName: 'plot.geojson' },
} as unknown as PerimeterVerificationPayload;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createFlightLogVerificationHandler', () => {
  it('signs the server-verifiable payload and returns the confirmed transaction', async () => {
    const signMessage = vi.fn().mockResolvedValue('c2lnbmF0dXJl');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ transactionHash: 'a'.repeat(64) }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const handler = createFlightLogVerificationHandler({
      farmerId: 'G'.padEnd(56, 'A'),
      zoneId: 7,
      getNextNonce: () => 12,
      signMessage,
    });
    const receipt = await handler(payload);

    expect(signMessage).toHaveBeenCalledWith(
      `FARM-CREDIT-FLIGHT-LOG-PERIMETER-V1:${'G'.padEnd(56, 'A')}:${payload.contractId}:testnet:7:12:${'a'.repeat(64)}`
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/flight-log/verify',
      expect.objectContaining({ method: 'POST' })
    );
    expect(receipt.transactionHash).toBe('a'.repeat(64));
  });

  it('surfaces server-side verification failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Zone not found' }),
    }));
    const handler = createFlightLogVerificationHandler({
      farmerId: 'G'.padEnd(56, 'A'),
      zoneId: 7,
      getNextNonce: () => 12,
      signMessage: async () => 'signature',
    });
    await expect(handler(payload)).rejects.toThrow('Zone not found');
  });
});
