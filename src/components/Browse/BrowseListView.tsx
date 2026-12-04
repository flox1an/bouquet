import { useRef } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { BrowseListRow } from './BrowseListRow';
import type { KnownServersFor } from '../TimelineThumbnail';
import type { TimelineItem } from './browseConstants';

type BrowseListViewProps = {
  items: TimelineItem[];
  toFor: (assetId: string) => string;
  selectedAssetIds: Record<string, boolean>;
  onSelect: (assetId: string, event?: React.MouseEvent<HTMLElement> | React.ChangeEvent<HTMLInputElement>) => void;
  onOpen: (assetId: string, anchorOffset?: number) => void;
  onAudioVisible: (item: TimelineItem) => void;
  knownServersFor?: KnownServersFor;
  pubkey?: string;
};

export function BrowseListView({
  items,
  toFor,
  selectedAssetIds,
  onSelect,
  onOpen,
  onAudioVisible,
  knownServersFor,
  pubkey,
}: BrowseListViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => 58,
    overscan: 8,
    scrollMargin: containerRef.current?.offsetTop ?? 0,
    getItemKey: index => items[index].assetId,
    initialRect: { width: 1280, height: 900 },
  });

  const virtualItems = virtualizer.getVirtualItems();

  if (items.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      {/* Compact table-like header */}
      <div className="flex items-center gap-3 border-b bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
        <span className="w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1">Item</span>
        <div className="hidden shrink-0 items-center gap-4 text-right md:flex">
          <span className="w-16">Files</span>
          <span className="w-20">Size</span>
          <span className="w-20">Copies</span>
        </div>
        <span className="w-6 shrink-0 text-center" title="Availability">
          Status
        </span>
      </div>
      <div ref={containerRef} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualItems.map(virtualItem => {
          const item = items[virtualItem.index];
          return (
            <div
              key={virtualItem.key}
              ref={virtualizer.measureElement}
              data-index={virtualItem.index}
              className="absolute left-0 top-0 w-full"
              style={{ transform: `translateY(${virtualItem.start - virtualizer.options.scrollMargin}px)` }}
            >
              <BrowseListRow
                item={item}
                to={toFor(item.assetId)}
                selected={!!selectedAssetIds[item.assetId]}
                onSelect={onSelect}
                onOpen={anchorOffset => onOpen(item.assetId, anchorOffset)}
                onAudioVisible={() => onAudioVisible(item)}
                knownServersFor={knownServersFor}
                pubkey={pubkey}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
