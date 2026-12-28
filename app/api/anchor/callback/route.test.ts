import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAnchorCallback } from '@/lib/db/anchor-payouts';
import { buildAnchorCallbackSignature } from '@/lib/stellar/anchor-payout';
import { POST } from './route';

vi.mock('@/lib/db/anchor-payouts', () => ({
  applyAnchorCallback: vi.fn(),
}));

const mockedApply = vi.mocked(applyAnchorCallback);
const SECRET = 'route-test-secret';

function signedRequest(body: unknown, secret = SECRET): Request {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const signature = buildAnchorCallbackSignature(raw, secret);
  return new Request('http://localhost/api/anchor/callback', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-anchor-signature': signature,
    },
    body: raw,
  });
}

describe('POST /api/anchor/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ANCHOR_CALLBACK_SECRET = SECRET;
  });

  it('rejects callbacks with an invalid signature', async () => {
    const res = await POST(
      signedRequest({ id: 'tx-1', status: 'completed', currency: 'NGN' }, 'wrong-secret')
    );
    expect(res.status).toBe(401);
    expect(mockedApply).not.toHaveBeenCalled();
  });

  it('rejects callbacks when the signature header is missing', async () => {
    const res = await POST(
      new Request('http://localhost/api/anchor/callback', {
        method: 'POST',
        body: JSON.stringify({ id: 'tx-1', status: 'completed' }),
      })
    );
    expect(res.status).toBe(401);
  });

  it('applies a verified callback and returns the tracker status', async () => {
    mockedApply.mockResolvedValue({
      action: 'updated',
      duplicate: false,
      planterPayoutId: 12,
      anchorTransactionId: 'tx-1',
      status: 'settled',
      rawStatus: 'completed',
    });

    const res = await POST(
      signedRequest({ id: 'tx-1', status: 'completed', currency: 'KES', amount_out: '500' })
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.status).toBe('settled');
    expect(json.duplicate).toBe(false);
    expect(mockedApply).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-1',
        rawStatus: 'completed',
        currency: 'KES',
        amountOut: '500',
      })
    );
  });

  it('returns duplicate=true for repeated callbacks', async () => {
    mockedApply.mockResolvedValue({
      action: 'unchanged',
      duplicate: true,
      planterPayoutId: 12,
      anchorTransactionId: 'tx-1',
      status: 'settled',
      rawStatus: 'completed',
    });

    const res = await POST(signedRequest({ id: 'tx-1', status: 'completed' }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.duplicate).toBe(true);
    expect(json.action).toBe('unchanged');
  });

  it('returns 400 for a signed but malformed payload', async () => {
    const res = await POST(signedRequest({ status: 'completed' }));
    expect(res.status).toBe(400);
    expect(mockedApply).not.toHaveBeenCalled();
  });

  it('returns 500 when the callback secret is not configured', async () => {
    delete process.env.ANCHOR_CALLBACK_SECRET;
    delete process.env.STELLAR_ANCHOR_WEBHOOK_SECRET;
    const res = await POST(signedRequest({ id: 'tx-1', status: 'completed' }));
    expect(res.status).toBe(500);
  });
});
