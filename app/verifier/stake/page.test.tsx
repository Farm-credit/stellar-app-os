import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import VerifierStakePage from './page';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
};

jest.mock('@/contexts/ToastContext', () => ({
  useToast: () => mockToast,
}));

const mockWallet = {
  address: 'GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF',
  connected: true,
  connect: jest.fn(),
  disconnect: jest.fn(),
  signTransaction: jest.fn(),
};

jest.mock('@/contexts/WalletContext', () => ({
  useWallet: () => mockWallet,
}));

const mockStakingHook = {
  lockedCollateral: '1500.0000000',
  apy: 12.5,
  lockupEndsAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString(),
  isLocked: true,
  isLoading: false,
  error: null as string | null,
  deposit: jest.fn(),
  withdraw: jest.fn(),
  refresh: jest.fn(),
};

jest.mock('@/hooks/useVerifierStaking', () => ({
  useVerifierStaking: () => mockStakingHook,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

beforeEach(() => {
  jest.clearAllMocks();
  mockStakingHook.lockedCollateral = '1500.0000000';
  mockStakingHook.apy = 12.5;
  mockStakingHook.lockupEndsAt = new Date(
    Date.now() + 1000 * 60 * 60 * 24 * 30,
  ).toISOString();
  mockStakingHook.isLocked = true;
  mockStakingHook.isLoading = false;
  mockStakingHook.error = null;
  mockStakingHook.deposit.mockResolvedValue({ success: true });
  mockStakingHook.withdraw.mockResolvedValue({ success: true });
  mockWallet.connected = true;
  mockWallet.address = 'GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF';
});

afterAll(() => {
  consoleWarnSpy.mockRestore();
  consoleErrorSpy.mockRestore();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VerifierStakePage', () => {
  describe('locked collateral and APY display', () => {
    it('renders the locked collateral amount', () => {
      render(<VerifierStakePage />);
      expect(screen.getByText(/1,?500(\.0+)?/)).toBeInTheDocument();
    });

    it('renders the APY percentage', () => {
      render(<VerifierStakePage />);
      expect(screen.getByText(/12\.5\s*%/)).toBeInTheDocument();
    });

    it('shows a loading state while staking data is loading', () => {
      mockStakingHook.isLoading = true;
      render(<VerifierStakePage />);
      expect(
        screen.getByRole('status', { name: /loading/i }),
      ).toBeInTheDocument();
    });

    it('shows an error notification when the staking hook reports an error', () => {
      mockStakingHook.error = 'Failed to fetch staking position';
      render(<VerifierStakePage />);
      expect(
        screen.getByRole('alert'),
      ).toHaveTextContent(/failed to fetch staking position/i);
      expect(consoleWarnSpy).toHaveBeenCalled();
    });
  });

  describe('lockup countdown rendering', () => {
    it('renders a countdown when the position is locked', () => {
      render(<VerifierStakePage />);
      const countdown = screen.getByTestId('lockup-countdown');
      expect(countdown).toBeInTheDocument();
      expect(countdown).toHaveTextContent(/\d+\s*(d|h|m|s)/i);
    });

    it('shows an unlocked state when the lockup period has ended', () => {
      mockStakingHook.isLocked = false;
      mockStakingHook.lockupEndsAt = new Date(Date.now() - 1000).toISOString();
      render(<VerifierStakePage />);
      expect(screen.getByText(/unlocked/i)).toBeInTheDocument();
    });

    it('updates the countdown over time', async () => {
      jest.useFakeTimers();
      render(<VerifierStakePage />);
      const initial = screen.getByTestId('lockup-countdown').textContent;
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      const updated = screen.getByTestId('lockup-countdown').textContent;
      expect(updated).not.toEqual(initial);
      jest.useRealTimers();
    });
  });

  describe('deposit flow', () => {
    it('opens the staking modal when the deposit button is clicked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('submits a valid deposit amount through the modal', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '250' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(mockStakingHook.deposit).toHaveBeenCalledWith('250');
      });
      expect(mockToast.success).toHaveBeenCalled();
    });

    it('shows a validation error for an empty deposit amount', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/amount/i);
      });
      expect(mockStakingHook.deposit).not.toHaveBeenCalled();
    });

    it('shows a validation error for a non-positive deposit amount', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '-10' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/positive|greater/i);
      });
      expect(mockStakingHook.deposit).not.toHaveBeenCalled();
    });

    it('notifies the user and logs a warning when deposit fails', async () => {
      mockStakingHook.deposit.mockRejectedValueOnce(new Error('tx failed'));
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '100' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled();
      });
      expect(consoleWarnSpy).toHaveBeenCalled();
    });
  });

  describe('withdrawal flow', () => {
    it('opens the withdrawal modal when the withdraw button is clicked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('submits a valid withdrawal amount through the modal', async () => {
      mockStakingHook.isLocked = false;
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '500' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm withdrawal/i }));

      await waitFor(() => {
        expect(mockStakingHook.withdraw).toHaveBeenCalledWith('500');
      });
      expect(mockToast.success).toHaveBeenCalled();
    });

    it('blocks withdrawal while the position is locked', async () => {
      mockStakingHook.isLocked = true;
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '500' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm withdrawal/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/locked/i);
      });
      expect(mockStakingHook.withdraw).not.toHaveBeenCalled();
    });

    it('shows a validation error when withdrawing more than locked collateral', async () => {
      mockStakingHook.isLocked = false;
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '999999' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm withdrawal/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/insufficient|exceed/i);
      });
      expect(mockStakingHook.withdraw).not.toHaveBeenCalled();
    });

    it('notifies the user and logs a warning when withdrawal fails', async () => {
      mockStakingHook.isLocked = false;
      mockStakingHook.withdraw.mockRejectedValueOnce(new Error('tx failed'));
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw/i }));

      const input = screen.getByLabelText(/amount/i);
      fireEvent.change(input, { target: { value: '100' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm withdrawal/i }));

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled();
      });
      expect(consoleWarnSpy).toHaveBeenCalled();
    });
  });

  describe('wallet connection', () => {
    it('prompts the user to connect a wallet when disconnected', () => {
      mockWallet.connected = false;
      render(<VerifierStakePage />);
      expect(
        screen.getByRole('button', { name: /connect wallet/i }),
      ).toBeInTheDocument();
    });

    it('calls connect when the connect wallet button is clicked', () => {
      mockWallet.connected = false;
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
      expect(mockWallet.connect).toHaveBeenCalled();
    });
  });

  describe('accessibility', () => {
    it('announces validation errors via an alert role', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
      });
    });

    it('closes the modal when the close button is clicked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /close/i }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});