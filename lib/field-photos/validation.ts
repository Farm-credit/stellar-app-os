export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MIN_PHOTO_DIMENSION = 640;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function photoFileError(file: Pick<File, 'type' | 'size'>): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return 'Select a JPEG, PNG or WebP image.';
  if (!file.size || file.size > MAX_PHOTO_BYTES) return 'Photo must be between 1 byte and 5 MB.';
  return null;
}

export function photoDimensionsError(width: number, height: number): string | null {
  return width < MIN_PHOTO_DIMENSION || height < MIN_PHOTO_DIMENSION
    ? 'Photo must be at least 640 × 640 pixels.'
    : null;
}

export function photoDetailError(pixels: Uint8ClampedArray): string | null {
  let minimum = 255;
  let maximum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const luminance = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
    minimum = Math.min(minimum, luminance);
    maximum = Math.max(maximum, luminance);
  }
  return maximum - minimum < 20
    ? 'Photo has too little visible detail. Retake it in better light.'
    : null;
}
