import { useEffect, useMemo } from 'react';
import { use$ } from 'applesauce-react/hooks';
import { createTimelineLoader } from 'applesauce-loaders/loaders';
import type { Filter } from 'nostr-tools';
import { eventStore, relayPool, cacheRequest, mergeRelays } from '../nostr/core';
import { useNostr } from './nostr';

export interface SubscriptionOptions {
  disable?: boolean;
  closeOnEose?: boolean;
  waitForRelays?: boolean;
}

export default function useEvents(filter: Filter, opts?: SubscriptionOptions, relays?: string[]) {
  const { user, relaysReady } = useNostr();
  const effectiveRelays = useMemo(() => mergeRelays(relays || user?.relayUrls), [relays, user?.relayUrls]);
  const id = useMemo(() => JSON.stringify(filter), [filter]);

  // Determine if we should wait for relays to be ready
  const shouldWaitForRelays = opts?.waitForRelays !== false && !!user && !relaysReady;

  // Create and manage loader subscription
  useEffect(() => {
    if (opts?.disable || !filter || shouldWaitForRelays) return;

    const loader = createTimelineLoader(relayPool, effectiveRelays, filter, {
      eventStore,
      cache: cacheRequest,
      limit: 100,
    });
    const sub = loader().subscribe({ error: err => console.error('Timeline loader error:', err) });
    return () => sub.unsubscribe();
    // `id` tracks filter contents without resubscribing on each inline literal.
    // Do not "fix" the exhaustive-deps warning by depending on the filter object: any
    // caller passing an inline filter literal would then resubscribe on every render.
  }, [id, opts?.disable, shouldWaitForRelays, effectiveRelays]);

  // Subscribe to timeline from event store
  const events =
    use$(
      () => (opts?.disable ? undefined : eventStore.timeline(filter)),
      [filter, opts?.disable]
    ) ?? [];


  return { events };
}
