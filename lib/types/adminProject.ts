export type AdminProjectType =
  | 'Reforestation'
  | 'Renewable Energy'
  | 'Mangrove Restoration'
  | 'Sustainable Agriculture'
  | 'Blue Carbon'
  | 'Direct Air Capture'
  | 'Other';

export type AdminProjectLifecycleStatus =
  'Draft' | 'Under Review' | 'Approved' | 'Paused' | 'Archived';

export type AdminRiskRating = 'Low' | 'Medium' | 'High';

export type AdminMrvDocumentStatus = 'Current' | 'Superseded' | 'Pending Review';

export interface AdminMrvDocument {
  id: string;
  fileName: string;
  fileType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  version: string;
  status: AdminMrvDocumentStatus;
}

export interface AdminCreditIssuanceRecord {
  id: string;
  issuanceDate: string;
  batchId: string;
  quantityTons: number;
  recipient: string;
  issuedBy: string;
  notes: string;
}

export interface AdminActivityLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  details: string;
}

/**
 * Forest cover and counterfactual loss baseline for a buffer zone, used to
 * estimate deforestation prevention impact (issue #1700). See
 * `lib/deforestation/preventionImpact.ts` for the methodology.
 */
export interface BufferForestBaseline {
  /** Share of the buffer under tree cover at designation, 0–100 (Hansen et al. 2013). */
  forestCoverPercent: number;
  /** Compound annual forest loss rate in matched unprotected land nearby, % per year. */
  baselineAnnualLossPercent: number;
  /** Share of baseline loss prevented by protection, 0–100 (Andam et al. 2008). */
  protectionEffectivenessPercent: number;
  /** ISO-8601 date protection of the buffer began. */
  protectedSince: string;
  /** Where the baseline figures come from, e.g. dataset and assessment year. */
  dataSource: string;
}

/**
 * A designated forest protection buffer zone around a reforestation project.
 * Implements issue #1714.
 */
export interface ProjectBufferZone {
  /** GeoJSON polygon coordinates [lng, lat] defining the buffer boundary. */
  polygonCoordinates: Array<[number, number]>;
  /** Area of the protection zone in hectares. */
  areaHectares: number;
  /** Whether deforestation has been detected inside the buffer zone. */
  deforestationAlert: boolean;
  /** ISO-8601 timestamp of the last satellite check for deforestation. */
  lastCheckedAt?: string;
  /** Human-readable description of the protection designation. */
  designationLabel?: string;
  /** Forest cover / loss baseline for deforestation prevention impact (issue #1700). */
  forestBaseline?: BufferForestBaseline;
}

export interface AdminProjectMilestone {
  id: string;
  projectId: string;
  title: string;
  status: 'pending' | 'in_progress' | 'completed' | 'revision_requested';
  targetDate: string | null;
  completedAt: string | null;
  rewardAllocationUsd: number;
  indexerTxHash: string | null;
}

export interface AdminProjectIndexerSummary {
  indexedTreesCount: number;
  verifiedTreesCount: number;
  latestProgressUpdateAt: string | null;
  latestContractEventLedger: number | null;
}

export interface AdminProjectDetail {
  id: string;
  slug: string;
  name: string;
  description: string;
  type: AdminProjectType;
  lifecycleStatus: AdminProjectLifecycleStatus;
  location: string;
  country: string;
  region: string;
  developer: string;
  methodology: string;
  registry: string;
  registryProjectId: string;
  vintageYear: number;
  startDate: string;
  expectedCreditingEndDate: string;
  pricePerTonUsd: number;
  availableSupplyTons: number;
  totalIssuedTons: number;
  bufferPoolPercent: number;
  estimatedAnnualRemovalTons: number;
  riskRating: AdminRiskRating;
  coBenefits: string[];
  tags: string[];
  verificationEnabled: boolean;
  verificationNotes: string;
  lastUpdatedAt: string;
  lastUpdatedBy: string;
  mrvDocuments: AdminMrvDocument[];
  creditIssuanceHistory: AdminCreditIssuanceRecord[];
  activityLog: AdminActivityLogEntry[];
  /**
   * Optional forest protection buffer zone designation (issue #1714).
   * Only present for reforestation / nature-based projects.
   */
  bufferZone?: ProjectBufferZone;
  /**
   * Primary tree species planted at this project site.
   * Used by the forest regeneration simulation (issue #1710).
   */
  primarySpecies?: string;
  /**
   * Climate zone of the project location.
   * Used by the forest regeneration simulation (issue #1710).
   */
  climateZone?: 'Tropical' | 'Subtropical' | 'Temperate' | 'Boreal' | 'Arid';
  /** Live milestone records from PostgreSQL and indexer state. */
  milestones?: AdminProjectMilestone[];
  /** Reward pool allocation in USD persisted via PATCH /api/admin/projects/[id]. */
  rewardPoolAllocationUsd?: number;
  /** Reward pool asset code (e.g. USDC, XLM). */
  rewardPoolAsset?: string;
  /** Revision request notes from admin review. */
  revisionNotes?: string | null;
  /** Live indexer summary merged from trees/progress_updates/contract_events. */
  indexerSummary?: AdminProjectIndexerSummary;
}

export interface AdminProjectFormValues {
  id: string;
  slug: string;
  name: string;
  description: string;
  type: AdminProjectType;
  lifecycleStatus: AdminProjectLifecycleStatus;
  location: string;
  country: string;
  region: string;
  developer: string;
  methodology: string;
  registry: string;
  registryProjectId: string;
  vintageYear: number;
  startDate: string;
  expectedCreditingEndDate: string;
  pricePerTonUsd: number;
  availableSupplyTons: number;
  totalIssuedTons: number;
  bufferPoolPercent: number;
  estimatedAnnualRemovalTons: number;
  riskRating: AdminRiskRating;
  coBenefitsText: string;
  tagsText: string;
  verificationEnabled: boolean;
  verificationNotes: string;
}
