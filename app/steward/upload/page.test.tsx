import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import StewardQuickUploadPage from './page';

const mockGps = vi.fn();
const mockParse = vi.fn();
const mockConnect = vi.fn();

vi.mock('exifr', () => ({
  default: {
    gps: (...args: unknown[]) => mockGps(...args),
    parse: (...args: unknown[]) => mockParse(...args),
  },
}));

vi.mock('@/hooks/useWallet', () => ({
  useWallet: () => ({
    wallet: null,
    connect: mockConnect,
    isLoading: false,
    error: null,
  }),
}));

describe('StewardQuickUploadPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:mock-preview'),
      revokeObjectURL: vi.fn(),
    });
  });

  it('renders the mobile planting submission form', () => {
    render(<StewardQuickUploadPage />);

    expect(screen.getByRole('heading', { name: /submit planting proof/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/latitude/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/longitude/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/steward stellar address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/tree species/i)).toBeInTheDocument();
  });

  it('extracts EXIF GPS coordinates when a photo is selected', async () => {
    mockGps.mockResolvedValue({ latitude: 6.524379, longitude: 3.379206 });
    mockParse.mockResolvedValue({ Make: 'Apple', Model: 'iPhone 15' });

    render(<StewardQuickUploadPage />);

    const fileInput = screen.getByLabelText(/capture or upload planting photo/i);
    const file = new File(['fake-image-bytes'], 'sapling.jpg', { type: 'image/jpeg' });

    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByLabelText(/latitude/i)).toHaveValue('6.524379');
      expect(screen.getByLabelText(/longitude/i)).toHaveValue('3.379206');
    });

    expect(screen.getByTestId('exif-summary')).toHaveTextContent('EXIF GPS detected');
    expect(screen.getByTestId('exif-summary')).toHaveTextContent('Apple iPhone 15');
  });

  it('captures coordinates from device geolocation when requested', async () => {
    const getCurrentPosition = vi.fn((success) =>
      success({
        coords: { latitude: -1.292066, longitude: 36.821945 },
      })
    );
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition },
      configurable: true,
    });

    render(<StewardQuickUploadPage />);

    fireEvent.click(screen.getByRole('button', { name: /use current gps/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/latitude/i)).toHaveValue('-1.292066');
      expect(screen.getByLabelText(/longitude/i)).toHaveValue('36.821945');
    });
  });

  it('shows validation error when submitting without a photo', async () => {
    render(<StewardQuickUploadPage />);

    fireEvent.click(screen.getByRole('button', { name: /submit planting proof/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /please capture or select a planting photo/i
    );
  });

  it('submits FormData to /api/planting/photo and shows IPFS confirmation', async () => {
    mockGps.mockResolvedValue({ latitude: 6.524379, longitude: 3.379206 });
    mockParse.mockResolvedValue(null);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        message: 'Photo uploaded to IPFS and verified successfully.',
        ipfsCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StewardQuickUploadPage />);

    const fileInput = screen.getByLabelText(/capture or upload planting photo/i);
    const file = new File(['fake-image-bytes'], 'sapling.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByLabelText(/latitude/i)).toHaveValue('6.524379');
    });

    fireEvent.change(screen.getByLabelText(/steward stellar address/i), {
      target: { value: 'GSTEWARD123456789' },
    });
    fireEvent.change(screen.getByLabelText(/region \/ plot name/i), {
      target: { value: 'Cross River' },
    });

    fireEvent.click(screen.getByRole('button', { name: /submit planting proof/i }));

    await waitFor(() => {
      expect(screen.getByText(/planting proof submitted/i)).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/planting/photo',
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) })
    );
    expect(
      screen.getByText('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')
    ).toBeInTheDocument();
  });

  it('surfaces duplicate photo errors from the API', async () => {
    mockGps.mockResolvedValue({ latitude: 6.524379, longitude: 3.379206 });
    mockParse.mockResolvedValue(null);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({
          error: 'Duplicate photo detected.',
          code: 'DUPLICATE_PHOTO',
        }),
      })
    );

    render(<StewardQuickUploadPage />);

    const fileInput = screen.getByLabelText(/capture or upload planting photo/i);
    const file = new File(['fake-image-bytes'], 'dup.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByLabelText(/latitude/i)).toHaveValue('6.524379');
    });

    fireEvent.change(screen.getByLabelText(/steward stellar address/i), {
      target: { value: 'GSTEWARD123456789' },
    });

    fireEvent.click(screen.getByRole('button', { name: /submit planting proof/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/duplicate photo detected/i);
  });
});
