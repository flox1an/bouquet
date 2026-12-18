import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject, firstValueFrom, from, of, toArray } from 'rxjs';
import type { Filter, NostrEvent } from 'nostr-tools';

const mocks = vi.hoisted(() => ({
  poolRequest: vi.fn<(...args: unknown[]) => unknown>(),
  poolRelay: vi.fn<(...args: unknown[]) => unknown>(),
  poolPublish: vi.fn<(...args: unknown[]) => unknown>(),
  poolSubscription: vi.fn<(...args: unknown[]) => unknown>(),
  relayRequest: vi.fn<(...args: unknown[]) => unknown>(),
  openDB: vi.fn<() => Promise<{ kind: string }>>(async () => ({ kind: 'idb' })),
  getEventsForFilters: vi.fn<(...args: unknown[]) => Promise<{ id: string }[]>>(async () => [{ id: 'cached' }]),
  addEvents: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  createEventLoaderForStore: vi.fn<(...args: unknown[]) => void>(),
  persistEventsToCache: vi.fn<(...args: unknown[]) => void>(),
  signerClass: class {
    static subscriptionMethod: unknown;
    static publishMethod: unknown;
  },
}));

vi.mock('applesauce-core', () => ({ EventStore: class {} }));
vi.mock('applesauce-relay', () => ({
  RelayPool: class {
    request = (...args: unknown[]) => mocks.poolRequest(...args);
    relay = (...args: unknown[]) => mocks.poolRelay(...args);
    publish = (...args: unknown[]) => mocks.poolPublish(...args);
    subscription = (...args: unknown[]) => mocks.poolSubscription(...args);
  },
}));
vi.mock('applesauce-loaders/loaders', () => ({
  createEventLoaderForStore: (...args: unknown[]) => mocks.createEventLoaderForStore(...args),
}));
vi.mock('nostr-idb', () => ({
  openDB: () => mocks.openDB(),
  getEventsForFilters: (...args: unknown[]) => mocks.getEventsForFilters(...args),
  addEvents: (...args: unknown[]) => mocks.addEvents(...args),
}));
vi.mock('applesauce-core/helpers', () => ({
  persistEventsToCache: (...args: unknown[]) => mocks.persistEventsToCache(...args),
}));
vi.mock('applesauce-signers', () => ({ NostrConnectSigner: mocks.signerClass }));

import {
  DEFAULT_RELAYS,
  cacheRequest,
  connectToRelays,
  eventStore,
  mergeRelays,
  normalizeRelay,
  publishMethod,
  relayPool,
  requestComplete,
  subscriptionMethod,
  writeRelays,
} from './core';
import { NostrConnectSigner } from 'applesauce-signers';

const event = (id: string): NostrEvent =>
  ({ id, pubkey: 'p', kind: 1, created_at: 1, tags: [], content: '', sig: 's' }) as NostrEvent;

beforeEach(() => {
  mocks.poolRequest.mockReset();
  mocks.poolRelay.mockReset();
  mocks.poolPublish.mockReset();
  mocks.poolSubscription.mockReset();
  mocks.relayRequest.mockReset();
  mocks.getEventsForFilters.mockClear();
  mocks.addEvents.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('relay url helpers', () => {
  it('canonicalizes ws/wss relay urls and rejects garbage or unsafe forms', () => {
    expect(normalizeRelay('  wss://Relay.Example/  ')).toBe('wss://relay.example/');
    expect(normalizeRelay('wss://relay.example:443')).toBe('wss://relay.example/');
    expect(normalizeRelay('ws://relay.example/path')).toBe('ws://relay.example/path');
    expect(normalizeRelay('https://relay.example')).toBeUndefined();
    expect(normalizeRelay('wss://user:pass@relay.example')).toBeUndefined();
    expect(normalizeRelay('wss://relay.example/#fragment')).toBeUndefined();
    expect(normalizeRelay('not a url')).toBeUndefined();
    expect(normalizeRelay('')).toBeUndefined();
  });

  it('merges user relays before defaults, deduplicating normalized URLs', () => {
    const merged = mergeRelays(['wss://user.example', 'https://bad.example', 'wss://user.example/']);

    expect(merged[0]).toBe('wss://user.example/');
    expect(merged).toContain('wss://relay.nostr.band/');
    expect(merged).toHaveLength(DEFAULT_RELAYS.length + 1);
    expect(new Set(merged).size).toBe(merged.length);
    expect(mergeRelays()).toHaveLength(DEFAULT_RELAYS.length);
  });

  it('writes only to user write relays, falling back to defaults only when absent', () => {
    expect(writeRelays(['wss://write.example', 'wss://write.example/', 'bad'])).toEqual(['wss://write.example/']);
    expect(writeRelays([])).toEqual([]);
    expect(writeRelays()).toEqual(DEFAULT_RELAYS.map(relay => normalizeRelay(relay)));
  });
});

describe('relay pool wiring', () => {
  it('reads complete pages until silence and errors the stream on timeout', async () => {
    const filters: Filter[] = [{ kinds: [1] }];
    mocks.relayRequest.mockReturnValueOnce(of(event('a'), event('b')));
    mocks.poolRelay.mockReturnValue({ request: (...args: unknown[]) => mocks.relayRequest(...args) });

    const events = await firstValueFrom(requestComplete('wss://relay.example', filters).pipe(toArray()));
    expect(events.map(entry => entry.id)).toEqual(['a', 'b']);
    expect(mocks.poolRelay).toHaveBeenCalledWith('wss://relay.example');
    expect(mocks.relayRequest).toHaveBeenCalledWith(filters);

    vi.useFakeTimers();
    const silent = new Subject<NostrEvent>();
    mocks.relayRequest.mockReturnValueOnce(silent);
    const error = vi.fn();
    const complete = vi.fn();
    const subscription = requestComplete('wss://relay.example', filters).subscribe({ error, complete });
    silent.next(event('before-timeout'));
    await vi.advanceTimersByTimeAsync(4999);
    expect(error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(error).toHaveBeenCalledOnce();
    expect(complete).not.toHaveBeenCalled();
    subscription.unsubscribe();
  });

  it('ends a multi-relay read at the deadline with whatever already arrived', async () => {
    vi.useFakeTimers();
    const stream = new Subject<NostrEvent>();
    mocks.poolRequest.mockReturnValueOnce(stream);
    const received: NostrEvent[] = [];
    const complete = vi.fn();

    const subscription = relayPool
      .request(['wss://relay.example'], [{ kinds: [1] }])
      .subscribe({ next: entry => received.push(entry), complete });

    stream.next(event('early'));
    await vi.advanceTimersByTimeAsync(5000);

    expect(received.map(entry => entry.id)).toEqual(['early']);
    expect(complete).toHaveBeenCalledOnce();
    subscription.unsubscribe();
  });

  it('filters subscription responses down to events', async () => {
    const first = event('one');
    const second = event('two');
    mocks.poolSubscription.mockReturnValue(of('notice', first, 'dup', second));

    const events = await firstValueFrom(
      from(subscriptionMethod(['wss://relay.example'], [{ kinds: [1] }])).pipe(toArray())
    );

    expect(events).toEqual([first, second]);
    expect(mocks.poolSubscription).toHaveBeenCalledWith(['wss://relay.example'], [{ kinds: [1] }]);
  });

  it('publishes through the pool and installs the signer hooks', async () => {
    const published = [{ from: 'wss://relay.example', ok: true }];
    mocks.poolPublish.mockResolvedValue(published);
    const signed = event('signed');

    await expect(publishMethod(['wss://relay.example'], signed)).resolves.toEqual(published);
    expect(mocks.poolPublish).toHaveBeenCalledWith(['wss://relay.example'], signed);
    expect(NostrConnectSigner.subscriptionMethod).toBe(subscriptionMethod);
    expect(NostrConnectSigner.publishMethod).toBe(publishMethod);
  });

  it('connects each requested relay and defaults when none supplied', () => {
    connectToRelays(['wss://a.example', 'wss://b.example']);
    expect(mocks.poolRelay.mock.calls.map(call => call[0])).toEqual(['wss://a.example', 'wss://b.example']);

    mocks.poolRelay.mockClear();
    connectToRelays();
    expect(mocks.poolRelay).toHaveBeenCalledTimes(DEFAULT_RELAYS.length);
  });
});

describe('cache and loader wiring', () => {
  it('serves cached events for filters and persists new events to the cache', async () => {
    const filters: Filter[] = [{ kinds: [1], authors: ['p'] }];

    await expect(cacheRequest(filters)).resolves.toEqual([{ id: 'cached' }]);
    expect(mocks.openDB).toHaveBeenCalled();
    expect(mocks.getEventsForFilters).toHaveBeenCalledWith({ kind: 'idb' }, filters);

    expect(mocks.persistEventsToCache).toHaveBeenCalledWith(eventStore, expect.any(Function));
    const persist = mocks.persistEventsToCache.mock.calls[0][1] as (events: NostrEvent[]) => void;
    persist([event('new')]);
    expect(mocks.addEvents).toHaveBeenCalledWith({ kind: 'idb' }, [event('new')]);
  });

  it('wires the unified loader with cache and lookup relays', () => {
    expect(mocks.createEventLoaderForStore).toHaveBeenCalledWith(eventStore, expect.anything(), {
      cacheRequest,
      lookupRelays: DEFAULT_RELAYS,
      bufferTime: 0,
    });
  });
});
