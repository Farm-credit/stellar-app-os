import crypto from 'crypto';
import type {
  AppealEvidence,
  AppealStatus,
  BlacklistAppeal,
  BlacklistFlag,
  BlacklistFlagSource,
  BlacklistFlagStatus,
  BlacklistReasonCode,
  EvidenceRecord,
} from './types';
import {
  AppealAlreadyDecidedError,
  AppealNotFoundError,
  DuplicateAppealError,
  EvidenceNotFoundError,
  FlagAlreadyExistsError,
  NoActiveBlacklistFlagError,
} from './errors';

interface FlagRow {
  id: string;
  stellar_address: string;
  reason_code: BlacklistReasonCode;
  reason_details: string | null;
  reason_hash: string | null;
  status: BlacklistFlagStatus;
  blacklisted_by: string | null;
  blacklisted_at: Date | string;
  onchain_tx_hash: string | null;
  source: BlacklistFlagSource;
  created_at: Date | string;
  updated_at: Date | string;
}

interface AppealRow {
  id: string;
  flag_id: string;
  stellar_address: string;
  reason_code: BlacklistReasonCode;
  statement: string;
  evidence: unknown;
  status: AppealStatus;
  reviewer_address: string | null;
  review_notes: string | null;
  decision_tx_hash: string | null;
  decided_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface EvidenceRow {
  id: string;
  appeal_id: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  content: Buffer | Uint8Array;
  created_at: Date | string;
}

interface MemoryEvidence extends EvidenceRecord {
  appealId: string | null;
}

export interface CreateFlagStoreInput {
  address: string;
  reasonCode: BlacklistReasonCode;
  reasonDetails?: string | null;
  reasonHash?: string | null;
  blacklistedBy?: string | null;
  onchainTxHash?: string | null;
  source?: BlacklistFlagSource;
}

export interface CreateAppealStoreInput {
  address: string;
  statement: string;
  evidenceIds?: string[];
}

export interface DecideAppealStoreInput {
  appealId: string;
  decision: 'reinstate' | 'uphold';
  txHash: string;
  reviewerAddress: string;
  notes?: string;
}

export interface EvidenceInput {
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  content: Buffer;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null): string | null {
  return value ? toIso(value) : null;
}

function parseEvidence(value: unknown): AppealEvidence[] {
  if (Array.isArray(value)) return value as AppealEvidence[];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as AppealEvidence[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function rowToFlag(row: FlagRow): BlacklistFlag {
  return {
    id: row.id,
    stellarAddress: row.stellar_address,
    reasonCode: row.reason_code,
    reasonDetails: row.reason_details,
    reasonHash: row.reason_hash,
    status: row.status,
    blacklistedBy: row.blacklisted_by,
    blacklistedAt: toIso(row.blacklisted_at),
    onchainTxHash: row.onchain_tx_hash,
    source: row.source,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function rowToAppeal(row: AppealRow): BlacklistAppeal {
  return {
    id: row.id,
    flagId: row.flag_id,
    stellarAddress: row.stellar_address,
    reasonCode: row.reason_code,
    statement: row.statement,
    evidence: parseEvidence(row.evidence),
    status: row.status,
    reviewerAddress: row.reviewer_address,
    reviewNotes: row.review_notes,
    decisionTxHash: row.decision_tx_hash,
    decidedAt: toIsoOrNull(row.decided_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

// ── In-memory fallback store (used by tests and local dev without Postgres) ──

const DEMO_BLACKLISTED_ADDRESS =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function buildSeedFlags(): BlacklistFlag[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'blflag_seed_demo',
      stellarAddress: DEMO_BLACKLISTED_ADDRESS,
      reasonCode: 'FRAUD_OR_FALSE_CERTIFICATE',
      reasonDetails:
        'Seed example flag for local development: planting certificate did not match field verification.',
      reasonHash: 'a'.repeat(64),
      status: 'active',
      blacklistedBy: 'GOVERNANCE',
      blacklistedAt: now,
      onchainTxHash: null,
      source: 'governance',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

let memoryFlags: BlacklistFlag[] = buildSeedFlags();
let memoryAppeals: BlacklistAppeal[] = [];
let memoryEvidence = new Map<string, MemoryEvidence>();

export function resetInMemoryBlacklistStore(seed = true): void {
  memoryFlags = seed ? buildSeedFlags() : [];
  memoryAppeals = [];
  memoryEvidence = new Map();
}

function cloneFlag(flag: BlacklistFlag): BlacklistFlag {
  return { ...flag };
}

function cloneAppeal(appeal: BlacklistAppeal): BlacklistAppeal {
  return { ...appeal, evidence: appeal.evidence.map((e) => ({ ...e })) };
}

async function getDbPoolOrNull() {
  if (!process.env.DATABASE_URL) return null;
  try {
    const { getPool } = await import('@/lib/db/client');
    return getPool();
  } catch {
    return null;
  }
}

// ── Evidence ────────────────────────────────────────────────────────────────

export async function saveAppealEvidence(input: EvidenceInput): Promise<AppealEvidence> {
  const id = newId('evev');
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const now = new Date().toISOString();
      await pool.query(
        `INSERT INTO planter_blacklist_evidence
           (id, filename, content_type, size_bytes, sha256, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, input.filename, input.contentType, input.size, input.sha256, input.content, now]
      );
      return {
        id,
        filename: input.filename,
        contentType: input.contentType,
        size: input.size,
        sha256: input.sha256,
      };
    } catch {
      // Fall back to in-memory evidence storage when the table is unavailable
    }
  }

  const record: MemoryEvidence = {
    id,
    filename: input.filename,
    contentType: input.contentType,
    size: input.size,
    sha256: input.sha256,
    content: input.content,
    appealId: null,
  };
  memoryEvidence.set(id, record);
  return {
    id,
    filename: record.filename,
    contentType: record.contentType,
    size: record.size,
    sha256: record.sha256,
  };
}

export async function getAppealEvidenceById(id: string): Promise<EvidenceRecord | null> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<EvidenceRow>(
        `SELECT id, appeal_id, filename, content_type, size_bytes, sha256, content, created_at
           FROM planter_blacklist_evidence
          WHERE id = $1
          LIMIT 1`,
        [id]
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        filename: row.filename,
        contentType: row.content_type,
        size: Number(row.size_bytes),
        sha256: row.sha256,
        content: Buffer.from(row.content),
      };
    } catch {
      // fall through to memory
    }
  }
  const record = memoryEvidence.get(id);
  if (!record) return null;
  return { ...record, content: Buffer.from(record.content) };
}

function metadataFromRecord(record: EvidenceRecord): AppealEvidence {
  return {
    id: record.id,
    filename: record.filename,
    contentType: record.contentType,
    size: record.size,
    sha256: record.sha256,
  };
}

// ── Flags ───────────────────────────────────────────────────────────────────

export async function createBlacklistFlag(input: CreateFlagStoreInput): Promise<BlacklistFlag> {
  const existing = await getActiveFlagByAddress(input.address);
  if (existing) throw new FlagAlreadyExistsError(input.address);

  const id = newId('blflag');
  const now = new Date().toISOString();
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<FlagRow>(
        `INSERT INTO planter_blacklist_flags
           (id, stellar_address, reason_code, reason_details, reason_hash, status,
            blacklisted_by, blacklisted_at, onchain_tx_hash, source, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, $7, $7)
         RETURNING *`,
        [
          id,
          input.address,
          input.reasonCode,
          input.reasonDetails ?? null,
          input.reasonHash ?? null,
          input.blacklistedBy ?? null,
          now,
          input.onchainTxHash ?? null,
          input.source ?? 'governance',
        ]
      );
      return rowToFlag(result.rows[0]);
    } catch {
      // fall through to memory
    }
  }

  const flag: BlacklistFlag = {
    id,
    stellarAddress: input.address,
    reasonCode: input.reasonCode,
    reasonDetails: input.reasonDetails ?? null,
    reasonHash: input.reasonHash ?? null,
    status: 'active',
    blacklistedBy: input.blacklistedBy ?? null,
    blacklistedAt: now,
    onchainTxHash: input.onchainTxHash ?? null,
    source: input.source ?? 'governance',
    createdAt: now,
    updatedAt: now,
  };
  memoryFlags.unshift(flag);
  return cloneFlag(flag);
}

export async function getActiveFlagByAddress(address: string): Promise<BlacklistFlag | null> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<FlagRow>(
        `SELECT * FROM planter_blacklist_flags
          WHERE stellar_address = $1 AND status = 'active'
          ORDER BY blacklisted_at DESC
          LIMIT 1`,
        [address]
      );
      if (result.rows[0]) return rowToFlag(result.rows[0]);
      return null;
    } catch {
      // fall through to memory
    }
  }
  const flag = memoryFlags.find((f) => f.stellarAddress === address && f.status === 'active');
  return flag ? cloneFlag(flag) : null;
}

export async function getBlacklistFlagById(id: string): Promise<BlacklistFlag | null> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<FlagRow>(
        `SELECT * FROM planter_blacklist_flags WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (result.rows[0]) return rowToFlag(result.rows[0]);
      return null;
    } catch {
      // fall through to memory
    }
  }
  const flag = memoryFlags.find((f) => f.id === id);
  return flag ? cloneFlag(flag) : null;
}

export async function listBlacklistFlags(filters?: {
  status?: BlacklistFlagStatus;
  address?: string;
  limit?: number;
}): Promise<BlacklistFlag[]> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (filters?.status) {
        params.push(filters.status);
        clauses.push(`status = $${params.length}`);
      }
      if (filters?.address) {
        params.push(filters.address);
        clauses.push(`stellar_address = $${params.length}`);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const limitParam = filters?.limit ? `LIMIT ${Math.max(1, Math.min(200, filters.limit))}` : '';
      const result = await pool.query<FlagRow>(
        `SELECT * FROM planter_blacklist_flags ${where} ORDER BY blacklisted_at DESC ${limitParam}`,
        params
      );
      return result.rows.map(rowToFlag);
    } catch {
      // fall through to memory
    }
  }
  let list = [...memoryFlags];
  if (filters?.status) list = list.filter((f) => f.status === filters.status);
  if (filters?.address) list = list.filter((f) => f.stellarAddress === filters.address);
  list.sort((a, b) => b.blacklistedAt.localeCompare(a.blacklistedAt));
  if (filters?.limit) list = list.slice(0, filters.limit);
  return list.map(cloneFlag);
}

async function markFlagReinstated(
  flagId: string,
  now: string
): Promise<BlacklistFlag | null> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<FlagRow>(
        `UPDATE planter_blacklist_flags
            SET status = 'reinstated', updated_at = $2
          WHERE id = $1
          RETURNING *`,
        [flagId, now]
      );
      if (result.rows[0]) return rowToFlag(result.rows[0]);
    } catch {
      // fall through to memory
    }
  }
  const flag = memoryFlags.find((f) => f.id === flagId);
  if (!flag) return null;
  flag.status = 'reinstated';
  flag.updatedAt = now;
  return cloneFlag(flag);
}

// ── Appeals ─────────────────────────────────────────────────────────────────

export async function createBlacklistAppeal(
  input: CreateAppealStoreInput
): Promise<BlacklistAppeal> {
  const flag = await getActiveFlagByAddress(input.address);
  if (!flag) throw new NoActiveBlacklistFlagError(input.address);

  const existingOpen = await listBlacklistAppeals({
    address: input.address,
    status: 'pending',
  });
  const underReview = await listBlacklistAppeals({
    address: input.address,
    status: 'under_review',
  });
  if ([...existingOpen, ...underReview].some((a) => a.flagId === flag.id)) {
    throw new DuplicateAppealError(flag.id);
  }

  const evidenceIds = input.evidenceIds ?? [];
  const resolvedEvidence: AppealEvidence[] = [];
  for (const evidenceId of evidenceIds) {
    const evidence = await getAppealEvidenceById(evidenceId);
    if (!evidence) throw new EvidenceNotFoundError(evidenceId);
    resolvedEvidence.push(metadataFromRecord(evidence));
  }

  const id = newId('blapp');
  const now = new Date().toISOString();
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO planter_blacklist_appeals
           (id, flag_id, stellar_address, reason_code, statement, evidence, status,
            created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', $7, $7)`,
        [
          id,
          flag.id,
          input.address,
          flag.reasonCode,
          input.statement,
          JSON.stringify(resolvedEvidence),
          now,
        ]
      );
      if (evidenceIds.length) {
        await pool.query(
          `UPDATE planter_blacklist_evidence
              SET appeal_id = $1
            WHERE id = ANY($2::text[])`,
          [id, evidenceIds]
        );
      }
      return {
        id,
        flagId: flag.id,
        stellarAddress: input.address,
        reasonCode: flag.reasonCode,
        statement: input.statement,
        evidence: resolvedEvidence,
        status: 'pending',
        reviewerAddress: null,
        reviewNotes: null,
        decisionTxHash: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      };
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === '23505'
      ) {
        throw new DuplicateAppealError(flag.id);
      }
      // fall through to memory when table is unavailable
    }
  }

  const appeal: BlacklistAppeal = {
    id,
    flagId: flag.id,
    stellarAddress: input.address,
    reasonCode: flag.reasonCode,
    statement: input.statement,
    evidence: resolvedEvidence,
    status: 'pending',
    reviewerAddress: null,
    reviewNotes: null,
    decisionTxHash: null,
    decidedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  memoryAppeals.unshift(appeal);
  for (const evidenceId of evidenceIds) {
    const record = memoryEvidence.get(evidenceId);
    if (record) record.appealId = id;
  }
  return cloneAppeal(appeal);
}

export async function listBlacklistAppeals(filters?: {
  status?: AppealStatus | 'all';
  address?: string;
  search?: string;
  limit?: number;
}): Promise<BlacklistAppeal[]> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const clauses: string[] = [];
      const params: unknown[] = [];
      if (filters?.status && filters.status !== 'all') {
        params.push(filters.status);
        clauses.push(`status = $${params.length}`);
      }
      if (filters?.address) {
        params.push(filters.address);
        clauses.push(`stellar_address = $${params.length}`);
      }
      if (filters?.search) {
        params.push(`%${filters.search.toLowerCase()}%`);
        clauses.push(
          `(lower(stellar_address) LIKE $${params.length} OR lower(statement) LIKE $${params.length})`
        );
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const limitParam = filters?.limit
        ? `LIMIT ${Math.max(1, Math.min(200, filters.limit))}`
        : '';
      const result = await pool.query<AppealRow>(
        `SELECT * FROM planter_blacklist_appeals ${where} ORDER BY created_at DESC ${limitParam}`,
        params
      );
      return result.rows.map(rowToAppeal);
    } catch {
      // fall through to memory
    }
  }

  let list = [...memoryAppeals];
  if (filters?.status && filters.status !== 'all') {
    list = list.filter((a) => a.status === filters.status);
  }
  if (filters?.address) list = list.filter((a) => a.stellarAddress === filters.address);
  if (filters?.search) {
    const q = filters.search.toLowerCase();
    list = list.filter(
      (a) =>
        a.stellarAddress.toLowerCase().includes(q) ||
        a.statement.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q)
    );
  }
  list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (filters?.limit) list = list.slice(0, filters.limit);
  return list.map(cloneAppeal);
}

export async function getBlacklistAppealById(id: string): Promise<BlacklistAppeal | null> {
  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<AppealRow>(
        `SELECT * FROM planter_blacklist_appeals WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (result.rows[0]) return rowToAppeal(result.rows[0]);
      return null;
    } catch {
      // fall through to memory
    }
  }
  const appeal = memoryAppeals.find((a) => a.id === id);
  return appeal ? cloneAppeal(appeal) : null;
}

export async function decideBlacklistAppeal(
  input: DecideAppealStoreInput
): Promise<{ appeal: BlacklistAppeal; flag: BlacklistFlag | null }> {
  const appeal = await getBlacklistAppealById(input.appealId);
  if (!appeal) throw new AppealNotFoundError(input.appealId);
  if (appeal.status !== 'pending' && appeal.status !== 'under_review') {
    throw new AppealAlreadyDecidedError(input.appealId, appeal.status);
  }

  const now = new Date().toISOString();
  const nextStatus: AppealStatus = input.decision === 'reinstate' ? 'reinstated' : 'upheld';

  const pool = await getDbPoolOrNull();
  if (pool) {
    try {
      const result = await pool.query<AppealRow>(
        `UPDATE planter_blacklist_appeals
            SET status = $2,
                reviewer_address = $3,
                review_notes = $4,
                decision_tx_hash = $5,
                decided_at = $6,
                updated_at = $6
          WHERE id = $1
          RETURNING *`,
        [
          input.appealId,
          nextStatus,
          input.reviewerAddress,
          input.notes ?? null,
          input.txHash,
          now,
        ]
      );
      const updatedAppeal = rowToAppeal(result.rows[0]);
      const flag =
        input.decision === 'reinstate'
          ? await markFlagReinstated(updatedAppeal.flagId, now)
          : await getBlacklistFlagById(updatedAppeal.flagId);
      return { appeal: updatedAppeal, flag };
    } catch {
      // fall through to memory
    }
  }

  const memoryAppeal = memoryAppeals.find((a) => a.id === input.appealId);
  if (!memoryAppeal) throw new AppealNotFoundError(input.appealId);
  memoryAppeal.status = nextStatus;
  memoryAppeal.reviewerAddress = input.reviewerAddress;
  memoryAppeal.reviewNotes = input.notes ?? null;
  memoryAppeal.decisionTxHash = input.txHash;
  memoryAppeal.decidedAt = now;
  memoryAppeal.updatedAt = now;

  const flag =
    input.decision === 'reinstate'
      ? await markFlagReinstated(memoryAppeal.flagId, now)
      : await getBlacklistFlagById(memoryAppeal.flagId);

  return { appeal: cloneAppeal(memoryAppeal), flag };
}
