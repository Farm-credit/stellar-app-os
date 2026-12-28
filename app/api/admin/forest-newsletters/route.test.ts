// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  action: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/lib/auth/admin', () => ({ isAdminRequest: mocks.isAdmin }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({}) }));
vi.mock('@/lib/newsletter/forest-health/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/newsletter/forest-health/store')>()),
  listNewsletters: mocks.list,
  createNewsletter: mocks.create,
  getNewsletter: mocks.get,
  updateNewsletter: mocks.update,
  applyNewsletterAction: mocks.action,
  deleteNewsletter: mocks.remove,
}));

import { NewsletterConflictError } from '@/lib/newsletter/forest-health/store';
import { GET, POST } from './route';
import { DELETE, PATCH, PUT } from './[id]/route';
import { POST as PREVIEW } from './preview/route';

const ID = '5f0c5a3e-8d7b-4c1e-9a2b-0d1e2f3a4b5c';
const CONTENT = {
  edition: '2026-12',
  subject: 'December in the forest',
  platformNews: 'News',
  featuredStory: 'Story',
  speciesSpotlight: 'Species',
  conservationTip: 'Tip',
};
const json = (body: unknown, method = 'POST') =>
  new Request('http://localhost/api/admin/forest-newsletters', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAdmin.mockResolvedValue(true);
});

describe('admin forest newsletter CMS API (#1703)', () => {
  it('rejects non-admins on every operation', async () => {
    mocks.isAdmin.mockResolvedValue(false);
    expect((await GET()).status).toBe(403);
    expect((await POST(json(CONTENT))).status).toBe(403);
    expect((await PUT(json(CONTENT, 'PUT'), ctx())).status).toBe(403);
    expect((await PATCH(json({ action: 'unschedule' }, 'PATCH'), ctx())).status).toBe(403);
    expect((await DELETE(new Request('http://localhost'), ctx())).status).toBe(403);
    expect((await PREVIEW(json(CONTENT))).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('creates a draft from validated content', async () => {
    mocks.create.mockResolvedValue({ id: ID, ...CONTENT, status: 'draft' });
    const response = await POST(json(CONTENT));
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith({}, CONTENT);
  });

  it('rejects invalid content', async () => {
    expect((await POST(json({ ...CONTENT, edition: '2026-13' }))).status).toBe(400);
    expect((await POST(json({ ...CONTENT, status: 'sent' }))).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('maps conflicts to 409 and storage errors to 503', async () => {
    mocks.create.mockRejectedValueOnce(
      new NewsletterConflictError('An edition for 2026-12 already exists.')
    );
    const conflict = await POST(json(CONTENT));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error).toContain('already exists');

    mocks.list.mockRejectedValueOnce(new Error('connection refused'));
    const down = await GET();
    expect(down.status).toBe(503);
    expect(JSON.stringify(await down.json())).not.toContain('connection refused');
  });

  it('schedules an edition', async () => {
    mocks.action.mockResolvedValue({ id: ID, status: 'scheduled' });
    const body = { action: 'schedule', scheduledFor: '2026-12-01T09:00:00.000Z' };
    expect((await PATCH(json(body, 'PATCH'), ctx())).status).toBe(200);
    expect(mocks.action).toHaveBeenCalledWith({}, ID, body);
    expect((await PATCH(json({ action: 'schedule' }, 'PATCH'), ctx())).status).toBe(400);
  });

  it('returns 404 for unknown or malformed ids', async () => {
    mocks.update.mockResolvedValue(null);
    expect((await PUT(json(CONTENT, 'PUT'), ctx())).status).toBe(404);
    expect((await PUT(json(CONTENT, 'PUT'), ctx('not-a-uuid'))).status).toBe(404);
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it('deletes drafts', async () => {
    mocks.remove.mockResolvedValue(true);
    expect((await DELETE(new Request('http://localhost'), ctx())).status).toBe(204);
  });

  it('previews unsaved content with a sample personalised section', async () => {
    const response = await PREVIEW(json(CONTENT));
    expect(response.status).toBe(200);
    const { html, subject } = await response.json();
    expect(subject).toBe(CONTENT.subject);
    expect(html).toContain('Your trees');
    expect(html).toContain('Species spotlight');
  });
});
