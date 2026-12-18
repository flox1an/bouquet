/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resizeImage } from './resize';

type FakeContext = { drawImage: ReturnType<typeof vi.fn> };

function installImageMocks(image: { width: number; height: number }) {
  const context: FakeContext = { drawImage: vi.fn() };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: (blob: Blob | null) => void, type?: string, quality?: number) => {
      callback(new Blob(['resized'], { type: type ?? 'image/png' }));
      void quality;
    }),
  };
  const originalCreateElement = document.createElement.bind(document);
  const createElement = vi
    .spyOn(document, 'createElement')
    .mockImplementation(((tag: string) =>
      tag === 'canvas' ? canvas : originalCreateElement(tag)) as typeof document.createElement);
  const createObjectURL = vi.fn(() => 'blob:source');
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL }));
  class FakeImage {
    naturalWidth = image.width;
    naturalHeight = image.height;
    onload: (() => void) | null = null;
    private _src = '';
    get src() {
      return this._src;
    }
    set src(value: string) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', FakeImage);
  return { canvas, context, createElement, createObjectURL };
}

const inputFile = (name = 'photo.png') => new File(['original'], name, { type: 'image/png' });

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(12345);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('resizeImage', () => {
  it('scales a landscape image down to the width limit preserving aspect ratio', async () => {
    const mocks = installImageMocks({ width: 400, height: 200 });

    const result = await resizeImage(inputFile(), 200, 200);

    expect(mocks.createObjectURL).toHaveBeenCalledWith(expect.any(File));
    expect(mocks.canvas.width).toBe(200);
    expect(mocks.canvas.height).toBe(100);
    expect(mocks.context.drawImage).toHaveBeenCalledWith(expect.any(Object), 0, 0, 200, 100);
    expect(mocks.canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png', 0.95);
    expect(result.name).toBe('photo.png');
    expect(result.type).toBe('image/png');
    expect(result.lastModified).toBe(12345);
  });

  it('scales a portrait image down to the height limit preserving aspect ratio', async () => {
    const mocks = installImageMocks({ width: 200, height: 400 });

    await resizeImage(inputFile(), 200, 200);

    expect(mocks.canvas.width).toBe(100);
    expect(mocks.canvas.height).toBe(200);
  });

  it('never upscales and keeps the source dimensions when no bounds are given', async () => {
    const mocks = installImageMocks({ width: 120, height: 80 });

    const result = await resizeImage(inputFile());

    expect(mocks.canvas.width).toBe(120);
    expect(mocks.canvas.height).toBe(80);
    expect(result.name).toBe('photo.png');
  });

  it('rejects when the canvas cannot encode a blob', async () => {
    const mocks = installImageMocks({ width: 100, height: 100 });
    mocks.canvas.toBlob.mockImplementation((callback: (blob: Blob | null) => void) => callback(null));

    await expect(resizeImage(inputFile(), 50, 50)).rejects.toBe('Could not convert image.');
  });
});
