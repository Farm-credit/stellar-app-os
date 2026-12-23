import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import StewardRewardsPage from './page';

// Mock wallet context
const mockWalletContext = {
  address: 'GABC1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234',
  isConnected: true,
  connect: jest.fn(),
  disconnect: jest.fn(),
};

jest.mock('@/context/WalletContext', () => ({
  useWallet: () => mockWalletContext,
}));

// Mock toast context
const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
};

jest.mock('@/context/ToastContext', () => ({
  useToast: () => mockToast,
}));

// Mock credit/claim hooks
const mockClaimCredits = jest.fn();
const mockFetchUnlockedCredits = jest.fn();

jest.mock('@/hooks/useCredits', () => ({
  useUnlockedCredits: () => ({
    credits: mockFetchUnlockedCredits(),
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
  useClaimCredits: () => ({
    claimCredits: mockClaimCredits,
    isClaiming: false,
    error: null,
  }),
}));

describe('StewardRewardsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWalletContext.address = 'GABC1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234';
    mockWalletContext.isConnected = true;
    mockFetchUnlockedCredits.mockReturnValue({
      unlocked: '1500',
      total: '5000',
      pending: '3500',
      currency: 'CARBON',
    });
  });

  it('renders unlocked balance when wallet is connected', () => {
    render(<StewardRewardsPage />);
    expect(screen.getByText(/1,?500/)).toBeInTheDocument();
    expect(screen.getByText(/CARBON/i)).toBeInTheDocument();
  });

  it('shows empty state when no unlocked credits are available', () => {
    mockFetchUnlockedCredits.mockReturnValue({
      unlocked: '0',
      total: '0',
      pending: '0',
      currency: 'CARBON',
    });
    render(<StewardRewardsPage />);
    expect(screen.getByText(/no unlocked credits/i)).toBeInTheDocument();
  });

  it('shows disconnected wallet state and prompts to connect', () => {
    mockWalletContext.isConnected = false;
    mockWalletContext.address = '';
    render(<StewardRewardsPage />);
    expect(screen.getByText(/connect your wallet/i)).toBeInTheDocument();
    const connectButton = screen.getByRole('button', { name: /connect/i });
    fireEvent.click(connectButton);
    expect(mockWalletContext.connect).toHaveBeenCalledTimes(1);
  });

  it('successfully claims credits and shows toast notification', async () => {
    mockClaimCredits.mockResolvedValue({ success: true, txHash: '0xabc123' });
    render(<StewardRewardsPage />);
    const claimButton = screen.getByRole('button', { name: /claim/i });
    fireEvent.click(claimButton);
    await waitFor(() => {
      expect(mockClaimCredits).toHaveBeenCalledTimes(1);
      expect(mockToast.success).toHaveBeenCalled();
    });
  });

  it('handles claim error and logs console warning', async () => {
    const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockClaimCredits.mockRejectedValue(new Error('Transaction failed'));
    render(<StewardRewardsPage />);
    const claimButton = screen.getByRole('button', { name: /claim/i });
    fireEvent.click(claimButton);
    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalled();
    });
    consoleWarnSpy.mockRestore();
  });

  it('disables claim button when unlocked balance is zero', () => {
    mockFetchUnlockedCredits.mockReturnValue({
      unlocked: '0',
      total: '1000',
      pending: '1000',
      currency: 'CARBON',
    });
    render(<StewardRewardsPage />);
    const claimButton = screen.queryByRole('button', { name: /claim/i });
    if (claimButton) {
      expect(claimButton).toBeDisabled();
    }
  });
});