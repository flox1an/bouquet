import { useEffect, useMemo, useState } from 'react';
import { ImageOff, Music2 } from 'lucide-react';
import type { TimelineProjection } from '../catalog/catalog';
import { getProxyUrl } from '../utils/imageProxy';

// Which thumbnail proxy implementation the gallery uses:
// - "nostube" (default): signed preset route + video frame / audio artwork
//   extraction, host from VITE_NOSTUBE_IMAGE_PROXY_BASE_URL.
// - "plain": the VITE_IMAGE_PROXY URL template (plain resizing proxy, images
//   only — no video thumbnails).
// - "off": load original URLs directly.
const THUMBNAIL_PROXY_MODE = ['nostube', 'plain', 'off'].includes(import.meta.env.VITE_THUMBNAIL_PROXY ?? '')
  ? import.meta.env.VITE_THUMBNAIL_PROXY!
  : 'nostube';

// Nostube's imgproxy deployment: signs Blossom fetches via the feed-preview
// preset and extracts video frames / audio artwork. Override with a
// nostube-compatible, self-hosted proxy; set to an empty value to disable
// proxying so the gallery loads original URLs directly.
const IMGPROXY_BASE_URL = import.meta.env.VITE_NOSTUBE_IMAGE_PROXY_BASE_URL ?? 'https://imgproxy.nostu.be';

/** imgproxy has no route to `.fips` hosts - a local/dev-only domain suffix, not a
    public address - so passing one as an `xs` hint just wastes the fetch attempt. */
function isUnsupportedThumbnailHost(host: string): boolean {
  return /\.fips(:|$)/i.test(host);
}

/** imgproxy keys its fetch on the file extension; the hint fills in URLs that
    lack one. Cover art for audio comes from the same preset route since the
    proxy extracts embedded artwork from mp3/flac/... alongside video frames. */
const EXTENSION_BY_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/3gpp': '3gp',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
};

const extensionFor = (mimeType: string | undefined) =>
  EXTENSION_BY_MIME[mimeType?.split(';', 1)[0].trim().toLowerCase() ?? ''];

/** Build the fixed preset URL for hash-addressed Blossom media; anything else
    falls back to the unsigned /insecure/ route with the same visual output
    (fit 480x480, q82, webp) — mirrors nostube's preset-thumbnail-url.ts. */
function proxiedThumbnailUrl(
  url: string,
  authorPubkey?: string,
  knownServers: readonly string[] = [],
  extensionHint?: string
): string {
  if (url.startsWith('data:')) return url;
  if (THUMBNAIL_PROXY_MODE === 'plain') return getProxyUrl(url, 480);
  // "nostube" with an empty base, or "off": plain URL only.
  if (THUMBNAIL_PROXY_MODE === 'off' || !IMGPROXY_BASE_URL) return url;
  const blossom = parseBlossomUrl(url);
  if (blossom) {
    // A listing is direct evidence that a server has this hash. Prefer that
    // evidence over the event URL's host, which may have deleted the file since.
    // Canonical order: the xs list is part of the proxy URL, and browser plus
    // CDN cache per exact URL - a reordered host list would bust every cache.
    const hosts = [...new Set(knownServers.length > 0 ? knownServers : [blossom.host])]
      .filter(host => !isUnsupportedThumbnailHost(host))
      .sort();
    // Nothing left to point the proxy at; the plain URL is the next fallback source.
    if (hosts.length === 0) return url;
    const extension = blossom.ext ?? extensionHint;
    const filename = extension ? `${blossom.sha256}.${extension}` : blossom.sha256;
    const proxyUrl = new URL(`${IMGPROXY_BASE_URL}/v1/preset/feed-preview-v1/${filename}`);
    for (const host of hosts) proxyUrl.searchParams.append('xs', host);
    if (authorPubkey) proxyUrl.searchParams.set('as', authorPubkey);
    return proxyUrl.toString();
  }
  return `${IMGPROXY_BASE_URL}/insecure/f:webp/q:82/rs:fit:480:480/plain/${encodeURIComponent(url)}`;
}
/** Extract sha256 + extension from a hash-addressed Blossom URL (https://host/<64hex>[.ext]). */
function parseBlossomUrl(url: string): { sha256: string; ext?: string; host: string } | undefined {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/([0-9a-f]{64})(?:\.(\w+))?$/);
    if (!match) return undefined;
    return { sha256: match[1], ext: match[2], host: parsed.host };
  } catch {
    return undefined;
  }
}

type ThumbnailSource = { url: string };

type ThumbnailItem = Pick<
  TimelineProjection,
  | 'displayType'
  | 'displayMimeType'
  | 'previewUrl'
  | 'primaryUrl'
  | 'eventAuthor'
  | 'previewBlobSha256'
  | 'primaryBlobSha256'
>;
/** Servers already confirmed (via the user's own server listing) to hold a blob. */
export type KnownServersFor = (sha256: string | undefined) => readonly string[];

function sourcesFor(item: ThumbnailItem, knownServersFor: KnownServersFor): ThumbnailSource[] {
  const proxied = (url: string, sha256: string | undefined, extensionHint?: string) =>
    proxiedThumbnailUrl(url, item.eventAuthor, knownServersFor(sha256), extensionHint);
  const pair = (url: string, sha256: string | undefined) => [{ url: proxied(url, sha256) }, { url }];
  if (item.displayType === 'image') {
    const imageUrl = item.previewUrl ?? item.primaryUrl;
    const sha256 = item.previewUrl ? item.previewBlobSha256 : item.primaryBlobSha256;
    return imageUrl ? pair(imageUrl, sha256) : [];
  }
  if (item.displayType === 'video') {
    const previewSources = item.previewUrl ? pair(item.previewUrl, item.previewBlobSha256) : [];
    const videoFrame =
      item.primaryUrl && item.primaryUrl !== item.previewUrl
        ? [
            {
              url: proxied(item.primaryUrl, item.primaryBlobSha256, extensionFor(item.displayMimeType)),
            },
          ]
        : [];
    return [...previewSources, ...videoFrame];
  }
  if (item.displayType === 'audio') {
    return item.primaryUrl
      ? [
          {
            url: proxied(item.primaryUrl, item.primaryBlobSha256, extensionFor(item.displayMimeType)),
          },
        ]
      : [];
  }
  return [];
}

const NO_KNOWN_SERVERS: KnownServersFor = () => [];

function AudioPlaceholder({ fill }: { fill: boolean }) {
  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-gradient-to-br from-primary/15 via-muted to-secondary"
      aria-label="Audio cover placeholder"
    >
      {/* Subtle geometric vinyl/groove rings */}
      <svg
        viewBox="0 0 120 120"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        aria-hidden="true"
      >
        <circle cx="60" cy="60" r="46" className="stroke-primary/40" strokeWidth="1" />
        <circle cx="60" cy="60" r="35" className="stroke-foreground/20" strokeWidth="1" />
        <circle cx="60" cy="60" r="24" className="stroke-primary/30" strokeWidth="1" />
      </svg>
      <div
        className={`relative flex items-center justify-center rounded-full border border-primary/25 bg-card/80 text-primary ${
          fill ? 'h-12 w-12' : 'h-8 w-8'
        }`}
      >
        <Music2 className={fill ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" />
      </div>
    </div>
  );
}

export function TimelineThumbnail({
  item,
  knownServersFor = NO_KNOWN_SERVERS,
  fill = false,
}: {
  item: ThumbnailItem & Pick<TimelineProjection, 'displayTitle'>;
  knownServersFor?: KnownServersFor;
  /** Fill the parent box (square timeline card) instead of rendering the inline
      16:9 box: the image is contained and a blurred copy of itself backs it, so
      portrait and landscape media both read as a full-bleed square. */
  fill?: boolean;
}) {
  const sources = useMemo(() => sourcesFor(item, knownServersFor), [item, knownServersFor]);
  // Content, not array identity: `item` is rebuilt on every background catalog
  // refresh, so a new-but-equal `sources` array here used to restart the
  // fallback chain from source 0 on every such refresh - replaying the same
  // fetch-then-404 cycle against a URL already known to fail, which is the
  // "very many retries" and the flapping between a loaded and a blank thumbnail.
  const sourcesKey = sources.map(source => source.url).join('|');
  const [sourceIndex, setSourceIndex] = useState(0);
  const source = sources[sourceIndex];

  useEffect(() => {
    setSourceIndex(0);
  }, [sourcesKey]);

  // Fixed-size box always renders, loaded or not - the grid/list virtualizer
  // measures this element's height, and a thumbnail that disappears while every
  // source is still being tried (or has failed for good) shrinks the row, which
  // is what was making the list jump and the scroll position drift.
  if (!fill) {
    return (
      <div className="mb-2 flex aspect-video items-center justify-center overflow-hidden border bg-muted">
        {source ? (
          <img
            key={source.url}
            src={source.url}
            // Empty on purpose: the card names the item right below this box, so a
            // decorative preview repeating that name only spills text across the tile
            // while the image is still loading or has failed.
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
            onError={() => setSourceIndex(index => index + 1)}
          />
        ) : item.displayType === 'audio' ? (
          <AudioPlaceholder fill={false} />
        ) : (
          <ImageOff className="h-6 w-6 text-muted-foreground/50" aria-label="Thumbnail unavailable" />
        )}
      </div>
    );
  }
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-muted">
      {/* Blurred copy of the same source fills the square behind the contained
          image. Same URL as the main image, so the browser fetches it once; no
          onError here - the main image below drives the fallback chain, and a
          second handler would skip a source on every failure. */}
      {source && (
        <img
          key={`backdrop-${source.url}`}
          src={source.url}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"
          loading="lazy"
        />
      )}
      {source ? (
        <img
          key={source.url}
          src={source.url}
          alt=""
          className="relative h-full w-full object-contain"
          loading="lazy"
          onError={() => setSourceIndex(index => index + 1)}
        />
      ) : item.displayType === 'audio' ? (
        <AudioPlaceholder fill />
      ) : (
        <ImageOff className="h-6 w-6 text-muted-foreground/50" aria-label="Thumbnail unavailable" />
      )}
    </div>
  );
}
