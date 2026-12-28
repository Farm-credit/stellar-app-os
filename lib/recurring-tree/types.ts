export type Cadence = 'month' | 'year';
export type PlanAction = 'pause' | 'resume' | 'cancel';

export interface RecurringPlan {
  id: string;
  cadence: Cadence;
  status: string;
  paused: boolean;
}

export interface FundedTree {
  id: string;
  cadence: Cadence;
  paid_at: string;
  tree_ref: string | null;
}

export interface RecurringForest {
  plans: RecurringPlan[];
  trees: FundedTree[];
}

export function isCadence(value: unknown): value is Cadence {
  return value === 'month' || value === 'year';
}
