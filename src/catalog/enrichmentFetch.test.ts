import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchBlobPrefix, fetchHlsPlaylist } from './enrichmentFetch';

type FakeResponse = {
  ok: boolean;
  status: number;
  headers: Headers;
  body: {
    getReader: () => { read: () => Promise<{ done: boolean; value?: Uint8Array }>; cancel: ReturnType<typeof vi.fn> };
  } | null;
};

function responseWithChunks(
  chunks: Uint8Array[],
  { status = 200, headers = {} }: { status?: number; headers?: Record<string, string> } = {}
): FakeResponse {
  const queue = [...chunks];
  const cancel = vi.fn();
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    body: {
      getReader: () => ({
        read: async () => (queue.length > 0 ? { done: false, value: queue.shift() } : { done: true }),
        cancel,
      }),
    },
  };
}

const textBytes = (text: string) => new TextEncoder().encode(text);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchBlobPrefix', () => {
  it('requests a range, concatenates chunks and reports declared size and mime type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      responseWithChunks([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])], {
        status: 206,
        headers: {
          'content-type': 'image/jpeg; charset=binary',
          'content-range': 'bytes 0-4/5',
        },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchBlobPrefix('https://media.example/file', 16);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://media.example/file',
      expect.objectContaining({ headers: { Range: 'bytes=0-15' } })
    );
    expect(Array.from(new Uint8Array(result.bytes))).toEqual([1, 2, 3, 4, 5]);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.size).toBe(5);
    expect(result.truncated).toBe(false);
  });

  it('retries without a Range header when the host rejects an oversized range with 416', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        responseWithChunks([new Uint8Array([0])], {
          status: 416,
          headers: { 'content-length': '0' },
        })
      )
      .mockResolvedValueOnce(
        responseWithChunks([new Uint8Array([9, 8, 7])], {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchBlobPrefix('https://media.example/small', 16);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ headers: { Range: 'bytes=0-15' } });
    expect(fetchMock.mock.calls[1][1]).not.toHaveProperty('headers');
    expect(Array.from(new Uint8Array(result.bytes))).toEqual([9, 8, 7]);
    expect(result.size).toBeUndefined();
  });

  it('truncates and cancels the reader once maxBytes is reached', async () => {
    const response = responseWithChunks([new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6])], {
      status: 206,
      headers: { 'content-range': 'bytes 0-5/50' },
    });
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchBlobPrefix('https://media.example/big', 4);

    expect(Array.from(new Uint8Array(result.bytes))).toEqual([1, 2, 3, 4]);
    expect(result.size).toBe(50);
    expect(result.truncated).toBe(true);
  });

  it('cancels the stream when a single chunk exceeds maxBytes', async () => {
    const cancel = vi.fn();
    const read = vi
      .fn()
      .mockResolvedValueOnce({ done: false, value: new Uint8Array([1, 2, 3, 4, 5]) })
      .mockResolvedValueOnce({ done: true });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 206,
      headers: new Headers({ 'content-range': 'bytes 0-4/10' }),
      body: { getReader: () => ({ read, cancel }) },
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchBlobPrefix('https://media.example/big', 4);

    expect(Array.from(new Uint8Array(result.bytes))).toEqual([1, 2, 3, 4]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(result.truncated).toBe(true);
  });

  it('marks a full buffer as truncated when the server declares no total size', async () => {
    const fetchMock = vi.fn().mockResolvedValue(responseWithChunks([new Uint8Array([1, 2, 3, 4])], { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchBlobPrefix('https://media.example/exact', 4);

    expect(result.truncated).toBe(true);
    expect(result.size).toBeUndefined();
  });

  it('falls back to content-length when content-range is malformed', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      responseWithChunks([new Uint8Array([1, 2])], {
        status: 206,
        headers: { 'content-range': 'bytes 0-1/*', 'content-length': '12' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchBlobPrefix('https://media.example/file', 16);

    expect(result.size).toBe(12);
    expect(result.truncated).toBe(true);
  });

  it('throws on an error status and on a response without a readable body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseWithChunks([], { status: 404 })));
    await expect(fetchBlobPrefix('https://media.example/missing', 16)).rejects.toThrow('HTTP 404');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, headers: new Headers(), body: null }));
    await expect(fetchBlobPrefix('https://media.example/empty', 16)).rejects.toThrow('no readable body');
  });
});

describe('fetchHlsPlaylist', () => {
  it('returns a short non-playlist body without a second request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(responseWithChunks([textBytes('plain file')], { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHlsPlaylist('https://media.example/file.txt')).resolves.toBe('plain file');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('returns a playlist shorter than the probe size as complete without fetching again', async () => {
    const body = '#EXTM3U\n#EXTINF:4,\nseg.ts\n';
    const fetchMock = vi.fn().mockResolvedValue(responseWithChunks([textBytes(body)], { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHlsPlaylist('https://media.example/short.m3u8')).resolves.toBe(body);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('pulls the full playlist when the 1 KiB probe starts with #EXTM3U and is full', async () => {
    const probeBody = `#EXTM3U\n${'#EXTINF:1,\nseg.ts\n'.repeat(80)}`;
    const probe = textBytes(probeBody.slice(0, 1024));
    const fullBody = probeBody + '#EXTINF:2,\nlast.ts\n';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        responseWithChunks([probe], { status: 206, headers: { 'content-range': `bytes 0-1023/${fullBody.length}` } })
      )
      .mockResolvedValueOnce(
        responseWithChunks([textBytes(fullBody)], {
          status: 206,
          headers: { 'content-range': `bytes 0-${fullBody.length - 1}/${fullBody.length}` },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHlsPlaylist('https://media.example/list.m3u8')).resolves.toBe(fullBody);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ headers: { Range: `bytes=0-${512 * 1024 - 1}` } });
  });

  it('rejects a playlist larger than the enrichment limit', async () => {
    const limit = 512 * 1024;
    const probe = new Uint8Array(1024);
    probe.set(textBytes('#EXTM3U\n'));
    const body = new Uint8Array(limit);
    body.set(textBytes('#EXTM3U\n'));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        responseWithChunks([probe], { status: 206, headers: { 'content-range': `bytes 0-1023/${limit + 10}` } })
      )
      .mockResolvedValueOnce(
        responseWithChunks([body], { status: 206, headers: { 'content-range': `bytes 0-${limit - 1}/${limit + 10}` } })
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHlsPlaylist('https://media.example/huge.m3u8')).rejects.toThrow(
      'Playlist exceeds the 512 KiB enrichment limit'
    );
  });
});
