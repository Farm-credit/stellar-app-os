export interface FuturesOrderInput {
  projectId: string;
  quantity: number;
  spotPricePerTon: number;
  deliveryYear: number;
  currentYear?: number;
  annualCarryRate?: number;
}

export interface FuturesQuote {
  projectId: string;
  quantity: number;
  spotPricePerTon: number;
  deliveryYear: number;
  yearsToDelivery: number;
  lockedPricePerTon: number;
  notionalValue: number;
  annualCarryRate: number;
}

export interface CarbonFuturesContract extends FuturesQuote {
  id: string;
  status: 'open';
  createdAt: string;
}

export const DEFAULT_ANNUAL_CARRY_RATE = 0.05;
export const MAX_FUTURES_QUANTITY = 1_000_000;

export function getDeliveryYears(currentYear = new Date().getUTCFullYear()): number[] {
  return [currentYear + 1, currentYear + 2, currentYear + 3];
}

export function validateFuturesOrder(input: FuturesOrderInput): string | null {
  const currentYear = input.currentYear ?? new Date().getUTCFullYear();
  if (!input.projectId.trim()) return 'Select a carbon project.';
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    return 'Quantity must be greater than zero.';
  }
  if (input.quantity > MAX_FUTURES_QUANTITY) {
    return `Quantity cannot exceed ${MAX_FUTURES_QUANTITY.toLocaleString()} tonnes.`;
  }
  if (!Number.isFinite(input.spotPricePerTon) || input.spotPricePerTon <= 0) {
    return 'The project spot price must be greater than zero.';
  }
  if (!Number.isInteger(input.deliveryYear) || input.deliveryYear <= currentYear) {
    return 'Delivery must be a future calendar year.';
  }
  return null;
}

export function quoteFuturesOrder(input: FuturesOrderInput): FuturesQuote {
  const error = validateFuturesOrder(input);
  if (error) throw new Error(error);

  const currentYear = input.currentYear ?? new Date().getUTCFullYear();
  const annualCarryRate = input.annualCarryRate ?? DEFAULT_ANNUAL_CARRY_RATE;
  const yearsToDelivery = input.deliveryYear - currentYear;
  const lockedPricePerTon = Number(
    (input.spotPricePerTon * (1 + annualCarryRate * yearsToDelivery)).toFixed(2)
  );

  return {
    projectId: input.projectId,
    quantity: input.quantity,
    spotPricePerTon: input.spotPricePerTon,
    deliveryYear: input.deliveryYear,
    yearsToDelivery,
    lockedPricePerTon,
    notionalValue: Number((lockedPricePerTon * input.quantity).toFixed(2)),
    annualCarryRate,
  };
}

export function createFuturesContract(
  input: FuturesOrderInput,
  options: { id: string; createdAt?: string }
): CarbonFuturesContract {
  return {
    ...quoteFuturesOrder(input),
    id: options.id,
    status: 'open',
    createdAt: options.createdAt ?? new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// On-chain forward position helpers (contracts/carbon-futures)
// ---------------------------------------------------------------------------

export type PositionSide = 'long' | 'short';

export type PositionStatus = 'open' | 'settled' | 'liquidated';

export interface ForwardPositionInput {
  projectId: string;
  side: PositionSide;
  quantity: number;
  entryPricePerTon: number;
  collateral: number;
  deliveryYear: number;
  currentYear?: number;
  annualCarryRate?: number;
}

export interface ForwardPosition {
  id: string;
  projectId: string;
  side: PositionSide;
  quantity: number;
  entryPricePerTon: number;
  collateral: number;
  deliveryYear: number;
  status: PositionStatus;
  openedAt: string;
  settledAt?: string;
  settlementPricePerTon?: number;
}

export interface CollateralHealth {
  /** Equity divided by entry notional (`health_ratio_bps / 10_000`). */
  ratio: number;
  /** Equity-to-notional ratio in basis points, floored like the contract. */
  healthRatioBps: number;
  /** Collateral value in quote currency. */
  collateralValue: number;
  /** Equity required to avoid liquidation (120% of notional). */
  maintenanceRequirement: number;
  /** Unrealised PnL in quote currency (positive == profit). */
  unrealisedPnl: number;
  /** True when the position is below the 120% liquidation threshold. */
  liquidatable: boolean;
  /** True when the position is approaching (but not yet at) the 120% threshold. */
  warning: boolean;
}

export interface SettlementEligibility {
  eligible: boolean;
  reason: string | null;
}

/** Contract `MIN_HEALTH_RATIO_BPS`: below 120% cover a position is liquidatable. */
export const MIN_HEALTH_RATIO_BPS = 12_000;
/** Contract `WARNING_HEALTH_RATIO_BPS`: below 150% cover a position is at risk. */
export const WARNING_HEALTH_RATIO_BPS = 15_000;
/** Health ratio at or below which a position is flagged as at risk. */
export const LIQUIDATION_WARNING_RATIO = WARNING_HEALTH_RATIO_BPS / 10_000;
/** Health ratio below which a position can be liquidated. */
export const LIQUIDATION_THRESHOLD_RATIO = MIN_HEALTH_RATIO_BPS / 10_000;
/** Contract `MAX_LEVERAGE_BPS`: opening collateral must cover 100% of notional. */
export const MIN_OPEN_COLLATERAL_RATIO = 1;

export function validateForwardPosition(input: ForwardPositionInput): string | null {
  const currentYear = input.currentYear ?? new Date().getUTCFullYear();
  if (!input.projectId.trim()) return 'Select a carbon project.';
  if (input.side !== 'long' && input.side !== 'short') {
    return 'Position side must be long or short.';
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    return 'Quantity must be greater than zero.';
  }
  if (input.quantity > MAX_FUTURES_QUANTITY) {
    return `Quantity cannot exceed ${MAX_FUTURES_QUANTITY.toLocaleString()} tonnes.`;
  }
  if (!Number.isFinite(input.entryPricePerTon) || input.entryPricePerTon <= 0) {
    return 'The entry price must be greater than zero.';
  }
  if (!Number.isFinite(input.collateral) || input.collateral <= 0) {
    return 'Collateral must be greater than zero.';
  }
  if (input.collateral < input.entryPricePerTon * input.quantity) {
    return 'Collateral must cover at least the full notional value.';
  }
  if (!Number.isInteger(input.deliveryYear) || input.deliveryYear <= currentYear) {
    return 'Delivery must be a future calendar year.';
  }
  return null;
}

export function computeCollateralHealth(
  position: Pick<ForwardPosition, 'side' | 'quantity' | 'entryPricePerTon' | 'collateral'>,
  markPricePerTon: number
): CollateralHealth {
  const notional = position.quantity * position.entryPricePerTon;
  const maintenanceRequirement = Number((notional * LIQUIDATION_THRESHOLD_RATIO).toFixed(2));
  const direction = position.side === 'long' ? 1 : -1;
  const unrealisedPnl = Number(
    (direction * (markPricePerTon - position.entryPricePerTon) * position.quantity).toFixed(2)
  );
  const collateralValue = Number((position.collateral + unrealisedPnl).toFixed(2));
  const healthRatioBps =
    notional > 0 && collateralValue > 0 ? Math.floor((collateralValue * 10_000) / notional) : 0;
  const ratio = healthRatioBps / 10_000;
  const liquidatable = healthRatioBps < MIN_HEALTH_RATIO_BPS;

  return {
    ratio,
    healthRatioBps,
    collateralValue,
    maintenanceRequirement,
    unrealisedPnl,
    liquidatable,
    warning: !liquidatable && healthRatioBps < WARNING_HEALTH_RATIO_BPS,
  };
}

export function checkSettlementEligibility(
  position: Pick<ForwardPosition, 'status' | 'deliveryYear'>,
  now: Date = new Date()
): SettlementEligibility {
  if (position.status !== 'open') {
    return { eligible: false, reason: 'Position is not open.' };
  }
  const currentYear = now.getUTCFullYear();
  if (position.deliveryYear > currentYear) {
    return { eligible: false, reason: 'Contract has not reached delivery expiry.' };
  }
  return { eligible: true, reason: null };
}

export interface CarbonFuturesContractClient {
  openPosition(input: ForwardPositionInput): Promise<ForwardPosition>;
  fetchPositions(account: string): Promise<ForwardPosition[]>;
  settlePosition(positionId: string): Promise<ForwardPosition>;
}

export interface OpenPositionOptions {
  id: string;
  openedAt?: string;
}

/**
 * Builds the contract invocation payload for opening a forward position.
 * Kept pure so it can be unit tested without a Soroban RPC connection.
 */
export function buildOpenPositionPayload(
  input: ForwardPositionInput,
  options: OpenPositionOptions
): ForwardPosition {
  const error = validateForwardPosition(input);
  if (error) throw new Error(error);

  return {
    id: options.id,
    projectId: input.projectId,
    side: input.side,
    quantity: input.quantity,
    entryPricePerTon: input.entryPricePerTon,
    collateral: input.collateral,
    deliveryYear: input.deliveryYear,
    status: 'open',
    openedAt: options.openedAt ?? new Date().toISOString(),
  };
}

/**
 * Builds the contract invocation payload for settling an expired position.
 * Throws when the position is not eligible for settlement.
 */
export function buildSettlePositionPayload(
  position: ForwardPosition,
  settlementPricePerTon: number,
  now: Date = new Date()
): ForwardPosition {
  const eligibility = checkSettlementEligibility(position, now);
  if (!eligibility.eligible) {
    throw new Error(eligibility.reason ?? 'Position is not eligible for settlement.');
  }
  if (!Number.isFinite(settlementPricePerTon) || settlementPricePerTon <= 0) {
    throw new Error('Settlement price must be greater than zero.');
  }

  return {
    ...position,
    status: 'settled',
    settledAt: now.toISOString(),
    settlementPricePerTon,
  };
}

export function openForwardPosition(
  client: CarbonFuturesContractClient,
  input: ForwardPositionInput,
  options: OpenPositionOptions
): Promise<ForwardPosition> {
  const payload = buildOpenPositionPayload(input, options);
  return client.openPosition({ ...input, ...payload });
}

export function fetchForwardPositions(
  client: CarbonFuturesContractClient,
  account: string
): Promise<ForwardPosition[]> {
  if (!account.trim()) {
    return Promise.reject(new Error('Account address is required.'));
  }
  return client.fetchPositions(account);
}

export function settleForwardPosition(
  client: CarbonFuturesContractClient,
  position: ForwardPosition,
  settlementPricePerTon: number,
  now: Date = new Date()
): Promise<ForwardPosition> {
  buildSettlePositionPayload(position, settlementPricePerTon, now);
  return client.settlePosition(position.id);
}
