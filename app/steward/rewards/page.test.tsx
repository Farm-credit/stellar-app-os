import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StewardRewardsPage from './page';

const testState = vi.hoisted(() => ({
  wallet: {
    publicKey: 'GABC1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234',
    isConnected: true,
    type: 'freighter' as const,
    network: 'testnet',
    balance: '0',
  },
  connect: vi.fn(),
  signTransaction: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    contract: vi.fn(),
  },
  claimCredits: vi.fn(),
  refetch: vi.fn(),
  useUnlockedCredits: vi.fn(),
  useClaimCredits: vi.fn(),
}));

vi.mock('@/contexts/WalletContext', () => ({
  useWalletContext: () => ({
    wallet: testState.wallet,
    connect: testState.connect,
    signTransaction: testState.signTransaction,
  }),
}));

vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ toast: testState.toast }),
}));

vi.mock('@/hooks/useCredits', () => ({
  useUnlockedCredits: testState.useUnlockedCredits,
  useClaimCredits: testState.useClaimCredits,
}));

const CONNECTED_ADDRESS = 'GABC1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234';

function setCredits(
  credits: {
    unlocked: string;
    pending?: string;
    totalClaimed?: string;
    total?: string;
    currency?: string;
  } | null
) {
  testState.useUnlockedCredits.mockReturnValue({
    credits: credits
      ? {
          pending: '0',
          totalClaimed: '0',
          currency: 'CARBON',
          ...credits,
        }
      : null,
    isLoading: false,
    error: null,
    refetch: testState.refetch,
  });
}

function setClaimMock(
  overrides: Partial<{
    claimCredits: (...args: unknown[]) => Promise<{ success: boolean; txHash: string }>;
    isClaiming: boolean;
  }> = {}
) {
  testState.useClaimCredits.mockReturnValue({
    claimCredits: testState.claimCredits,
    isClaiming: false,
    error: null,
    ...overrides,
  });
}

describe('StewardRewardsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testState.wallet = {
      publicKey: CONNECTED_ADDRESS,
      isConnected: true,
      type: 'freighter',
      network: 'testnet',
      balance: '0',
    };
    testState.refetch.mockResolvedValue(undefined);
    testState.connect.mockResolvedValue(undefined);
    setCredits({
      unlocked: '1500',
      pending: '3500',
      totalClaimed: '5000',
      currency: 'CARBON',
    });
    setClaimMock();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the unlocked balance and breakdown when wallet is connected', () => {
    render(<StewardRewardsPage />);

    expect(screen.getByText(/1,?500/)).toBeInTheDocument();
    expect(screen.getAllByText(/CARBON/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/pending verification/i)).toBeInTheDocument();
    expect(screen.getByText(/3,?500 CARBON/i)).toBeInTheDocument();
    expect(screen.getByText(/total claimed/i)).toBeInTheDocument();
    expect(screen.getByText(/5,?000 CARBON/i)).toBeInTheDocument();
  });

  it('shows empty state and disables claiming when unlocked balance is zero', () => {
    setCredits({
      unlocked: '0',
      pending: '1000',
      totalClaimed: '0',
      currency: 'CARBON',
    });

    render(<StewardRewardsPage />);

    expect(screen.getByText(/no unlocked credits to claim/i)).toBeInTheDocument();
    const claimButton = screen.getByRole('button', { name: /claim credits/i });
    expect(claimButton).toBeDisabled();
  });

  it('shows a loading indicator while credits are being fetched', () => {
    testState.useUnlockedCredits.mockReturnValue({
      credits: null,
      isLoading: true,
      error: null,
      refetch: testState.refetch,
    });

    render(<StewardRewardsPage />);

    expect(screen.getByRole('status')).toHaveTextContent(/loading your credits/i);
  });

  it('shows a load error alert when the credits query fails', () => {
    testState.useUnlockedCredits.mockReturnValue({
      credits: null,
      isLoading: false,
      error: 'Unable to load your unlocked CARBON credits.',
      refetch: testState.refetch,
    });

    render(<StewardRewardsPage />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      /unable to load your unlocked carbon credits/i
    );
  });

  it('prompts disconnected users to connect and calls connect on click', () => {
    testState.wallet = {
      ...testState.wallet,
      publicKey: null as unknown as string,
      isConnected: false,
    };

    render(<StewardRewardsPage />);

    expect(screen.getByText(/connect your stellar wallet/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
    expect(testState.connect).toHaveBeenCalledTimes(1);
    expect(testState.connect).toHaveBeenCalledWith('freighter');
  });

  it('claims unlocked credits, notifies the user, and refetches the balance', async () => {
    testState.claimCredits.mockResolvedValue({ success: true, txHash: '0xabc123' });

    render(<StewardRewardsPage />);
    fireEvent.click(screen.getByRole('button', { name: /claim credits/i }));

    await waitFor(() => {
      expect(testState.claimCredits).toHaveBeenCalledTimes(1);
    });
    expect(testState.claimCredits).toHaveBeenCalledWith('1500');
    await waitFor(() => {
      expect(testState.toast.success).toHaveBeenCalled();
    });
    expect(testState.refetch).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/0xabc123/i)).toBeInTheDocument();
  });

  it('handles claim errors with an error toast, alert, and console warning', async () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    testState.claimCredits.mockRejectedValue(new Error('Transaction failed'));

    render(<StewardRewardsPage />);
    fireEvent.click(screen.getByRole('button', { name: /claim credits/i }));

    await waitFor(() => {
      expect(testState.toast.error).toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/transaction failed/i);
    expect(testState.refetch).not.toHaveBeenCalled();
  });

  it('shows a pending label while a claim is in flight', () => {
    setClaimMock({ isClaiming: true });

    render(<StewardRewardsPage />);

    const button = screen.getByRole('button', { name: /claiming/i });
    expect(button).toBeDisabled();
  });
});
