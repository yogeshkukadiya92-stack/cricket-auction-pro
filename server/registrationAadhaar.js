import sharp from 'sharp';
import { decodeDataImage } from '../shared/playerAccess.js';
import { MAX_IMAGE_BYTES } from './imageCompression.js';

export async function prepareAadhaar(mode, value) {
  if (!value) return mode === 'required' ? { error: 'Masked Aadhaar photo is required' } : {};
  if (!['optional', 'required'].includes(mode)) return { error: 'Aadhaar uploads are disabled' };
  const image = decodeDataImage(value);
  const invalid = { error: 'Use a valid JPG, PNG or WebP Aadhaar photo' };
  if (!image || image.buffer.length > MAX_IMAGE_BYTES) return invalid;
  try {
    const source = sharp(image.buffer, { limitInputPixels: 4000000 });
    if (!['jpeg', 'png', 'webp'].includes((await source.metadata()).format)) return invalid;
    // Re-encode without location metadata or trailing file content.
    return { photo: await source.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer() };
  } catch { return invalid; }
}
