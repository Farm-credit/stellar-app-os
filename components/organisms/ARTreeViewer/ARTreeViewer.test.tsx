import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ARTreeViewer } from './ARTreeViewer';
import { AR_PROJECTION_YEARS, buildTreeARProjection } from '@/lib/ar/projection';
import type { Tree } from '@/lib/types/tree';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children?: ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const tree: Tree = {
  id: 'tree-001',
  treeId: 'HRV-2024-0001',
  species: 'Teak',
  region: 'Kano, Nigeria',
  status: 'verified',
  plantedAt: '2024-03-12T08:00:00Z',
  lat: 12.04,
  lng: 8.48,
  co2OffsetKgPerYear: 22,
  projectName: 'Northern Savanna Reforestation',
};

const projection = buildTreeARProjection(tree, { nowMs: Date.UTC(2026, 8, 1) });

function createStream() {
  const stop = vi.fn();
  return { stream: { getTracks: () => [{ stop }] } as unknown as MediaStream, stop };
}

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    writable: true,
    value,
  });
}

afterEach(() => {
  setMediaDevices(undefined);
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  Object.defineProperty(navigator, 'canShare', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  vi.restoreAllMocks();
});

describe('ARTreeViewer', () => {
  it('renders the AR heading and the growth overlay in studio preview', () => {
    render(<ARTreeViewer projection={projection} />);

    expect(screen.getByRole('heading', { name: /See your Teak at maturity/ })).toBeInTheDocument();
    expect(screen.getByTestId('ar-tree-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Start the camera/);
  });

  it('reports browser support when there is no camera API', async () => {
    setMediaDevices(undefined);
    render(<ARTreeViewer projection={projection} />);

    fireEvent.click(screen.getByRole('button', { name: /Start camera/ }));

    await waitFor(() =>
      expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(
        /cannot open a camera stream/
      )
    );
  });

  it('attaches the camera stream when permission is granted', async () => {
    const { stream } = createStream();
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    setMediaDevices({ getUserMedia });

    render(<ARTreeViewer projection={projection} />);
    fireEvent.click(screen.getByRole('button', { name: /Start camera/ }));

    await waitFor(() =>
      expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Camera live/)
    );
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ facingMode: 'environment' }) })
    );
  });

  it('reports a blocked camera without breaking the viewer', async () => {
    setMediaDevices({ getUserMedia: vi.fn().mockRejectedValue(new Error('denied')) });

    render(<ARTreeViewer projection={projection} />);
    fireEvent.click(screen.getByRole('button', { name: /Start camera/ }));

    await waitFor(() =>
      expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Camera access was blocked/)
    );
    expect(screen.getByTestId('ar-tree-overlay')).toBeInTheDocument();
  });

  it('stops the camera tracks when the viewer unmounts', async () => {
    const { stream, stop } = createStream();
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(stream) });

    const { unmount } = render(<ARTreeViewer projection={projection} />);
    fireEvent.click(screen.getByRole('button', { name: /Start camera/ }));
    await waitFor(() =>
      expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Camera live/)
    );

    unmount();
    expect(stop).toHaveBeenCalled();
  });

  it('exposes canonical model metadata and falls back to SVG when models are unavailable', () => {
    render(<ARTreeViewer projection={projection} />);

    const overlay = screen.getByTestId('ar-tree-overlay');
    expect(overlay).toHaveAttribute('data-ar-render-mode', 'svg-fallback');
    expect(overlay).toHaveAttribute('data-ar-model-glb', '/models/teak.glb');
    expect(overlay).toHaveAttribute('data-ar-model-usdz', '/models/teak.usdz');
  });

  it('enables capture and share in studio preview and when the camera is live', async () => {
    setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(createStream().stream) });
    render(<ARTreeViewer projection={projection} />);

    expect(screen.getByRole('button', { name: /Capture photo/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Share snapshot/ })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: /Start camera/ }));
    await waitFor(() =>
      expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Camera live/)
    );
    expect(screen.getByRole('button', { name: /Capture photo/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Share snapshot/ })).toBeEnabled();
  });

  it('shares a composited PNG snapshot when Web Share API supports files', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalImage = globalThis.Image;
    URL.createObjectURL = vi.fn(() => 'blob:ar-svg');
    URL.revokeObjectURL = vi.fn();
    globalThis.Image = class {
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    } as unknown as typeof Image;

    const gradient = { addColorStop: vi.fn() };
    const ctx = {
      fillStyle: '',
      font: '',
      textBaseline: 'alphabetic',
      createLinearGradient: vi.fn(() => gradient),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      fillText: vi.fn(),
    };
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) => cb(new Blob(['png'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    try {
      render(<ARTreeViewer projection={projection} />);
      fireEvent.click(screen.getByRole('button', { name: /Share snapshot/ }));

      await waitFor(() =>
        expect(screen.getByTestId('ar-capture-status')).toHaveTextContent(/Snapshot shared/)
      );
      expect(share).toHaveBeenCalledWith(
        expect.objectContaining({
          files: [expect.any(File)],
        })
      );
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      globalThis.Image = originalImage;
    }
  });

  it('falls back to PNG download when file sharing is unavailable', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalImage = globalThis.Image;
    URL.createObjectURL = vi.fn(() => 'blob:ar-dl');
    URL.revokeObjectURL = vi.fn();
    globalThis.Image = class {
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    } as unknown as typeof Image;

    const gradient = { addColorStop: vi.fn() };
    const ctx = {
      fillStyle: '',
      font: '',
      textBaseline: 'alphabetic',
      createLinearGradient: vi.fn(() => gradient),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      fillText: vi.fn(),
    };
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) => cb(new Blob(['png'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    try {
      render(<ARTreeViewer projection={projection} />);
      fireEvent.click(screen.getByRole('button', { name: /Share snapshot/ }));

      await waitFor(() =>
        expect(screen.getByTestId('ar-capture-status')).toHaveTextContent(
          /Sharing is not supported/
        )
      );
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      globalThis.Image = originalImage;
    }
  });

  it('reports share cancellation calmly and surfaces export errors without breaking camera state', async () => {
    const abort = new DOMException('Cancelled', 'AbortError');
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn().mockRejectedValue(abort),
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn().mockReturnValue(true),
    });

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalImage = globalThis.Image;
    URL.createObjectURL = vi.fn(() => 'blob:ar-cancel');
    URL.revokeObjectURL = vi.fn();
    globalThis.Image = class {
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    } as unknown as typeof Image;

    const gradient = { addColorStop: vi.fn() };
    const ctx = {
      fillStyle: '',
      font: '',
      textBaseline: 'alphabetic',
      createLinearGradient: vi.fn(() => gradient),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      fillText: vi.fn(),
    };
    const originalCreateElement = document.createElement.bind(document);
    let returnNullBlob = false;
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) =>
            cb(returnNullBlob ? null : new Blob(['png'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    try {
      setMediaDevices({ getUserMedia: vi.fn().mockResolvedValue(createStream().stream) });
      render(<ARTreeViewer projection={projection} />);

      fireEvent.click(screen.getByRole('button', { name: /Start camera/ }));
      await waitFor(() =>
        expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Camera live/)
      );

      fireEvent.click(screen.getByRole('button', { name: /Share snapshot/ }));
      await waitFor(() =>
        expect(screen.getByTestId('ar-capture-status')).toHaveTextContent(/Share cancelled/)
      );

      returnNullBlob = true;
      fireEvent.click(screen.getByRole('button', { name: /Capture photo/ }));
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(/failed to export PNG/)
      );
      expect(screen.getByTestId('ar-camera-status')).toHaveTextContent(/Camera live/);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      globalThis.Image = originalImage;
    }
  });

  it('scrubs through the 20-year projection and updates the metrics', () => {
    render(<ARTreeViewer projection={projection} />);

    const slider = screen.getByLabelText('Tree age');
    const maturityHeight = projection.timeline[AR_PROJECTION_YEARS].heightCm;

    expect(screen.getByText(`Year ${AR_PROJECTION_YEARS}`)).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: '0' } });
    expect(screen.getByText('Year 0 · just planted')).toBeInTheDocument();
    expect(screen.getAllByText('0% of maturity').length).toBeGreaterThan(0);

    fireEvent.change(slider, { target: { value: String(AR_PROJECTION_YEARS) } });
    expect(screen.getAllByText('100% of maturity').length).toBeGreaterThan(0);

    const heightLabel =
      maturityHeight >= 100 ? `${(maturityHeight / 100).toFixed(1)} m` : `${maturityHeight} cm`;
    expect(screen.getAllByText(heightLabel).length).toBeGreaterThan(0);
  });

  it('jumps to key ages with quick actions', () => {
    render(<ARTreeViewer projection={projection} />);

    fireEvent.click(screen.getByRole('button', { name: '+5 years' }));
    expect(screen.getByText('Year 5')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Planting' }));
    expect(screen.getByText('Year 0 · just planted')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Maturity' }));
    expect(screen.getByText(`Year ${AR_PROJECTION_YEARS}`)).toBeInTheDocument();
  });

  it('offers a jump to the tree’s age today', () => {
    render(<ARTreeViewer projection={projection} />);

    const today = screen.getByRole('button', { name: /Today \(Age 2\)/ });
    fireEvent.click(today);

    expect(screen.getByText('Year 2')).toBeInTheDocument();
    expect(today).toHaveAttribute('aria-pressed', 'true');
  });

  it('compares the projected tree against an adult and the mature projection', () => {
    render(<ARTreeViewer projection={projection} />);

    expect(screen.getByText('Scale against a person')).toBeInTheDocument();
    expect(screen.getByText(/1\.75 m/)).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`${projection.lifetimeCo2Tonnes} tonnes of CO₂`))
    ).toBeInTheDocument();
  });

  it('uses the provided back link', () => {
    render(<ARTreeViewer projection={projection} backHref="/trees/tree-001" />);
    expect(screen.getByRole('link', { name: /Back to my forest/ })).toHaveAttribute(
      'href',
      '/trees/tree-001'
    );
  });

  it('ignores device orientation when the API is unavailable', () => {
    expect(() => render(<ARTreeViewer projection={projection} />)).not.toThrow();
    expect(screen.getByTestId('ar-tree-overlay').style.transform).toContain('rotate(0deg)');
  });
});
