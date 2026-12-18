/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { BlobDescriptor } from 'blossom-client-sdk';
import type { Server } from './useUserServers';

const mocks = vi.hoisted(() => ({
  useNostr: vi.fn(),
  useUserServers: vi.fn(),
  mediaList: vi.fn(),
  rescanCatalog: vi.fn(),
  getCatalogClient: vi.fn(),
  fetchHlsPlaylist: vi.fn(),
}));

vi.mock('./nostr', () => ({ useNostr: () => mocks.useNostr() }));
vi.mock('./useUserServers', () => ({ useUserServers: () => mocks.useUserServers() }));
vi.mock('./server', () => ({
  mediaServer: (source: Server) => ({
    source,
    list: (...args: unknown[]) => mocks.mediaList(source, ...args),
  }),
}));
vi.mock('../catalog/rescan', () => ({
  rescanCatalog: (...args: unknown[]) => mocks.rescanCatalog(...args),
}));
vi.mock('../catalog/catalogClient', () => ({
  getCatalogClient: () => mocks.getCatalogClient(),
}));
vi.mock('../catalog/enrichmentFetch', () => ({
  fetchHlsPlaylist: mocks.fetchHlsPlaylist,
}));

import { useServerInfo } from './useServerInfo';

const PUBKEY = 'p'.repeat(64);
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);

const signEventTemplate = vi.fn(async () => ({}) as never);

function blob(sha256: string, size: number, uploaded: number): BlobDescriptor {
  return { sha256, url: `https://media.example/${sha256}`, type: 'image/jpeg', size, uploaded };
}

const serverA: Server = { type: 'blossom', name: 'one', url: 'https://one.example' };
const serverB: Server = { type: 'blossom', name: 'two', url: 'https://two.example' };
const nostrBuild: Server = { type: 'nip96', name: 'nostr.build', url: 'https://nostr.build' };

let catalogClient: {
  ingestServerList: Mock;
  queryPlaylistHashes: Mock;
  enrichHls: Mock;
};

function renderServerInfo() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useServerInfo(), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children),
  });
}

beforeEach(() => {
  catalogClient = {
    ingestServerList: vi.fn().mockResolvedValue(undefined),
    queryPlaylistHashes: vi.fn().mockResolvedValue([]),
    enrichHls: vi.fn().mockResolvedValue(undefined),
  };
  mocks.getCatalogClient.mockReturnValue(catalogClient);
  mocks.useNostr.mockReturnValue({
    user: { pubkey: PUBKEY, relayUrls: [], writeRelayUrls: [] },
    signEventTemplate,
  });
  mocks.useUserServers.mockReturnValue({ servers: [serverA, serverB] });
  mocks.mediaList.mockReset();
  mocks.rescanCatalog.mockReset();
  mocks.fetchHlsPlaylist.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useServerInfo aggregation', () => {
  it('does not query listings without a user or configured servers', async () => {
    mocks.useNostr.mockReturnValue({ user: undefined, signEventTemplate });
    const first = renderServerInfo();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.mediaList).not.toHaveBeenCalled();
    expect(catalogClient.queryPlaylistHashes).not.toHaveBeenCalled();
    first.unmount();

    mocks.useNostr.mockReturnValue({ user: { pubkey: PUBKEY, relayUrls: [] }, signEventTemplate });
    mocks.useUserServers.mockReturnValue({ servers: [] });
    renderServerInfo();
    await waitFor(() => expect(catalogClient.queryPlaylistHashes).toHaveBeenCalledOnce());
    expect(mocks.mediaList).not.toHaveBeenCalled();
    expect(catalogClient.ingestServerList).not.toHaveBeenCalled();
  });

  it('merges server info, deduplicates blobs across servers and answers distribution lookups', async () => {
    const shared = blob(HASH_A, 10, 5);
    mocks.mediaList.mockImplementation((server: Server) =>
      Promise.resolve(server.name === 'one' ? [shared, blob(HASH_B, 20, 7)] : [shared, blob(HASH_C, 30, 9)])
    );
    const { result } = renderServerInfo();

    await waitFor(() => expect(result.current.serverInfo.one?.count).toBe(2));

    expect(result.current.serverInfo.one).toMatchObject({
      name: 'one',
      virtual: false,
      count: 2,
      size: 30,
      lastChange: 7,
      isLoading: false,
      isError: false,
    });
    expect(result.current.serverInfo.two).toMatchObject({ count: 2, size: 40, lastChange: 9 });
    expect(result.current.serverInfo['All servers']).toMatchObject({
      virtual: true,
      count: 3,
      size: 60,
      lastChange: 9,
      isLoading: false,
      isError: false,
    });
    expect(result.current.serverInfo['All servers'].blobs?.map(entry => entry.sha256)).toEqual([
      HASH_A,
      HASH_B,
      HASH_C,
    ]);
    expect(result.current.configuredServers.map(server => server.name)).toEqual(['one', 'two']);

    expect(result.current.distribution[HASH_A].servers).toEqual(['one', 'two']);
    expect(result.current.distribution[HASH_B].servers).toEqual(['one']);
    expect(result.current.distribution[HASH_C].servers).toEqual(['two']);
    expect(result.current.knownServersFor(HASH_A)).toEqual(['one', 'two']);
    expect(result.current.knownServersFor('missing')).toEqual([]);
    expect(result.current.knownServersFor(undefined)).toEqual([]);
  });

  it('marks loading and error states across servers and the aggregate', async () => {
    const pending = Promise.withResolvers<BlobDescriptor[]>();
    mocks.mediaList.mockImplementation((server: Server) =>
      server.name === 'one' ? pending.promise : Promise.reject(new Error('offline'))
    );
    const { result } = renderServerInfo();

    await waitFor(() => expect(result.current.serverInfo.two?.isError).toBe(true));
    expect(result.current.serverInfo.one.isLoading).toBe(true);
    expect(result.current.serverInfo['All servers']).toMatchObject({ isLoading: true, isError: true });

    await act(async () => {
      pending.resolve([blob(HASH_A, 10, 5)]);
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.serverInfo.one.isLoading).toBe(false));
    expect(result.current.serverInfo.one.count).toBe(1);
  });
});

describe('useServerInfo ingestion and playlist expansion', () => {
  it('ingests each server listing with the right state, error and full flag', async () => {
    mocks.useUserServers.mockReturnValue({ servers: [serverA, nostrBuild, serverB] });
    mocks.mediaList.mockImplementation((server: Server) => {
      if (server.name === 'one') return Promise.resolve([blob(HASH_A, 10, 5)]);
      if (server.name === 'two') return Promise.reject(new Error('offline'));
      return Promise.resolve([blob(HASH_B, 20, 7)]);
    });

    renderServerInfo();

    await waitFor(() =>
      expect(catalogClient.ingestServerList).toHaveBeenCalledWith(
        PUBKEY,
        expect.objectContaining({ state: 'failed', error: 'offline' })
      )
    );
    await waitFor(() =>
      expect(catalogClient.ingestServerList).toHaveBeenCalledWith(
        PUBKEY,
        expect.objectContaining({ state: 'complete', full: true })
      )
    );

    const calls = catalogClient.ingestServerList.mock.calls;
    expect(calls).toContainEqual([
      PUBKEY,
      {
        server: { url: serverA.url, type: serverA.type },
        blobs: [blob(HASH_A, 10, 5)],
        state: 'complete',
        error: undefined,
        full: true,
      },
    ]);
    expect(calls).toContainEqual([
      PUBKEY,
      {
        server: { url: nostrBuild.url, type: nostrBuild.type },
        blobs: [blob(HASH_B, 20, 7)],
        state: 'unsupported',
        error: undefined,
        full: false,
      },
    ]);
    expect(calls).toContainEqual([
      PUBKEY,
      {
        server: { url: serverB.url, type: serverB.type },
        blobs: undefined,
        state: 'failed',
        error: 'offline',
        full: false,
      },
    ]);
  });

  it('forwards streaming progress from a listing to the catalog', async () => {
    mocks.useUserServers.mockReturnValue({ servers: [serverA] });
    mocks.mediaList.mockImplementation(
      async (_server: Server, _pubkey: string, _sign: unknown, onProgress: (progress: unknown) => void) => {
        onProgress({
          blobs: [blob(HASH_A, 10, 5)],
          cursor: 'c1',
          received: 1,
          state: 'pending',
          error: 'page hiccup',
        });
        return [blob(HASH_A, 10, 5)];
      }
    );

    renderServerInfo();

    await waitFor(() => expect(catalogClient.ingestServerList).toHaveBeenCalled());
    expect(catalogClient.ingestServerList).toHaveBeenCalledWith(PUBKEY, {
      server: { url: serverA.url, type: serverA.type },
      blobs: [blob(HASH_A, 10, 5)],
      cursor: 'c1',
      state: 'pending',
      error: 'page hiccup',
      received: 1,
    });
  });

  it('expands playlist hashes once per sync key, swallows failures and limiter-bounds concurrency', async () => {
    mocks.useUserServers.mockReturnValue({ servers: [serverA] });
    const listing = Promise.withResolvers<BlobDescriptor[]>();
    mocks.mediaList.mockReturnValue(listing.promise);
    const playlistHashes = [HASH_A, HASH_B, HASH_C, 'd'.repeat(64), 'e'.repeat(64)];
    catalogClient.queryPlaylistHashes.mockResolvedValue(playlistHashes);
    const pending = new Map<string, PromiseWithResolvers<void>>();
    catalogClient.enrichHls.mockImplementation((_pubkey: string, hash: string) => {
      const deferred = Promise.withResolvers<void>();
      pending.set(hash, deferred);
      return deferred.promise;
    });

    const { rerender, unmount } = renderServerInfo();
    await waitFor(() => expect(catalogClient.enrichHls).toHaveBeenCalledTimes(4));
    expect(catalogClient.queryPlaylistHashes).toHaveBeenCalledOnce();
    expect(catalogClient.enrichHls).toHaveBeenCalledWith(PUBKEY, HASH_A, mocks.fetchHlsPlaylist);

    // Four run at once; the fifth waits until one settles.
    pending.get(HASH_A)!.resolve();
    await waitFor(() => expect(catalogClient.enrichHls).toHaveBeenCalledTimes(5));

    pending.get(HASH_B)!.reject(new Error('bad playlist'));
    pending.get(HASH_C)!.resolve();
    pending.get('d'.repeat(64))!.resolve();
    pending.get('e'.repeat(64))!.resolve();
    await act(async () => {
      await Promise.resolve();
    });

    rerender();
    await act(async () => {
      await Promise.resolve();
    });
    expect(catalogClient.queryPlaylistHashes).toHaveBeenCalledOnce();
    expect(catalogClient.enrichHls).toHaveBeenCalledTimes(5);

    unmount();
    listing.resolve([blob(HASH_A, 10, 5)]);
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('does not fail ingestion when playlist queries or expansion reject', async () => {
    mocks.useUserServers.mockReturnValue({ servers: [serverA] });
    mocks.mediaList.mockRejectedValue(new Error('listing failed'));
    catalogClient.queryPlaylistHashes.mockRejectedValue(new Error('catalog offline'));

    renderServerInfo();
    await waitFor(() =>
      expect(catalogClient.ingestServerList).toHaveBeenCalledWith(
        PUBKEY,
        expect.objectContaining({ state: 'failed', error: 'listing failed' })
      )
    );
    await waitFor(() => expect(catalogClient.queryPlaylistHashes).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(catalogClient.enrichHls).not.toHaveBeenCalled();
  });

  it('re-scans through rescanCatalog, refreshes caches and re-runs playlist expansion even for identical listings', async () => {
    mocks.useUserServers.mockReturnValue({ servers: [serverA] });
    mocks.mediaList.mockResolvedValue([blob(HASH_A, 10, 5)]);
    catalogClient.queryPlaylistHashes.mockResolvedValue([HASH_A]);
    mocks.rescanCatalog.mockImplementation(async (_catalog, args) => {
      await args.list(args.servers[0]);
      return [{ serverId: serverA.url, received: 1, state: 'complete' }];
    });

    const { result } = renderServerInfo();
    await waitFor(() => expect(result.current.serverInfo.one?.count).toBe(1));
    await waitFor(() => expect(catalogClient.enrichHls).toHaveBeenCalled());
    const queriesBeforeRescan = catalogClient.queryPlaylistHashes.mock.calls.length;
    const enrichCallsBeforeRescan = catalogClient.enrichHls.mock.calls.length;
    const ingestBeforeRescan = catalogClient.ingestServerList.mock.calls.length;
    const listCallsBeforeRescan = mocks.mediaList.mock.calls.length;

    await act(async () => {
      await result.current.rescan();
    });

    expect(mocks.rescanCatalog).toHaveBeenCalledOnce();
    const [catalogArg, rescanArgs] = mocks.rescanCatalog.mock.calls[0];
    expect(catalogArg).toBe(catalogClient);
    expect(rescanArgs).toMatchObject({
      pubkey: PUBKEY,
      servers: [{ url: serverA.url, type: serverA.type, name: serverA.name }],
    });
    // The refreshed react-query listing ran again during rescan.
    expect(mocks.mediaList.mock.calls.length).toBeGreaterThan(listCallsBeforeRescan);
    await waitFor(() =>
      expect(catalogClient.queryPlaylistHashes.mock.calls.length).toBeGreaterThan(queriesBeforeRescan)
    );
    await waitFor(() => expect(catalogClient.enrichHls.mock.calls.length).toBeGreaterThan(enrichCallsBeforeRescan));
    // Rescan ingestion stays owned by rescanCatalog; the hook does not double-ingest.
    expect(catalogClient.ingestServerList.mock.calls.length).toBe(ingestBeforeRescan);
  });
});
