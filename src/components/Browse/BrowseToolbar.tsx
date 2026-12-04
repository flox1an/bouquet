import { useState } from 'react';
import { ArrowDownAZ, ArrowUpAZ, LayoutGrid, List, Loader2, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { ServerInfo } from '../../utils/useServerInfo';
import type { TimelineSort, TimelineSortField } from '../../catalog/catalog';
import { SORT_FIELD_OPTIONS, TYPE_FILTERS, type TypeFilter } from './browseConstants';
import { BrowseFilterMenu, type BrowseFilterMenuProps } from './BrowseFilterMenu';

export type BrowseDisplayMode = 'media' | 'list';

type BrowseToolbarProps = Omit<BrowseFilterMenuProps, 'servers'> & {
  search: string;
  onSearchChange: (value: string) => void;
  displayMode: BrowseDisplayMode;
  onDisplayModeChange: (mode: BrowseDisplayMode) => void;
  typeFilter: TypeFilter;
  onTypeFilterChange: (value: TypeFilter) => void;
  sort: TimelineSort;
  onSortChange: (value: TimelineSort) => void;
  servers: ServerInfo[];
  onRescan: () => Promise<unknown>;
  matchingCount: number;
  knownCount: number;
};

export function BrowseToolbar({
  search,
  onSearchChange,
  displayMode,
  onDisplayModeChange,
  typeFilter,
  onTypeFilterChange,
  sort,
  onSortChange,
  servers,
  onRescan,
  matchingCount,
  knownCount,
  ...filterProps
}: BrowseToolbarProps) {
  const realServers = servers.filter(server => !server.virtual);
  const [isRescanning, setIsRescanning] = useState(false);

  return (
    <section className="mb-3 space-y-2.5" aria-label="Browse toolbar">
      {/* Top control row */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={event => onSearchChange(event.target.value)}
            placeholder="Search titles, posts, or file hash…"
            className="h-8 bg-card pl-8 text-sm"
            aria-label="Search your media"
          />
        </label>

        {displayMode === 'list' && (
          <div className="flex shrink-0 items-center gap-1">
            <Select
              value={sort.field}
              onValueChange={value => onSortChange({ ...sort, field: value as TimelineSortField })}
            >
              <SelectTrigger className="h-8 w-32 text-[13px]" aria-label="Sort by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_FIELD_OPTIONS.map(option => (
                  <SelectItem key={option.id} value={option.id} className="text-sm">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              aria-label={sort.direction === 'asc' ? 'Sort ascending' : 'Sort descending'}
              onClick={() => onSortChange({ ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' })}
            >
              {sort.direction === 'asc' ? (
                <ArrowUpAZ className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ArrowDownAZ className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
          </div>
        )}

        <div className="shrink-0">
          <BrowseFilterMenu {...filterProps} servers={realServers} />
        </div>

        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 px-2.5 text-[13px]"
          disabled={isRescanning}
          onClick={() => {
            setIsRescanning(true);
            void onRescan().finally(() => setIsRescanning(false));
          }}
        >
          {isRescanning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">Refresh</span>
          <span className="sr-only">from servers</span>
        </Button>

        <div
          role="group"
          aria-label="Display mode"
          className="inline-flex h-8 shrink-0 items-center rounded-md border bg-card p-0.5"
        >
          <button
            type="button"
            onClick={() => onDisplayModeChange('media')}
            aria-pressed={displayMode === 'media'}
            className={cn(
              'inline-flex h-full items-center gap-1 rounded px-2 text-[13px] font-medium transition-colors',
              displayMode === 'media'
                ? 'bg-primary/15 text-primary'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Media</span>
          </button>
          <button
            type="button"
            onClick={() => onDisplayModeChange('list')}
            aria-pressed={displayMode === 'list'}
            className={cn(
              'inline-flex h-full items-center gap-1 rounded px-2 text-[13px] font-medium transition-colors',
              displayMode === 'list'
                ? 'bg-primary/15 text-primary'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
            <span>List</span>
          </button>
        </div>
      </div>

      {/* Type filter pills + item count */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
        <div
          role="group"
          aria-label="Media type filter"
          className="flex flex-wrap items-center gap-1"
        >
          {TYPE_FILTERS.map(filter => {
            const active = typeFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={active}
                onClick={() => onTypeFilterChange(filter.id)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[13px] font-medium transition-colors',
                  active
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {matchingCount === 1 ? '1 item' : `${matchingCount.toLocaleString()} items`}
          <span className="mx-1.5 text-border">·</span>
          {knownCount === 1 ? '1 file indexed' : `${knownCount.toLocaleString()} files indexed`}
        </p>
      </div>
    </section>
  );
}
