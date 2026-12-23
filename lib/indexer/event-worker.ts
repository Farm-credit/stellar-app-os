/**
 * Minimal Soroban event indexer worker used to keep the project buildable.
 * The runtime behavior is intentionally lightweight and can be expanded later.
 */

import { rpc as SorobanRpc, xdr } from '@stellar/stellar-sdk';
import { getPool } from '@/lib/db/client';
import {
  upsertContractEvent,
  loadEventCursor,
  saveEventCursor,
  type ContractEventType,
} from '@/lib/indexer/event-upsert';
import type { NetworkType } from '@/lib/types/wallet';
import type { ActivityEvent, ActivityEventType } from '@/lib/types/ticker';

const NETWORK = (process.env.STELLAR_NETWORK ?? 'testnet') as NetworkType;
const SOROBAN_RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';
const POLL_INTERVAL_MS = 5_000;
const MAX_EVENTS_PER_POLL = 100;
const CONTRACT_IDS = [
  ...(process.env.SOROBAN_CONTRACT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean),
  ...(process.env.VERIFIER_STAKING_CONTRACT_ID ? [process.env.VERIFIER_STAKING_CONTRACT_ID] : []),
].filter((id, index, ids) => ids.indexOf(id) === index);

const server = new SorobanRpc.Server(SOROBAN_RPC_URL, {
  allowHttp: SOROBAN_RPC_URL.startsWith('http://'),
});
const pool = getPool();

function scValToBase64(value: unknown): string {
  if (value instanceof xdr.ScVal) return value.toXDR('base64');
  if (typeof value === 'string') return value;
  throw new TypeError('Soroban event contained an unsupported XDR value.');
}

/** Decode a topic ScVal into a plain string when possible (symbol/string/address). */
function scValToString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  try {
    if (value instanceof xdr.ScVal) {
      switch (value.switch().name) {
        case 'scvSymbol':
          return value.sym().toString();
        case 'scvString':
          return value.str().toString();
        case 'scvAddress':
          return value.address().toString();
        default:
          return value.toXDR('base64');
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Decode a value ScVal into a string/number/address when possible. */
function scValToPrimitive(value: unknown): string | number | null {
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  try {
    if (value instanceof xdr.ScVal) {
      switch (value.switch().name) {
        case 'scvSymbol':
          return value.sym().toString();
        case 'scvString':
          return value.str().toString();
        case 'scvAddress':
          return value.address().toString();
        case 'scvU32':
          return value.u32();
        case 'scvI32':
          return value.i32();
        case 'scvU64':
          return value.u64().toString();
        case 'scvI64':
          return value.i64().toString();
        case 'scvU128':
          return value.u128().toString();
        case 'scvI128':
          return value.i128().toString();
        default:
          return value.toXDR('base64');
      }
    }
  } catch {
    return null;
  }
  return null;
}

const ACTIVITY_TOPIC_MAP: Record<string, ActivityEventType> = {
  purchase: 'Purchase',
  purchased: 'Purchase',
  buy: 'Purchase',
  listing: 'Listing',
  listed: 'Listing',
  list: 'Listing',
  retirement: 'Retirement',
  retired: 'Retirement',
  retire: 'Retirement',
};

const ACTIVITY_TO_CONTRACT_EVENT: Record<ActivityEventType, ContractEventType> = {
  Purchase: 'purchase',
  Listing: 'listing',
  Retirement: 'retirement',
};

/**
 * Classify a Soroban contract event into an activity event type based on its
 * topics. Returns null when the event is not a marketplace/retirement event.
 */
export function classifyActivityEvent(topics: unknown[]): ActivityEventType | null {
  for (const topic of topics) {
    const raw = scValToString(topic);
    if (!raw) continue;
    const key = raw.toLowerCase();
    const mapped = ACTIVITY_TOPIC_MAP[key];
    if (mapped) return mapped;
  }
  return null;
}

export interface ParsedActivityEvent {
  activityType: ActivityEventType;
  contractEventType: ContractEventType;
  projectId: string | null;
  txHash: string | null;
  ledger: number;
  timestamp: string;
  amount: string | null;
  actor: string | null;
}

/**
 * Parse a raw Soroban event into a typed activity payload. Returns null when
 * the event cannot be classified as a marketplace/retirement activity.
 */
export function parseActivityEvent(event: {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  contractId?: unknown;
  topic?: unknown[];
  value?: unknown;
}): ParsedActivityEvent | null {
  const topics = event.topic ?? [];
  const activityType = classifyActivityEvent(topics);
  if (!activityType) return null;

  // Convention: topics = [eventName, projectId, actor, ...]; value = amount.
  const projectId = topics[1] != null ? scValToString(topics[1]) : null;
  const actor = topics[2] != null ? scValToString(topics[2]) : null;
  const amountRaw = scValToPrimitive(event.value);
  const amount = amountRaw != null ? String(amountRaw) : null;

  // txHash is derived from the event id when the RPC does not expose it directly.
  const txHash = event.id.includes('-') ? event.id.split('-')[0] : event.id;

  return {
    activityType,
    contractEventType: ACTIVITY_TO_CONTRACT_EVENT[activityType],
    projectId,
    txHash,
    ledger: event.ledger,
    timestamp: event.ledgerClosedAt,
    amount,
    actor,
  };
}

export interface PollResult {
  activities: ActivityEvent[];
  nextLedger: number;
}

export async function pollContractEvents(): Promise<PollResult> {
  const startLedger = await loadEventCursor(pool, NETWORK);

  const filter: SorobanRpc.Api.EventFilter = {
    type: 'contract',
    ...(CONTRACT_IDS.length > 0 ? { contractIds: CONTRACT_IDS } : {}),
  };

  const request: SorobanRpc.Server.GetEventsRequest = {
    filters: [filter],
    limit: MAX_EVENTS_PER_POLL,
    ...(startLedger > 0 ? { startLedger } : {}),
  };
  const response = await server.getEvents(request);

  const nextLedger = response.latestLedger ?? startLedger;
  const activities: ActivityEvent[] = [];

  for (const event of response.events) {
    const parsed = parseActivityEvent({
      id: event.id,
      ledger: event.ledger,
      ledgerClosedAt: event.ledgerClosedAt,
      contractId: event.contractId,
      topic: event.topic,
      value: event.value,
    });

    await upsertContractEvent(pool, {
      id: event.id,
      ledger: event.ledger,
      ledgerClosedAt: event.ledgerClosedAt,
      contractId:
        typeof event.contractId === 'string'
          ? event.contractId
          : (event.contractId?.toString() ?? ''),
      eventType: (parsed?.contractEventType ?? 'other') as ContractEventType,
      topicsXdr: event.topic?.map(scValToBase64) ?? [],
      valueXdr: event.value ? scValToBase64(event.value) : null,
      pagingToken: event.pagingToken ?? null,
    });

    if (parsed) {
      activities.push({
        id: event.id,
        type: parsed.activityType,
        projectId: parsed.projectId,
        txHash: parsed.txHash,
        ledger: parsed.ledger,
        timestamp: parsed.timestamp,
        amount: parsed.amount,
        actor: parsed.actor,
      });
    }
  }

  if (nextLedger > startLedger) {
    await saveEventCursor(pool, NETWORK, nextLedger);
  }

  return { activities, nextLedger };
}

export type ActivityListener = (events: ActivityEvent[]) => void;

/**
 * Subscribe to live activity events. Polls the indexer on an interval and
 * invokes the listener with any newly indexed marketplace/retirement events.
 * Returns an unsubscribe function.
 */
export function subscribeToActivity(
  listener: ActivityListener,
  intervalMs: number = POLL_INTERVAL_MS,
): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = async () => {
    if (!active) return;
    try {
      const { activities } = await pollContractEvents();
      if (active && activities.length > 0) {
        listener(activities);
      }
    } catch (error) {
      console.error('[event-indexer] activity poll error:', error);
    }
    if (active) {
      timer = setTimeout(tick, intervalMs);
    }
  };

  void tick();

  return () => {
    active = false;
    if (timer) clearTimeout(timer);
  };
}

export async function main() {
  while (true) {
    try {
      await pollContractEvents();
    } catch (error) {
      console.error('[event-indexer] poll error:', error);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((error) => {
    console.error('[event-indexer] fatal error:', error);
    process.exit(1);
  });
}
