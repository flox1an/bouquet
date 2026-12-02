import { useEffect, useMemo, useState } from 'react';
import { use$ } from 'applesauce-react/hooks';
import { createTimelineLoader } from 'applesauce-loaders/loaders';
import type { Filter, NostrEvent } from 'nostr-tools';
import { map } from 'rxjs/operators';
import { eventStore, relayPool, cacheRequest, mergeRelays } from '../nostr/core';
import { SubscriptionOptions } from './useEvents';
import { useNostr } from './nostr';

export default function useEvent(
  filter: Filter,
  opts?: SubscriptionOptions & { waitForRelays?: boolean },
  relays?: string[]
): { data: NostrEvent | undefined; isLoading: boolean; isSuccess: boolean } {
  // Loader finished (EOSE or timeout) without the store necessarily holding a match: stop reporting "loading".
  const [loaderDone, setLoaderDone] = useState(false);
  const { user, relaysReady } = useNostr();

  const effectiveRelays = useMemo(() => mergeRelays(relays || user?.relayUrls), [relays, user?.relayUrls]);

  const id = useMemo(() => JSON.stringify(filter), [filter]);

  // Determine if we should wait for relays to be ready
  const shouldWaitForRelays = opts?.waitForRelays !== false && !!user && !relaysReady;

  // Create and manage loader subscription
  useEffect(() => {
    if (opts?.disable || !filter || shouldWaitForRelays) {
      return;
    }

    setLoaderDone(false);

    const loader = createTimelineLoader(relayPool, effectiveRelays, filter, {
      eventStore,
      cache: cacheRequest,
      limit: 1,
    });

    const sub = loader().subscribe({
      complete: () => setLoaderDone(true),
      error: err => {
        console.error('Event loader error:', err);
        setLoaderDone(true);
      },
    });

    return () => {
      sub.unsubscribe();
    };
    // `id` tracks the filter contents without resubscribing on each inline literal.
    // Do not "fix" the exhaustive-deps warning by depending on the filter object: any
    // caller passing an inline filter literal would then resubscribe on every render.
  }, [id, opts?.disable, shouldWaitForRelays, effectiveRelays]);

  // Subscribe to timeline from event store and return first event
  const event = use$(
    () => eventStore.timeline(filter).pipe(map((events: NostrEvent[]) => (events.length > 0 ? events[0] : undefined))),
    [filter]
  );

  return {
    data: event,
    isLoading: !opts?.disable && event === undefined && !loaderDone,
    isSuccess: event !== undefined,
  };
}
