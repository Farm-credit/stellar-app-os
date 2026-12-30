import { describe, expect, it } from 'vitest';
import {
  MAX_PHOTO_BYTES,
  photoFileError,
  photoDimensionsError,
  photoDetailError,
} from './validation';

describe('field photo quality validation', () => {
  it('rejects unsupported MIME types and oversized or empty photos', () => {
    expect(photoFileError({ type: 'image/svg+xml', size: 100 })).not.toBeNull();
    expect(photoFileError({ type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 })).not.toBeNull();
    expect(photoFileError({ type: 'image/png', size: 0 })).not.toBeNull();
    expect(photoFileError({ type: 'image/webp', size: MAX_PHOTO_BYTES })).toBeNull();
  });
  it('requires both dimensions to meet the minimum', () => {
    expect(photoDimensionsError(639, 1000)).not.toBeNull();
    expect(photoDimensionsError(1000, 639)).not.toBeNull();
    expect(photoDimensionsError(640, 640)).toBeNull();
  });
  it('rejects blank images and accepts varying luminance', () => {
    expect(
      photoDetailError(new Uint8ClampedArray([10, 10, 10, 255, 10, 10, 10, 255]))
    ).not.toBeNull();
    expect(
      photoDetailError(new Uint8ClampedArray([10, 10, 10, 255, 180, 180, 180, 255]))
    ).toBeNull();
  });
});
