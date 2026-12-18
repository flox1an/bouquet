/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  encode: vi.fn<(...args: unknown[]) => string>(() => 'LEHV6n'),
}));

vi.mock('blurhash', () => ({ encode: (...args: unknown[]) => mocks.encode(...args) }));

import { getBlurhashAndSizeFromFile } from './blur';

type FakeImageBehavior = { behavior?: 'load' | 'error'; width?: number; height?: number };

function installFileReader(behavior: 'load' | 'error' = 'load') {
  class FakeFileReader {
    onload: ((event: { target?: { result: string } } | null) => void) | null = null;
    onerror: ((error: unknown) => void) | null = null;
    readAsDataURL() {
      queueMicrotask(() => {
        if (behavior === 'error') this.onerror?.(new Error('read failed'));
        else this.onload?.({ target: { result: 'data:image/png;base64,abc' } });
      });
    }
  }
  vi.stubGlobal('FileReader', FakeFileReader);
}

function installImage({ behavior = 'load', width = 2, height = 2 }: FakeImageBehavior = {}) {
  class FakeImage {
    width = width;
    height = height;
    onload: (() => void) | null = null;
    onerror: ((...args: unknown[]) => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => {
        if (behavior === 'error') this.onerror?.('load failed');
        else this.onload?.();
      });
    }
  }
  vi.stubGlobal('Image', FakeImage);
}

function installCanvas({
  context = true,
  width = 2,
  height = 2,
}: { context?: boolean; width?: number; height?: number } = {}) {
  const imageData = { data: new Uint8ClampedArray([1, 2, 3, 4]), width, height };
  const contextObject = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => imageData),
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => (context ? contextObject : null)),
  };
  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
    tag === 'canvas' ? canvas : originalCreateElement(tag)) as typeof document.createElement);
  return { canvas, contextObject, imageData };
}

beforeEach(() => {
  mocks.encode.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getBlurhashAndSizeFromFile', () => {
  it('loads the file as a data URL, reads canvas pixels and encodes the blurhash', async () => {
    installFileReader();
    installImage({ width: 300, height: 200 });
    const mocksCanvas = installCanvas({ width: 300, height: 200 });

    const result = await getBlurhashAndSizeFromFile(new File(['x'], 'photo.png', { type: 'image/png' }));

    expect(result).toEqual({ width: 300, height: 200, blurHash: 'LEHV6n' });
    expect(mocksCanvas.canvas.width).toBe(300);
    expect(mocksCanvas.canvas.height).toBe(200);
    expect(mocksCanvas.contextObject.drawImage).toHaveBeenCalledWith(expect.any(Object), 0, 0);
    expect(mocksCanvas.contextObject.getImageData).toHaveBeenCalledWith(0, 0, 300, 200);
    expect(mocks.encode).toHaveBeenCalledWith(mocksCanvas.imageData.data, 300, 200, 4, 3);
  });

  it('returns dimensions without a hash when no canvas context is available', async () => {
    installFileReader();
    installImage({ width: 10, height: 20 });
    installCanvas({ context: false });

    const result = await getBlurhashAndSizeFromFile(new File(['x'], 'photo.png', { type: 'image/png' }));

    expect(result).toEqual({ width: 10, height: 20, blurHash: undefined });
    expect(mocks.encode).not.toHaveBeenCalled();
  });

  it('rejects when the file cannot be read', async () => {
    installFileReader('error');
    installImage();
    installCanvas();

    await expect(getBlurhashAndSizeFromFile(new File(['x'], 'photo.png'))).rejects.toThrow('read failed');
  });

  it('rejects when the image cannot be decoded', async () => {
    installFileReader();
    installImage({ behavior: 'error' });
    installCanvas();

    await expect(getBlurhashAndSizeFromFile(new File(['x'], 'photo.png'))).rejects.toEqual(['load failed']);
  });
});
