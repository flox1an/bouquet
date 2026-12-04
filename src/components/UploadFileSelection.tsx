import { Upload, AlertTriangle, Server as ServerIcon, Trash2, File as FileIcon, X } from 'lucide-react';
import React, { ChangeEvent, DragEvent, useRef, useState } from 'react';
import CheckBox from './CheckBox/CheckBox';
import { Server } from '../utils/useUserServers';
import { formatFileSize } from '../utils/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type ResizeOptionType = {
  name: string;
  width?: number;
  height?: number;
};

export const ResizeOptions: ResizeOptionType[] = [
  {
    name: 'Original image',
  },
  {
    name: 'max. 1080x1080 pixels',
    width: 1080,
    height: 1080,
  },
  {
    name: 'max. 2048x2048 pixels',
    width: 2048,
    height: 2048,
  },
];

export type TransferStats = {
  enabled: boolean;
  size: number;
  transferred: number;
  rate: number;
  error?: string;
};

type UploadFileSelectionProps = {
  uploadBusy: boolean;
  servers: Server[];
  files: File[];
  setFiles: React.Dispatch<React.SetStateAction<File[]>>;
  clearTransfers: () => void;
  cleanPrivateData: boolean;
  setCleanPrivateData: React.Dispatch<React.SetStateAction<boolean>>;
  imageResize: number;
  setImageResize: React.Dispatch<React.SetStateAction<number>>;
  transfers: Record<string, TransferStats>;
  setTransfers: React.Dispatch<React.SetStateAction<Record<string, TransferStats>>>;
  upload: () => void;
};

const UploadFileSelection: React.FC<UploadFileSelectionProps> = ({
  uploadBusy,
  servers,
  transfers,
  setTransfers,
  cleanPrivateData,
  setCleanPrivateData,
  imageResize,
  setImageResize,
  files,
  setFiles,
  clearTransfers,
  upload,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const addFiles = (list: FileList | null | undefined) => {
    if (list && list.length > 0) {
      const newFiles = Array.from(list);
      setFiles(prevFiles => [...prevFiles, ...newFiles]);
      clearTransfers();
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (uploadBusy) return;
    addFiles(event.target.files);
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    if (uploadBusy) return;
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer?.files);
  };

  const removeFile = (index: number) => {
    setFiles(prev => prev.filter((_, i) => i !== index));
  };

  const sizeOfFilesToUpload = files.reduce((acc, file) => acc + file.size, 0);
  const imagesAreUploaded = files.some(file => file.type.startsWith('image/'));
  const serversEnabledCount = Object.values(transfers).filter(t => t.enabled).length;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* Left column: Dropzone + queued files */}
      <div className="space-y-3">
        <input
          id="browse"
          type="file"
          ref={fileInputRef}
          disabled={uploadBusy}
          hidden
          multiple
          onChange={handleFileChange}
        />
        <label
          htmlFor="browse"
          className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center transition-colors ${
            isDragging
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border bg-card text-muted-foreground hover:border-primary/60 hover:bg-accent/40'
          }`}
          onDrop={handleDrop}
          onDragOver={event => {
            event.preventDefault();
            setIsDragging(true);
          }}
          onDragEnter={() => setIsDragging(true)}
          onDragLeave={() => setIsDragging(false)}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-md border bg-muted/60 text-foreground">
            <Upload className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="text-sm font-medium text-foreground">Browse or drag & drop</div>
          <p className="text-[13px] text-muted-foreground">Images, videos, audio, or any file for your media servers</p>
        </label>

        {files.length > 0 && (
          <div className="overflow-hidden rounded-lg border bg-card">
            <div className="flex items-center justify-between border-b bg-muted/35 px-3 py-2 text-[13px]">
              <span className="font-medium text-foreground">
                Selected files ({files.length})
              </span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {formatFileSize(sizeOfFilesToUpload)}
              </span>
            </div>
            <ul className="max-h-72 divide-y overflow-y-auto">
              {files.map((file, index) => (
                <li key={`${file.name}-${file.size}-${index}`} className="flex items-center gap-2.5 px-3 py-2 text-[13px]">
                  <FileIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{file.name}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {formatFileSize(file.size)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                    disabled={uploadBusy}
                    aria-label={`Remove ${file.name}`}
                    onClick={() => removeFile(index)}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Right column: Target servers, options & upload action */}
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Target servers</h3>
          <div className="mt-2.5 grid gap-2 text-[13px]" style={{ gridTemplateColumns: '1.5em auto' }}>
            {servers.map(s => (
              <CheckBox
                key={s.name}
                name={s.name}
                disabled={uploadBusy}
                checked={transfers[s.name]?.enabled || false}
                setChecked={c =>
                  setTransfers(ut => ({ ...ut, [s.name]: { enabled: c, transferred: 0, size: 0, rate: 0 } }))
                }
              >
                <ServerIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-medium text-foreground">{s.name}</span>
                <Badge variant="secondary" className="ml-auto shrink-0">
                  {s.type}
                </Badge>
              </CheckBox>
            ))}
          </div>
        </div>

        {imagesAreUploaded && (
          <div className="border-t pt-3">
            <h3 className="text-sm font-semibold text-foreground">Image options</h3>
            <div className="mt-2.5 grid items-center gap-2 text-[13px]" style={{ gridTemplateColumns: '1.5em auto' }}>
              <CheckBox
                name="cleanData"
                disabled={uploadBusy}
                checked={cleanPrivateData}
                setChecked={setCleanPrivateData}
              >
                Clean private data in images (EXIF)
              </CheckBox>
              <Checkbox
                id="resizeOption"
                disabled={uploadBusy}
                checked={imageResize > 0}
                onCheckedChange={() => setImageResize(irs => (irs > 0 ? 0 : 1))}
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="resizeOption" className="cursor-pointer select-none">
                  Resize image
                </label>
                <Select
                  disabled={uploadBusy || imageResize == 0}
                  value={String(imageResize)}
                  onValueChange={value => setImageResize(Number(value))}
                >
                  <SelectTrigger className="h-7 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ResizeOptions.map((ro, i) => (
                      <SelectItem key={ro.name} value={String(i)} disabled={i === 0} className="text-xs">
                        {ro.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}

        {serversEnabledCount == 1 && (
          <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-2.5 py-2 text-xs text-warning">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>It's recommended to upload to multiple servers to ensure availability and censorship resistance.</span>
          </div>
        )}

        <div className="flex items-center gap-2 border-t pt-3">
          <Button
            className="flex-1"
            onClick={() => upload()}
            disabled={serversEnabledCount < 1 || uploadBusy || files.length == 0}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Upload{files.length > 0 ? (files.length == 1 ? ` 1 file` : ` ${files.length} files`) : ''} /{' '}
            {formatFileSize(sizeOfFilesToUpload)}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Clear selected files"
            disabled={uploadBusy || files.length == 0}
            onClick={() => {
              clearTransfers();
              setFiles([]);
              if (fileInputRef.current) {
                fileInputRef.current.value = '';
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
};

export default UploadFileSelection;
