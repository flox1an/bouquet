/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { removeExifData } from './exif';

const bytes = (...values: number[]) => new Uint8Array(values);

// SOI + APP0 (marker + length 8 + 6 bytes) + optional bytes.
const jpegWithSegments = (...segments: Uint8Array[]) => {
  const total = 2 + segments.reduce((sum, segment) => sum + segment.byteLength, 0);
  const buffer = new Uint8Array(total);
  buffer.set([0xff, 0xd8], 0);
  let offset = 2;
  for (const segment of segments) {
    buffer.set(segment, offset);
    offset += segment.byteLength;
  }
  return buffer;
};

const app0 = bytes(0xff, 0xe0, 0x00, 0x08, 1, 2, 3, 4, 5, 6);
const exif = bytes(0xff, 0xe1, 0x00, 0x06, 9, 9, 9, 9);

const imageFile = (data: Uint8Array, type = 'image/jpeg', name = 'photo.jpg') => {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new File([copy.buffer], name, { type });
};

const readBytes = async (file: File) => new Uint8Array(await file.arrayBuffer());

describe('removeExifData', () => {
  it('returns non-image files untouched', async () => {
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' });
    await expect(removeExifData(file)).resolves.toBe(file);
  });

  it('strips an APP1 EXIF segment while preserving other JPEG segments and metadata', async () => {
    const original = jpegWithSegments(app0, exif);
    const file = imageFile(original);

    const cleaned = await removeExifData(file);

    expect(cleaned).not.toBe(file);
    expect(cleaned.name).toBe('photo.jpg');
    expect(cleaned.type).toBe('image/jpeg');
    expect(Array.from(await readBytes(cleaned))).toEqual(Array.from(jpegWithSegments(app0)));
  });

  it('leaves an image without an EXIF segment byte-identical', async () => {
    const original = jpegWithSegments(app0);
    const cleaned = await removeExifData(imageFile(original, 'image/png', 'photo.png'));

    expect(cleaned.name).toBe('photo.png');
    expect(cleaned.type).toBe('image/png');
    expect(Array.from(await readBytes(cleaned))).toEqual(Array.from(original));
  });

  it('removes multiple EXIF segments', async () => {
    const original = jpegWithSegments(app0, exif, exif);
    const cleaned = await removeExifData(imageFile(original));

    expect(Array.from(await readBytes(cleaned))).toEqual(Array.from(jpegWithSegments(app0)));
  });
});
