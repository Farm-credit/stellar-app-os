export type WebhookEventType =
  | 'credit.verified'
  | 'credit.issued'
  | 'credit.retired'
  | 'credit.transferred'
  | 'price.changed'
  | 'project.approved'
  | 'project.status.changed'
  | 'project.updated'
  | 'transaction.completed'
  | 'transaction.failed'
  | 'wallet.created'
  | 'payment.received'
  | 'payment.failed'
  | 'sponsorship.created'
  | 'sponsorship.updated'
  | 'tree.planted'
  | 'tree.verified';

export type WebhookEventStatus = 'success' | 'failed' | 'pending' | 'retrying';

export interface WebhookEventPayload {
  [key: string]: unknown;
}

export interface WebhookEvent {
  id: string;
  timestamp: string;
  eventType: WebhookEventType;
  status: WebhookEventStatus;
  endpoint: string;
  httpStatus: number | null;
  payload: WebhookEventPayload;
  response: string | null;
  errorMessage: string | null;
  retryCount: number;
  maxRetries: number;
  nextRetryAt: string | null;
}

export interface WebhookFilterState {
  search: string;
  status: WebhookEventStatus | 'all';
  eventType: WebhookEventType | 'all';
  sortBy: 'timestamp' | 'eventType' | 'status';
  sortOrder: 'asc' | 'desc';
}

export interface WebhookSubscription {
  id: string;
  clientId: string;
  url: string;
  eventTypes: WebhookEventType[];
  secret: string;
  active: boolean;
  createdAt: string;
}

/**
 * Scopes that a public API webhook subscription may be granted.
 * These mirror the OAuth2 scopes exposed by the public API and are used
 * to restrict which events a third-party integration can receive.
 */
export type WebhookScope =
  | 'trees:read'
  | 'sponsorships:read'
  | 'sponsorships:write'
  | 'credits:read'
  | 'credits:write'
  | 'projects:read'
  | 'transactions:read'
  | 'wallets:read'
  | 'webhooks:manage';

/**
 * Signing secret metadata for a public API webhook subscription.
 * The raw secret is only returned once at creation/rotation time; the
 * `lastFour` value is safe to display in the admin UI.
 */
export interface WebhookSigningSecret {
  id: string;
  lastFour: string;
  algorithm: 'hmac-sha256';
  createdAt: string;
  rotatedAt: string | null;
  expiresAt: string | null;
  active: boolean;
}

export type WebhookDeliveryStatus = 'success' | 'failed' | 'pending' | 'retrying' | 'dropped';

/**
 * A single delivery attempt for a webhook event, used by the admin
 * webhook pages to show the delivery timeline and by the OpenAPI spec
 * to describe the delivery-attempt resource.
 */
export interface WebhookDeliveryAttempt {
  id: string;
  eventId: string;
  subscriptionId: string;
  attemptNumber: number;
  status: WebhookDeliveryStatus;
  requestUrl: string;
  requestHeaders: Record<string, string>;
  requestBody: string;
  responseStatus: number | null;
  responseBody: string | null;
  responseHeaders: Record<string, string> | null;
  errorMessage: string | null;
  durationMs: number | null;
  attemptedAt: string;
  nextRetryAt: string | null;
}

/**
 * Public API webhook subscription as exposed to third-party integrations.
 * Extends the internal subscription model with scopes, signing secret
 * metadata, and delivery statistics.
 */
export interface PublicWebhookSubscription {
  id: string;
  clientId: string;
  url: string;
  description: string | null;
  eventTypes: WebhookEventType[];
  scopes: WebhookScope[];
  signingSecret: WebhookSigningSecret;
  active: boolean;
  apiVersion: string;
  createdAt: string;
  updatedAt: string;
  lastDeliveryAt: string | null;
  lastDeliveryStatus: WebhookDeliveryStatus | null;
  consecutiveFailures: number;
  disabledReason: string | null;
}

export interface PublicWebhookSubscriptionCreateInput {
  url: string;
  description?: string | null;
  eventTypes: WebhookEventType[];
  scopes: WebhookScope[];
  active?: boolean;
}

export interface PublicWebhookSubscriptionUpdateInput {
  url?: string;
  description?: string | null;
  eventTypes?: WebhookEventType[];
  scopes?: WebhookScope[];
  active?: boolean;
}

export interface WebhookDeliveryStats {
  subscriptionId: string;
  totalDeliveries: number;
  successfulDeliveries: number;
  failedDeliveries: number;
  pendingDeliveries: number;
  successRate: number;
  averageLatencyMs: number | null;
  last24hDeliveries: number;
  last24hFailures: number;
}

/**
 * Supported SMS gateway providers for the low-connectivity notification bridge.
 */
export type SmsProvider = 'africastalking' | 'twilio';

/**
 * Lifecycle status of an outbound SMS notification.
 */
export type SmsDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'undelivered';

/**
 * Normalized inbound SMS webhook payload received from an SMS provider
 * (Africa's Talking or Twilio). Providers differ in field names, so the
 * bridge normalizes them into this shape before processing.
 */
export interface SmsWebhookPayload {
  provider: SmsProvider;
  /** Provider-assigned message identifier, when available. */
  messageId: string | null;
  /** Sender phone number in E.164 format when the provider supplies it. */
  from: string;
  /** Recipient short code / phone number in E.164 format. */
  to: string;
  /** Plain-text message body. */
  text: string;
  /** ISO-8601 timestamp of when the provider received the message. */
  receivedAt: string;
  /** Raw provider payload, preserved for auditing and debugging. */
  raw: Record<string, unknown>;
}

/**
 * State of an interactive USSD session used by planters without
 * smartphone or data connectivity.
 */
export interface UssdSession {
  sessionId: string;
  provider: SmsProvider;
  phoneNumber: string;
  /** Current menu step / state identifier. */
  state: string;
  /** Text accumulated from the user's previous input. */
  input: string;
  /** Whether the session is still active (false once terminated). */
  active: boolean;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

/**
 * Request to notify a planter that benefactor credits have landed in
 * their wallet, delivered over SMS.
 */
export interface SmsNotificationRequest {
  /** Recipient phone number in E.164 format. */
  phoneNumber: string;
  /** Wallet address that received the credits. */
  walletAddress: string;
  /** Amount of credits received, as a decimal string. */
  amount: string;
  /** Credit asset code (e.g. CARBON). */
  assetCode: string;
  /** Optional benefactor display name or address. */
  benefactor?: string | null;
  /** Optional human-readable message override. */
  message?: string | null;
  /** Preferred provider; falls back to the configured default. */
  provider?: SmsProvider;
}

/**
 * Result of attempting to deliver an SMS notification through a provider.
 */
export interface SmsDeliveryResult {
  provider: SmsProvider;
  status: SmsDeliveryStatus;
  /** Provider-assigned message identifier, when available. */
  messageId: string | null;
  /** Recipient phone number in E.164 format. */
  phoneNumber: string;
  /** Number of segments the message was split into, when known. */
  segments: number | null;
  /** Error message when delivery could not be initiated. */
  errorMessage: string | null;
  /** ISO-8601 timestamp of the delivery attempt. */
  attemptedAt: string;
}
