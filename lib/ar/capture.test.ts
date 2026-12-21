import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AR_CAPTURE_HEIGHT,
  AR_CAPTURE_WIDTH,
  buildARShareText,
  buildARSnapshotFilename,
  compositeARSnapshot,
  shareOrDownloadARSnapshot,
} from './capture';
import { buildTreeARProjection, projectionYearAt } from './projection';
import type { Tree } from '@/lib/types/tree';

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
const activeYear = projectionYearAt(projection, 20);

function createMockContext() {
  const gradient = { addColorStop: vi.fn() };
  return {
    fillStyle: '' as string | CanvasGradient,
    font: '',
    textBaseline: 'alphabetic' as CanvasTextBaseline,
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
}

function createOverlaySvg(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 200');
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('width', '10');
  rect.setAttribute('height', '100');
  svg.appendChild(rect);
  return svg;
}

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalImage = globalThis.Image;

function installMockImage(mode: 'load' | 'error' = 'load') {
  class MockImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => {
        if (mode === 'load') this.onload?.();
        else this.onerror?.();
      });
    }
  }
  globalThis.Image = MockImage as unknown as typeof Image;
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:mock-url');
  URL.revokeObjectURL = vi.fn();
  installMockImage('load');
});

afterEach(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  globalThis.Image = originalImage;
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

describe('compositeARSnapshot', () => {
  it('composites camera frame, tree overlay, HUD caption, and exports PNG via toBlob', async () => {
    const ctx = createMockContext();
    const expectedBlob = new Blob(['png-bytes'], { type: 'image/png' });
    const toBlob = vi.fn((cb: BlobCallback) => cb(expectedBlob));
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob,
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    const blob = await compositeARSnapshot({
      projection,
      activeYear,
      video,
      overlaySvg: createOverlaySvg(),
      tiltDeg: 5,
    });

    expect(blob).toBe(expectedBlob);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
    // Video background + SVG overlay
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    expect(ctx.drawImage.mock.calls[0][0]).toBe(video);
    expect(ctx.fillText).toHaveBeenCalledWith(
      expect.stringContaining('Teak · HRV-2024-0001'),
      expect.any(Number),
      expect.any(Number)
    );
    expect(ctx.fillText).toHaveBeenCalledWith(
      'Camera overlay',
      expect.any(Number),
      expect.any(Number)
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('composites studio preview background when no camera video is active', async () => {
    const ctx = createMockContext();
    const expectedBlob = new Blob(['studio-png'], { type: 'image/png' });
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) => cb(expectedBlob),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    const blob = await compositeARSnapshot({
      projection,
      activeYear,
      video: null,
      overlaySvg: createOverlaySvg(),
      tiltDeg: 0,
    });

    expect(blob).toBe(expectedBlob);
    expect(ctx.createLinearGradient).toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, AR_CAPTURE_WIDTH, AR_CAPTURE_HEIGHT);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).toHaveBeenCalledWith(
      'Studio preview',
      expect.any(Number),
      expect.any(Number)
    );
  });

  it('rejects cleanly when overlay SVG fails to load', async () => {
    installMockImage('error');
    const ctx = createMockContext();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) => cb(new Blob(['x'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    await expect(
      compositeARSnapshot({
        projection,
        activeYear,
        video: null,
        overlaySvg: createOverlaySvg(),
        tiltDeg: 0,
      })
    ).rejects.toThrow(/Failed to render tree overlay/);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('rejects cleanly when canvas is tainted (SecurityError) on video draw or toBlob', async () => {
    const ctx = createMockContext();
    const securityError = new DOMException('tainted', 'SecurityError');
    ctx.drawImage.mockImplementationOnce(() => {
      throw securityError;
    });
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) => cb(null),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    await expect(
      compositeARSnapshot({
        projection,
        activeYear,
        video: { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement,
        overlaySvg: null,
        tiltDeg: 0,
      })
    ).rejects.toThrow(/CORS restrictions/);
  });

  it('rejects when canvas.toBlob returns null', async () => {
    const ctx = createMockContext();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: BlobCallback) => cb(null),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    });

    await expect(
      compositeARSnapshot({
        projection,
        activeYear,
        video: null,
        overlaySvg: null,
        tiltDeg: 0,
      })
    ).rejects.toThrow(/failed to export PNG/);
  });
});

describe('shareOrDownloadARSnapshot', () => {
  const blob = new Blob(['png-data'], { type: 'image/png' });

  it('builds sanitised filenames and concise share text', () => {
    expect(buildARSnapshotFilename('HRV 2024/0001', 10)).toBe('hrv-2024-0001-year-10.png');
    expect(buildARShareText(projection, activeYear)).toContain('Teak');
    expect(buildARShareText(projection, activeYear)).toContain('HRV-2024-0001');
  });

  it('shares the PNG file via Web Share API when supported', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    const outcome = await shareOrDownloadARSnapshot(blob, projection, activeYear, 'share');

    expect(outcome).toEqual({ status: 'shared' });
    expect(canShare).toHaveBeenCalledWith({
      files: [expect.objectContaining({ name: 'hrv-2024-0001-year-20.png', type: 'image/png' })],
    });
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Teak tree preview',
        files: [expect.any(File)],
      })
    );
  });

  it('falls back to PNG download when Web Share API is unavailable', async () => {
    const click = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') {
        return {
          href: '',
          download: '',
          click,
          remove: vi.fn(),
        } as unknown as HTMLAnchorElement;
      }
      return originalCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node);

    const outcome = await shareOrDownloadARSnapshot(blob, projection, activeYear, 'share');

    expect(outcome.status).toBe('downloaded-fallback');
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('falls back to PNG download when canShare returns false for files', async () => {
    const share = vi.fn();
    const canShare = vi.fn().mockReturnValue(false);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    const click = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') {
        return {
          href: '',
          download: '',
          click,
          remove: vi.fn(),
        } as unknown as HTMLAnchorElement;
      }
      return originalCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node);

    const outcome = await shareOrDownloadARSnapshot(blob, projection, activeYear, 'share');

    expect(outcome.status).toBe('downloaded-fallback');
    expect(share).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('falls back to PNG download when canShare throws for files', async () => {
    const share = vi.fn();
    const canShare = vi.fn().mockImplementation(() => {
      throw new TypeError('files unsupported');
    });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    const click = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') {
        return {
          href: '',
          download: '',
          click,
          remove: vi.fn(),
        } as unknown as HTMLAnchorElement;
      }
      return originalCreateElement(tag);
    });
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node);

    const outcome = await shareOrDownloadARSnapshot(blob, projection, activeYear, 'share');

    expect(outcome.status).toBe('downloaded-fallback');
    expect(share).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('returns cancelled when the user dismisses the share sheet (AbortError)', async () => {
    const abort = new DOMException('User cancelled', 'AbortError');
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn().mockRejectedValue(abort),
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn().mockReturnValue(true),
    });

    const outcome = await shareOrDownloadARSnapshot(blob, projection, activeYear, 'share');
    expect(outcome).toEqual({ status: 'cancelled' });
  });

  it('propagates non-abort sharing errors', async () => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn().mockRejectedValue(new Error('Share target failed')),
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn().mockReturnValue(true),
    });

    await expect(shareOrDownloadARSnapshot(blob, projection, activeYear, 'share')).rejects.toThrow(
      /Share target failed/
    );
  });
});
