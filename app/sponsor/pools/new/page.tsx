'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Address,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';

// ---------------------------------------------------------------------------
// Types & constants
// ---------------------------------------------------------------------------

type CreditType = 'CARBON' | 'BIODIVERSITY' | 'WATER' | 'SOIL';

interface FormState {
  name: string;
  matchRatio: string;
  fundingAmount: string;
  deadline: string;
  creditType: CreditType;
}

interface FieldErrors {
  name?: string;
  matchRatio?: string;
  fundingAmount?: string;
  deadline?: string;
  creditType?: string;
}

interface SuccessResult {
  txHash: string;
  poolId: string | null;
}

const CREDIT_TYPES: { value: CreditType; label: string; description: string }[] = [
  { value: 'CARBON', label: 'Carbon Credits', description: 'Verified carbon sequestration impact' },
  { value: 'BIODIVERSITY', label: 'Biodiversity Credits', description: 'Habitat & species restoration' },
  { value: 'WATER', label: 'Water Credits', description: 'Watershed & aquifer restoration' },
  { value: 'SOIL', label: 'Soil Credits', description: 'Regenerative soil health' },
];

const RATIO_PATTERN = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/;

const INITIAL_FORM: FormState = {
  name: '',
  matchRatio: '1:1',
  fundingAmount: '',
  deadline: '',
  creditType: 'CARBON',
};

// ---------------------------------------------------------------------------
// Validation helpers (exported for tests)
// ---------------------------------------------------------------------------

export function parseRatio(value: string): { lead: number; match: number } | null {
  const match = RATIO_PATTERN.exec(value ?? '');
  if (!match) return null;
  const lead = Number(match[1]);
  const matchValue = Number(match[2]);
  if (!Number.isFinite(lead) || !Number.isFinite(matchValue)) return null;
  if (lead <= 0 || matchValue <= 0) return null;
  return { lead, match: matchValue };
}

export function validateForm(form: FormState, now: Date = new Date()): FieldErrors {
  const errors: FieldErrors = {};

  const name = form.name.trim();
  if (!name) {
    errors.name = 'Pool name is required.';
  } else if (name.length < 3) {
    errors.name = 'Pool name must be at least 3 characters.';
  } else if (name.length > 80) {
    errors.name = 'Pool name must be 80 characters or fewer.';
  }

  if (!parseRatio(form.matchRatio)) {
    errors.matchRatio = 'Enter a valid ratio such as 1:1 or 2:1 (both sides must be positive).';
  }

  const amount = Number(form.fundingAmount);
  if (!form.fundingAmount.trim()) {
    errors.fundingAmount = 'Funding amount is required.';
  } else if (!Number.isFinite(amount)) {
    errors.fundingAmount = 'Funding amount must be a number.';
  } else if (amount <= 0) {
    errors.fundingAmount = 'Funding amount must be greater than zero.';
  }

  if (!form.deadline) {
    errors.deadline = 'A deadline is required.';
  } else {
    const deadlineDate = new Date(form.deadline);
    if (Number.isNaN(deadlineDate.getTime())) {
      errors.deadline = 'Deadline is not a valid date.';
    } else if (deadlineDate.getTime() <= now.getTime()) {
      errors.deadline = 'Deadline must be in the future.';
    }
  }

  if (!CREDIT_TYPES.some((c) => c.value === form.creditType)) {
    errors.creditType = 'Select a valid credit type.';
  }

  return errors;
}

// ---------------------------------------------------------------------------
// Soroban helpers
// ---------------------------------------------------------------------------

function getEnvConfig() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
  const networkPassphrase =
    process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;
  const poolAddress = process.env.NEXT_PUBLIC_COMMUNITY_POOL_ADDRESS || '';
  const tokenAddress = process.env.NEXT_PUBLIC_CREDIT_TOKEN_ADDRESS || '';
  return { rpcUrl, networkPassphrase, poolAddress, tokenAddress };
}

function toStroops(amount: number): bigint {
  // 7 decimal places (Stellar asset precision)
  return BigInt(Math.round(amount * 10_000_000));
}

async function submitMatchingPool(params: {
  name: string;
  lead: number;
  match: number;
  fundingAmount: number;
  deadline: Date;
  creditType: CreditType;
  signer: string;
}): Promise<SuccessResult> {
  const { rpcUrl, networkPassphrase, poolAddress, tokenAddress } = getEnvConfig();

  if (!poolAddress) {
    throw new Error(
      'Matching pool contract address is not configured (NEXT_PUBLIC_COMMUNITY_POOL_ADDRESS).',
    );
  }
  if (!tokenAddress) {
    throw new Error(
      'Credit token address is not configured (NEXT_PUBLIC_CREDIT_TOKEN_ADDRESS).',
    );
  }

  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(poolAddress);
  const sourceAccount = await server.getAccount(params.signer);

  const deadlineUnix = BigInt(Math.floor(params.deadline.getTime() / 1000));

  const tx = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      contract.call(
        'create_matching_pool',
        Address.fromString(params.signer).toScVal(),
        nativeToScVal(params.name, { type: 'string' }),
        nativeToScVal(params.lead, { type: 'u32' }),
        nativeToScVal(params.match, { type: 'u32' }),
        nativeToScVal(toStroops(params.fundingAmount), { type: 'i128' }),
        nativeToScVal(deadlineUnix, { type: 'u64' }),
        nativeToScVal(params.creditType, { type: 'string' }),
        Address.fromString(tokenAddress).toScVal(),
      ),
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);

  // Sign via Freighter (or any injected Stellar wallet)
  const stellar = (globalThis as unknown as { freighterApi?: any }).freighterApi;
  if (!stellar?.signTransaction) {
    throw new Error('No Stellar wallet found. Install Freighter to sign the transaction.');
  }

  const signed = await stellar.signTransaction(prepared.toXDR(), {
    networkPassphrase,
    address: params.signer,
  });

  const signedXdr: string = typeof signed === 'string' ? signed : signed.signedTxXdr;
  const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);

  const sendResponse = await server.sendTransaction(signedTx);
  if (sendResponse.status === 'ERROR') {
    throw new Error('Transaction submission failed on the network.');
  }

  // Poll for confirmation
  let finalStatus = sendResponse.status;
  let attempts = 0;
  while (finalStatus === 'PENDING' || finalStatus === 'NOT_FOUND') {
    if (attempts++ > 30) {
      throw new Error('Timed out waiting for transaction confirmation.');
    }
    await new Promise((r) => setTimeout(r, 1000));
    const result = await server.getTransaction(sendResponse.hash);
    finalStatus = result.status as typeof finalStatus;
    if (result.status === 'SUCCESS') {
      let poolId: string | null = null;
      try {
        const retval = (result as { returnValue?: unknown }).returnValue;
        if (retval) {
          const native = scValToNative(retval as never);
          poolId = native != null ? String(native) : null;
        }
      } catch {
        poolId = null;
      }
      return { txHash: sendResponse.hash, poolId };
    }
    if (result.status === 'FAILED') {
      throw new Error('Transaction failed on-chain.');
    }
  }

  return { txHash: sendResponse.hash, poolId: null };
}

// ---------------------------------------------------------------------------
// Error boundary
// ---------------------------------------------------------------------------

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class PoolCreationErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected error.' };
  }

  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error('Matching pool creation error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-6 text-red-800">
          <h2 className="text-lg font-semibold">Something went wrong</h2>
          <p className="mt-2 text-sm">{this.state.message}</p>
          <button
            type="button"
            className="mt-4 rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
            onClick={() => this.setState({ hasError: false, message: '' })}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

function MatchingPoolForm() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [success, setSuccess] = useState<SuccessResult | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const minDeadline = useMemo(() => {
    const d = new Date(Date.now() + 60_000);
    return d.toISOString().slice(0, 16);
  }, []);

  const updateField = useCallback(
    <K extends keyof FormState>(key: K, value: FormState[K]) => {
      setForm((prev) => ({ ...prev, [key]: value }));
      setErrors((prev) => ({ ...prev, [key]: undefined }));
      setSubmitError(null);
    },
    [],
  );

  const connectWallet = useCallback(async () => {
    setConnecting(true);
    setSubmitError(null);
    try {
      const stellar = (globalThis as unknown as { freighterApi?: any }).freighterApi;
      if (!stellar?.requestAccess) {
        throw new Error('No Stellar wallet found. Install Freighter to continue.');
      }
      const access = await stellar.requestAccess();
      const address: string = typeof access === 'string' ? access : access?.address;
      if (!address) throw new Error('Wallet did not return an address.');
      setWalletAddress(address);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to connect wallet.');
    } finally {
      setConnecting(false);
    }
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setSubmitError(null);
      setSuccess(null);

      const validation = validateForm(form);
      setErrors(validation);
      if (Object.keys(validation).length > 0) return;

      if (!walletAddress) {
        setSubmitError('Connect your Stellar wallet before creating a pool.');
        return;
      }

      const ratio = parseRatio(form.matchRatio);
      if (!ratio) return;

      setSubmitting(true);
      try {
        const result = await submitMatchingPool({
          name: form.name.trim(),
          lead: ratio.lead,
          match: ratio.match,
          fundingAmount: Number(form.fundingAmount),
          deadline: new Date(form.deadline),
          creditType: form.creditType,
          signer: walletAddress,
        });
        setSuccess(result);
        setForm(INITIAL_FORM);
      } catch (err) {
        setSubmitError(
          err instanceof Error ? err.message : 'Failed to create matching pool. Please try again.',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [form, walletAddress],
  );

  useEffect(() => {
    // Clear success banner after a while
    if (!success) return;
    const t = setTimeout(() => setSuccess(null), 15_000);
    return () => clearTimeout(t);
  }, [success]);

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Create a Matching Pool</h1>
        <p className="mt-2 text-sm text-gray-600">
          Configure a co-sponsorship matching pool to amplify community credit purchases. For
          example, a 1:1 ratio matches every credit purchased by the community with an equal
          contribution from your pool.
        </p>
      </header>

      {!walletAddress ? (
        <div className="mb-6 flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 p-4">
          <span className="text-sm text-gray-700">Connect your Stellar wallet to continue.</span>
          <button
            type="button"
            onClick={connectWallet}
            disabled={connecting}
            className="inline-flex items-center gap-2 rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {connecting && (
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"
              />
            )}
            {connecting ? 'Connecting…' : 'Connect Wallet'}
          </button>
        </div>
      ) : (
        <div className="mb-6 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          Connected as <span className="font-mono">{walletAddress}</span>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="mb-6 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-emerald-900"
        >
          <h2 className="font-semibold">Matching pool created successfully</h2>
          <p className="mt-1 text-sm">
            Transaction hash:{' '}
            <span className="break-all font-mono">{success.txHash}</span>
          </p>
          {success.poolId && (
            <p className="mt-1 text-sm">
              Pool ID: <span className="font-mono">{success.poolId}</span>
            </p>
          )}
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800"
        >
          {submitError}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {/* Pool name */}
        <div>
          <label htmlFor="pool-name" className="block text-sm font-medium text-gray-700">
            Pool name
          </label>
          <input
            id="pool-name"
            name="name"
            type="text"
            value={form.name}
            onChange={(e) => updateField('name', e.target.value)}
            placeholder="e.g. Riverside Restoration Match"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'pool-name-error' : undefined}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          {errors.name && (
            <p id="pool-name-error" className="mt-1 text-sm text-red-600">
              {errors.name}
            </p>
          )}
        </div>

        {/* Match ratio */}
        <div>
          <label htmlFor="match-ratio" className="block text-sm font-medium text-gray-700">
            Match ratio
          </label>
          <input
            id="match-ratio"
            name="matchRatio"
            type="text"
            inputMode="decimal"
            value={form.matchRatio}
            onChange={(e) => updateField('matchRatio', e.target.value)}
            placeholder="1:1"
            aria-invalid={Boolean(errors.matchRatio)}
            aria-describedby={errors.matchRatio ? 'match-ratio-error' : 'match-ratio-hint'}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <p id="match-ratio-hint" className="mt-1 text-xs text-gray-500">
            Lead : community ratio. 1:1 matches every community credit one-for-one.
          </p>
          {errors.matchRatio && (
            <p id="match-ratio-error" className="mt-1 text-sm text-red-600">
              {errors.matchRatio}
            </p>
          )}
        </div>

        {/* Funding amount */}
        <div>
          <label htmlFor="funding-amount" className="block text-sm font-medium text-gray-700">
            Funding amount
          </label>
          <input
            id="funding-amount"
            name="fundingAmount"
            type="number"
            min="0"
            step="any"
            value={form.fundingAmount}
            onChange={(e) => updateField('fundingAmount', e.target.value)}
            placeholder="10000"
            aria-invalid={Boolean(errors.fundingAmount)}
            aria-describedby={errors.fundingAmount ? 'funding-amount-error' : undefined}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          {errors.fundingAmount && (
            <p id="funding-amount-error" className="mt-1 text-sm text-red-600">
              {errors.fundingAmount}
            </p>
          )}
        </div>

        {/* Deadline */}
        <div>
          <label htmlFor="deadline" className="block text-sm font-medium text-gray-700">
            Deadline
          </label>
          <input
            id="deadline"
            name="deadline"
            type="datetime-local"
            min={minDeadline}
            value={form.deadline}
            onChange={(e) => updateField('deadline', e.target.value)}
            aria-invalid={Boolean(errors.deadline)}
            aria-describedby={errors.deadline ? 'deadline-error' : undefined}
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          {errors.deadline && (
            <p id="deadline-error" className="mt-1 text-sm text-red-600">
              {errors.deadline}
            </p>
          )}
        </div>

        {/* Credit type */}
        <fieldset>
          <legend className="block text-sm font-medium text-gray-700">Target credit type</legend>
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {CREDIT_TYPES.map((ct) => (
              <label
                key={ct.value}
                className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm ${
                  form.creditType === ct.value
                    ? 'border-emerald-500 bg-emerald-50'
                    : 'border-gray-300 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="creditType"
                  value={ct.value}
                  checked={form.creditType === ct.value}
                  onChange={() => updateField('creditType', ct.value)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium text-gray-900">{ct.label}</span>
                  <span className="block text-xs text-gray-500">{ct.description}</span>
                </span>
              </label>
            ))}
          </div>
          {errors.creditType && (
            <p className="mt-1 text-sm text-red-600">{errors.creditType}</p>
          )}
        </fieldset>

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => {
              setForm(INITIAL_FORM);
              setErrors({});
              setSubmitError(null);
            }}
            disabled={submitting}
            className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
          >
            Reset
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {submitting && (
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"
              />
            )}
            {submitting ? 'Creating pool…' : 'Create Matching Pool'}
          </button>
        </div>
      </form>
    </main>
  );
}

export default function NewMatchingPoolPage() {
  return (
    <PoolCreationErrorBoundary>
      <MatchingPoolForm />
    </PoolCreationErrorBoundary>
  );
}