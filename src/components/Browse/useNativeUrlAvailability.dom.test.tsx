/**
 * @vitest-environment jsdom
 */
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TimelineItem } from './browseConstants';

const mocks = vi.hoisted(() => ({
  refreshEventUrlAvailability: vi.fn(),
  probeNativeUrl: vi.fn(),
  identifyVisibleBlob: vi.fn(),
}));

vi.mock('../../catalog/catalogClient', () => ({
  getCatalogClient: () => ({
    refreshEventUrlAvailability: (...args: unknown[]) => mocks.refreshEventUrlAvailability(...args),
  }),
}));
vi.mock('../../catalog/availabilityFetch', () => ({
  probeNativeUrl: mocks.probeNativeUrl,
}));
vi.mock('../../catalog/identifyBlobs', () => ({
  identifyVisibleBlob: (...args: unknown[]) => mocks.identifyVisibleBlob(...args),
}));

import { useNativeUrlAvailabilityCheck, useOnceAudioVisible } from './useNativeUrlAvailability';

const HASH = 'a'.repeat(64);

function item(overrides: Partial<TimelineItem> = {}): TimelineItem {
  return {
    assetId: 'asset',
    searchText: '',
    availabilityState: 'unknown',
    displayTitleIsFallback: false,
    displayType: 'unknown',
    primaryBlobSha256: HASH,
    primaryUrl: `https://media.example/${HASH}`,
    ...overrides,
  } as TimelineItem;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('useNativeUrlAvailabilityCheck', () => {
  it('checks availability once per mount for an unknown-state blob', async () => {
    mocks.refreshEventUrlAvailability.mockResolvedValue(undefined);
    const { rerender, unmount } = renderHook(({ value }) => useNativeUrlAvailabilityCheck('pk', value), {
      initialProps: { value: item() },
    });

    expect(mocks.refreshEventUrlAvailability).toHaveBeenCalledOnce();
    expect(mocks.refreshEventUrlAvailability).toHaveBeenCalledWith('pk', mocks.probeNativeUrl, 5, [HASH]);

    rerender({ value: item({ availabilityState: 'complete' }) });
    rerender({ value: item() });
    expect(mocks.refreshEventUrlAvailability).toHaveBeenCalledOnce();

    // Identification runs for unknown display types; remounting checks availability again.
    expect(mocks.identifyVisibleBlob).toHaveBeenCalledWith('pk', HASH, `https://media.example/${HASH}`);
    unmount();

    const second = renderHook(() => useNativeUrlAvailabilityCheck('pk', item()));
    expect(mocks.refreshEventUrlAvailability).toHaveBeenCalledTimes(2);
    second.unmount();
  });

  it.each([
    ['no pubkey', undefined, item()],
    ['no blob hash', 'pk', item({ primaryBlobSha256: undefined })],
    ['known availability', 'pk', item({ availabilityState: 'complete' })],
  ])('skips availability checks when %s', (_label, pubkey, value) => {
    renderHook(() => useNativeUrlAvailabilityCheck(pubkey, value));
    expect(mocks.refreshEventUrlAvailability).not.toHaveBeenCalled();
  });

  it('swallows availability refresh failures', async () => {
    mocks.refreshEventUrlAvailability.mockRejectedValue(new Error('worker down'));
    renderHook(() => useNativeUrlAvailabilityCheck('pk', item({ displayType: 'image' })));
    await vi.waitFor(() => expect(mocks.refreshEventUrlAvailability).toHaveBeenCalledOnce());
    expect(mocks.identifyVisibleBlob).not.toHaveBeenCalled();
  });

  it('identifies only unknown-type blobs with a URL', () => {
    const { rerender } = renderHook(({ value }) => useNativeUrlAvailabilityCheck('pk', value), {
      initialProps: { value: item({ displayType: 'image' }) },
    });
    expect(mocks.identifyVisibleBlob).not.toHaveBeenCalled();

    rerender({ value: item({ displayType: 'unknown', primaryUrl: undefined }) });
    expect(mocks.identifyVisibleBlob).not.toHaveBeenCalled();

    rerender({ value: item({ displayType: 'unknown' }) });
    expect(mocks.identifyVisibleBlob).toHaveBeenCalledOnce();
  });
});

describe('useOnceAudioVisible', () => {
  it('calls back once for an audio item even across item changes', () => {
    const onAudioVisible = vi.fn();
    const audio = item({ displayType: 'audio' });
    const { rerender } = renderHook(({ value }) => useOnceAudioVisible(value, onAudioVisible), {
      initialProps: { value: item({ displayType: 'video' }) },
    });
    expect(onAudioVisible).not.toHaveBeenCalled();

    rerender({ value: audio });
    expect(onAudioVisible).toHaveBeenCalledWith(audio);

    rerender({ value: item({ assetId: 'other', displayType: 'audio' }) });
    expect(onAudioVisible).toHaveBeenCalledOnce();
  });

  it('invokes a fresh callback for non-audio items only after becoming audio once', () => {
    const first = vi.fn();
    const second = vi.fn();
    const audio = item({ displayType: 'audio' });
    const { rerender } = renderHook(({ value, callback }) => useOnceAudioVisible(value, callback), {
      initialProps: { value: item({ displayType: 'image' }), callback: first },
    });
    rerender({ value: audio, callback: first });
    expect(first).toHaveBeenCalledOnce();

    const { unmount } = renderHook(() => useOnceAudioVisible(audio, second));
    expect(second).toHaveBeenCalledOnce();
    unmount();
  });
});
