import { beforeEach, describe, expect, it, vi } from 'vitest';

const { verify, query, connect, upload, url } = vi.hoisted(() => ({
  verify: vi.fn(),
  query: vi.fn(),
  connect: vi.fn(),
  upload: vi.fn(),
  url: vi.fn(),
}));
vi.mock('@/lib/recurring-tree/auth', () => ({ verifiedWallet: verify }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({ connect, query }) }));
vi.mock('@/lib/aws/s3', () => ({ uploadImageToS3: upload, getSignedPrivateUrl: url }));
import { GET, POST } from './route';

describe('field photo API', () => {
  beforeEach(() => vi.resetAllMocks());
  function submission() {
    const form = new FormData();
    form.append('id', 'c334a0a7-172d-4cc1-88c0-717e0d81e21e');
    form.append('tree', 'TREE-1');
    form.append('tag', 'growth');
    form.append('photo', new File(['photo'], 'tree.jpg', { type: 'image/jpeg' }));
    const request = new Request('https://example.test', { method: 'POST' });
    vi.spyOn(request, 'formData').mockResolvedValue(form);
    return request;
  }

  it('rejects a tree that is not assigned to the verified planter', async () => {
    verify.mockResolvedValue('field-wallet');
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    connect.mockResolvedValue({ query: clientQuery, release: vi.fn() });
    const response = await POST(submission());
    expect(response.status).toBe(403);
    expect(clientQuery).toHaveBeenCalledWith(expect.stringContaining("p.kyc_status = 'verified'"), [
      'TREE-1',
      'field-wallet',
    ]);
    expect(upload).not.toHaveBeenCalled();
  });

  it('acknowledges a successful retry without uploading the same photo again', async () => {
    verify.mockResolvedValue('field-wallet');
    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [{ tree_id: 1, planter_wallet: 'field-wallet' }] })
      .mockResolvedValueOnce({ rows: [] });
    connect.mockResolvedValue({ query: clientQuery, release: vi.fn() });
    const response = await POST(submission());
    expect(response.status).toBe(200);
    expect((await response.json()).synced).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });
  it('requires verified wallet for both uploads and sponsor observations', async () => {
    verify.mockResolvedValue(null);
    expect((await POST(new Request('https://example.test', { method: 'POST' }))).status).toBe(401);
    expect((await GET(new Request('https://example.test'))).status).toBe(401);
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
  it('scopes sponsor photo results and does not expose object key or GPS', async () => {
    verify.mockResolvedValue('sponsor');
    query.mockResolvedValue({
      rows: [
        {
          id: 'test',
          tree: 'TREE-1',
          tag: 'growth',
          capturedAt: '2026-01-01',
          photo_key: 'private/test',
        },
      ],
    });
    url.mockResolvedValue('https://example.test/signed');
    const response = await GET(new Request('https://example.test?sponsor=another'));
    expect(query).toHaveBeenCalledWith(expect.stringContaining('t.sponsor_wallet = $1'), [
      'sponsor',
    ]);
    const data = await response.json();
    expect(data.photos[0].photo_key).toBeUndefined();
    expect(data.photos[0].url).toBe('https://example.test/signed');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
