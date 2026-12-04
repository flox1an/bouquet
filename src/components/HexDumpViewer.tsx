import { useEffect, useMemo, useState } from 'react';
import { Binary, Code2, Copy, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { sniffMimeType } from '../catalog/catalog';
import { formatFileSize } from '../utils/utils';

const BYTES_PER_ROW = 16;
const INITIAL_LIMIT = 8192;
const EXPANDED_LIMIT = 65536;

export type HexRow = {
  offset: string;
  bytes: number[];
  ascii: string[];
};

export type DetectedTextKind = 'xml' | 'json' | 'html' | 'text';

export function formatHexRows(data: Uint8Array): HexRow[] {
  const rows: HexRow[] = [];
  for (let offset = 0; offset < data.length; offset += BYTES_PER_ROW) {
    const slice = data.subarray(offset, offset + BYTES_PER_ROW);
    const bytes: number[] = [];
    const ascii: string[] = [];
    for (let i = 0; i < slice.length; i++) {
      const b = slice[i];
      bytes.push(b);
      ascii.push(b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.');
    }
    rows.push({
      offset: offset.toString(16).padStart(8, '0'),
      bytes,
      ascii,
    });
  }
  return rows;
}

export function formatHexPlainText(rows: HexRow[]): string {
  return rows
    .map(row => {
      const left = Array.from({ length: 8 }, (_, i) =>
        i < row.bytes.length ? row.bytes[i].toString(16).padStart(2, '0') : '  '
      ).join(' ');
      const right = Array.from({ length: 8 }, (_, i) =>
        i + 8 < row.bytes.length ? row.bytes[i + 8].toString(16).padStart(2, '0') : '  '
      ).join(' ');
      return `${row.offset}  ${left}  ${right}  |${row.ascii.join('')}|`;
    })
    .join('\n');
}

function looksLikeUtf8Text(data: Uint8Array): boolean {
  if (data.length === 0) return false;
  const sampleLen = Math.min(data.length, 2048);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = data[i];
    if (b === 0x00) return false;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) controlCount += 1;
  }
  return controlCount / sampleLen < 0.02;
}

export function detectTextKind(data: Uint8Array, sniffedMime: string | undefined): DetectedTextKind | undefined {
  if (sniffedMime === 'application/xml' || sniffedMime === 'text/xml' || sniffedMime === 'image/svg+xml') return 'xml';
  if (sniffedMime === 'application/json') return 'json';
  if (sniffedMime === 'text/html') return 'html';
  if (sniffedMime === 'text/vtt' || sniffedMime === 'application/vnd.apple.mpegurl') return 'text';
  if (!sniffedMime && looksLikeUtf8Text(data)) return 'text';
  return undefined;
}

/** Light-weight pretty-printer for single-line / minified XML so it is immediately
    readable in the viewer without pulling in a full XML parser dependency. */
export function prettyFormatXml(source: string): string {
  const trimmed = source.trim();
  // If the file already has meaningful newlines, keep its original formatting.
  if (trimmed.includes('\n') && trimmed.split('\n').length > 3) return source;
  const tokens = trimmed.replace(/>\s*</g, '>\n<').split('\n');
  let indent = 0;
  const lines: string[] = [];
  for (const raw of tokens) {
    const line = raw.trim();
    if (!line) continue;
    if (/^<\/[^>]+>/.test(line)) {
      indent = Math.max(0, indent - 1);
    }
    lines.push(`${'  '.repeat(indent)}${line}`);
    if (
      /^<[^!?/][^>]*>$/.test(line) &&
      !/\/>$/.test(line) &&
      !/<\/[^>]+>$/.test(line)
    ) {
      indent += 1;
    }
  }
  return lines.join('\n');
}

function prettyFormatText(text: string, kind: DetectedTextKind): string {
  if (kind === 'xml') return prettyFormatXml(text);
  if (kind === 'json') {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }
  return text;
}

function XmlLine({ line }: { line: string }) {
  // Tokenize comments, processing instructions, tags, and text runs.
  const parts = line.split(/(<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/?[A-Za-z_][\w:.-]*(?:\s+[^<>]*)?\/?>)/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (!part) return null;
        if (part.startsWith('<!--')) {
          return (
            <span key={idx} className="text-muted-foreground italic">
              {part}
            </span>
          );
        }
        if (part.startsWith('<?')) {
          return (
            <span key={idx} className="text-info">
              {part}
            </span>
          );
        }
        if (part.startsWith('<') && part.endsWith('>')) {
          const match = part.match(/^(<\/?)([A-Za-z_][\w:.-]*)([\s\S]*?)(\/?>)$/);
          if (!match) {
            return (
              <span key={idx} className="text-primary">
                {part}
              </span>
            );
          }
          const [, open, tagName, attrs, close] = match;
          const attrParts = attrs.split(/(\s+[A-Za-z_][\w:.-]*=)(?="[^"]*"|'[^']*')|("[^"]*"|'[^']*')/g);
          return (
            <span key={idx}>
              <span className="text-muted-foreground">{open}</span>
              <span className="font-medium text-primary">{tagName}</span>
              {attrParts.map((ap, aIdx) => {
                if (!ap) return null;
                if (ap.startsWith('"') || ap.startsWith("'")) {
                  return (
                    <span key={aIdx} className="text-success">
                      {ap}
                    </span>
                  );
                }
                if (ap.endsWith('=')) {
                  return (
                    <span key={aIdx} className="text-warning">
                      {ap}
                    </span>
                  );
                }
                return <span key={aIdx}>{ap}</span>;
              })}
              <span className="text-muted-foreground">{close}</span>
            </span>
          );
        }
        return (
          <span key={idx} className="text-foreground">
            {part}
          </span>
        );
      })}
    </>
  );
}

async function fetchLeadingBytes(url: string, limit: number, signal: AbortSignal): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const response = await fetch(url, {
    headers: { Range: `bytes=0-${limit - 1}` },
    signal,
  });
  if (!response.ok && response.status !== 206) {
    throw new Error(`HTTP ${response.status}`);
  }

  const contentRange = response.headers.get('content-range');
  const totalMatch = contentRange?.match(/\/(\d+)$/);
  const totalFromRange = totalMatch ? Number(totalMatch[1]) : undefined;
  const contentLengthHeader = response.headers.get('content-length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let collected = 0;
    let hitLimit = false;
    try {
      while (collected < limit) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const remaining = limit - collected;
        if (value.byteLength >= remaining) {
          chunks.push(value.subarray(0, remaining));
          collected += remaining;
          hitLimit = value.byteLength > remaining;
          break;
        }
        chunks.push(value);
        collected += value.byteLength;
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }

    const merged = new Uint8Array(collected);
    let pos = 0;
    for (const chunk of chunks) {
      merged.set(chunk, pos);
      pos += chunk.byteLength;
    }

    const truncated =
      hitLimit ||
      (totalFromRange !== undefined && totalFromRange > collected) ||
      (response.status === 200 && contentLength !== undefined && contentLength > collected) ||
      (response.status === 206 && collected >= limit);

    return { bytes: merged, truncated };
  }

  const buffer = new Uint8Array(await response.arrayBuffer());
  const sliced = buffer.length > limit ? buffer.subarray(0, limit) : buffer;
  const truncated =
    buffer.length > limit ||
    (totalFromRange !== undefined && totalFromRange > sliced.length) ||
    (response.status === 206 && sliced.length >= limit);

  return { bytes: sliced, truncated };
}

const KIND_LABEL: Record<DetectedTextKind, string> = {
  xml: 'XML',
  json: 'JSON',
  html: 'HTML',
  text: 'Text',
};

export function HexDumpViewer({ url, totalSize }: { url: string; totalSize?: number }) {
  const { toast } = useToast();
  const [limit, setLimit] = useState(INITIAL_LIMIT);
  const [data, setData] = useState<Uint8Array>();
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [viewMode, setViewMode] = useState<'formatted' | 'hex' | 'auto'>('auto');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void fetchLeadingBytes(url, limit, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setData(result.bytes);
        setTruncated(result.truncated || (totalSize !== undefined && totalSize > result.bytes.length));
        setLoading(false);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load preview.');
        setLoading(false);
      });
    return () => controller.abort();
  }, [url, limit, totalSize]);

  const sniffedMime = useMemo(() => (data ? sniffMimeType(data) : undefined), [data]);
  const textKind = useMemo(() => (data ? detectTextKind(data, sniffedMime) : undefined), [data, sniffedMime]);
  const effectiveMode: 'formatted' | 'hex' =
    viewMode === 'auto' ? (textKind ? 'formatted' : 'hex') : viewMode;

  const decodedText = useMemo(() => {
    if (!data || !textKind) return '';
    const raw = new TextDecoder('utf-8', { fatal: false }).decode(data);
    return prettyFormatText(raw, textKind);
  }, [data, textKind]);

  const textLines = useMemo(() => (decodedText ? decodedText.split('\n') : []), [decodedText]);
  const hexRows = useMemo(() => (data && effectiveMode === 'hex' ? formatHexRows(data) : []), [data, effectiveMode]);

  const copyContent = () => {
    const text = effectiveMode === 'formatted' ? decodedText : formatHexPlainText(formatHexRows(data ?? new Uint8Array()));
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => toast({ title: effectiveMode === 'formatted' ? 'Content copied' : 'Hex dump copied' }),
        () => toast({ variant: 'destructive', title: "Couldn't copy", description: 'Clipboard access was blocked.' })
      );
  };

  const HeaderIcon = effectiveMode === 'formatted' ? (textKind === 'text' ? FileText : Code2) : Binary;

  return (
    <div className="flex flex-col bg-card">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <HeaderIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span className="font-medium text-foreground">
            {effectiveMode === 'formatted' && textKind ? `${KIND_LABEL[textKind]} preview` : 'Hex dump'}
          </span>
          {sniffedMime && (
            <Badge variant="info" className="font-mono text-[10px]">
              {sniffedMime}
            </Badge>
          )}
          {data && (
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {truncated
                ? `first ${formatFileSize(data.length)}${totalSize ? ` of ${formatFileSize(totalSize)}` : ''}`
                : formatFileSize(data.length)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {textKind && (
            <div
              role="group"
              aria-label="Preview format"
              className="inline-flex h-6 items-center rounded-md border bg-card p-0.5"
            >
              <button
                type="button"
                aria-pressed={effectiveMode === 'formatted'}
                onClick={() => setViewMode('formatted')}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                  effectiveMode === 'formatted'
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {KIND_LABEL[textKind]}
              </button>
              <button
                type="button"
                aria-pressed={effectiveMode === 'hex'}
                onClick={() => setViewMode('hex')}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                  effectiveMode === 'hex'
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Hex
              </button>
            </div>
          )}

          {data && data.length > 0 && (
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={copyContent}>
              <Copy className="h-3 w-3" aria-hidden="true" />
              Copy
            </Button>
          )}
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-6 items-center gap-1 rounded-md border bg-card px-2 text-xs font-medium text-primary transition-colors hover:bg-accent hover:underline"
          >
            Open externally <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <div className="flex h-44 items-center justify-center gap-2 text-xs text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Reading bytes…
        </div>
      ) : error ? (
        <div className="flex h-36 flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Preview unavailable</p>
          <p>{error}</p>
        </div>
      ) : !data || data.length === 0 ? (
        <div className="flex h-28 items-center justify-center text-xs text-muted-foreground">Empty file (0 bytes)</div>
      ) : effectiveMode === 'formatted' && textKind ? (
        <div className="max-h-[60vh] overflow-auto bg-background/60 p-3 font-mono text-xs leading-5">
          <div className="inline-block min-w-full">
            {textLines.map((line, index) => (
              <div key={index} className="flex gap-3 rounded-sm px-0.5 hover:bg-accent/40">
                <span className="w-[4ch] shrink-0 select-none text-right tabular-nums text-muted-foreground/50">
                  {index + 1}
                </span>
                <span className="whitespace-pre">
                  {textKind === 'xml' || textKind === 'html' ? <XmlLine line={line} /> : line}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="max-h-[55vh] overflow-auto bg-background/60 p-3 font-mono text-xs leading-5">
          <div className="inline-block min-w-full">
            <div className="mb-1 flex select-none gap-4 border-b px-0.5 pb-1 text-muted-foreground/70">
              <span className="w-[8ch] shrink-0">Offset</span>
              <span className="w-[49ch] shrink-0 whitespace-pre">
                {'00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F'}
              </span>
              <span className="shrink-0 border-l border-transparent pl-3">ASCII</span>
            </div>
            {hexRows.map(row => (
              <div key={row.offset} className="flex gap-4 rounded-sm px-0.5 hover:bg-accent/50">
                <span className="w-[8ch] shrink-0 select-none text-muted-foreground/70">{row.offset}</span>
                <span className="w-[49ch] shrink-0 whitespace-pre">
                  {Array.from({ length: BYTES_PER_ROW }, (_, i) => {
                    const sep = i === 7 ? '  ' : i === 15 ? '' : ' ';
                    if (i >= row.bytes.length) {
                      return <span key={i}>{'  ' + sep}</span>;
                    }
                    const b = row.bytes[i];
                    const hex = b.toString(16).padStart(2, '0').toUpperCase();
                    const isNull = b === 0;
                    const isPrintable = b >= 0x20 && b <= 0x7e;
                    return (
                      <span
                        key={i}
                        className={
                          isNull
                            ? 'text-muted-foreground/40'
                            : isPrintable
                              ? 'text-foreground'
                              : 'text-primary/85'
                        }
                      >
                        {hex}
                        {sep}
                      </span>
                    );
                  })}
                </span>
                <span className="shrink-0 whitespace-pre border-l border-border/60 pl-3">
                  {row.ascii.map((ch, i) => {
                    const b = row.bytes[i];
                    const isPrintable = b >= 0x20 && b <= 0x7e;
                    return (
                      <span key={i} className={isPrintable ? 'text-foreground' : 'text-muted-foreground/40'}>
                        {ch}
                      </span>
                    );
                  })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {truncated && limit < EXPANDED_LIMIT && !loading && !error && (
        <div className="flex items-center justify-between border-t bg-muted/25 px-3 py-1.5 text-xs text-muted-foreground">
          <span>Showing first {formatFileSize(data?.length ?? 0)}</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs text-primary"
            onClick={() => setLimit(EXPANDED_LIMIT)}
          >
            Load up to {formatFileSize(EXPANDED_LIMIT)}
          </Button>
        </div>
      )}
    </div>
  );
}
