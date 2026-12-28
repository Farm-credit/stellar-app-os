import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import VerifierStakePage from './page';

const ADDRESS = 'GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF';

const testState = vi.hoisted(() => ({
  wallet: {
    publicKey: 'GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF' as string | null,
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
  useVerifierStake: vi.fn(),
  refresh: vi.fn(),
  register: vi.fn(),
  deposit: vi.fn(),
  unstake: vi.fn(),
  withdraw: vi.fn(),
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

vi.mock('@/hooks/useVerifierStake', () => ({
  useVerifierStake: (config: unknown) => testState.useVerifierStake(config),
}));

interface PositionOverrides {
  amount?: string;
  lockedCollateral?: string;
  lockupExpiry?: number | null;
  isRegistered?: boolean;
  minStake?: string;
  unbondings?: Array<{ amount: string; completionTime: number }>;
}

interface HookOverrides {
  position?: PositionOverrides | null;
  isLoading?: boolean;
  isSubmitting?: boolean;
  error?: string | null;
  estimatedRewards?: string;
  withdrawable?: string;
}

function futureSeconds(seconds = 30 * 24 * 60 * 60): number {
  return Math.floor(Date.now() / 1000) + seconds;
}

function setHook(overrides: HookOverrides = {}) {
  const lockupExpiry =
    overrides.position === null ? null : (overrides.position?.lockupExpiry ?? futureSeconds());
  const position =
    overrides.position === null
      ? null
      : {
          amount: '1500',
          lockedCollateral: '1500',
          lockupExpiry,
          apyBps: 1250,
          apy: 12.5,
          rewardMultiplierBps: 10_000,
          stakedAt: Math.floor(Date.now() / 1000) - 1000,
          isRegistered: true,
          minStake: '100',
          slashed: '0',
          unbondings: [],
          ...(overrides.position ?? {}),
        };
  const remainingLockupMs =
    position?.lockupExpiry != null ? Math.max(0, position.lockupExpiry * 1000 - Date.now()) : 0;

  testState.useVerifierStake.mockReturnValue({
    position,
    isLoading: overrides.isLoading ?? false,
    isSubmitting: overrides.isSubmitting ?? false,
    error: overrides.error ?? null,
    remainingLockupMs,
    isLocked: remainingLockupMs > 0,
    isUnlocked: remainingLockupMs === 0,
    estimatedRewards: overrides.estimatedRewards ?? '187.5',
    withdrawable: overrides.withdrawable ?? '0',
    nextUnbondingAt: null,
    refresh: testState.refresh,
    register: testState.register,
    deposit: testState.deposit,
    unstake: testState.unstake,
    withdraw: testState.withdraw,
  });
}

describe('VerifierStakePage', () => {
  let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    testState.wallet = {
      publicKey: ADDRESS,
      isConnected: true,
      type: 'freighter',
      network: 'testnet',
      balance: '0',
    };
    testState.connect.mockResolvedValue(undefined);
    testState.refresh.mockResolvedValue(undefined);
    testState.register.mockResolvedValue({ hash: 'reg-hash', status: 'success' });
    testState.deposit.mockResolvedValue({ hash: 'dep-hash', status: 'success' });
    testState.unstake.mockResolvedValue({ hash: 'unstake-hash', status: 'success' });
    testState.withdraw.mockResolvedValue({ hash: 'withdraw-hash', status: 'success' });
    setHook();
  });

  afterEach(() => {
    consoleWarnSpy.mockRestore();
    vi.useRealTimers();
  });

  describe('position display', () => {
    it('renders locked collateral and effective APY', () => {
      render(<VerifierStakePage />);

      expect(screen.getAllByText(/1,?500/).length).toBeGreaterThan(0);
      expect(screen.getByText(/APY: 12\.5\s*%/)).toBeInTheDocument();
      expect(screen.getByText(/187\.5/)).toBeInTheDocument();
    });

    it('shows a loading status while staking data is loading', () => {
      setHook({ isLoading: true });
      render(<VerifierStakePage />);

      expect(screen.getByRole('status', { name: /loading staking position/i })).toBeInTheDocument();
    });

    it('shows a hook error and logs a warning', () => {
      setHook({ error: 'Failed to fetch staking position' });
      render(<VerifierStakePage />);

      expect(screen.getByRole('alert')).toHaveTextContent(/failed to fetch staking position/i);
      expect(consoleWarnSpy).toHaveBeenCalled();
    });

    it('shows registration status and minimum stake when unregistered', () => {
      setHook({
        position: { isRegistered: false, amount: '0', lockedCollateral: '0', lockupExpiry: null },
      });
      render(<VerifierStakePage />);

      expect(screen.getAllByText(/not registered/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/minimum stake 100/i)).toBeInTheDocument();
    });
  });

  describe('lockup countdown', () => {
    it('renders a countdown when the lockup is active', () => {
      render(<VerifierStakePage />);

      const countdown = screen.getByTestId('lockup-countdown');
      expect(countdown).toBeInTheDocument();
      expect(countdown).toHaveTextContent(/\d+\s*(d|h|m|s)/i);
    });

    it('shows unlocked when the lockup period has elapsed', () => {
      setHook({ position: { lockupExpiry: futureSeconds(-60) } });
      render(<VerifierStakePage />);

      const countdown = screen.getByTestId('lockup-countdown');
      expect(countdown).toHaveTextContent(/unlocked/i);
    });

    it('updates the countdown over time', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      setHook({
        position: { lockupExpiry: Math.floor(Date.now() / 1000) + 90 },
      });
      render(<VerifierStakePage />);

      const initial = screen.getByTestId('lockup-countdown').textContent;
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      const updated = screen.getByTestId('lockup-countdown').textContent;
      expect(updated).not.toEqual(initial);
    });
  });

  describe('deposit flow', () => {
    it('opens the deposit modal when the deposit button is clicked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('submits a valid deposit amount through the modal', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));

      const input = screen.getByLabelText(/deposit amount/i);
      fireEvent.change(input, { target: { value: '250' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(testState.deposit).toHaveBeenCalledWith('250', 0);
      });
      expect(testState.toast.success).toHaveBeenCalled();
    });

    it('passes the selected lockup period to the deposit action', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));

      fireEvent.change(screen.getByLabelText(/deposit amount/i), {
        target: { value: '500' },
      });
      fireEvent.change(screen.getByLabelText(/lockup period/i), {
        target: { value: String(30 * 24 * 60 * 60) },
      });
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(testState.deposit).toHaveBeenCalledWith('500', 30 * 24 * 60 * 60);
      });
    });

    it('shows a validation error for an empty deposit amount', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/amount/i);
      });
      expect(testState.deposit).not.toHaveBeenCalled();
    });

    it('shows a validation error for a non-positive deposit amount', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));

      fireEvent.change(screen.getByLabelText(/deposit amount/i), {
        target: { value: '-10' },
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/positive|greater/i);
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/positive|greater/i);
      });
      expect(testState.deposit).not.toHaveBeenCalled();
    });

    it('handles deposit failure with an error toast, alert, and console warning', async () => {
      testState.deposit.mockRejectedValueOnce(new Error('tx failed'));
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));

      fireEvent.change(screen.getByLabelText(/deposit amount/i), {
        target: { value: '100' },
      });
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(testState.toast.error).toHaveBeenCalled();
      });
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(await screen.findByRole('alert')).toHaveTextContent(/tx failed/i);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('registers an unregistered verifier from the deposit modal', async () => {
      setHook({
        position: {
          isRegistered: false,
          amount: '0',
          lockedCollateral: '0',
          lockupExpiry: null,
          minStake: '100',
        },
      });
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));

      expect(screen.getByText(/not registered as a verifier/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(testState.register).toHaveBeenCalledTimes(1);
      });
      expect(testState.deposit).not.toHaveBeenCalled();
      expect(testState.toast.success).toHaveBeenCalled();
    });
  });

  describe('withdrawal flow', () => {
    it('opens the withdrawal modal when the withdraw button is clicked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('blocks withdrawal while the position is locked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));

      expect(screen.getByRole('alert')).toHaveTextContent(/locked/i);
      const confirm = screen.getByRole('button', { name: /confirm withdrawal/i });
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      expect(testState.unstake).not.toHaveBeenCalled();
    });

    it('starts unbonding for the full stake when unlocked', async () => {
      setHook({ position: { lockupExpiry: futureSeconds(-60) } });
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm withdrawal/i }));

      await waitFor(() => {
        expect(testState.unstake).toHaveBeenCalledTimes(1);
      });
      expect(testState.toast.success).toHaveBeenCalled();
    });

    it('withdraws matured unbondings', async () => {
      setHook({
        position: {
          amount: '0',
          lockedCollateral: '0',
          lockupExpiry: null,
          unbondings: [
            {
              amount: '1500',
              completionTime: Math.floor(Date.now() / 1000) - 60,
            },
          ],
        },
        withdrawable: '1500',
      });
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));
      fireEvent.click(screen.getByRole('button', { name: /withdraw matured funds/i }));

      await waitFor(() => {
        expect(testState.withdraw).toHaveBeenCalledTimes(1);
      });
      expect(testState.toast.success).toHaveBeenCalled();
    });

    it('lists pending unbondings with their remaining time', () => {
      setHook({
        position: {
          amount: '0',
          lockedCollateral: '0',
          lockupExpiry: null,
          unbondings: [
            {
              amount: '1500',
              completionTime: Math.floor(Date.now() / 1000) + 3600,
            },
          ],
        },
      });
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));

      expect(screen.getByText(/unbonding entries/i)).toBeInTheDocument();
      expect(screen.getByText(/1,500/)).toBeInTheDocument();
      expect(screen.getByText(/unlocks in/i)).toBeInTheDocument();
    });

    it('shows an empty state when there is nothing to withdraw', () => {
      setHook({
        position: {
          amount: '0',
          lockedCollateral: '0',
          lockupExpiry: null,
          unbondings: [],
        },
        withdrawable: '0',
      });
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));

      expect(screen.getByText(/no staked collateral to withdraw/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /confirm withdrawal/i })).not.toBeInTheDocument();
    });

    it('handles withdrawal failure with an error toast, alert, and console warning', async () => {
      testState.withdraw.mockRejectedValueOnce(new Error('withdraw tx failed'));
      setHook({
        position: {
          amount: '0',
          lockedCollateral: '0',
          lockupExpiry: null,
          unbondings: [
            {
              amount: '1500',
              completionTime: Math.floor(Date.now() / 1000) - 60,
            },
          ],
        },
        withdrawable: '1500',
      });
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /withdraw collateral/i }));
      fireEvent.click(screen.getByRole('button', { name: /withdraw matured funds/i }));

      await waitFor(() => {
        expect(testState.toast.error).toHaveBeenCalled();
      });
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(await screen.findByRole('alert')).toHaveTextContent(/withdraw tx failed/i);
    });
  });

  describe('wallet connection', () => {
    it('prompts the user to connect a wallet when disconnected', () => {
      testState.wallet = { ...testState.wallet, publicKey: null, isConnected: false };
      setHook({ position: null, estimatedRewards: '0' });
      render(<VerifierStakePage />);

      expect(screen.getByRole('button', { name: /connect wallet/i })).toBeInTheDocument();
    });

    it('calls connect when the connect wallet button is clicked', () => {
      testState.wallet = { ...testState.wallet, publicKey: null, isConnected: false };
      setHook({ position: null, estimatedRewards: '0' });
      render(<VerifierStakePage />);

      fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
      expect(testState.connect).toHaveBeenCalledTimes(1);
      expect(testState.connect).toHaveBeenCalledWith('freighter');
    });
  });

  describe('accessibility', () => {
    it('announces validation errors via an alert role', async () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm deposit/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
      });
    });

    it('closes the modal when the close button is clicked', () => {
      render(<VerifierStakePage />);
      fireEvent.click(screen.getByRole('button', { name: /deposit collateral/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /close/i }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
