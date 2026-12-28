import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SmsProvider = 'africastalking' | 'twilio' | 'unknown';

export type CreditEventType =
  | 'credit.issued'
  | 'credit.transferred'
  | 'payment.received';

export interface NormalizedInboundMessage {
  provider: SmsProvider;
  messageId: string;
  from: string;
  to: string;
  text: string;
  receivedAt: string;
  isUssd: boolean;
  ussdSessionId?: string;
  ussdInput?: string;
  raw: Record<string, unknown>;
}

export interface CreditEvent {
  type: CreditEventType;
  planterPhone: string;
  amount: string;
  assetCode?: string;
  benefactorName?: string;
  txHash?: string;
  memo?: string;
}

export interface DispatchResult {
  provider: SmsProvider;
  to: string;
  messageId?: string;
  status: 'sent' | 'failed';
  attempts: number;
  error?: string;
}

export interface WebhookResponseBody {
  ok: boolean;
  provider: SmsProvider;
  received?: NormalizedInboundMessage;
  dispatched?: DispatchResult[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const MAX_RETRIES = Number(process.env.SMS_WEBHOOK_MAX_RETRIES ?? 3);
const RETRY_BASE_DELAY_MS = Number(process.env.SMS_WEBHOOK_RETRY_BASE_DELAY_MS ?? 250);
const REQUEST_TIMEOUT_MS = Number(process.env.SMS_WEBHOOK_TIMEOUT_MS ?? 5000);

const AFRICASTALKING_USERNAME = process.env.AFRICASTALKING_USERNAME ?? '';
const AFRICASTALKING_API_KEY = process.env.AFRICASTALKING_API_KEY ?? '';
const AFRICASTALKING_SENDER_ID = process.env.AFRICASTALKING_SENDER_ID ?? '';
const AFRICASTALKING_WEBHOOK_SECRET = process.env.AFRICASTALKING_WEBHOOK_SECRET ?? '';

const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID ?? '';
const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN ?? '';
const TWILIO_FROM_NUMBER = process.env.TWILIO_FROM_NUMBER ?? '';
const TWILIO_WEBHOOK_SECRET = process.env.TWILIO_WEBHOOK_SECRET ?? '';

// ---------------------------------------------------------------------------
// Structured logging
// ---------------------------------------------------------------------------

type LogLevel = 'info' | 'warn' | 'error';

function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const entry = {
    ts: new Date().toISOString(),
    component: 'sms-webhook-bridge',
    level,
    event,
    ...fields,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Africa's Talking signs webhook requests with an HMAC-SHA256 of the raw body
 * using the shared webhook secret, delivered in the `X-Africastalking-Signature`
 * header (hex encoded). Some deployments instead send a static API key in the
 * `apiKey` form field; both are accepted.
 */
export function verifyAfricasTalkingSignature(
  rawBody: string,
  headers: Headers,
  formApiKey?: string,
): boolean {
  const secret = AFRICASTALKING_WEBHOOK_SECRET || AFRICASTALKING_API_KEY;
  if (!secret) {
    log('warn', 'africastalking.signature.no_secret_configured');
    return false;
  }

  const headerSig =
    headers.get('x-africastalking-signature') ??
    headers.get('x-signature') ??
    '';

  if (headerSig) {
    const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    const normalized = headerSig.replace(/^sha256=/i, '').trim().toLowerCase();
    if (timingSafeEqualStrings(normalized, expected)) {
      return true;
    }
    log('warn', 'africastalking.signature.mismatch');
    return false;
  }

  if (formApiKey && timingSafeEqualStrings(formApiKey, secret)) {
    return true;
  }

  log('warn', 'africastalking.signature.missing');
  return false;
}

/**
 * Twilio signs webhook requests with `X-Twilio-Signature`: base64(HMAC-SHA1(authToken, url + sorted form params)).
 * See https://www.twilio.com/docs/usage/security#validating-requests
 */
export function verifyTwilioSignature(
  url: string,
  params: Record<string, string>,
  signature: string,
): boolean {
  const authToken = TWILIO_WEBHOOK_SECRET || TWILIO_AUTH_TOKEN;
  if (!authToken || !signature) {
    log('warn', 'twilio.signature.missing');
    return false;
  }

  const sortedKeys = Object.keys(params).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + params[key];
  }

  const expected = crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
  if (timingSafeEqualStrings(signature, expected)) {
    return true;
  }
  log('warn', 'twilio.signature.mismatch');
  return false;
}

// ---------------------------------------------------------------------------
// Provider detection & payload normalization
// ---------------------------------------------------------------------------

export function detectProvider(headers: Headers, body: Record<string, unknown>): SmsProvider {
  const userAgent = (headers.get('user-agent') ?? '').toLowerCase();
  if (userAgent.includes('twilio')) {
    return 'twilio';
  }
  if (userAgent.includes('africastalking') || userAgent.includes('africa\'s talking')) {
    return 'africastalking';
  }
  if (headers.get('x-twilio-signature')) {
    return 'twilio';
  }
  if (headers.get('x-africastalking-signature')) {
    return 'africastalking';
  }
  if ('SmsMessageSid' in body || 'MessageSid' in body || 'From' in body) {
    return 'twilio';
  }
  if ('from' in body || 'text' in body || 'sessionId' in body) {
    return 'africastalking';
  }
  return 'unknown';
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function normalizeAfricasTalkingPayload(
  body: Record<string, unknown>,
): NormalizedInboundMessage {
  const isUssd = 'sessionId' in body || 'ussd' in body;
  const from = asString(body.from ?? body.phoneNumber ?? body.msisdn);
  const to = asString(body.to ?? body.shortCode ?? body.serviceCode);
  const text = asString(body.text ?? body.ussd ?? body.input);
  const messageId = asString(body.id ?? body.messageId ?? body.sessionId ?? crypto.randomUUID());

  return {
    provider: 'africastalking',
    messageId,
    from,
    to,
    text,
    receivedAt: new Date().toISOString(),
    isUssd,
    ussdSessionId: isUssd ? asString(body.sessionId) || undefined : undefined,
    ussdInput: isUssd ? asString(body.ussd ?? body.input) || undefined : undefined,
    raw: body,
  };
}

export function normalizeTwilioPayload(body: Record<string, unknown>): NormalizedInboundMessage {
  const isUssd = asString(body.MessageType).toLowerCase() === 'ussd' || 'UssdSessionId' in body;
  const from = asString(body.From ?? body.from);
  const to = asString(body.To ?? body.to);
  const text = asString(body.Body ?? body.body);
  const messageId = asString(body.MessageSid ?? body.SmsMessageSid ?? body.SmsSid ?? crypto.randomUUID());

  return {
    provider: 'twilio',
    messageId,
    from,
    to,
    text,
    receivedAt: new Date().toISOString(),
    isUssd,
    ussdSessionId: isUssd ? asString(body.UssdSessionId) || undefined : undefined,
    ussdInput: isUssd ? asString(body.Body) || undefined : undefined,
    raw: body,
  };
}

export function normalizeInboundMessage(
  provider: SmsProvider,
  body: Record<string, unknown>,
): NormalizedInboundMessage {
  if (provider === 'twilio') {
    return normalizeTwilioPayload(body);
  }
  return normalizeAfricasTalkingPayload(body);
}

// ---------------------------------------------------------------------------
// Credit event mapping
// ---------------------------------------------------------------------------

const CREDIT_EVENT_TYPES: CreditEventType[] = [
  'credit.issued',
  'credit.transferred',
  'payment.received',
];

export function isCreditEventType(value: unknown): value is CreditEventType {
  return typeof value === 'string' && (CREDIT_EVENT_TYPES as string[]).includes(value);
}

/**
 * Extracts credit events from an inbound webhook payload. Supports both:
 *  - direct credit event payloads (e.g. from the Stellar/Soroban indexer)
 *  - SMS/USSD commands sent by planters (e.g. "BALANCE", "HELP")
 */
export function extractCreditEvents(body: Record<string, unknown>): CreditEvent[] {
  const events: CreditEvent[] = [];

  const candidates: unknown[] = [];
  if (Array.isArray(body.events)) {
    candidates.push(...body.events);
  } else if (body.event && typeof body.event === 'object') {
    candidates.push(body.event);
  } else if (isCreditEventType(body.type)) {
    candidates.push(body);
  }

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const evt = candidate as Record<string, unknown>;
    const type = asString(evt.type);
    if (!isCreditEventType(type)) continue;

    const planterPhone = asString(
      evt.planterPhone ?? evt.phone ?? evt.recipientPhone ?? evt.to,
    );
    if (!planterPhone) continue;

    events.push({
      type,
      planterPhone,
      amount: asString(evt.amount ?? evt.value ?? '0'),
      assetCode: asString(evt.assetCode ?? evt.asset ?? evt.currency) || undefined,
      benefactorName: asString(evt.benefactorName ?? evt.benefactor ?? evt.from) || undefined,
      txHash: asString(evt.txHash ?? evt.transactionHash ?? evt.hash) || undefined,
      memo: asString(evt.memo ?? evt.message) || undefined,
    });
  }

  return events;
}

export function formatCreditNotification(event: CreditEvent): string {
  const asset = event.assetCode ? ` ${event.assetCode}` : '';
  const benefactor = event.benefactorName ? ` from ${event.benefactorName}` : '';
  switch (event.type) {
    case 'credit.issued':
      return `Farm Credit: You received ${event.amount}${asset} in credit rewards${benefactor}. Reply BALANCE to check your wallet.`;
    case 'credit.transferred':
      return `Farm Credit: ${event.amount}${asset} was transferred to your wallet${benefactor}. Reply BALANCE to check your wallet.`;
    case 'payment.received':
      return `Farm Credit: Payment of ${event.amount}${asset} received${benefactor}. Thank you for restoring our ecosystem!`;
    default:
      return `Farm Credit: You have a new credit update (${event.amount}${asset}).`;
  }
}

// ---------------------------------------------------------------------------
// USSD menu handling
// ---------------------------------------------------------------------------

export function buildUssdResponse(message: NormalizedInboundMessage): string {
  const input = (message.ussdInput ?? message.text ?? '').trim().toUpperCase();
  if (!input) {
    return 'CON Welcome to Farm Credit\n1. Check balance\n2. Recent rewards\n3. Help';
  }
  if (input === '1' || input === 'BALANCE') {
    return 'END Your credit balance will be sent via SMS shortly.';
  }
  if (input === '2' || input === 'REWARDS') {
    return 'END Your recent rewards will be sent via SMS shortly.';
  }
  if (input === '3' || input === 'HELP') {
    return 'END Farm Credit rewards verified ecological impact. Dial again to check your balance.';
  }
  return 'END Invalid option. Please dial again.';
}

// ---------------------------------------------------------------------------
// Provider dispatch with retry
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaAfricasTalking(to: string, message: string): Promise<string> {
  if (!AFRICASTALKING_USERNAME || !AFRICASTALKING_API_KEY) {
    throw new Error('Africa\'s Talking credentials are not configured');
  }
  const params = new URLSearchParams({
    username: AFRICASTALKING_USERNAME,
    to,
    message,
  });
  if (AFRICASTALKING_SENDER_ID) {
    params.set('from', AFRICASTALKING_SENDER_ID);
  }

  const response = await fetchWithTimeout('https://api.africastalking.com/version1/messaging', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      apiKey: AFRICASTALKING_API_KEY,
      Accept: 'application/json',
    },
    body: params.toString(),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Africa's Talking API error ${response.status}: ${text.slice(0, 200)}`);
  }

  const json = (await response.json().catch(() => ({}))) as {
    SMSMessageData?: { Recipients?: Array<{ messageId?: string }> };
  };
  return json.SMSMessageData?.Recipients?.[0]?.messageId ?? '';
}

async function sendViaTwilio(to: string, message: string): Promise<string> {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
    throw new Error('Twilio credentials are not configured');
  }
  const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`;
  const params = new URLSearchParams({
    To: to,
    From: TWILIO_FROM_NUMBER,
    Body: message,
  });
  const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64');

  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${auth}`,
    },
    body: params.toString(),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Twilio API error ${response.status}: ${text.slice(0, 200)}`);
  }

  const json = (await response.json().catch(() => ({}))) as { sid?: string };
  return json.sid ?? '';
}

export async function dispatchSms(
  provider: SmsProvider,
  to: string,
  message: string,
): Promise<DispatchResult> {
  const effectiveProvider: SmsProvider = provider === 'unknown' ? 'africastalking' : provider;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const messageId =
        effectiveProvider === 'twilio'
          ? await sendViaTwilio(to, message)
          : await sendViaAfricasTalking(to, message);

      log('info', 'sms.dispatched', {
        provider: effectiveProvider,
        to,
        attempt,
        messageId,
      });

      return {
        provider: effectiveProvider,
        to,
        messageId,
        status: 'sent',
        attempts: attempt,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      log('warn', 'sms.dispatch.attempt_failed', {
        provider: effectiveProvider,
        to,
        attempt,
        error: lastError,
      });
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1));
      }
    }
  }

  log('error', 'sms.dispatch.failed', {
    provider: effectiveProvider,
    to,
    attempts: MAX_RETRIES,
    error: lastError,
  });

  return {
    provider: effectiveProvider,
    to,
    status: 'failed',
    attempts: MAX_RETRIES,
    error: lastError,
  };
}

// ---------------------------------------------------------------------------
// Body parsing helpers
// ---------------------------------------------------------------------------

async function parseBody(request: NextRequest): Promise<{
  rawBody: string;
  body: Record<string, unknown>;
  formParams: Record<string, string>;
}> {
  const rawBody = await request.text();
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();

  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(rawBody);
      const body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      return { rawBody, body, formParams: {} };
    } catch {
      return { rawBody, body: {}, formParams: {} };
    }
  }

  // Default: form-urlencoded (both Twilio and Africa's Talking send form data)
  const params = new URLSearchParams(rawBody);
  const formParams: Record<string, string> = {};
  const body: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    formParams[key] = value;
    body[key] = value;
  }
  return { rawBody, body, formParams };
}

function buildRequestUrl(request: NextRequest): string {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  const forwardedHost = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (forwardedHost) {
    const proto = forwardedProto ?? 'https';
    return `${proto}://${forwardedHost}${request.nextUrl.pathname}${request.nextUrl.search}`;
  }
  return request.url;
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse<WebhookResponseBody>> {
  let provider: SmsProvider = 'unknown';

  try {
    const { rawBody, body, formParams } = await parseBody(request);
    provider = detectProvider(request.headers, body);

    log('info', 'webhook.received', {
      provider,
      contentType: request.headers.get('content-type'),
      bodySize: rawBody.length,
    });

    // --- Signature verification -------------------------------------------
    if (provider === 'twilio') {
      const signature = request.headers.get('x-twilio-signature') ?? '';
      const url = buildRequestUrl(request);
      if (!verifyTwilioSignature(url, formParams, signature)) {
        log('warn', 'webhook.signature.invalid', { provider });
        return NextResponse.json(
          { ok: false, provider, error: 'Invalid Twilio signature' },
          { status: 401 },
        );
      }
    } else if (provider === 'africastalking') {
      const formApiKey = formParams.apiKey;
      if (!verifyAfricasTalkingSignature(rawBody, request.headers, formApiKey)) {
        log('warn', 'webhook.signature.invalid', { provider });
        return NextResponse.json(
          { ok: false, provider, error: 'Invalid Africa\'s Talking signature' },
          { status: 401 },
        );
      }
    } else {
      log('warn', 'webhook.provider.unknown');
      return NextResponse.json(
        { ok: false, provider, error: 'Unrecognized SMS provider' },
        { status: 400 },
      );
    }

    // --- Normalize inbound message ----------------------------------------
    const normalized = normalizeInboundMessage(provider, body);
    log('info', 'webhook.normalized', {
      provider,
      messageId: normalized.messageId,
      from: normalized.from,
      isUssd: normalized.isUssd,
    });

    // --- USSD session handling --------------------------------------------
    if (normalized.isUssd) {
      const ussdResponse = buildUssdResponse(normalized);
      log('info', 'ussd.responded', {
        provider,
        sessionId: normalized.ussdSessionId,
        from: normalized.from,
      });
      return new NextResponse(ussdResponse, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    // --- Credit event mapping & dispatch ----------------------------------
    const creditEvents = extractCreditEvents(body);
    const dispatched: DispatchResult[] = [];

    for (const event of creditEvents) {
      const message = formatCreditNotification(event);
      const result = await dispatchSms(provider, event.planterPhone, message);
      dispatched.push(result);
    }

    const allSent = dispatched.every((d) => d.status === 'sent');
    const status = dispatched.length === 0 ? 200 : allSent ? 200 : 502;

    log('info', 'webhook.processed', {
      provider,
      messageId: normalized.messageId,
      creditEvents: creditEvents.length,
      dispatched: dispatched.length,
      allSent,
    });

    return NextResponse.json(
      {
        ok: allSent,
        provider,
        received: normalized,
        dispatched,
        ...(allSent ? {} : { error: 'One or more notifications failed to dispatch' }),
      },
      { status },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log('error', 'webhook.unhandled_error', { provider, error: message });
    return NextResponse.json(
      { ok: false, provider, error: 'Internal server error' },
      { status: 500 },
    );
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      ok: true,
      service: 'sms-webhook-bridge',
      providers: ['africastalking', 'twilio'],
      status: 'ready',
    },
    { status: 200 },
  );
}