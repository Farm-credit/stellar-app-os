import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

const { volunteerWallet, getPool, registerTreeOnSoroban } = vi.hoisted(() => ({
  volunteerWallet: vi.fn(),
  getPool: vi.fn(),
  registerTreeOnSoroban: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({ getPool }));
vi.mock('@/lib/stellar/tree-registry', () => ({
  getTreeTaggingNetwork: () => 'testnet',
  registerTreeOnSoroban,
}));
vi.mock('@/lib/volunteers/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthModule>()),
  volunteerWallet,
}));

import type * as AuthModule from '@/lib/volunteers/auth';
import { VolunteerError } from '@/lib/volunteers/service';
import { GET, PATCH, POST } from './route';

const eventId = randomUUID();
const coordinator = 'G' + 'B'.repeat(55);
const volunteer = 'G' + 'C'.repeat(55);
const tagId = randomUUID();
const volunteerId = randomUUID();

type Row = Record<string, unknown>;
let eventRow: Row | null;
let volunteerRow: Row | null;
let tagRow: Row | null;

function makeEvent(overrides: Row = {}): Row {
  return {
    id: eventId,
    coordinator_wallet: coordinator,
    title: 'Riverbank planting',
    location: 'North gate',
    briefing: 'Bring gloves.',
    capacity: 40,
    requirements: 'Sturdy shoes.',
    starts_at: new Date(Date.now() - 10 * 60000),
    ends_at: new Date(Date.now() + 3600000),
    ...overrides,
  };
}

function makeTag(overrides: Row = {}): Row {
  return {
    id: tagId,
    event_id: eventId,
    asset_id: 'FC-EVENT-ABC-12345678',
    species: 'Oak',
    qr_payload: `farmcredit://tree-tag/FC-EVENT-ABC-12345678?event=${eventId}&network=testnet`,
    volunteer_id: volunteerId,
    planter_wallet: volunteer,
    latitude: null,
    longitude: null,
    notes: 'Near the path',
    created_by_wallet: coordinator,
    chain_network: 'testnet',
    chain_status: 'pending',
    tree_registry_id: null,
    chain_tx_hash: null,
    chain_error: null,
    created_at: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

const query = vi.fn((sql: string, params?: unknown[]): { rows: Row[] } => {
  if (sql.includes('FROM planting_events WHERE id')) return { rows: eventRow ? [eventRow] : [] };
  if (sql.includes('SELECT wallet FROM planting_event_volunteers')) {
    return { rows: volunteerRow && params?.[1] === volunteerRow.id ? [volunteerRow] : [] };
  }
  if (sql.includes('INSERT INTO planting_event_tree_tags')) {
    tagRow = makeTag({
      event_id: params?.[0],
      asset_id: params?.[1],
      species: params?.[2],
      qr_payload: params?.[3],
      volunteer_id: params?.[4],
      planter_wallet: params?.[5],
      latitude: params?.[6],
      longitude: params?.[7],
      notes: params?.[8],
      created_by_wallet: params?.[9],
      chain_network: params?.[10],
    });
    return { rows: [tagRow] };
  }
  if (sql.includes('SELECT * FROM planting_event_tree_tags WHERE event_id = $1 AND id = $2')) {
    return { rows: tagRow && params?.[1] === tagRow.id ? [tagRow] : [] };
  }
  if (sql.includes('UPDATE planting_event_tree_tags')) {
    if (!tagRow || params?.[0] !== tagRow.id) return { rows: [] };
    if (sql.includes("chain_status = 'failed'")) {
      tagRow = { ...tagRow, chain_status: 'failed', chain_error: params?.[1] };
      return { rows: [tagRow] };
    }
    if (sql.includes("chain_status = 'confirmed'")) {
      tagRow = {
        ...tagRow,
        chain_status: 'confirmed',
        tree_registry_id: params?.[1],
        chain_tx_hash: params?.[2],
        chain_error: null,
      };
      return { rows: [tagRow] };
    }
    return { rows: [] };
  }
  if (sql.includes('FROM planting_event_tree_tags')) return { rows: tagRow ? [tagRow] : [] };
  return { rows: [] };
});
const release = vi.fn();
const connect = vi.fn().mockResolvedValue({ query, release });
const context = { params: Promise.resolve({ eventId }) };

function jsonRequest(body: unknown): NextRequest {
  return { json: () => Promise.resolve(body) } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  eventRow = makeEvent();
  volunteerRow = { id: volunteerId, wallet: volunteer };
  tagRow = null;
  getPool.mockReturnValue({ query, connect });
  volunteerWallet.mockResolvedValue(coordinator);
  registerTreeOnSoroban.mockResolvedValue({
    treeRegistryId: 42,
    txHash: 'tx-hash-123',
    network: 'testnet',
  });
});

describe('GET /api/planting/events/:eventId/tree-tags', () => {
  it('lists tree tags publicly without a wallet', async () => {
    tagRow = makeTag();
    const response = await GET({} as NextRequest, context);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.treeTags).toHaveLength(1);
    expect(body.treeTags[0]).toMatchObject({
      asset_id: 'FC-EVENT-ABC-12345678',
      qr_payload: expect.stringContaining('farmcredit://tree-tag/'),
    });
    expect(volunteerWallet).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown event', async () => {
    eventRow = null;
    expect((await GET({} as NextRequest, context)).status).toBe(404);
  });
});

describe('POST /api/planting/events/:eventId/tree-tags', () => {
  it('generates a unique asset ID, QR tag, and registers it on Soroban', async () => {
    const response = await POST(
      jsonRequest({ species: 'Oak', volunteerId, notes: 'Near the path' }),
      context
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.treeTag).toMatchObject({
      species: 'Oak',
      planter_wallet: volunteer,
      volunteer_id: volunteerId,
      chain_network: 'testnet',
      chain_status: 'confirmed',
      tree_registry_id: 42,
      chain_tx_hash: 'tx-hash-123',
      chain_error: null,
    });
    expect(body.treeTag.asset_id).toMatch(/^FC-/);
    expect(body.treeTag.qr_payload).toBe(
      `farmcredit://tree-tag/${body.treeTag.asset_id}?event=${eventId}&network=testnet`
    );
    expect(registerTreeOnSoroban).toHaveBeenCalledWith({
      eventId,
      assetId: body.treeTag.asset_id,
      species: 'Oak',
      region: 'North gate',
      sponsor: coordinator,
      planter: volunteer,
      network: 'testnet',
    });
  });

  it('persists a failed registration with its error so it can be retried', async () => {
    registerTreeOnSoroban.mockRejectedValueOnce(new Error('RPC unavailable'));
    const response = await POST(jsonRequest({ species: 'Oak', planterWallet: volunteer }), context);
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.treeTag).toMatchObject({
      chain_status: 'failed',
      chain_error: 'RPC unavailable',
      tree_registry_id: null,
    });
  });

  it('rejects invalid input, unauthenticated callers, non-coordinators, and closed events', async () => {
    expect((await POST(jsonRequest({ species: '' }), context)).status).toBe(400);
    expect(
      (await POST(jsonRequest({ species: 'Oak', planterWallet: 'not-a-wallet' }), context)).status
    ).toBe(400);
    volunteerWallet.mockRejectedValueOnce(new VolunteerError('Sign in to continue', 401));
    expect((await POST(jsonRequest({ species: 'Oak' }), context)).status).toBe(401);
    volunteerWallet.mockResolvedValueOnce(volunteer);
    expect((await POST(jsonRequest({ species: 'Oak' }), context)).status).toBe(403);
    eventRow = makeEvent({
      starts_at: new Date(Date.now() + 3600000),
      ends_at: new Date(Date.now() + 7200000),
    });
    expect((await POST(jsonRequest({ species: 'Oak' }), context)).status).toBe(409);
    expect(registerTreeOnSoroban).not.toHaveBeenCalled();
  });

  it('rejects a mismatched planter wallet for the selected volunteer', async () => {
    const response = await POST(
      jsonRequest({ species: 'Oak', volunteerId, planterWallet: coordinator }),
      context
    );
    expect(response.status).toBe(400);
    expect(registerTreeOnSoroban).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/planting/events/:eventId/tree-tags', () => {
  it('retries a failed on-chain registration and clears the error', async () => {
    tagRow = makeTag({ chain_status: 'failed', chain_error: 'timeout' });
    const response = await PATCH(jsonRequest({ action: 'register', tagId }), context);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.treeTag).toMatchObject({
      id: tagId,
      chain_status: 'confirmed',
      tree_registry_id: 42,
      chain_tx_hash: 'tx-hash-123',
      chain_error: null,
    });
  });

  it('rejects already confirmed tags, unknown tags, and non-coordinators', async () => {
    tagRow = makeTag({ chain_status: 'confirmed', tree_registry_id: 42 });
    expect((await PATCH(jsonRequest({ action: 'register', tagId }), context)).status).toBe(409);
    tagRow = null;
    expect((await PATCH(jsonRequest({ action: 'register', tagId }), context)).status).toBe(404);
    tagRow = makeTag({ chain_status: 'failed' });
    volunteerWallet.mockResolvedValueOnce(volunteer);
    expect((await PATCH(jsonRequest({ action: 'register', tagId }), context)).status).toBe(403);
    expect((await PATCH(jsonRequest({ action: 'other', tagId }), context)).status).toBe(400);
  });
});
