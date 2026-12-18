/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kinds } from 'nostr-tools';

declare global {
  interface Window {
    __requestProfile?: (pubkey: string) => void;
  }
}

type LoaderHandlers = { error?: (error: unknown) => void };
type LoaderSubscription = { unsubscribe: () => void };
type Loader = { subscribe: (handlers: LoaderHandlers) => LoaderSubscription };

const mocks = vi.hoisted(() => {
  const eventStore = {
    hasReplaceable: vi.fn<(kind: number, pubkey: string) => boolean>(() => false),
  };
  const loaderHandlers: LoaderHandlers[] = [];
  const loader = vi.fn<(...args: unknown[]) => Loader>(() => ({
    subscribe: vi.fn((handlers: LoaderHandlers): LoaderSubscription => {
      loaderHandlers.push(handlers);
      return { unsubscribe: vi.fn() };
    }),
  }));
  const createTimelineLoader = vi.fn<(...args: unknown[]) => typeof loader>(() => loader);
  return { eventStore, loader, loaderHandlers, createTimelineLoader };
});

vi.mock('applesauce-react/hooks', () => ({ useEventStore: () => mocks.eventStore }));
vi.mock('applesauce-loaders/loaders', () => ({
  createTimelineLoader: (...args: unknown[]) => mocks.createTimelineLoader(...args),
}));
vi.mock('../nostr/core', () => ({
  relayPool: { id: 'pool' },
  mergeRelays: (urls: string[]) => urls,
}));

// Module-level pending pubkeys and timer must start clean per test.
async function loadProfilesHook() {
  vi.resetModules();
  return import('./useBatchedProfiles');
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.eventStore.hasReplaceable.mockReset();
  mocks.eventStore.hasReplaceable.mockReturnValue(false);
  mocks.createTimelineLoader.mockClear();
  mocks.loader.mockClear();
  mocks.loaderHandlers.length = 0;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, '__requestProfile');
});

describe('useBatchedProfileLoader', () => {
  it('batches and deduplicates profile requests into one loader call', async () => {
    const { useBatchedProfileLoader } = await loadProfilesHook();
    renderHook(() => useBatchedProfileLoader());

    act(() => {
      window.__requestProfile?.('a'.repeat(64));
      window.__requestProfile?.('b'.repeat(64));
      window.__requestProfile?.('a'.repeat(64));
      window.__requestProfile?.('   ');
    });

    act(() => {
      vi.advanceTimersByTime(99);
    });
    expect(mocks.createTimelineLoader).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mocks.createTimelineLoader).toHaveBeenCalledOnce();
    expect(mocks.createTimelineLoader).toHaveBeenCalledWith(
      { id: 'pool' },
      ['wss://purplepag.es'],
      { kinds: [kinds.Metadata], authors: ['a'.repeat(64), 'b'.repeat(64)] },
      { eventStore: mocks.eventStore, limit: 2 }
    );
    expect(mocks.loader).toHaveBeenCalledOnce();
  });

  it('resets the batch delay when another profile is requested', async () => {
    const { useBatchedProfileLoader } = await loadProfilesHook();
    renderHook(() => useBatchedProfileLoader());

    act(() => {
      window.__requestProfile?.('a'.repeat(64));
    });
    act(() => {
      vi.advanceTimersByTime(80);
      window.__requestProfile?.('b'.repeat(64));
    });
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(mocks.createTimelineLoader).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(mocks.createTimelineLoader).toHaveBeenCalledOnce();
    expect(mocks.createTimelineLoader.mock.calls[0][2]).toMatchObject({ authors: ['a'.repeat(64), 'b'.repeat(64)] });
  });

  it('skips profiles already present in the event store', async () => {
    mocks.eventStore.hasReplaceable.mockImplementation((kind: number, pubkey: string) => {
      expect(kind).toBe(kinds.Metadata);
      return pubkey === 'a'.repeat(64);
    });
    const { useBatchedProfileLoader } = await loadProfilesHook();
    renderHook(() => useBatchedProfileLoader());

    act(() => {
      window.__requestProfile?.('a'.repeat(64));
      window.__requestProfile?.('b'.repeat(64));
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(mocks.eventStore.hasReplaceable).toHaveBeenCalledWith(kinds.Metadata, 'a'.repeat(64));
    expect(mocks.createTimelineLoader.mock.calls[0][2]).toMatchObject({ authors: ['b'.repeat(64)] });
    expect(mocks.createTimelineLoader.mock.calls[0][3]).toMatchObject({ limit: 1 });
  });

  it('creates no loader when every pending profile is already stored', async () => {
    mocks.eventStore.hasReplaceable.mockReturnValue(true);
    const { useBatchedProfileLoader } = await loadProfilesHook();
    renderHook(() => useBatchedProfileLoader());

    act(() => {
      window.__requestProfile?.('a'.repeat(64));
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(mocks.createTimelineLoader).not.toHaveBeenCalled();

    mocks.eventStore.hasReplaceable.mockReturnValue(false);
    act(() => {
      window.__requestProfile?.('b'.repeat(64));
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(mocks.createTimelineLoader).toHaveBeenCalledOnce();
  });

  it('logs loader errors and cancels a pending batch on unmount', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { useBatchedProfileLoader } = await loadProfilesHook();
    const { unmount } = renderHook(() => useBatchedProfileLoader());

    act(() => {
      window.__requestProfile?.('a'.repeat(64));
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(mocks.loaderHandlers).toHaveLength(1);
    mocks.loaderHandlers[0].error?.(new Error('relay down'));
    expect(errorSpy).toHaveBeenCalledWith('[Batch Profile Loader] Error loading profiles:', expect.any(Error));

    act(() => {
      window.__requestProfile?.('b'.repeat(64));
    });
    act(() => {
      unmount();
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(mocks.createTimelineLoader).toHaveBeenCalledOnce();
    errorSpy.mockRestore();
  });

  it('requestProfile is a safe no-op without a mounted loader and forwards afterwards', async () => {
    const { requestProfile, useBatchedProfileLoader } = await loadProfilesHook();

    expect(() => requestProfile('c'.repeat(64))).not.toThrow();
    expect(mocks.createTimelineLoader).not.toHaveBeenCalled();

    const { unmount } = renderHook(() => useBatchedProfileLoader());
    requestProfile('d'.repeat(64));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(mocks.createTimelineLoader).toHaveBeenCalledOnce();
    expect(mocks.createTimelineLoader.mock.calls[0][2]).toMatchObject({ authors: ['d'.repeat(64)] });
    unmount();
  });
});
