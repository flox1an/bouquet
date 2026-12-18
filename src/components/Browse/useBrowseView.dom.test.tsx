/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo } from '../../utils/useServerInfo';
import type { TimelineItem } from './browseConstants';
import { DEFAULT_SORT } from './useBrowseView';

const mocks = vi.hoisted(() => ({
  queryCatalogAssetIds: vi.fn(),
}));

vi.mock('../../catalog/catalogClient', () => ({
  getCatalogClient: () => ({ queryCatalogAssetIds: (...args: unknown[]) => mocks.queryCatalogAssetIds(...args) }),
}));

import { loadBrowseView, saveBrowseViewState, useBrowseView, type BrowseViewState } from './useBrowseView';

const PUBKEY = 'p'.repeat(64);
const HASH = 'a'.repeat(16);

const storageValues = new Map<string, string>();
const fakeSessionStorage = Object.create(Storage.prototype) as Storage;
Object.defineProperties(fakeSessionStorage, {
  getItem: { value: (key: string) => storageValues.get(key) ?? null },
  setItem: { value: (key: string, value: string) => storageValues.set(key, value), configurable: true },
  removeItem: { value: (key: string) => storageValues.delete(key), configurable: true },
  clear: { value: () => storageValues.clear() },
});

function item(overrides: Partial<TimelineItem> & { assetId: string }): TimelineItem {
  return {
    id: overrides.assetId,
    pubkey: PUBKEY,
    searchText: '',
    availabilityState: 'unknown',
    displayTitleIsFallback: false,
    displayTitle: overrides.assetId,
    displayKindLabel: 'Unclassified file',
    displayType: 'image',
    eventId: 'event',
    eventAuthor: PUBKEY,
    blobCount: 1,
    totalBlobSize: 1,
    unknownBlobSizeCount: 0,
    replicaCount: 1,
    metadataCompleteness: 'complete',
    projectedAt: 1,
    displayDate: 1,
    displayDateSource: 'event',
    ...overrides,
  } as TimelineItem;
}

function server(overrides: Partial<ServerInfo> & { name: string }): ServerInfo {
  return {
    url: `https://${overrides.name}.example`,
    type: 'blossom',
    virtual: false,
    count: 0,
    size: 0,
    lastChange: 0,
    isLoading: false,
    isError: false,
    ...overrides,
  };
}

const savedView = (overrides: Partial<BrowseViewState> = {}): BrowseViewState => ({
  availabilityFilter: [],
  descriptiveOnly: false,
  displayMode: 'media',
  eventOnly: false,
  unlinkedOnly: false,
  groupDuplicates: true,
  scrollY: 0,
  search: '',
  sort: DEFAULT_SORT,
  typeFilter: 'all',
  ...overrides,
});

let scrollYValue = 0;
const scrollTo = vi.fn((options: ScrollToOptions) => {
  if (typeof options.top === 'number') scrollYValue = options.top;
});
const scrollBy = vi.fn((options: ScrollToOptions) => {
  if (typeof options.top === 'number') scrollYValue += options.top;
});
const rafCallbacks = new Map<number, FrameRequestCallback>();
let nextRafId = 1;
const requestAnimationFrameMock = vi.fn((callback: FrameRequestCallback) => {
  const id = nextRafId++;
  rafCallbacks.set(id, callback);
  return id;
});
const cancelAnimationFrameMock = vi.fn((id: number) => {
  rafCallbacks.delete(id);
});

function flushFrame() {
  const callbacks = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const callback of callbacks) callback(16);
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.stubGlobal('sessionStorage', fakeSessionStorage);
  storageValues.clear();
  mocks.queryCatalogAssetIds.mockReset();
  scrollYValue = 0;
  scrollTo.mockClear();
  scrollBy.mockClear();
  rafCallbacks.clear();
  nextRafId = 1;
  requestAnimationFrameMock.mockClear();
  cancelAnimationFrameMock.mockClear();
  Object.defineProperty(window, 'scrollY', { get: () => scrollYValue, configurable: true });
  Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true, writable: true });
  Object.defineProperty(window, 'scrollBy', { value: scrollBy, configurable: true, writable: true });
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrameMock);
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useBrowseView state', () => {
  it('starts from defaults and keeps filter toggles mutually exclusive', () => {
    const items = [item({ assetId: 'a' })];
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items,
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: undefined,
      })
    );

    expect(result.current).toMatchObject({
      displayMode: 'media',
      typeFilter: 'all',
      eventOnly: false,
      unlinkedOnly: false,
      descriptiveOnly: false,
      groupDuplicates: true,
      availabilityFilter: [],
      search: '',
      sort: DEFAULT_SORT,
      selectedServerName: undefined,
    });

    act(() => {
      result.current.setEventOnly(true);
    });
    expect(result.current.eventOnly).toBe(true);
    expect(result.current.unlinkedOnly).toBe(false);

    act(() => {
      result.current.setUnlinkedOnly(true);
    });
    expect(result.current.unlinkedOnly).toBe(true);
    expect(result.current.eventOnly).toBe(false);

    act(() => {
      result.current.setUnlinkedOnly(false);
    });
    expect(result.current.unlinkedOnly).toBe(false);
  });

  it('restores the exact saved view, falling back to the latest view per pubkey', () => {
    saveBrowseViewState(
      'loc',
      savedView({
        displayMode: 'list',
        typeFilter: 'video',
        eventOnly: true,
        search: 'sunset',
        availabilityFilter: ['complete'],
        groupDuplicates: false,
        sort: { field: 'size', direction: 'asc' },
      }),
      PUBKEY
    );

    const first = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [],
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );
    expect(first.result.current).toMatchObject({
      displayMode: 'list',
      typeFilter: 'video',
      eventOnly: true,
      search: 'sunset',
      availabilityFilter: ['complete'],
      groupDuplicates: false,
      sort: { field: 'size', direction: 'asc' },
    });
    first.unmount();

    // A different route key falls back to the latest view for this pubkey.
    const second = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'other-location',
        items: [],
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );
    expect(second.result.current.search).toBe('sunset');
    expect(second.result.current.displayMode).toBe('list');

    // Another user does not inherit that latest view.
    const third = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'new-location',
        items: [],
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: 'q'.repeat(64),
      })
    );
    expect(third.result.current.search).toBe('');
  });

  it('ignores corrupt stored view state', () => {
    storageValues.set('bouquet:timeline:loc', '{broken');
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [],
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: undefined,
      })
    );
    expect(result.current.displayMode).toBe('media');
    expect(result.current.sort).toEqual(DEFAULT_SORT);
  });

  it('clears all filters but keeps presentation preferences', () => {
    saveBrowseViewState(
      'loc',
      savedView({
        displayMode: 'list',
        sort: { field: 'title', direction: 'asc' },
        groupDuplicates: false,
        search: 'cats',
        typeFilter: 'audio',
        availabilityFilter: ['partial'],
        selectedServerName: 'one',
        eventOnly: true,
        descriptiveOnly: true,
      })
    );
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [],
        ready: false,
        version: 0,
        serverInfo: { one: server({ name: 'one' }) },
        pubkey: undefined,
      })
    );

    act(() => {
      result.current.clearAllFilters();
    });

    expect(result.current).toMatchObject({
      search: '',
      typeFilter: 'all',
      availabilityFilter: [],
      selectedServerName: undefined,
      eventOnly: false,
      descriptiveOnly: false,
      unlinkedOnly: false,
      displayMode: 'list',
      sort: { field: 'title', direction: 'asc' },
      groupDuplicates: false,
    });
  });
});

describe('useBrowseView catalog lookups', () => {
  it('filters by selected server membership and ignores a stale response after switching servers', async () => {
    const first = Promise.withResolvers<string[]>();
    const second = Promise.withResolvers<string[]>();
    mocks.queryCatalogAssetIds.mockImplementation((query: { serverId?: string }) =>
      query.serverId === 'https://one.example' ? first.promise : second.promise
    );
    const items = [item({ assetId: 'a' }), item({ assetId: 'b' })];
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items,
        ready: false,
        version: 0,
        serverInfo: { one: server({ name: 'one' }), two: server({ name: 'two' }) },
        pubkey: PUBKEY,
      })
    );

    act(() => {
      result.current.setSelectedServerName('one');
    });
    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledWith({ serverId: 'https://one.example' }));

    act(() => {
      result.current.setSelectedServerName('two');
    });
    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledTimes(2));

    await act(async () => {
      second.resolve(['b']);
      await flushMicrotasks();
    });
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['b']);

    await act(async () => {
      first.resolve(['a']);
      await flushMicrotasks();
    });
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['b']);
    expect(result.current.lookupError).toBeUndefined();
  });

  it('surfaces a server lookup failure instead of silently filtering everything away', async () => {
    mocks.queryCatalogAssetIds.mockRejectedValue(new Error('worker failed'));
    const items = [item({ assetId: 'a' })];
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items,
        ready: false,
        version: 0,
        serverInfo: { one: server({ name: 'one' }) },
        pubkey: PUBKEY,
      })
    );

    act(() => {
      result.current.setSelectedServerName('one');
    });

    await waitFor(() =>
      expect(result.current.lookupError).toBe('The server filter could not be applied, so everything is shown.')
    );
  });

  it('skips server lookups for virtual or unknown servers', async () => {
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [item({ assetId: 'a' })],
        ready: false,
        version: 0,
        serverInfo: { all: server({ name: 'all', virtual: true, url: 'all' }) },
        pubkey: PUBKEY,
      })
    );

    act(() => {
      result.current.setSelectedServerName('all');
    });
    await flushMicrotasks();
    expect(mocks.queryCatalogAssetIds).not.toHaveBeenCalled();
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['a']);

    act(() => {
      result.current.setSelectedServerName('missing');
    });
    await flushMicrotasks();
    expect(mocks.queryCatalogAssetIds).not.toHaveBeenCalled();
  });

  it('resolves hash searches through the catalog and ignores stale results', async () => {
    const first = Promise.withResolvers<string[]>();
    const second = Promise.withResolvers<string[]>();
    const firstHash = 'a'.repeat(16);
    const secondHash = 'b'.repeat(16);
    mocks.queryCatalogAssetIds.mockImplementation((query: { hashTerms?: string[] }) =>
      query.hashTerms?.[0] === firstHash ? first.promise : second.promise
    );
    const items = [item({ assetId: 'a-hit', searchText: 'plain' }), item({ assetId: 'b-hit', searchText: 'plain' })];
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items,
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    act(() => {
      result.current.setSearch(firstHash);
    });
    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledWith({ hashTerms: [firstHash] }));

    act(() => {
      result.current.setSearch(secondHash);
    });
    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledWith({ hashTerms: [secondHash] }));

    await act(async () => {
      second.resolve(['b-hit']);
      await flushMicrotasks();
    });
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['b-hit']);

    await act(async () => {
      first.resolve(['a-hit']);
      await flushMicrotasks();
    });
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['b-hit']);

    await act(async () => {
      result.current.setSearch('');
      await flushMicrotasks();
    });
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['a-hit', 'b-hit']);
  });

  it('reports hash lookup failure while still showing text matches', async () => {
    mocks.queryCatalogAssetIds.mockRejectedValue(new Error('worker failed'));
    const items = [item({ assetId: 'text-match', searchText: HASH }), item({ assetId: 'other', searchText: 'plain' })];
    const { result } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items,
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    act(() => {
      result.current.setSearch(HASH);
    });

    await waitFor(() =>
      expect(result.current.lookupError).toBe('The hash search could not be run, so results may be incomplete.')
    );
    expect(result.current.filteredItems.map(entry => entry.assetId)).toEqual(['text-match']);
  });

  it('re-runs catalog lookups when the refresh version changes', async () => {
    mocks.queryCatalogAssetIds.mockResolvedValue(['a']);
    const items = [item({ assetId: 'a' })];
    const props = {
      timelineLocationKey: 'loc',
      items,
      ready: false,
      version: 0,
      serverInfo: { one: server({ name: 'one' }) },
      pubkey: PUBKEY,
    };
    const { result, rerender } = renderHook(({ version }) => useBrowseView({ ...props, version }), {
      initialProps: { version: 0 },
    });

    act(() => {
      result.current.setSelectedServerName('one');
    });
    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledTimes(1));

    rerender({ version: 1 });
    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledTimes(2));
  });
});

describe('useBrowseView persistence and scroll restoration', () => {
  it('persists filter changes immediately and saves the final scroll position on unmount', () => {
    const { result, unmount } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [],
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    act(() => {
      result.current.setSearch('hello');
      result.current.setDisplayMode('list');
    });
    expect(loadBrowseView('loc', PUBKEY)).toMatchObject({ search: 'hello', displayMode: 'list', scrollY: 0 });

    scrollYValue = 77;
    window.dispatchEvent(new Event('scroll'));
    unmount();
    expect(loadBrowseView('loc', PUBKEY)).toMatchObject({ search: 'hello', displayMode: 'list', scrollY: 77 });
  });

  it('explicit save stores the clicked anchor and prevents an overwriting save on unmount', () => {
    const { result, unmount } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [],
        ready: false,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    scrollYValue = 55;
    act(() => {
      result.current.saveBrowseView('asset-x', 12);
    });
    expect(loadBrowseView('loc', PUBKEY)).toMatchObject({
      anchorAssetId: 'asset-x',
      anchorOffset: 12,
      scrollY: 55,
    });

    scrollYValue = 99;
    unmount();
    expect(loadBrowseView('loc', PUBKEY)).toMatchObject({
      anchorAssetId: 'asset-x',
      anchorOffset: 12,
      scrollY: 55,
    });
  });

  it('cancels scheduled restoration frames on unmount', async () => {
    saveBrowseViewState('loc', savedView({ scrollY: 100 }), PUBKEY);
    const { unmount } = renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [item({ assetId: 'a' })],
        ready: true,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    expect(requestAnimationFrameMock).toHaveBeenCalledOnce();
    const frameId = requestAnimationFrameMock.mock.results[0].value as number;
    unmount();
    expect(cancelAnimationFrameMock).toHaveBeenCalledWith(frameId);

    flushFrame();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('restores scroll position and fine-tunes to the saved anchor', () => {
    saveBrowseViewState('loc', savedView({ scrollY: 100, anchorAssetId: 'asset-x', anchorOffset: 20 }), PUBKEY);
    const asset = document.createElement('div');
    asset.dataset.assetId = 'asset-x';
    asset.getBoundingClientRect = () =>
      ({ top: 50, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 50, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(asset);

    renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [item({ assetId: 'asset-x' })],
        ready: true,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    flushFrame(); // initial jump
    expect(scrollTo).toHaveBeenCalledWith({ top: 100, behavior: 'instant' });

    flushFrame(); // settle anchor
    expect(scrollBy).toHaveBeenCalledWith({ top: 30, behavior: 'instant' });
    expect(scrollYValue).toBe(130);
    document.body.removeChild(asset);
  });

  it('does not restore scroll until async filter lookups resolve', async () => {
    saveBrowseViewState('loc', savedView({ scrollY: 100, search: HASH }), PUBKEY);
    const lookup = Promise.withResolvers<string[]>();
    mocks.queryCatalogAssetIds.mockReturnValue(lookup.promise);

    renderHook(() =>
      useBrowseView({
        timelineLocationKey: 'loc',
        items: [item({ assetId: 'a', searchText: HASH })],
        ready: true,
        version: 0,
        serverInfo: {},
        pubkey: PUBKEY,
      })
    );

    await waitFor(() => expect(mocks.queryCatalogAssetIds).toHaveBeenCalledWith({ hashTerms: [HASH] }));
    expect(requestAnimationFrameMock).not.toHaveBeenCalled();

    await act(async () => {
      lookup.resolve(['a']);
      await flushMicrotasks();
    });
    expect(requestAnimationFrameMock).toHaveBeenCalledOnce();
  });
});
