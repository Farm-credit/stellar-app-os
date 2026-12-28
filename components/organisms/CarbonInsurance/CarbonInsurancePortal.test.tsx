import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { CarbonInsurancePortal } from './CarbonInsurancePortal';
import type {
  InsurancePlot,
  InsurancePolicy,
  InsurancePoolMetrics,
  LossClaim,
  PremiumQuote,
} from '@/lib/insurance/types';

const HOLDER = 'sponsor@example.org';

const PLOT: InsurancePlot = {
  id: 'plot-amazon-001',
  projectId: 'proj-001',
  name: 'Amazon Basin Reforestation Plot A',
  region: 'Pará',
  country: 'Brazil',
  areaHectares: 420,
  treeCount: 38_400,
  species: 'Mixed native',
  plantedAt: '2023-02-15',
  verificationStatus: 'Verra (VCS)',
  riskRating: 'Medium',
  insurableValueUsd: 1_250_000,
  status: 'active',
};

const POOL: InsurancePoolMetrics = {
  totalCapitalUsd: 2_005_000,
  reservedUsd: 80_000,
  availableUsd: 1_925_000,
  outstandingCoverageUsd: 100_000,
  utilizationRatio: 0.0399,
  reserveBackingRatio: 25.0625,
  reserveBackingPercent: 2506.3,
  activePolicies: 1,
  openClaims: 0,
  paidClaims: 0,
  healthy: true,
  updatedAt: '2026-05-01T12:00:00.000Z',
};

const QUOTE: PremiumQuote = {
  plotId: PLOT.id,
  plotName: PLOT.name,
  coverageAmountUsd: 100_000,
  premiumBps: 500,
  premiumAmountUsd: 5_000,
  guaranteedPayoutBps: 8_000,
  guaranteedPayoutUsd: 80_000,
  reserveRequiredUsd: 80_000,
  maxCoverageUsd: 937_500,
  availableReserveUsd: 1_925_000,
  canBind: true,
  termDays: 365,
  quotedAt: '2026-05-01T12:00:00.000Z',
  expiresAt: '2026-05-01T12:15:00.000Z',
};

const POLICY: InsurancePolicy = {
  id: 'POL-000001',
  plotId: PLOT.id,
  plotName: PLOT.name,
  holder: HOLDER,
  coverageAmountUsd: 100_000,
  premiumPaidUsd: 5_000,
  guaranteedPayoutUsd: 80_000,
  reservedAmountUsd: 80_000,
  status: 'active',
  purchasedAt: '2026-05-01T12:00:00.000Z',
  expiresAt: '2027-05-01T12:00:00.000Z',
};

const CLAIM: LossClaim = {
  id: 'CLM-000001',
  policyId: POLICY.id,
  holder: HOLDER,
  plotId: PLOT.id,
  plotName: PLOT.name,
  lossType: 'drought',
  incidentDate: '2026-06-01',
  description: 'Prolonged drought killed the newly planted seedlings in the eastern block.',
  evidence: [
    {
      id: 'CLM-000001-DOC-1',
      fileName: 'field-report.pdf',
      fileUrl: 'https://example.org/field-report.pdf',
      uploadedAt: '2026-07-01T12:00:00.000Z',
    },
  ],
  status: 'submitted',
  payoutAmountUsd: 0,
  submittedAt: '2026-07-01T12:00:00.000Z',
  updatedAt: '2026-07-01T12:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function stubFetch(options: { policies?: InsurancePolicy[]; claims?: LossClaim[] } = {}) {
  const policies = [...(options.policies ?? [])];
  const claims = [...(options.claims ?? [])];
  const fetchMock = vi.fn((input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';

    if (method === 'POST' && url.includes('/api/insurance/quotes')) {
      return Promise.resolve(jsonResponse({ quote: QUOTE }));
    }
    if (method === 'POST' && url.includes('/api/insurance/policies')) {
      policies.push(POLICY);
      return Promise.resolve(jsonResponse({ policy: POLICY }, 201));
    }
    if (method === 'POST' && url.includes('/api/insurance/claims')) {
      claims.push(CLAIM);
      return Promise.resolve(jsonResponse({ claim: CLAIM }, 201));
    }
    if (url.includes('/api/insurance/plots')) {
      return Promise.resolve(jsonResponse({ plots: [PLOT] }));
    }
    if (url.includes('/api/insurance/pool')) {
      return Promise.resolve(jsonResponse({ pool: POOL }));
    }
    if (url.includes('/api/insurance/policies')) {
      return Promise.resolve(jsonResponse({ policies }));
    }
    if (url.includes('/api/insurance/claims')) {
      return Promise.resolve(jsonResponse({ claims }));
    }
    return Promise.resolve(jsonResponse({ error: `unhandled ${method} ${url}` }, 500));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CarbonInsurancePortal (#2014)', () => {
  it('shows pool utilization and reserve backing', async () => {
    stubFetch();
    render(<CarbonInsurancePortal />);

    await waitFor(() => {
      expect(screen.getByTestId('insurance-pool-utilization')).toHaveTextContent('4.0%');
    });
    expect(screen.getByTestId('insurance-pool-backing')).toHaveTextContent('2506% backed');
    expect(screen.getByText('Amazon Basin Reforestation Plot A — Medium risk')).toBeInTheDocument();
  });

  it('quotes a premium and binds coverage', async () => {
    const fetchMock = stubFetch();
    render(<CarbonInsurancePortal />);

    await waitFor(() => {
      expect(screen.getByLabelText(/active reforestation plot/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/sponsor email or stellar address/i), {
      target: { value: HOLDER },
    });
    fireEvent.change(screen.getByLabelText(/coverage amount/i), {
      target: { value: '100000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /get premium quote/i }));

    await waitFor(() => {
      expect(screen.getByTestId('insurance-quote-premium')).toHaveTextContent('$5,000.00');
    });

    fireEvent.click(screen.getByRole('button', { name: /bind coverage/i }));

    await waitFor(() => {
      expect(screen.getByTestId('insurance-message')).toHaveTextContent(/coverage bound/i);
    });
    expect(screen.getByTestId('insurance-policy-list')).toHaveTextContent('POL-000001');

    const bindCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input).includes('/api/insurance/policies') &&
        (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(JSON.parse(String((bindCall![1] as RequestInit).body))).toEqual({
      holder: HOLDER,
      plotId: PLOT.id,
      coverageAmountUsd: 100_000,
    });
  });

  it('files a documented claim and lists its payout status', async () => {
    const fetchMock = stubFetch({ policies: [POLICY] });
    render(<CarbonInsurancePortal />);

    fireEvent.change(screen.getByLabelText(/sponsor email or stellar address/i), {
      target: { value: HOLDER },
    });
    fireEvent.click(screen.getByRole('button', { name: /load my policies/i }));

    await waitFor(() => {
      expect(screen.getByTestId('insurance-policy-list')).toHaveTextContent('POL-000001');
    });

    fireEvent.change(screen.getByLabelText(/supporting document name/i), {
      target: { value: 'field-report.pdf' },
    });
    fireEvent.change(screen.getByLabelText(/supporting document url/i), {
      target: { value: 'https://example.org/field-report.pdf' },
    });
    fireEvent.change(screen.getByLabelText(/what happened/i), {
      target: {
        value: 'Prolonged drought killed the newly planted seedlings in the eastern block.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit loss claim/i }));

    await waitFor(() => {
      expect(screen.getByTestId('insurance-message')).toHaveTextContent(/claim CLM-000001/i);
    });
    expect(screen.getByTestId('insurance-claim-list')).toHaveTextContent('Submitted');

    const claimCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input).includes('/api/insurance/claims') &&
        (init as RequestInit | undefined)?.method === 'POST'
    );
    const body = JSON.parse(String((claimCall![1] as RequestInit).body));
    expect(body).toMatchObject({
      policyId: POLICY.id,
      holder: HOLDER,
      lossType: 'drought',
      evidence: [{ fileName: 'field-report.pdf', fileUrl: 'https://example.org/field-report.pdf' }],
    });
  });
});
