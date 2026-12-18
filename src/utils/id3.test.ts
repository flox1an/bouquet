/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fromFile: vi.fn(),
}));

vi.mock('@catamphetamine/id3js/browser', () => ({ fromFile: mocks.fromFile }));

type FakeRequest = {
  result?: unknown;
  error?: unknown;
  onsuccess?: () => void;
  onerror?: () => void;
  onupgradeneeded?: (event: { target: FakeRequest }) => void;
};

function installFakeIndexedDB(options: { records?: Map<string, unknown>; failOpenTimes?: number } = {}) {
  const stores = new Map<string, Map<string, unknown>>();
  stores.set('id3', new Map(options.records ?? []));
  let remainingFailures = options.failOpenTimes ?? 0;
  const open = vi.fn(() => {
    const request: FakeRequest = { result: undefined, error: undefined };
    const db = {
      createObjectStore: (name: string) => {
        if (!stores.has(name)) stores.set(name, new Map());
      },
      transaction: (storeName: string) => ({
        objectStore: () => {
          const store = stores.get(storeName)!;
          return {
            get: (key: string) => {
              const req: FakeRequest = { result: store.get(key) };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
            put: (value: unknown, key: string) => {
              const req: FakeRequest = {};
              queueMicrotask(() => {
                store.set(key, value);
                req.onsuccess?.();
              });
              return req;
            },
          };
        },
      }),
    };
    queueMicrotask(() => {
      request.result = db;
      request.onupgradeneeded?.({ target: request });
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        request.error = new Error('indexedDB unavailable');
        request.onerror?.();
        return;
      }
      request.onsuccess?.();
    });
    return request;
  });
  vi.stubGlobal('indexedDB', { open });
  return { stores, open, records: stores.get('id3')! };
}

const textBytes = (text: string) => new Uint8Array([...text].map(char => char.charCodeAt(0)));

type FetchBodyResponse = {
  ok: boolean;
  status: number;
  headers: Headers;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

function bytesResponse(bytes: Uint8Array, status = 200): FetchBodyResponse {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    arrayBuffer: async () => buffer,
  };
}

function id3Header(payloadLength: number) {
  const bytes = new Uint8Array(10);
  bytes.set(textBytes('ID3'), 0);
  bytes[6] = (payloadLength >> 21) & 0x7f;
  bytes[7] = (payloadLength >> 14) & 0x7f;
  bytes[8] = (payloadLength >> 7) & 0x7f;
  bytes[9] = payloadLength & 0x7f;
  return bytes;
}

// Module-level IDB promise and queue state must start fresh per test.
async function loadId3(): Promise<typeof import('./id3')> {
  vi.resetModules();
  return import('./id3');
}

const HASH = 'a'.repeat(64);

beforeEach(() => {
  mocks.fromFile.mockReset();
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchId3Tag', () => {
  it('returns a cached tag without touching the network', async () => {
    const fake = installFakeIndexedDB({ records: new Map([[HASH, { title: 'Cached', artist: 'Artist' }]]) });
    const { fetchId3Tag } = await loadId3();

    await expect(fetchId3Tag(HASH, 'https://media.example/a.mp3')).resolves.toEqual({
      id3: { title: 'Cached', artist: 'Artist' },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.fromFile).not.toHaveBeenCalled();
    expect(fake.records.get(HASH)).toEqual({ title: 'Cached', artist: 'Artist' });
  });

  it('parses a local file even when a cached tag exists, then stores the fresh tag', async () => {
    const fake = installFakeIndexedDB({ records: new Map([[HASH, { title: 'Stale' }]]) });
    const localFile = new File(['audio'], 'track.mp3', { type: 'audio/mpeg' });
    mocks.fromFile.mockResolvedValue({
      title: 'Fresh',
      artist: '',
      album: 'Album',
      year: '',
    });
    const { fetchId3Tag } = await loadId3();

    const result = await fetchId3Tag(HASH, 'https://media.example/a.mp3', localFile);

    expect(mocks.fromFile).toHaveBeenCalledWith(localFile);
    expect(fetch).not.toHaveBeenCalled();
    expect(result).toEqual({
      id3: { title: 'Fresh', artist: undefined, album: 'Album', year: undefined },
      coverFull: undefined,
    });
    expect(fake.records.get(HASH)).toEqual({
      title: 'Fresh',
      artist: undefined,
      album: 'Album',
      year: undefined,
    });
  });

  it('reads only the ID3 v2 tag range when the header declares a valid tag length', async () => {
    const fake = installFakeIndexedDB();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(bytesResponse(id3Header(20), 206))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array(30), 206));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue({ title: 'Range tag' });
    const { fetchId3Tag } = await loadId3();

    const result = await fetchId3Tag(HASH, 'https://media.example/a.mp3');

    expect(result?.id3).toEqual({ title: 'Range tag' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]).toEqual(['https://media.example/a.mp3', { headers: { Range: 'bytes=0-9' } }]);
    expect(fetchMock.mock.calls[1]).toEqual(['https://media.example/a.mp3', { headers: { Range: 'bytes=0-29' } }]);
    const parsedFile = mocks.fromFile.mock.calls[0][0] as File;
    expect(parsedFile.name).toBe(`${HASH}.mp3`);
    expect(parsedFile.type).toBe('audio/mpeg');
    expect(fake.records.get(HASH)).toEqual({ title: 'Range tag' });
  });

  it('falls back to the full file when the tag range cannot be parsed', async () => {
    installFakeIndexedDB();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(bytesResponse(id3Header(20), 206))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array(30), 206))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array([1, 2, 3]), 200));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ title: 'From full download', kind: 'v2', images: [] });
    const { fetchId3Tag } = await loadId3();

    const result = await fetchId3Tag(HASH, 'https://media.example/a.mp3');

    expect(result?.id3.title).toBe('From full download');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1]).toBeUndefined();
  });

  it('downloads the full file when the range response has no valid ID3 header', async () => {
    installFakeIndexedDB();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(bytesResponse(textBytes('not an id3'), 206))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array([1, 2, 3]), 200));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue({ title: 'Full file' });
    const { fetchId3Tag } = await loadId3();

    const result = await fetchId3Tag(HASH, 'https://media.example/a.mp3');

    expect(result?.id3.title).toBe('Full file');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]).toEqual({ headers: { Range: 'bytes=0-9' } });
    expect(fetchMock.mock.calls[1][1]).toBeUndefined();
  });

  it('parses a 200 response body directly without requesting a tag range', async () => {
    installFakeIndexedDB();
    const fetchMock = vi.fn().mockResolvedValue(bytesResponse(new Uint8Array([9, 9]), 200));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue({ title: 'Whole body' });
    const { fetchId3Tag } = await loadId3();

    const result = await fetchId3Tag(HASH, 'https://media.example/a.mp3');

    expect(result?.id3.title).toBe('Whole body');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('falls back to the full download when the range request fails', async () => {
    installFakeIndexedDB();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(bytesResponse(new Uint8Array(), 400))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array([5]), 200));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue({ title: 'Recovered' });
    const { fetchId3Tag } = await loadId3();

    await expect(fetchId3Tag(HASH, 'https://media.example/a.mp3')).resolves.toMatchObject({
      id3: { title: 'Recovered' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns undefined without a blob URL or local file, and swallows parse failures', async () => {
    installFakeIndexedDB();
    const { fetchId3Tag } = await loadId3();

    await expect(fetchId3Tag(HASH)).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(bytesResponse(new Uint8Array([9]), 200))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array([9]), 200));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue(undefined);

    await expect(fetchId3Tag(HASH, 'https://media.example/a.mp3')).resolves.toBeUndefined();
    expect(mocks.fromFile).toHaveBeenCalledTimes(2);
  });

  it('rejects when the full audio download fails after a failed header request', async () => {
    installFakeIndexedDB();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(bytesResponse(new Uint8Array(), 400))
      .mockResolvedValueOnce(bytesResponse(new Uint8Array(), 404));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchId3Tag } = await loadId3();

    await expect(fetchId3Tag(HASH, 'https://media.example/a.mp3')).rejects.toThrow('Audio download failed with 404');
  });

  it('retries opening IndexedDB after a transient open failure', async () => {
    const fake = installFakeIndexedDB({ failOpenTimes: 1 });
    const { fetchId3Tag } = await loadId3();

    await expect(fetchId3Tag(HASH)).rejects.toThrow('indexedDB unavailable');
    await expect(fetchId3Tag(HASH)).resolves.toBeUndefined();
    expect(fake.open).toHaveBeenCalledTimes(2);
  });

  it('resizes the first v2 cover image to fit the 128px box and returns the full-size object URL', async () => {
    installFakeIndexedDB();
    const drawImage = vi.fn();
    const ctx = { drawImage };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ctx),
      toDataURL: vi.fn(() => 'data:image/jpeg;base64,cover'),
    };
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas' ? canvas : originalCreateElement(tag)) as typeof document.createElement);
    const createObjectURL = vi.fn(() => 'blob:cover-object');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL }));
    class FakeImage {
      width = 200;
      height = 100;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    mocks.fromFile.mockResolvedValue({
      kind: 'v2',
      title: 'Cover song',
      images: [{ data: new Uint8Array([1, 2, 3]).buffer }],
    });
    const { fetchId3Tag } = await loadId3();

    const result = await fetchId3Tag(HASH, undefined, new File(['x'], 'x.mp3'));

    expect(result?.coverFull).toBe('blob:cover-object');
    expect(result?.id3.cover).toBe('data:image/jpeg;base64,cover');
    expect(canvas.width).toBe(128);
    expect(canvas.height).toBe(64);
    expect(drawImage).toHaveBeenCalledWith(expect.any(FakeImage), 0, 0, 128, 64);
    expect(canvas.toDataURL).toHaveBeenCalledWith('image/jpeg');
  });

  it('rejects when the cover image cannot be loaded', async () => {
    installFakeIndexedDB();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:cover-object') }));
    class FailingImage {
      width = 10;
      height = 10;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', FailingImage);
    mocks.fromFile.mockResolvedValue({
      kind: 'v2',
      images: [{ data: new Uint8Array([1]).buffer }],
    });
    const { fetchId3Tag } = await loadId3();

    await expect(fetchId3Tag(HASH, undefined, new File(['x'], 'x.mp3'))).rejects.toThrow('Image could not be loaded');
  });
});

describe('queueId3Tag', () => {
  it('deduplicates concurrent requests for the same hash', async () => {
    installFakeIndexedDB();
    const fetchMock = vi.fn().mockResolvedValue(bytesResponse(new Uint8Array([1]), 200));
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue({ title: 'Once' });
    const { queueId3Tag } = await loadId3();

    const first = queueId3Tag(HASH, 'https://media.example/a.mp3');
    const second = queueId3Tag(HASH, 'https://media.example/a.mp3');

    expect(first).toBe(second);
    await expect(first).resolves.toEqual({ id3: { title: 'Once' }, coverFull: undefined });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('runs at most three loads at once and drains the queue as loads settle', async () => {
    installFakeIndexedDB();
    const pending: Array<{ promise: Promise<FetchBodyResponse>; resolve: (response: FetchBodyResponse) => void }> = [];
    const fetchMock = vi.fn<(...args: unknown[]) => Promise<FetchBodyResponse>>(() => {
      const deferred = Promise.withResolvers<FetchBodyResponse>();
      pending.push(deferred);
      return deferred.promise;
    });
    vi.stubGlobal('fetch', fetchMock);
    mocks.fromFile.mockResolvedValue({ title: 'Queued' });
    const { queueId3Tag } = await loadId3();

    const hashes = ['a', 'b', 'c', 'd'].map(char => char.repeat(64));
    const loads = hashes.map((hash, index) => queueId3Tag(hash, `https://media.example/${index}.mp3`));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([
      'https://media.example/0.mp3',
      'https://media.example/1.mp3',
      'https://media.example/2.mp3',
    ]);

    pending[0].resolve(bytesResponse(new Uint8Array([1]), 200));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(fetchMock.mock.calls[3][0]).toBe('https://media.example/3.mp3');

    for (let index = 1; index < pending.length; index++) {
      pending[index].resolve(bytesResponse(new Uint8Array([1]), 200));
      await Promise.resolve();
    }
    await expect(Promise.all(loads)).resolves.toEqual(
      hashes.map(() => ({ id3: { title: 'Queued' }, coverFull: undefined }))
    );
  });
});
