import { Link } from 'react-router-dom';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { TimelineThumbnail, type KnownServersFor } from '../TimelineThumbnail';
import { useNativeUrlAvailabilityCheck, useOnceAudioVisible } from './useNativeUrlAvailability';
import { formatDate, formatFileSize, plural } from '../../utils/utils';
import {
  AVAILABILITY_CLASS,
  AVAILABILITY_ICON,
  AVAILABILITY_LABEL,
  DATE_LABEL,
  TYPE_ICON,
  type TimelineItem,
} from './browseConstants';
import { eventKindLabel } from '../../catalog/eventKinds';

type BrowseListRowProps = {
  item: TimelineItem;
  to: string;
  selected: boolean;
  onSelect: (assetId: string, event?: React.MouseEvent<HTMLElement> | React.ChangeEvent<HTMLInputElement>) => void;
  onOpen: (anchorOffset?: number) => void;
  onAudioVisible: () => void;
  knownServersFor?: KnownServersFor;
  pubkey?: string;
};

export function BrowseListRow({
  item,
  to,
  selected,
  onSelect,
  onOpen,
  onAudioVisible,
  knownServersFor,
  pubkey,
}: BrowseListRowProps) {
  useNativeUrlAvailabilityCheck(pubkey, item);
  const Icon = TYPE_ICON[item.displayType];
  const dateLabel = DATE_LABEL[item.displayDateSource] ?? 'Discovered';
  const AvailabilityIcon = AVAILABILITY_ICON[item.availabilityState];
  const availabilityLabel = AVAILABILITY_LABEL[item.availabilityState];

  useOnceAudioVisible(item, onAudioVisible);

  return (
    <div
      data-asset-id={item.assetId}
      className={`group flex items-center gap-3 border-b bg-card px-3 py-2 transition-colors hover:bg-accent/50 ${
        selected ? 'bg-primary/5' : ''
      }`}
    >
      <Checkbox
        checked={selected}
        onClick={event => {
          event.stopPropagation();
          onSelect(item.assetId, event);
        }}
        aria-label={`Select ${item.displayTitle}`}
        className="shrink-0"
      />
      <Link
        to={to}
        onClick={event => {
          if (event.shiftKey) {
            event.preventDefault();
            onSelect(item.assetId, event);
            return;
          }
          onOpen(event.currentTarget.closest<HTMLElement>('[data-asset-id]')?.getBoundingClientRect().top);
        }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
        aria-label={`Open details for ${item.displayTitle}`}
      >
        <div className="h-10 w-10 shrink-0 overflow-hidden rounded border bg-muted">
          <TimelineThumbnail item={item} knownServersFor={knownServersFor} fill />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <h2
              className={`truncate text-sm font-medium group-hover:text-primary ${
                item.displayTitleIsFallback ? 'italic text-muted-foreground' : 'text-foreground'
              }`}
              title={item.displayTitleIsFallback ? item.primaryBlobSha256 : undefined}
            >
              {item.displayTitle}
            </h2>
            <Badge
              variant={item.eventId ? 'default' : 'outline'}
              className="hidden shrink-0 sm:inline-flex"
            >
              {eventKindLabel(item.eventKind)}
            </Badge>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {item.displaySubtitle && (
              <span className="max-w-xs truncate text-foreground/75">{item.displaySubtitle}</span>
            )}
            <span className="font-mono text-[11px] tabular-nums">
              {dateLabel} {formatDate(item.displayDate)}
            </span>
          </div>
        </div>

        <div className="hidden shrink-0 items-center gap-4 text-right font-mono text-xs tabular-nums text-muted-foreground md:flex">
          <span className="w-16 truncate" title={plural(item.blobCount, 'file')}>
            {plural(item.blobCount, 'file')}
          </span>
          <span
            className="w-20 truncate"
            title={item.unknownBlobSizeCount > 0 ? `${item.unknownBlobSizeCount} of unknown size` : undefined}
          >
            {formatFileSize(item.totalBlobSize)}
          </span>
          <span className="w-20 truncate">
            {item.replicaCount} {item.replicaCount === 1 ? 'copy' : 'copies'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            role="img"
            aria-label={availabilityLabel}
            title={availabilityLabel}
            className="flex h-6 w-6 items-center justify-center rounded-md bg-muted/60"
          >
            <AvailabilityIcon
              className={`h-3.5 w-3.5 ${AVAILABILITY_CLASS[item.availabilityState]}`}
              aria-hidden="true"
            />
          </span>
        </div>
      </Link>
    </div>
  );
}
