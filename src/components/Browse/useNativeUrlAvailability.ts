import { useEffect, useRef } from 'react';
import { getCatalogClient } from '../../catalog/catalogClient';
import { probeNativeUrl } from '../../catalog/availabilityFetch';
import { identifyVisibleBlob } from '../../catalog/identifyBlobs';
import type { TimelineItem } from './browseConstants';

/**
 * Checking every item's URL availability on every reprojection doesn't scale - a
 * catalog of thousands of blobs turned into thousands of HEAD requests each time the
 * timeline reprojected, which a relay sync can trigger dozens of times in a row.
 * Availability is only useful for what someone can actually see, so each row/card
 * checks its own item once, the moment it mounts; virtualization already limits
 * mounted rows to what's on screen (plus a small overscan margin).
 *
 * `pubkey` is a plain argument, not read from `useNostr`: presentation components
 * pulling in the relay/IndexedDB singleton from `nostr/core` breaks the plain
 * `renderToString` smoke tests, which run outside jsdom on purpose.
 */
export function useNativeUrlAvailabilityCheck(
  pubkey: string | undefined,
  item: Pick<TimelineItem, 'primaryBlobSha256' | 'availabilityState' | 'displayType' | 'primaryUrl'>
): void {
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current || !pubkey || !item.primaryBlobSha256 || item.availabilityState !== 'unknown') return;
    checked.current = true;
    void getCatalogClient()
      .refreshEventUrlAvailability(pubkey, probeNativeUrl, 5, [item.primaryBlobSha256])
      .catch(() => undefined);
  }, [pubkey, item.primaryBlobSha256, item.availabilityState]);

  // Servers report `application/octet-stream` for most of a real catalog, which is
  // what leaves a card saying "Unclassified file" with no thumbnail. A background
  // sweep works through all of them, but what is on screen jumps that queue.
  useEffect(() => {
    if (!pubkey || item.displayType !== 'unknown' || !item.primaryBlobSha256 || !item.primaryUrl) return;
    identifyVisibleBlob(pubkey, item.primaryBlobSha256, item.primaryUrl);
  }, [pubkey, item.displayType, item.primaryBlobSha256, item.primaryUrl]);
}

// Virtualized cards and rows mount near the viewport; the ID3 cache handles remounts.
export function useOnceAudioVisible(item: TimelineItem, onAudioVisible: (item: TimelineItem) => void): void {
  const requested = useRef(false);
  useEffect(() => {
    if (requested.current || item.displayType !== 'audio') return;
    requested.current = true;
    onAudioVisible(item);
  }, [item, onAudioVisible]);
}
