import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { getSponsorForestPortfolio } from '@/lib/portfolio/sponsor-forest-source';
import { SponsorImpactHub } from './SponsorImpactHub';
import { useWalletContext } from '@/contexts/WalletContext';

vi.mock('@/contexts/WalletContext', () => ({
  useWalletContext: vi.fn(),
}));

vi.mock('next/dynamic', () => ({
  default: () => {
    const MockDynamic = () => <div data-testid="mock-leaflet" />;
    return MockDynamic;
  },
}));

vi.mock('./ImpactReportsTab', () => ({
  ImpactReportsTab: ({ sponsorAddress }: { sponsorAddress: string }) => (
    <div data-testid="impact-reports-tab" data-sponsor-address={sponsorAddress}>
      Impact Reports for {sponsorAddress}
    </div>
  ),
}));

const mockUseWalletContext = vi.mocked(useWalletContext);
const mockConnect = vi.fn();

const baseWalletContext = {
  wallet: null,
  connect: mockConnect,
  disconnect: vi.fn(),
  switchNetwork: vi.fn(),
  refreshBalance: vi.fn(),
  signTransaction: vi.fn(),
  isLoading: false,
  error: null,
  loadPersistedConnection: vi.fn(),
};

describe('SponsorImpactHub', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const address = new URL(input, 'http://localhost').searchParams.get('sponsor') ?? '';
      return { ok: true, json: async () => getSponsorForestPortfolio(address) };
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('renders a connect wallet prompt and hides sponsor stats when unauthenticated', () => {
    mockUseWalletContext.mockReturnValue(baseWalletContext);

    render(<SponsorImpactHub />);

    expect(
      screen.getByRole('heading', { name: /connect your wallet to view sponsor impact/i })
    ).toBeInTheDocument();
    expect(screen.queryByText(/trees sponsored/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^overview$/i })).not.toBeInTheDocument();

    const connectBtn = screen.getByRole('button', { name: /connect wallet/i });
    fireEvent.click(connectBtn);
    expect(mockConnect).toHaveBeenCalledWith('freighter');
  });

  it('renders sponsor hub and passes authenticated wallet publicKey to ImpactReportsTab', async () => {
    const publicKey = 'GAUTHENTICATEDSPONSOR1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    mockUseWalletContext.mockReturnValue({
      ...baseWalletContext,
      wallet: {
        type: 'freighter',
        publicKey,
        network: 'testnet',
        isConnected: true,
        balance: { xlm: '100', usdc: '50' },
      },
    });

    render(<SponsorImpactHub />);

    expect(
      screen.queryByText(/connect your wallet to view sponsor impact/i)
    ).not.toBeInTheDocument();
    expect(await screen.findByText(/no attributed trees are available/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /impact reports/i }));

    const reportsTab = screen.getByTestId('impact-reports-tab');
    expect(reportsTab).toHaveAttribute('data-sponsor-address', publicKey);
  });

  it('supports project drill-down without including unrelated trees', async () => {
    mockUseWalletContext.mockReturnValue(baseWalletContext);
    render(<SponsorImpactHub initialTab="portfolio" sponsorAddress="GCAWKY2T5OBVWRJZXYY6M7O63H4NPRW5Z2UJV3X7O7WJZL6QT6E342DT" />);
    expect(await screen.findByText(/demo registry records only/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Northern Savanna Reforestation' }));
    expect(screen.getByRole('link', { name: 'HRV-2024-0001' })).toHaveAttribute('href', '/trees/tree-001');
    expect(screen.queryByRole('link', { name: 'HRV-2024-0005' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All projects' }));
    expect(screen.getByRole('button', { name: 'Central Belt Afforestation' })).toBeInTheDocument();
  });

  it('allows an explicit sponsorAddress prop when wallet is not connected', () => {
    mockUseWalletContext.mockReturnValue(baseWalletContext);

    const explicitAddress = 'GEXPLICITSPONSOR1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234';
    render(<SponsorImpactHub initialTab="reports" sponsorAddress={explicitAddress} />);

    expect(
      screen.queryByText(/connect your wallet to view sponsor impact/i)
    ).not.toBeInTheDocument();
    const reportsTab = screen.getByTestId('impact-reports-tab');
    expect(reportsTab).toHaveAttribute('data-sponsor-address', explicitAddress);
  });
});
