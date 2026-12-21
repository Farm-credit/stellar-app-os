import { formatHeight, maturityLabel } from '@/lib/ar/projection';
import type { TreeARProjection, TreeProjectionYear } from '@/lib/types/tree-ar';

/**
 * Composited screenshot capture and sharing helpers for the AR tree viewer
 * (Issue #1668).
 *
 * Uses standard Canvas 2D + `canvas.toBlob()` + Web Share API with PNG
 * download fallback — zero extra dependencies.
 */

export const AR_CAPTURE_WIDTH = 720;
export const AR_CAPTURE_HEIGHT = 960;

export interface CompositeARSnapshotInput {
  projection: TreeARProjection;
  activeYear: TreeProjectionYear;
  /** Active `<video>` element when camera is streaming; `null` for studio preview. */
  video: HTMLVideoElement | null;
  /** Rendered tree overlay SVG element to composite onto the exported PNG. */
  overlaySvg: SVGSVGElement | null;
  /** Current device-orientation tilt in degrees. */
  tiltDeg: number;
}

export type ARShareOutcome =
  | { status: 'shared' }
  | { status: 'downloaded' }
  | { status: 'downloaded-fallback'; reason: string }
  | { status: 'cancelled' };

function sanitizeFilenamePart(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '') || 'tree'
  );
}

export function buildARSnapshotFilename(treeId: string, year: number): string {
  return `${sanitizeFilenamePart(treeId)}-year-${year}.png`;
}

export function buildARShareText(
  projection: TreeARProjection,
  activeYear: TreeProjectionYear
): string {
  return `My sponsored ${projection.species} tree (${projection.treeId}) at year ${activeYear.year}: ${formatHeight(activeYear.heightCm)} tall, ${activeYear.cumulativeCo2Kg} kg CO₂ projected.`;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return 'name' in error && (error as { name?: unknown }).name === 'AbortError';
}

function isSecurityError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return 'name' in error && (error as { name?: unknown }).name === 'SecurityError';
}

/**
 * Draws a `<video>` frame onto the target canvas using `object-cover` cropping
 * so proportions match the live viewer viewport.
 */
function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  targetWidth: number,
  targetHeight: number
): void {
  const sourceWidth = video.videoWidth || targetWidth;
  const sourceHeight = video.videoHeight || targetHeight;
  const sourceAspect = sourceWidth / sourceHeight;
  const targetAspect = targetWidth / targetHeight;

  let sx = 0;
  let sy = 0;
  let sw = sourceWidth;
  let sh = sourceHeight;

  if (sourceAspect > targetAspect) {
    sw = sourceHeight * targetAspect;
    sx = (sourceWidth - sw) / 2;
  } else if (sourceAspect < targetAspect) {
    sh = sourceWidth / targetAspect;
    sy = (sourceHeight - sh) / 2;
  }

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
}

function drawStudioBackground(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#0c4a6e'); // sky-900
  gradient.addColorStop(0.55, '#022c22'); // emerald-950
  gradient.addColorStop(1, '#020617'); // slate-950
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function drawGroundGradient(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const groundTop = height * (2 / 3);
  const gradient = ctx.createLinearGradient(0, groundTop, 0, height);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0.75)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, groundTop, width, height - groundTop);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawHudCaption(
  ctx: CanvasRenderingContext2D,
  projection: TreeARProjection,
  activeYear: TreeProjectionYear,
  width: number,
  height: number,
  cameraActive: boolean
): void {
  const pad = 24;

  // Top badges
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';

  const yearText = activeYear.year === 0 ? 'Year 0 · just planted' : `Year ${activeYear.year}`;
  const yearBadgeW = Math.min(ctx.measureText(yearText).width + 28, width - pad * 2);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
  drawRoundedRect(ctx, pad, pad, yearBadgeW, 38, 19);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(yearText, pad + 14, pad + 19);

  const matText = maturityLabel(activeYear);
  const matBadgeW = Math.min(ctx.measureText(matText).width + 28, width - pad * 2);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
  drawRoundedRect(ctx, width - pad - matBadgeW, pad, matBadgeW, 38, 19);
  ctx.fill();
  ctx.fillStyle = '#6ee7b7';
  ctx.fillText(matText, width - pad - matBadgeW + 14, pad + 19);

  // Bottom caption bar with concise tree info
  const barH = 92;
  const barY = height - pad - barH;
  ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
  drawRoundedRect(ctx, pad, barY, width - pad * 2, barH, 16);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${projection.species} · ${projection.treeId}`, pad + 20, barY + 30);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 17px system-ui, -apple-system, sans-serif';
  const metrics = `Height ${formatHeight(activeYear.heightCm)}  ·  Canopy ${formatHeight(activeYear.canopyCm)}  ·  CO₂ ${activeYear.cumulativeCo2Kg} kg`;
  ctx.fillText(metrics, pad + 20, barY + 64);

  const modeTag = cameraActive ? 'Camera overlay' : 'Studio preview';
  ctx.font = '500 14px system-ui, -apple-system, sans-serif';
  const tagW = ctx.measureText(modeTag).width;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(modeTag, width - pad - 20 - tagW, barY + 30);
}

/**
 * Serialises an inline SVG element and loads it into an `HTMLImageElement`
 * so it can be drawn onto a 2D canvas without external network requests.
 */
async function loadSvgElementAsImage(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  const markup = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to render tree overlay for screenshot.'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas failed to export PNG image.'));
      }, 'image/png');
    } catch (error) {
      if (isSecurityError(error)) {
        reject(new Error('Screenshot export was blocked by browser security restrictions.'));
      } else {
        reject(error instanceof Error ? error : new Error('Canvas failed to export PNG image.'));
      }
    }
  });
}

/**
 * Composites the background (live camera frame or studio gradient), ground
 * shadow, scaled tree overlay SVG, and concise HUD caption into a single PNG.
 */
export async function compositeARSnapshot(input: CompositeARSnapshotInput): Promise<Blob> {
  const { projection, activeYear, video, overlaySvg, tiltDeg } = input;

  const canvas = document.createElement('canvas');
  canvas.width = AR_CAPTURE_WIDTH;
  canvas.height = AR_CAPTURE_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialise canvas for screenshot capture.');
  }

  const cameraActive = Boolean(video);
  if (video) {
    try {
      drawVideoCover(ctx, video, AR_CAPTURE_WIDTH, AR_CAPTURE_HEIGHT);
    } catch (error) {
      if (isSecurityError(error)) {
        throw new Error('Camera frame could not be captured due to CORS restrictions.');
      }
      throw new Error('Could not read the current camera frame.');
    }
  } else {
    drawStudioBackground(ctx, AR_CAPTURE_WIDTH, AR_CAPTURE_HEIGHT);
  }

  drawGroundGradient(ctx, AR_CAPTURE_WIDTH, AR_CAPTURE_HEIGHT);

  // Ground shadow scaled with maturity
  const shadowWidth = (60 + activeYear.scale * 180) * 1.9;
  const shadowHeight = 26;
  const baseY = AR_CAPTURE_HEIGHT * 0.84;
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.ellipse(AR_CAPTURE_WIDTH / 2, baseY, shadowWidth / 2, shadowHeight / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Tree overlay scaled to match viewer proportions
  if (overlaySvg) {
    const overlayImage = await loadSvgElementAsImage(overlaySvg);
    const drawHeight = (48 + activeYear.scale * 380) * 1.55;
    const drawWidth = (34 + activeYear.scale * 190) * 1.55;

    ctx.save();
    ctx.translate(AR_CAPTURE_WIDTH / 2, baseY);
    if (tiltDeg !== 0) {
      ctx.rotate((tiltDeg * Math.PI) / 180);
    }
    ctx.drawImage(overlayImage, -drawWidth / 2, -drawHeight, drawWidth, drawHeight);
    ctx.restore();
  }

  drawHudCaption(ctx, projection, activeYear, AR_CAPTURE_WIDTH, AR_CAPTURE_HEIGHT, cameraActive);

  return canvasToPngBlob(canvas);
}

/** Triggers a browser PNG download from a Blob. */
export function downloadPngBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * Shares a PNG blob via the Web Share API when supported for file payloads,
 * or falls back cleanly to downloading the PNG.
 */
export async function shareOrDownloadARSnapshot(
  blob: Blob,
  projection: TreeARProjection,
  activeYear: TreeProjectionYear,
  mode: 'share' | 'download' = 'share'
): Promise<ARShareOutcome> {
  const filename = buildARSnapshotFilename(projection.treeId, activeYear.year);

  if (mode === 'download') {
    downloadPngBlob(blob, filename);
    return { status: 'downloaded' };
  }

  const hasShareApi = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  if (!hasShareApi) {
    downloadPngBlob(blob, filename);
    return {
      status: 'downloaded-fallback',
      reason: 'Sharing is not supported in this browser — PNG downloaded instead.',
    };
  }

  if (typeof File === 'undefined') {
    downloadPngBlob(blob, filename);
    return {
      status: 'downloaded-fallback',
      reason: 'File sharing is not supported in this browser — PNG downloaded instead.',
    };
  }

  const file = new File([blob], filename, { type: 'image/png' });
  let canShareFiles = false;
  if (typeof navigator.canShare === 'function') {
    try {
      canShareFiles = Boolean(navigator.canShare({ files: [file] }));
    } catch {
      canShareFiles = false;
    }
  }

  if (!canShareFiles) {
    downloadPngBlob(blob, filename);
    return {
      status: 'downloaded-fallback',
      reason: 'Image sharing is not supported in this browser — PNG downloaded instead.',
    };
  }

  try {
    await navigator.share({
      files: [file],
      title: `${projection.species} tree preview`,
      text: buildARShareText(projection, activeYear),
    });
    return { status: 'shared' };
  } catch (error) {
    if (isAbortError(error)) {
      return { status: 'cancelled' };
    }
    throw error instanceof Error ? error : new Error('Sharing the screenshot failed.');
  }
}
