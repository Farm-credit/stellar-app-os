// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ optOut: vi.fn() }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({}) }));
vi.mock('@/lib/newsletter/forest-health/store', () => ({ optOutOfNewsletter: mocks.optOut }));

import { buildUnsubscribeUrl } from '@/lib/newsletter/forest-health/unsubscribe';
import { GET, POST } from './route';

const link = buildUnsubscribeUrl('http://localhost', 'GWALLET')!;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.optOut.mockResolvedValue(undefined);
});

describe('newsletter unsubscribe (#1703)', () => {
  it('shows a confirmation page on GET without unsubscribing', async () => {
    const response = await GET(new NextRequest(link));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<form method="post">');
    expect(mocks.optOut).not.toHaveBeenCalled();
  });

  it('unsubscribes on a one-click POST', async () => {
    const response = await POST(
      new NextRequest(link, { method: 'POST', body: 'List-Unsubscribe=One-Click' })
    );
    expect(response.status).toBe(200);
    expect(mocks.optOut).toHaveBeenCalledWith({}, 'GWALLET');
  });

  it('unsubscribes from the confirmation form', async () => {
    const token = new URL(link).searchParams.get('token')!;
    const form = new FormData();
    form.set('wallet', 'GWALLET');
    form.set('token', token);
    const response = await POST(
      new NextRequest('http://localhost/api/newsletter/unsubscribe', { method: 'POST', body: form })
    );
    expect(response.status).toBe(200);
    expect(mocks.optOut).toHaveBeenCalledWith({}, 'GWALLET');
  });

  it('rejects tampered links', async () => {
    const url = new URL(link);
    url.searchParams.set('wallet', 'GSOMEONEELSE');
    expect((await GET(new NextRequest(url))).status).toBe(400);
    expect((await POST(new NextRequest(url, { method: 'POST' }))).status).toBe(400);
    expect(mocks.optOut).not.toHaveBeenCalled();
  });
});
