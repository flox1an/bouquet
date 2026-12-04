import React from 'react';
import { Server } from '../utils/useUserServers';
import { TransferStats } from './UploadFileSelection';
import { Server as ServerIcon, Loader2, RotateCw, X } from 'lucide-react';
import ProgressBar from './ProgressBar/ProgressBar';
import { formatFileSize } from '../utils/utils';
import { Button } from '@/components/ui/button';

interface UploadProgressProps {
  servers: Server[];
  transfers: Record<string, TransferStats>;
  preparing: boolean;
  uploadBusy?: boolean;
  filesDone: number;
  filesTotal: number;
  cancelled: boolean;
  onRetry?: () => void;
  onCancel: () => void;
  onBack: () => void;
  failedCount?: number;
}
const UploadProgress: React.FC<UploadProgressProps> = ({
  servers,
  transfers,
  preparing,
  uploadBusy,
  filesDone,
  filesTotal,
  cancelled,
  onRetry,
  onCancel,
  onBack,
  failedCount,
}) => {
  const active = servers.map(s => transfers[s.name]).filter(t => t?.enabled);
  const size = active.reduce((sum, t) => sum + t.size, 0);
  const percent = size > 0 ? Math.round((100 * active.reduce((sum, t) => sum + t.transferred, 0)) / size) : 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between border-b pb-2.5">
        <h3 className="text-sm font-semibold text-foreground">Servers</h3>
        {preparing ? (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Preparing files…</span>
          </div>
        ) : (
          <div className="font-mono text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {filesDone} of {filesTotal} {filesTotal === 1 ? 'file' : 'files'} uploaded ({percent}%)
            {cancelled && ' · Upload cancelled'}
          </div>
        )}
      </div>

      <div className="space-y-2.5">
        {servers.map(s => {
          const t = transfers[s.name];
          return (
            t?.enabled && (
              <div key={s.name} className="flex items-center gap-3 text-xs">
                <ServerIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="w-40 truncate font-medium text-foreground">{s.name}</span>
                <div className="flex flex-1 flex-col gap-1">
                  <ProgressBar
                    value={t.transferred}
                    max={t.size}
                    description={t.rate > 0 ? formatFileSize(t.rate) + '/s' : ''}
                  />
                  {t.error && <div className="text-xs text-destructive">{t.error}</div>}
                </div>
              </div>
            )
          );
        })}
      </div>

      <div className="flex justify-end gap-2 border-t pt-3">
        {uploadBusy ? (
          <Button onClick={onCancel} variant="outline" size="sm">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </Button>
        ) : (
          (failedCount ?? 0) > 0 && (
            <>
              <Button onClick={onBack} variant="outline" size="sm">
                Back
              </Button>
              {onRetry && (
                <Button onClick={onRetry} variant="default" size="sm">
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry failed uploads
                </Button>
              )}
            </>
          )
        )}
      </div>
    </div>
  );
};

export default UploadProgress;
