import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateProposalForm } from '../CreateProposalForm';

const { mockUseWalletContext, mockBuildProposeSpeciesTransaction, mockSubmitTransaction } =
  vi.hoisted(() => ({
    mockUseWalletContext: vi.fn(),
    mockBuildProposeSpeciesTransaction: vi.fn(),
    mockSubmitTransaction: vi.fn(),
  }));

vi.mock('@/contexts/WalletContext', () => ({
  useWalletContext: mockUseWalletContext,
}));

vi.mock('@/lib/stellar/species-voting', () => ({
  buildProposeSpeciesTransaction: mockBuildProposeSpeciesTransaction,
}));

vi.mock('@/lib/stellar/transaction', () => ({
  submitTransaction: mockSubmitTransaction,
}));

const connectedWallet = {
  type: 'freighter' as const,
  publicKey: 'GABCD1234EFGH5678IJKL9012MNOP3456QRST7890UVWX1234YZ56',
  network: 'testnet' as const,
  isConnected: true,
  balance: { xlm: '100', usdc: '50' },
};

function fillValidForm() {
  fireEvent.change(screen.getByLabelText(/species slug/i), { target: { value: 'mahogany' } });
  fireEvent.change(screen.getByLabelText(/species name/i), { target: { value: 'Mahogany' } });
  fireEvent.change(screen.getByLabelText(/co₂ sequestration/i), { target: { value: '25.5' } });
  fireEvent.change(screen.getByLabelText(/maturity/i), { target: { value: '25' } });
  fireEvent.change(screen.getByLabelText(/description/i), {
    target: { value: 'Test description' },
  });
}

describe('CreateProposalForm', () => {
  const mockSignTransaction = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseWalletContext.mockReturnValue({
      wallet: connectedWallet,
      signTransaction: mockSignTransaction,
    });
    mockBuildProposeSpeciesTransaction.mockResolvedValue({
      transactionXdr: 'unsigned-xdr',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    mockSignTransaction.mockResolvedValue('signed-xdr');
    mockSubmitTransaction.mockResolvedValue('horizon-tx-hash-123');
  });

  it('renders form with all required fields', () => {
    render(<CreateProposalForm />);

    expect(screen.getByLabelText(/species slug/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/species name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/co₂ sequestration/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/maturity/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/description/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit proposal/i })).toBeInTheDocument();
  });

  it('displays alert with proposal guidelines', () => {
    render(<CreateProposalForm />);

    expect(screen.getByText(/proposals require community approval/i)).toBeInTheDocument();
    const alerts = screen.getAllByRole('alert');
    expect(alerts[0]).toHaveTextContent(/fao\/ipcc tier-1/i);
  });

  it('converts slug input to lowercase', () => {
    render(<CreateProposalForm />);

    const slugInput = screen.getByLabelText(/species slug/i);
    fireEvent.change(slugInput, { target: { value: 'MAHOGANY' } });

    expect(slugInput).toHaveValue('mahogany');
  });

  it('shows clear error when wallet is not connected', async () => {
    mockUseWalletContext.mockReturnValue({
      wallet: null,
      signTransaction: mockSignTransaction,
    });

    render(<CreateProposalForm />);
    fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: /submit proposal/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/connect your wallet before submitting a proposal/i)
      ).toBeInTheDocument();
    });
    expect(mockBuildProposeSpeciesTransaction).not.toHaveBeenCalled();
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('shows validation error for non-positive CO₂ value', async () => {
    render(<CreateProposalForm />);

    fireEvent.change(screen.getByLabelText(/species slug/i), { target: { value: 'mahogany' } });
    fireEvent.change(screen.getByLabelText(/species name/i), { target: { value: 'Mahogany' } });
    fireEvent.change(screen.getByLabelText(/co₂ sequestration/i), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText(/maturity/i), { target: { value: '25' } });

    fireEvent.click(screen.getByRole('button', { name: /submit proposal/i }));

    await waitFor(() => {
      expect(screen.getByText(/co₂ sequestration must be positive/i)).toBeInTheDocument();
    });
  });

  it('shows validation error for non-positive maturity years', async () => {
    render(<CreateProposalForm />);

    fireEvent.change(screen.getByLabelText(/species slug/i), { target: { value: 'mahogany' } });
    fireEvent.change(screen.getByLabelText(/species name/i), { target: { value: 'Mahogany' } });
    fireEvent.change(screen.getByLabelText(/co₂ sequestration/i), { target: { value: '25.5' } });
    fireEvent.change(screen.getByLabelText(/maturity/i), { target: { value: '0' } });

    fireEvent.click(screen.getByRole('button', { name: /submit proposal/i }));

    await waitFor(() => {
      expect(screen.getByText(/maturity years must be greater than 0/i)).toBeInTheDocument();
    });
  });

  it('builds, signs, submits to Horizon, shows tx hash, and resets form on success', async () => {
    render(<CreateProposalForm />);
    fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: /submit proposal/i }));

    await waitFor(() => {
      expect(screen.getByText(/horizon-tx-hash-123/i)).toBeInTheDocument();
    });

    expect(mockBuildProposeSpeciesTransaction).toHaveBeenCalledWith(
      connectedWallet.publicKey,
      'mahogany',
      'Mahogany',
      2550n,
      25,
      'testnet'
    );
    expect(mockSignTransaction).toHaveBeenCalledWith(
      'unsigned-xdr',
      'Test SDF Network ; September 2015'
    );
    expect(mockSubmitTransaction).toHaveBeenCalledWith('signed-xdr', 'testnet');

    expect(screen.getByLabelText(/species slug/i)).toHaveValue('');
    expect(screen.getByLabelText(/species name/i)).toHaveValue('');
    expect(screen.getByLabelText(/description/i)).toHaveValue('');
  });

  it('surfaces wallet rejection distinctly and does not reset form', async () => {
    mockSignTransaction.mockRejectedValueOnce(new Error('User rejected the request'));

    render(<CreateProposalForm />);
    fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: /submit proposal/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/transaction cancelled\. your proposal was not submitted\./i)
      ).toBeInTheDocument();
    });
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/species slug/i)).toHaveValue('mahogany');
  });

  it('surfaces Horizon submission failure distinctly and does not reset form', async () => {
    mockSubmitTransaction.mockRejectedValueOnce(new Error('Transaction failed: tx_bad_seq'));

    render(<CreateProposalForm />);
    fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: /submit proposal/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/horizon submission failed: transaction failed: tx_bad_seq/i)
      ).toBeInTheDocument();
    });
    expect(screen.getByLabelText(/species slug/i)).toHaveValue('mahogany');
  });

  it('has proper accessibility attributes and semantic form', () => {
    render(<CreateProposalForm />);

    expect(screen.getByLabelText(/species slug/i)).toHaveAttribute('required');
    expect(screen.getByLabelText(/species name/i)).toHaveAttribute('required');
    expect(screen.getByLabelText(/co₂ sequestration/i)).toHaveAttribute('required');
    expect(screen.getByLabelText(/maturity/i)).toHaveAttribute('required');
    expect(document.querySelector('form')).toBeInTheDocument();
  });
});
