/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enrichBlobPrefix: vi.fn(),
  enrichHls: vi.fn(),
  queryUnidentifiedBlobs: vi.fn(),
  fetchBlobPrefix: vi.fn(),
  fetchHlsPlaylist: vi.fn(),
}));

vi.mock('./catalogClient', () => ({
  getCatalogClient: () => ({
    enrichBlobPrefix: (...args: unknown[]) => mocks.enrichBlobPrefix(...args),
    enrichHls: (...args: unknown[]) => mocks.enrichHls(...args),
    queryUnidentifiedBlobs: (...args: unknown[]) => mocks.queryUnidentifiedBlobs(...args),
  }),
}));
vi.mock('./enrichmentFetch', () => ({
  fetchBlobPrefix: mocks.fetchBlobPrefix,
  fetchHlsPlaylist: mocks.fetchHlsPlaylist,
}));

// Module-level attempted cache and limiters must start empty for each test.
async function loadIdentify(): Promise<typeof import('./identifyBlobs')> {
  vi.resetModules();
  return import('./identifyBlobs');
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('identifyVisibleBlob', () => {
  it('reads the prefix once per hash and expands playlist mime types', async () => {
    mocks.enrichBlobPrefix.mockResolvedValue('application/vnd.apple.mpegurl');
    mocks.enrichHls.mockResolvedValue(undefined);
    const { identifyVisibleBlob } = await loadIdentify();

    identifyVisibleBlob('pk', 'a'.repeat(64), 'https://media.example/a.m3u8');
    identifyVisibleBlob('pk', 'a'.repeat(64), 'https://media.example/a.m3u8');

    await vi.waitFor(() => expect(mocks.enrichHls).toHaveBeenCalledOnce());
    expect(mocks.enrichBlobPrefix).toHaveBeenCalledOnce();
    expect(mocks.enrichBlobPrefix).toHaveBeenCalledWith(
      'pk',
      'a'.repeat(64),
      'https://media.example/a.m3u8',
      mocks.fetchBlobPrefix,
      16 * 1024,
      true
    );
    expect(mocks.enrichHls).toHaveBeenCalledWith('pk', 'a'.repeat(64), mocks.fetchHlsPlaylist);
  });

  it('does not expand non-playlist or unidentified files', async () => {
    mocks.enrichBlobPrefix.mockResolvedValueOnce('image/jpeg').mockResolvedValueOnce(undefined);
    const { identifyVisibleBlob } = await loadIdentify();

    identifyVisibleBlob('pk', 'b'.repeat(64), 'https://media.example/b.jpg');
    identifyVisibleBlob('pk', 'c'.repeat(64), 'https://media.example/c');
    await vi.waitFor(() => expect(mocks.enrichBlobPrefix).toHaveBeenCalledTimes(2));

    expect(mocks.enrichHls).not.toHaveBeenCalled();
  });

  it('swallows identification and expansion failures', async () => {
    mocks.enrichBlobPrefix.mockResolvedValueOnce('audio/mpegurl');
    mocks.enrichHls.mockRejectedValueOnce(new Error('offline'));
    const { identifyVisibleBlob } = await loadIdentify();

    identifyVisibleBlob('pk', 'd'.repeat(64), 'https://media.example/d.m3u8');
    await vi.waitFor(() => expect(mocks.enrichHls).toHaveBeenCalledOnce());

    mocks.enrichBlobPrefix.mockRejectedValueOnce(new Error('network down'));
    const { identifyVisibleBlob: identifyAgain } = await loadIdentify();
    identifyAgain('pk', 'e'.repeat(64), 'https://media.example/e');
    await vi.waitFor(() => expect(mocks.enrichBlobPrefix).toHaveBeenCalledTimes(2));
    expect(mocks.enrichHls).toHaveBeenCalledOnce();
  });
});

describe('identifyUnexplainedBlobs', () => {
  it('walks pending files, skips attempted hashes and announces the change once', async () => {
    mocks.queryUnidentifiedBlobs.mockResolvedValue([
      { sha256: 'a'.repeat(64), url: 'https://media.example/a' },
      { sha256: 'b'.repeat(64), url: 'https://media.example/b' },
    ]);
    mocks.enrichBlobPrefix.mockResolvedValue('image/png');
    const listener = vi.fn();
    window.addEventListener('bouquet-catalog-changed', listener);
    const { identifyUnexplainedBlobs } = await loadIdentify();

    await identifyUnexplainedBlobs('pk');

    expect(mocks.queryUnidentifiedBlobs).toHaveBeenCalledWith('pk');
    expect(mocks.enrichBlobPrefix).toHaveBeenCalledTimes(2);
    expect(mocks.enrichBlobPrefix).toHaveBeenCalledWith(
      'pk',
      'a'.repeat(64),
      'https://media.example/a',
      mocks.fetchBlobPrefix,
      16 * 1024,
      false
    );
    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener('bouquet-catalog-changed', listener);
  });

  it('does nothing for an empty sweep or a failed pending query', async () => {
    mocks.queryUnidentifiedBlobs.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('db down'));
    const listener = vi.fn();
    window.addEventListener('bouquet-catalog-changed', listener);
    const { identifyUnexplainedBlobs } = await loadIdentify();

    await identifyUnexplainedBlobs('pk');
    await identifyUnexplainedBlobs('pk');

    expect(mocks.enrichBlobPrefix).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener('bouquet-catalog-changed', listener);
  });

  it('announces periodically during a large sweep and at the end', async () => {
    const pending = Array.from({ length: 41 }, (_, index) => ({
      sha256: String(index).padStart(64, 'a'),
      url: `https://media.example/${index}`,
    }));
    mocks.queryUnidentifiedBlobs.mockResolvedValue(pending);
    mocks.enrichBlobPrefix.mockResolvedValue('image/png');
    const listener = vi.fn();
    window.addEventListener('bouquet-catalog-changed', listener);
    const { identifyUnexplainedBlobs } = await loadIdentify();

    await identifyUnexplainedBlobs('pk');

    expect(mocks.enrichBlobPrefix).toHaveBeenCalledTimes(41);
    expect(listener).toHaveBeenCalledTimes(2);
    window.removeEventListener('bouquet-catalog-changed', listener);
  });

  it('limits sweep concurrency and shares the attempted set with visible checks', async () => {
    const pending = Array.from({ length: 10 }, (_, index) => ({
      sha256: String(index).padStart(64, 'b'),
      url: `https://media.example/${index}`,
    }));
    const deferred: Array<() => void> = [];
    let active = 0;
    let maxActive = 0;
    mocks.queryUnidentifiedBlobs.mockResolvedValue(pending);
    mocks.enrichBlobPrefix.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          deferred.push(() => {
            active -= 1;
            resolve();
          });
        })
    );
    const { identifyUnexplainedBlobs } = await loadIdentify();

    const sweep = identifyUnexplainedBlobs('pk');
    await vi.waitFor(() => expect(deferred).toHaveLength(6));
    expect(mocks.enrichBlobPrefix).toHaveBeenCalledTimes(6);

    while (deferred.length > 0) {
      deferred.shift()!();
      await Promise.resolve();
    }
    await sweep;

    expect(maxActive).toBeLessThanOrEqual(6);
    expect(mocks.enrichBlobPrefix).toHaveBeenCalledTimes(10);
  });
});
