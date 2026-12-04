import { CheckSquare, Copy, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatFileSize, plural } from '../../utils/utils';
import type { CatalogAction } from '../../catalog/catalog';
import type { TimelineItem } from './browseConstants';

type BrowseSelectionBarProps = {
  selectedItems: TimelineItem[];
  onSelectAllVisible: () => void;
  onClear: () => void;
  onAction: (action: CatalogAction) => void;
};

export function BrowseSelectionBar({ selectedItems, onSelectAllVisible, onClear, onAction }: BrowseSelectionBarProps) {
  if (selectedItems.length === 0) return null;
  const totalSize = selectedItems.reduce((sum, item) => sum + item.totalBlobSize, 0);
  const totalBlobs = selectedItems.reduce((sum, item) => sum + item.blobCount, 0);

  return (
    <div
      className="sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2.5 rounded-lg border border-primary/35 bg-card px-3 py-2"
      role="toolbar"
      aria-label="Selected media actions"
    >
      <span className="text-sm font-semibold text-foreground">
        {plural(selectedItems.length, 'item')} selected
      </span>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">
        {plural(totalBlobs, 'file')} · {formatFileSize(totalSize)}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="ghost" onClick={onSelectAllVisible}>
          <CheckSquare className="h-3.5 w-3.5" aria-hidden />
          Select all visible
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAction('mirror')}>
          <Copy className="h-3.5 w-3.5" aria-hidden />
          Copy
        </Button>
        <Button size="sm" variant="destructive" onClick={() => onAction('delete')}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
          Delete
        </Button>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onClear} aria-label="Clear selection">
          <X className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
