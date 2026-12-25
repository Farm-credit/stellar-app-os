// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ notify: vi.fn() }));

vi.mock('@/lib/sponsorship/seasonal-update', () => ({
  notifySeasonalUpdatesForFieldSubmission: mocks.notify,
}));

import { POST } from './route';

const request = (body: unknown = {}, token = 'secret') =>
  new NextRequest('http://localhost/api/sponsor/seasonal-updates/generate', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  process.env.SEASONAL_UPDATE_CRON_SECRET = 'secret';
  mocks.notify.mockReset();
  mocks.notify.mockResolvedValue({ due: 2, sent: 1, skipped: 0, optedOut: 1 });
});

afterEach(() => {
  delete process.env.SEASONAL_UPDATE_CRON_SECRET;
});

describe('POST /api/sponsor/seasonal-updates/generate (#1628)', () => {
  it('is disabled without a configured secret', async () => {
    delete process.env.SEASONAL_UPDATE_CRON_SECRET;
    expect((await POST(request())).status).toBe(503);
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('requires the cron bearer token', async () => {
    expect((await POST(request({}, ''))).status).toBe(401);
    expect((await POST(request({}, 'wrong'))).status).toBe(401);
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('generates updates for the trees the field team submitted', async () => {
    const response = await POST(request({ treeIds: ['tree-001', 'tree-002'] }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ due: 2, sent: 1, skipped: 0, optedOut: 1 });
    expect(mocks.notify).toHaveBeenCalledWith({ treeIds: ['tree-001', 'tree-002'] });
  });

  it('sweeps every sponsored tree when no tree ids are supplied', async () => {
    expect((await POST(request())).status).toBe(200);
    expect(mocks.notify).toHaveBeenCalledWith({ treeIds: undefined });
  });

  it('rejects malformed tree id lists', async () => {
    expect((await POST(request({ treeIds: 'tree-001' }))).status).toBe(400);
    expect((await POST(request({ treeIds: ['tree-001', ''] }))).status).toBe(400);
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
