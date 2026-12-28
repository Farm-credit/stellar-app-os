import {
  computeCollateralHealth as computeForwardHealth,
  LIQUIDATION_THRESHOLD_RATIO,
  LIQUIDATION_WARNING_RATIO,
  MAX_FUTURES_QUANTITY,
  MIN_OPEN_COLLATERAL_RATIO,
  quoteFuturesOrder,
  type PositionSide,
} from './futures';

export type { PositionSide };

/** Health ratio bands shared with `contracts/carbon-futures`. */
export const LIQUIDATION_THRESHOLD = LIQUIDATION_THRESHOLD_RATIO;
export const LIQUIDATION_WARNING_THRESHOLD = LIQUIDATION_WARNING_RATIO;

/** Contract `MAX_LEVERAGE_BPS` expressed as a collateral/notional ratio. */
export const MIN_OPEN_COLLATERAL = MIN_OPEN_COLLATERAL_RATIO;

export interface OpenPositionInput {
  projectId: string;
  side: PositionSide;
  quantity: number;
  deliveryYear: number;
  /** Spot price per tonne; the contract adds carry to derive the entry price. */
  spotPricePerTon: number;
  collateral: number;
  currentYear?: number;
}

export interface OpenPositionArgs {
  projectId: string;
  side: PositionSide;
  quantity: number;
  deliveryYear: number;
  currentYear: number;
  spotPricePerTon: number;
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
  /** Equity divided by entry notional; matches the contract health ratio. */
  ratio: number;
  /** Contract health ratio in basis points (floored). */
  healthRatioBps: number;
  liquidatable: boolean;
  warning: boolean;
}

function assertValidPositionInput(input: OpenPositionInput): OpenPositionArgs {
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
  if (!Number.isFinite(input.spotPricePerTon) || input.spotPricePerTon <= 0) {
    throw new Error('The spot price must be greater than zero.');
  }
  if (!Number.isFinite(input.collateral) || input.collateral <= 0) {
    throw new Error('Collateral must be greater than zero.');
  }
  if (!Number.isInteger(input.deliveryYear) || input.deliveryYear <= 0) {
    throw new Error('Delivery year must be a positive calendar year.');
  }
  const currentYear = input.currentYear ?? new Date().getUTCFullYear();
  if (!Number.isInteger(currentYear) || currentYear <= 0) {
    throw new Error('Current year must be a positive calendar year.');
  }
  if (input.deliveryYear <= currentYear) {
    throw new Error('Delivery must be a future calendar year.');
  }

  const quote = quoteFuturesOrder({
    projectId: input.projectId.trim(),
    quantity: input.quantity,
    spotPricePerTon: input.spotPricePerTon,
    deliveryYear: input.deliveryYear,
    currentYear,
  });
  const minimumCollateral = quote.notionalValue * MIN_OPEN_COLLATERAL;
  if (input.collateral < minimumCollateral) {
    throw new Error(
      `Collateral must cover at least the full notional value of $${minimumCollateral.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
    );
  }

  return {
    projectId: input.projectId.trim(),
    side: input.side,
    quantity: input.quantity,
    deliveryYear: input.deliveryYear,
    currentYear,
    spotPricePerTon: input.spotPricePerTon,
    collateral: input.collateral,
  };
}

/**
 * Builds the arguments passed to `open_position` on the futures contract.
 * The contract derives the locked entry price from the spot price and carry,
 * so callers must not pass an already-quoted locked price here.
 */
export function buildOpenPositionArgs(input: OpenPositionInput): OpenPositionArgs {
  return assertValidPositionInput(input);
}

/** Builds the arguments passed to `settle_position` on the futures contract. */
export function buildSettlePositionArgs(
  position: FuturesPosition,
  currentYear: number = new Date().getUTCFullYear()
): SettlePositionArgs {
  if (!position.id.trim()) {
    throw new Error('Position id is required.');
  }
  if (position.settled) {
    throw new Error('Position is already settled.');
  }
  if (!isPositionExpired(position, currentYear)) {
    throw new Error('Position has not reached delivery expiry.');
  }
  return {
    positionId: position.id,
    projectId: position.projectId,
    side: position.side,
    quantity: position.quantity,
    deliveryYear: position.deliveryYear,
  };
}

/** Mirrors the contract: liquidate below 120% cover, warn below 150%. */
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
  return {
    notionalValue: position.entryPricePerTon * position.quantity,
    unrealizedPnl: forward.unrealisedPnl,
    equity: forward.collateralValue,
    ratio: forward.ratio,
    healthRatioBps: forward.healthRatioBps,
    liquidatable: forward.liquidatable,
    warning: forward.warning,
  };
}

/** A position becomes settleable once its delivery year has started or passed. */
export function isPositionExpired(
  position: Pick<FuturesPosition, 'deliveryYear'>,
  currentYear: number = new Date().getUTCFullYear()
): boolean {
  return position.deliveryYear <= currentYear;
}
