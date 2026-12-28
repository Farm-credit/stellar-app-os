import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST, PATCH } from './route';
import { verifiedWallet } from '@/lib/recurring-tree/auth';
import { listForest, startCheckout, managePlan } from '@/lib/recurring-tree/service';

vi.mock('@/lib/recurring-tree/auth', () => ({ verifiedWallet: vi.fn() }));
vi.mock('@/lib/recurring-tree/service', () => ({
  listForest: vi.fn(),
  startCheckout: vi.fn(),
  managePlan: vi.fn(),
}));

const wallet = 'G' + 'A'.repeat(55);
const id = '12345678-1234-4123-8123-123456789abc';
function request(method: string, body?: object) {
  return new Request('https://example.test/api/recurring-tree', {
    method,
    ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
  });
}

describe('recurring tree API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(verifiedWallet).mockResolvedValue(wallet);
  });

  it('rejects unauthenticated list and mutation requests', async () => {
    vi.mocked(verifiedWallet).mockResolvedValue(null);
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await POST(request('POST', { cadence: 'month', requestId: id }))).status).toBe(401);
    expect((await PATCH(request('PATCH', { id, action: 'cancel' }))).status).toBe(401);
    expect(listForest).not.toHaveBeenCalled();
    expect(startCheckout).not.toHaveBeenCalled();
    expect(managePlan).not.toHaveBeenCalled();
  });

  it('uses the verified wallet, not an address or price supplied by the caller', async () => {
    vi.mocked(startCheckout).mockResolvedValue('https://checkout.stripe.com/test');
    const response = await POST(request('POST', { cadence: 'year', requestId: id, wallet: 'GOTHER', amount: 1 }));
    expect(response.status).toBe(200);
    expect(startCheckout).toHaveBeenCalledWith(wallet, 'year', id);
  });

  it('rejects invalid cadence and IDs', async () => {
    expect((await POST(request('POST', { cadence: 'week', requestId: id }))).status).toBe(400);
    expect((await PATCH(request('PATCH', { id: 'bad', action: 'pause' }))).status).toBe(400);
  });

  it('does not manage a plan that does not belong to the verified wallet', async () => {
    vi.mocked(managePlan).mockResolvedValue(false);
    expect((await PATCH(request('PATCH', { id, action: 'cancel', wallet: 'GOTHER' }))).status).toBe(404);
    expect(managePlan).toHaveBeenCalledWith(wallet, id, 'cancel');
  });
});
