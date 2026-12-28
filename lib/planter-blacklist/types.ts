export const BLACKLIST_REASON_CODES = [
  'FRAUD_OR_FALSE_CERTIFICATE',
  'REPEATED_SLASHING',
  'UPHELD_DISPUTE',
  'IDENTITY_MISUSE',
  'SANCTIONS_OR_AML',
  'OTHER_GOVERNANCE',
] as const;

export type BlacklistReasonCode = (typeof BLACKLIST_REASON_CODES)[number];

export interface ReasonCodeMetadata {
  code: BlacklistReasonCode;
  label: string;
  description: string;
  appealGuidance: string;
}

export const REASON_CODE_METADATA: Record<BlacklistReasonCode, ReasonCodeMetadata> = {
  FRAUD_OR_FALSE_CERTIFICATE: {
    code: 'FRAUD_OR_FALSE_CERTIFICATE',
    label: 'Fraud or false planting certificate',
    description:
      'Governance found that planting certificates or impact claims were falsified.',
    appealGuidance:
      'Provide independent verification records, GPS-stamped photos, or a signed statement from the verifier who inspected the site.',
  },
  REPEATED_SLASHING: {
    code: 'REPEATED_SLASHING',
    label: 'Repeated slashing events',
    description: 'The planter was slashed repeatedly for missed or invalid milestones.',
    appealGuidance:
      'Attach milestone completion evidence and explain any verified force-majeure circumstances (weather, access restrictions).',
  },
  UPHELD_DISPUTE: {
    code: 'UPHELD_DISPUTE',
    label: 'Dispute upheld against planter',
    description:
      'An off-chain dispute or carbon-credit arbitration was resolved against the planter.',
    appealGuidance:
      'Submit the dispute reference, settlement correspondence, and any new evidence not considered during arbitration.',
  },
  IDENTITY_MISUSE: {
    code: 'IDENTITY_MISUSE',
    label: 'Identity or wallet misuse',
    description:
      'The wallet address was linked to impersonation, duplicate identities, or unauthorized account use.',
    appealGuidance:
      'Provide proof of wallet ownership and identity verification documents showing the mismatch was an error.',
  },
  SANCTIONS_OR_AML: {
    code: 'SANCTIONS_OR_AML',
    label: 'Sanctions or AML compliance flag',
    description:
      'The address was flagged during sanctions screening or anti-money-laundering review.',
    appealGuidance:
      'Upload compliance/KYC documentation and any official clearance or false-positive confirmation.',
  },
  OTHER_GOVERNANCE: {
    code: 'OTHER_GOVERNANCE',
    label: 'Other governance action',
    description: 'The flag was applied by governance or synced from the on-chain blacklist.',
    appealGuidance:
      'Explain why you believe the flag is mistaken and attach any supporting documentation.',
  },
};

export type BlacklistFlagStatus = 'active' | 'reinstated';

export type BlacklistFlagSource = 'governance' | 'onchain' | 'admin';

export interface BlacklistFlag {
  id: string;
  stellarAddress: string;
  reasonCode: BlacklistReasonCode;
  reasonDetails: string | null;
  reasonHash: string | null;
  status: BlacklistFlagStatus;
  blacklistedBy: string | null;
  blacklistedAt: string;
  onchainTxHash: string | null;
  source: BlacklistFlagSource;
  createdAt: string;
  updatedAt: string;
}

export type AppealStatus = 'pending' | 'under_review' | 'reinstated' | 'upheld' | 'withdrawn';

export interface AppealEvidence {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  url?: string;
}

export interface EvidenceRecord extends AppealEvidence {
  content: Buffer;
}

export interface BlacklistAppeal {
  id: string;
  flagId: string;
  stellarAddress: string;
  reasonCode: BlacklistReasonCode;
  statement: string;
  evidence: AppealEvidence[];
  status: AppealStatus;
  reviewerAddress: string | null;
  reviewNotes: string | null;
  decisionTxHash: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OnChainBlacklistCheck {
  configured: boolean;
  checked: boolean;
  blacklisted: boolean;
  contractId?: string;
  error?: string;
}

export interface BlacklistStatusResult {
  address: string;
  blacklisted: boolean;
  flag: BlacklistFlag | null;
  reasonCode: BlacklistReasonCode | null;
  reasonLabel: string | null;
  reasonDescription: string | null;
  appealGuidance: string | null;
  activeAppeal: BlacklistAppeal | null;
  latestAppeal: BlacklistAppeal | null;
  canAppeal: boolean;
  onChain: OnChainBlacklistCheck;
}

export interface AppealDecisionInput {
  decision: 'reinstate' | 'uphold';
  txHash: string;
  reviewerAddress: string;
  notes?: string;
}
