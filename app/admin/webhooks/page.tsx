'use client';

import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Text } from '@/components/atoms/Text';
import type {
  CatalogEventDescriptor,
  SubscriptionFormValues,
} from '@/components/molecules/WebhookSubscriptionModal/WebhookSubscriptionModal';
import { WebhookEventLogsViewer } from '@/components/organisms/WebhookEventLogsViewer/WebhookEventLogsViewer';
import {
  WebhookSubscriptionsManager,
  type AdminWebhookSubscriptionItem,
} from '@/components/organisms/WebhookSubscriptionsManager/WebhookSubscriptionsManager';
import type { WebhookEvent } from '@/lib/types/webhook';

type PaymentCurrency = 'XLM' | 'USDC' | 'FIAT';
type PaymentMethod = 'bank_transfer' | 'crypto_wallet' | 'payment_app';

interface FarmerPayment {
  id: string;
  farmerId: string;
  farmerName: string;
  amount: number;
  currency: PaymentCurrency;
  targetCurrency: string;
  method: PaymentMethod;
  destination: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
}

interface ApiPayoutRecord {
  id: string;
  farmerId?: string;
  farmerName: string;
  sourceAmount?: number;
  targetAmount?: number;
  targetCurrency?: string;
  sourceCurrency?: string;
  channel?: PaymentMethod;
  destination?: {
    channel?: PaymentMethod;
    crypto?: { stellarAddress?: string };
    bank?: { accountNumber?: string; bankName?: string };
    paymentApp?: { accountIdentifier?: string; provider?: string };
  };
  status?: string;
}

const currencyLabels: Record<PaymentCurrency, string> = {
  XLM: 'Stellar (XLM)',
  USDC: 'USD Coin (USDC)',
  FIAT: 'Fiat Currency',
};

const methodLabels: Record<PaymentMethod, string> = {
  bank_transfer: 'Bank Transfer',
  crypto_wallet: 'Crypto Wallet',
  payment_app: 'Payment App',
};

function mapPayoutToFarmerPayment(record: ApiPayoutRecord): FarmerPayment {
  const rawCurrency = (record.targetCurrency ?? record.sourceCurrency ?? 'USDC').toUpperCase();
  const currency: PaymentCurrency =
    rawCurrency === 'XLM' ? 'XLM' : rawCurrency === 'USDC' ? 'USDC' : 'FIAT';
  const method: PaymentMethod = record.destination?.channel ?? record.channel ?? 'crypto_wallet';

  let destination = '—';
  if (method === 'crypto_wallet' && record.destination?.crypto?.stellarAddress) {
    destination = record.destination.crypto.stellarAddress;
  } else if (method === 'bank_transfer' && record.destination?.bank?.accountNumber) {
    destination = record.destination.bank.accountNumber;
  } else if (method === 'payment_app' && record.destination?.paymentApp?.accountIdentifier) {
    destination = record.destination.paymentApp.accountIdentifier;
  }

  const rawStatus = (record.status ?? 'pending').toLowerCase();
  const status: FarmerPayment['status'] =
    rawStatus === 'completed' || rawStatus === 'settled'
      ? 'completed'
      : rawStatus === 'processing' || rawStatus === 'in_transit'
        ? 'processing'
        : rawStatus === 'failed'
          ? 'failed'
          : 'pending';

  return {
    id: record.id,
    farmerId: record.farmerId ?? record.id,
    farmerName: record.farmerName,
    amount: record.sourceAmount ?? record.targetAmount ?? 0,
    currency,
    targetCurrency: rawCurrency === 'FIAT' ? 'USD' : rawCurrency,
    method,
    destination,
    status,
  };
}

function buildPayoutDestination(payment: FarmerPayment) {
  if (payment.method === 'crypto_wallet') {
    const stellarAddress =
      payment.destination.length === 56
        ? payment.destination
        : 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    return {
      channel: 'crypto_wallet' as const,
      crypto: {
        stellarAddress,
        network: 'testnet' as const,
      },
    };
  }
  if (payment.method === 'bank_transfer') {
    return {
      channel: 'bank_transfer' as const,
      bank: {
        rail: 'ach' as const,
        accountHolderName: payment.farmerName,
        accountNumber: payment.destination,
        bankName: 'Partner Bank',
        country: 'US',
      },
    };
  }
  return {
    channel: 'payment_app' as const,
    paymentApp: {
      provider: 'flutterwave' as const,
      accountIdentifier: payment.destination,
      recipientName: payment.farmerName,
    },
  };
}

export default function AdminWebhooksPage(): ReactNode {
  const [payments, setPayments] = useState<FarmerPayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState<boolean>(true);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  const [subscriptions, setSubscriptions] = useState<AdminWebhookSubscriptionItem[]>([]);
  const [catalogEvents, setCatalogEvents] = useState<CatalogEventDescriptor[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState<boolean>(true);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [loadingWebhooks, setLoadingWebhooks] = useState(true);

  const loadWebhookData = useCallback(async () => {
    setEventsLoading(true);
    setEventsError(null);
    try {
      const [subsRes, eventsRes, catRes] = await Promise.all([
        fetch('/api/admin/webhooks/subscriptions'),
        fetch('/api/webhooks/events?limit=100', { method: 'GET', cache: 'no-store' }),
        fetch('/api/webhooks/events/catalog'),
      ]);
      if (subsRes.ok) {
        const subsJson = (await subsRes.json()) as {
          subscriptions?: AdminWebhookSubscriptionItem[];
        };
        setSubscriptions(subsJson.subscriptions ?? []);
      }
      if (eventsRes.ok) {
        const data = (await eventsRes.json()) as { events?: WebhookEvent[] };
        setWebhookEvents(Array.isArray(data.events) ? data.events : []);
      } else {
        const body = (await eventsRes.json().catch(() => ({}))) as { error?: string };
        setEventsError(body.error ?? `Failed to load webhook events (${eventsRes.status})`);
      }
      if (catRes.ok) {
        const catJson = (await catRes.json()) as { events?: CatalogEventDescriptor[] };
        setCatalogEvents(catJson.events ?? []);
      }
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Failed to load webhook events');
    } finally {
      setEventsLoading(false);
      setLoadingWebhooks(false);
    }
  }, []);

  const loadFarmerPayments = useCallback(async () => {
    setPaymentsLoading(true);
    setPaymentsError(null);
    try {
      const response = await fetch('/api/v1/farmers/payments?limit=50', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Failed to load farmer payments (${response.status})`);
      }
      const data = (await response.json()) as { payouts?: ApiPayoutRecord[] };
      const mapped = Array.isArray(data.payouts) ? data.payouts.map(mapPayoutToFarmerPayment) : [];
      setPayments(mapped);
    } catch (err) {
      setPaymentsError(err instanceof Error ? err.message : 'Failed to load farmer payments');
    } finally {
      setPaymentsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWebhookData();
    void loadFarmerPayments();
  }, [loadWebhookData, loadFarmerPayments]);

  const handleCreateSubscription = async (
    values: SubscriptionFormValues
  ): Promise<{ secret: string }> => {
    const res = await fetch('/api/admin/webhooks/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    });
    const data = (await res.json()) as {
      subscription?: AdminWebhookSubscriptionItem;
      secret?: string;
      error?: string;
    };
    if (!res.ok || !data.secret) {
      throw new Error(data.error ?? 'Failed to create subscription');
    }
    await loadWebhookData();
    return { secret: data.secret };
  };

  const handleUpdateSubscription = async (
    id: string,
    values: Partial<SubscriptionFormValues>
  ): Promise<void> => {
    const res = await fetch(`/api/admin/webhooks/subscriptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      throw new Error(data.error ?? 'Failed to update subscription');
    }
    await loadWebhookData();
  };

  const handleRotateSecret = async (id: string): Promise<{ secret: string }> => {
    const res = await fetch(
      `/api/admin/webhooks/subscriptions/${encodeURIComponent(id)}/rotate-secret`,
      { method: 'POST' }
    );
    const data = (await res.json()) as { secret?: string; error?: string };
    if (!res.ok || !data.secret) {
      throw new Error(data.error ?? 'Failed to rotate secret');
    }
    await loadWebhookData();
    return { secret: data.secret };
  };

  const handleTestPing = async (
    id: string
  ): Promise<{
    delivered: boolean;
    httpStatus: number | null;
    durationMs: number;
    error: string | null;
  }> => {
    const res = await fetch(`/api/admin/webhooks/subscriptions/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    });
    return (await res.json()) as {
      delivered: boolean;
      httpStatus: number | null;
      durationMs: number;
      error: string | null;
    };
  };

  const handleDeleteSubscription = async (id: string): Promise<void> => {
    const res = await fetch(`/api/admin/webhooks/subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      throw new Error('Failed to delete subscription');
    }
    await loadWebhookData();
  };

  const handleProcessPayment = async (paymentId: string): Promise<void> => {
    const target = payments.find((payment) => payment.id === paymentId);
    if (!target) return;

    const previousStatus = target.status;
    setPaymentsError(null);
    setPayments((prev) =>
      prev.map((payment) =>
        payment.id === paymentId ? { ...payment, status: 'processing' } : payment
      )
    );

    try {
      const isFailedRetry = previousStatus === 'failed';
      const response = isFailedRetry
        ? await fetch(`/api/v2/farmers/payments/${encodeURIComponent(paymentId)}/retry`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          })
        : await fetch('/api/v1/farmers/payments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              farmerId: target.farmerId,
              farmerName: target.farmerName,
              sourceCurrency: target.currency === 'XLM' ? 'XLM' : 'USDC',
              sourceAmount: target.amount,
              targetCurrency: target.targetCurrency,
              destination: buildPayoutDestination(target),
              idempotencyKey: `admin-payout-${paymentId}-${Date.now()}`,
            }),
          });

      if (!response.ok) {
        const errorBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errorBody.error ?? `Payment processing failed (${response.status})`);
      }

      const data = (await response.json()) as { payout?: ApiPayoutRecord };
      const nextStatus = data.payout
        ? mapPayoutToFarmerPayment(data.payout).status
        : ('completed' as const);

      setPayments((prev) =>
        prev.map((payment) =>
          payment.id === paymentId ? { ...payment, status: nextStatus } : payment
        )
      );
    } catch (err) {
      setPaymentsError(err instanceof Error ? err.message : 'Failed to process farmer payment');
      setPayments((prev) =>
        prev.map((payment) =>
          payment.id === paymentId ? { ...payment, status: previousStatus } : payment
        )
      );
    }
  };

  const handleRetryWebhook = async (eventId: string): Promise<void> => {
    setEventsError(null);
    const idempotencyKey = `admin-retry-${eventId}-${Date.now()}`;
    const response = await fetch('/api/webhooks/retry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        deliveryId: Number(eventId),
        idempotencyKey,
      }),
    });

    if (!response.ok) {
      const errorBody = (await response.json().catch(() => ({}))) as { error?: string };
      const message = errorBody.error ?? `Webhook retry failed (${response.status})`;
      setEventsError(message);
      throw new Error(message);
    }

    const result = (await response.json()) as {
      deliveryId: number;
      status: WebhookEvent['status'];
      attemptCount: number;
      httpStatus: number | null;
      nextAttemptAt: string | null;
      errorMessage: string | null;
    };

    setWebhookEvents((prev) =>
      prev.map((event) =>
        event.id === String(result.deliveryId)
          ? {
              ...event,
              status: result.status,
              retryCount: result.attemptCount,
              httpStatus: result.httpStatus,
              nextRetryAt: result.nextAttemptAt,
              errorMessage: result.errorMessage,
            }
          : event
      )
    );
  };

  return (
    <div className="container mx-auto max-w-7xl px-4 py-8 sm:py-10">
      <div className="mb-8">
        <Text as="h1" variant="h2" className="mb-2">
          Webhook Event Logs
        </Text>
        <Text as="p" variant="muted">
          Monitor webhook deliveries, debug integration issues, and retry failed events.
        </Text>
      </div>

      <section className="mb-10">
        <Text as="h2" variant="h3" className="mb-2">
          Farmer Payment Processing
        </Text>
        <Text as="p" variant="muted" className="mb-4">
          Process farmer payments in XLM, USDC, and fiat currency options via bank transfers, crypto
          wallets, and payment apps.
        </Text>
        {paymentsError && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {paymentsError}
          </div>
        )}
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Farmer</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Amount</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Currency</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Method</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Destination</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Status</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {paymentsLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-gray-500">
                    Loading farmer payments...
                  </td>
                </tr>
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-gray-500">
                    No farmer payments found.
                  </td>
                </tr>
              ) : (
                payments.map((payment) => (
                  <tr key={payment.id}>
                    <td className="px-4 py-3 text-gray-900">{payment.farmerName}</td>
                    <td className="px-4 py-3 text-gray-900">{payment.amount.toLocaleString()}</td>
                    <td className="px-4 py-3 text-gray-700">{currencyLabels[payment.currency]}</td>
                    <td className="px-4 py-3 text-gray-700">{methodLabels[payment.method]}</td>
                    <td className="px-4 py-3 text-gray-700">{payment.destination}</td>
                    <td className="px-4 py-3 capitalize text-gray-700">{payment.status}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={payment.status === 'processing' || payment.status === 'completed'}
                        onClick={() => void handleProcessPayment(payment.id)}
                      >
                        Process
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-10">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <Text as="h2" variant="h3">
            Public API &amp; Offset Webhook Subscriptions
          </Text>
          <Link
            href="/api-docs"
            className="text-sm font-medium text-blue-600 hover:text-blue-700 hover:underline"
          >
            View API documentation
          </Link>
        </div>
        <Text as="p" variant="muted" className="mb-4">
          External integrations receive verified credit, project approval, retirement, price, and
          project status notifications through signed webhooks. Manage subscriptions below.
        </Text>
        <WebhookSubscriptionsManager
          subscriptions={subscriptions}
          catalogEvents={catalogEvents}
          loading={loadingWebhooks}
          onCreate={handleCreateSubscription}
          onUpdate={handleUpdateSubscription}
          onRotateSecret={handleRotateSecret}
          onTestPing={handleTestPing}
          onDelete={handleDeleteSubscription}
        />
      </section>

      {eventsError && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {eventsError}
        </div>
      )}

      {eventsLoading ? (
        <div className="rounded-lg border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
          Loading webhook events...
        </div>
      ) : (
        <WebhookEventLogsViewer
          events={webhookEvents}
          onRetryEvent={handleRetryWebhook}
          onRefresh={loadWebhookData}
          enableRealtime={true}
        />
      )}
    </div>
  );
}
