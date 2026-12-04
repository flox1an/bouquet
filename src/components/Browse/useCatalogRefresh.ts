import { useCallback, useEffect, useState } from 'react';
import { getCatalogClient } from '../../catalog/catalogClient';
import type { TimelineItem } from './browseConstants';

/**
 * One coalescing subscription to catalog changes drives the whole browse page:
 * a 500 ms single-flight debounce folds a relay sync's per-page change bursts
 * (25 events in under four seconds, measured) into one timeline re-query, so a
 * long sync cannot stack dozens of catalog-wide projections and wedge the
 * worker. The same completion bumps `version`, which filter-dependent catalog
 * lookups key on — the page's second, separately debounced subscription lived
 * here before the split.
 */
const REFRESH_DEBOUNCE_MS = 500;

type RefreshState = 'idle' | 'projecting' | 'complete' | 'failed';

/** In-memory timeline cache per pubkey so navigating Browse -> Detail -> Browse
    renders immediately without flashing "Building your media list…" while the
    worker silently refreshes in the background. */
const timelineCache = new Map<string, TimelineItem[]>();

export function clearCatalogRefreshCache() {
  timelineCache.clear();
}

export function useCatalogRefresh(pubkey: string | undefined) {
  const cachedItems = pubkey ? timelineCache.get(pubkey) : undefined;
  const [items, setItemsState] = useState<TimelineItem[]>(() => cachedItems ?? []);
  const [state, setState] = useState<RefreshState>(() => (cachedItems ? 'complete' : 'idle'));
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState(0);

  const setItems = useCallback(
    (next: TimelineItem[] | ((current: TimelineItem[]) => TimelineItem[])) => {
      setItemsState(current => {
        const resolved = typeof next === 'function' ? next(current) : next;
        if (pubkey) timelineCache.set(pubkey, resolved);
        return resolved;
      });
    },
    [pubkey]
  );

  useEffect(() => {
    if (!pubkey) {
      setItemsState([]);
      setState('idle');
      return;
    }

    const warm = timelineCache.get(pubkey);
    if (warm) {
      setItemsState(warm);
      setState('complete');
    } else {
      setItemsState([]);
      setState('idle');
    }

    let active = true;
    const catalog = getCatalogClient();

    // Immediate read populates cold mounts fast and silently reconciles warm
    // mounts (e.g. after returning from a Detail page where an item was edited
    // or deleted) without clearing the visible list.
    void catalog
      .queryCatalogTimeline(pubkey)
      .then(projected => {
        if (!active) return;
        timelineCache.set(pubkey, projected);
        setItemsState(projected);
        setError(undefined);
        setState('complete');
        setVersion(current => current + 1);
      })
      .catch(queryError => {
        if (!active) return;
        // On a cold mount, let the debounced projection surface any persistent
        // error; on a warm mount, keep showing the cached list.
        if (!warm) {
          setError(queryError instanceof Error ? queryError.message : String(queryError));
        }
      });

    let timer: number | undefined;
    let inFlight = false;
    let dirty = false;
    const runProjection = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!active) return;
        if (inFlight) {
          dirty = true;
          return;
        }
        inFlight = true;
        setState(current => (current === 'complete' ? current : 'projecting'));
        void catalog
          .queryCatalogTimeline(pubkey)
          .then(projected => {
            if (!active) return;
            timelineCache.set(pubkey, projected);
            setItemsState(projected);
            setError(undefined);
            setState('complete');
            setVersion(current => current + 1);
          })
          .catch(queryError => {
            if (!active) return;
            setError(queryError instanceof Error ? queryError.message : String(queryError));
            setState(current => (current === 'complete' ? current : 'failed'));
          })
          .finally(() => {
            inFlight = false;
            if (dirty && active) {
              dirty = false;
              runProjection();
            }
          });
      }, REFRESH_DEBOUNCE_MS);
    };

    // Only schedule the fallback projection timer on cold mounts; warm mounts
    // already ran an immediate background refresh above and react to live
    // catalog-change events below.
    if (!warm) runProjection();
    window.addEventListener('bouquet-catalog-changed', runProjection);

    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('bouquet-catalog-changed', runProjection);
    };
  }, [pubkey, attempt]);

  const retry = useCallback(() => setAttempt(current => current + 1), []);
  return { items, setItems, state, error, retry, version };
}
