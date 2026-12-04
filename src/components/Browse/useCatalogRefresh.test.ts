/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { clearCatalogRefreshCache, useCatalogRefresh } from './useCatalogRefresh';
import { act } from 'react';
import type { TimelineItem } from './browseConstants';

const queryCatalogTimeline = vi.fn();
vi.mock('../../catalog/catalogClient', () => ({
  getCatalogClient: () => ({ queryCatalogTimeline }),
}));

afterEach(() => {
  cleanup();
  clearCatalogRefreshCache();
  queryCatalogTimeline.mockReset();
  vi.useRealTimers();
});

const item = (assetId: string): TimelineItem =>
  ({ assetId, searchText: '', availabilityState: 'unknown', displayTitleIsFallback: false }) as TimelineItem;

describe('useCatalogRefresh', () => {
  it('coalesces a burst of catalog changes into one re-query', async () => {
    vi.useFakeTimers();
    queryCatalogTimeline.mockResolvedValue([item('a')]);
    const { result } = renderHook(() => useCatalogRefresh('pk'));

    for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('bouquet-catalog-changed'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    // One cache prefill + one debounced projection for the whole burst.
    expect(queryCatalogTimeline).toHaveBeenCalledTimes(2);
    expect(result.current.items).toHaveLength(1);
    expect(result.current.state).toBe('complete');
  });

  it('renders cached items immediately on remount without flashing projecting', async () => {
    queryCatalogTimeline.mockResolvedValueOnce([item('a'), item('b')]);
    const first = renderHook(() => useCatalogRefresh('pk'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(first.result.current.items).toHaveLength(2);
    first.unmount();

    // Simulate navigating back from Detail while the background query is still pending.
    let resolveBackground: (items: TimelineItem[]) => void = () => undefined;
    queryCatalogTimeline.mockImplementationOnce(
      () =>
        new Promise<TimelineItem[]>(resolve => {
          resolveBackground = resolve;
        })
    );
    const second = renderHook(() => useCatalogRefresh('pk'));
    expect(second.result.current.state).toBe('complete');
    expect(second.result.current.items).toHaveLength(2);

    await act(async () => {
      resolveBackground([item('a'), item('b'), item('c')]);
      await Promise.resolve();
    });
    expect(second.result.current.items).toHaveLength(3);
  });
});
