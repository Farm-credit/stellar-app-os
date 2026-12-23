import {
  computeCollateralHealth as computeForwardHealth,
  MAX_FUTURES_QUANTITY,
  type PositionSide,
} from './futures';

export type { PositionSide };

/** Health ratio bands shared with `lib/carbon/futures`. */
export const LIQUIDATION_THRESHOLD = 1;
export const LIQUIDATION_WARNING_THRESHOLD = 1.25;

export interface OpenPositionInput {
  projectId: string;
  side: PositionSide;
  quantity: number;
  deliveryYear: number;
  lockedPricePerTon: number;
  collateral: number;
}

export interface OpenPositionArgs {
  projectId: string;
  side: PositionSide;
  quantity: number;
  deliveryYear: number;
  lockedPricePerTon: number;
  collateral: number;
}

export interface SettlePositionArgs {
  positionId: string;
  projectId: string;
  side: PositionSide;
  quantity: number;
  deliveryYear: number;
}

export interface FuturesPosition {
  id: string;
  projectId: string;
  side: PositionSide;
  quantity: number;
  deliveryYear: number;
  entryPricePerTon: number;
  collateral: number;
  markPricePerTon: number;
  settled: boolean;
  settlementArgs?: SettlePositionArgs;
}

export interface CollateralHealth {
  notionalValue: number;
  unrealizedPnl: number;
  equity: number;
  /** Equity divided by the maintenance requirement. 1.0 is the liquidation threshold. */
  ratio: number;
  liquidatable: boolean;
  warning: boolean;
}

function assertValidPositionInput(input: OpenPositionInput): void {
  if (!input.projectId.trim()) {
    throw new Error('Select a carbon project.');
  }
  if (input.side !== 'long' && input.side !== 'short') {
    throw new Error('Position side must be long or short.');
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (input.quantity > MAX_FUTURES_QUANTITY) {
    throw new Error(`Quantity cannot exceed ${MAX_FUTURES_QUANTITY.toLocaleString()} tonnes.`);
  }
  if (!Number.isFinite(input.lockedPricePerTon) || input.lockedPricePerTon <= 0) {
    throw new Error('The locked price must be greater than zero.');
  }
  if (!Number.isFinite(input.collateral) || input.collateral <= 0) {
    throw new Error('Collateral must be greater than zero.');
  }
  if (!Number.isInteger(input.deliveryYear) || input.deliveryYear <= 0) {
    throw new Error('Delivery year must be a positive calendar year.');
  }
}

/** Builds the arguments passed to `open_position` on the futures contract. */
export function buildOpenPositionArgs(input: OpenPositionInput): OpenPositionArgs {
  assertValidPositionInput(input);
  return {
    projectId: input.projectId.trim(),
    side: input.side,
    quantity: input.quantity,
    deliveryYear: input.deliveryYear,
    lockedPricePerTon: input.lockedPricePerTon,
    collateral: input.collateral,
  };
}

/** Builds the arguments passed to `settle_position` on the futures contract. */
export function buildSettlePositionArgs(position: FuturesPosition): SettlePositionArgs {
  if (!position.id.trim()) {
    throw new Error('Position id is required.');
  }
  if (position.settled) {
    throw new Error('Position is already settled.');
  }
  return {
    positionId: position.id,
    projectId: position.projectId,
    side: position.side,
    quantity: position.quantity,
    deliveryYear: position.deliveryYear,
  };
}

/** Mirrors the contract's health bands: warn at 125% cover, liquidate at 100%. */
export function computeCollateralHealth(position: FuturesPosition): CollateralHealth {
  const forward = computeForwardHealth(
    {
      side: position.side,
      quantity: position.quantity,
      entryPricePerTon: position.entryPricePerTon,
      collateral: position.collateral,
    },
    position.markPricePerTon
  );
  const ratio = forward.collateralValue <= 0 ? 0 : forward.ratio;
  return {
    notionalValue: position.entryPricePerTon * position.quantity,
    unrealizedPnl: forward.unrealisedPnl,
    equity: forward.collateralValue,
    ratio,
    liquidatable: ratio <= LIQUIDATION_THRESHOLD,
    warning: ratio > LIQUIDATION_THRESHOLD && ratio <= LIQUIDATION_WARNING_THRESHOLD,
  };
}

/** A position becomes settleable once its delivery year has started or passed. */
export function isPositionExpired(
  position: Pick<FuturesPosition, 'deliveryYear'>,
  currentYear: number = new Date().getUTCFullYear()
): boolean {
  return position.deliveryYear <= currentYear;
}
