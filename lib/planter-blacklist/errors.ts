export class BlacklistError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'BlacklistError';
    this.code = code;
    this.status = status;
  }
}

export class NoActiveBlacklistFlagError extends BlacklistError {
  constructor(address: string) {
    super('NOT_BLACKLISTED', `No active blacklist flag found for ${address}`, 404);
  }
}

export class DuplicateAppealError extends BlacklistError {
  constructor(flagId: string) {
    super(
      'APPEAL_ALREADY_OPEN',
      `An open appeal already exists for flag ${flagId}`,
      409
    );
  }
}

export class AppealNotFoundError extends BlacklistError {
  constructor(id: string) {
    super('APPEAL_NOT_FOUND', `Appeal not found: ${id}`, 404);
  }
}

export class AppealAlreadyDecidedError extends BlacklistError {
  constructor(id: string, status: string) {
    super(
      'APPEAL_ALREADY_DECIDED',
      `Appeal ${id} has already been finalized with status "${status}"`,
      409
    );
  }
}

export class FlagAlreadyExistsError extends BlacklistError {
  constructor(address: string) {
    super('FLAG_ALREADY_EXISTS', `An active blacklist flag already exists for ${address}`, 409);
  }
}

export class EvidenceNotFoundError extends BlacklistError {
  constructor(target: string) {
    super('EVIDENCE_NOT_FOUND', `Supporting evidence not found: ${target}`, 404);
  }
}

export class InvalidTxProofError extends BlacklistError {
  constructor(message: string) {
    super('INVALID_TX_PROOF', message, 400);
  }
}

export class UnsupportedEvidenceTypeError extends BlacklistError {
  constructor(contentType: string) {
    super(
      'UNSUPPORTED_EVIDENCE_TYPE',
      `Unsupported evidence content type: ${contentType}`,
      415
    );
  }
}

export class EvidenceTooLargeError extends BlacklistError {
  constructor() {
    super('EVIDENCE_TOO_LARGE', 'Supporting evidence must be 10MB or smaller', 413);
  }
}

export class PlanterBlacklistedError extends BlacklistError {
  readonly reasonCode: string | null;
  readonly address: string;

  constructor(address: string, reasonCode: string | null, message?: string) {
    super(
      'PLANTER_BLACKLISTED',
      message ??
        `Address ${address} is blacklisted and cannot receive new escrow disbursements`,
      403
    );
    this.address = address;
    this.reasonCode = reasonCode;
  }
}
