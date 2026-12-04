import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Code2,
  Copy,
  ExternalLink,
  Flag,
  Loader2,
  MoreVertical,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { nip19, type NostrEvent } from 'nostr-tools';
import { getCatalogClient } from '../catalog/catalogClient';
import type { TimelineAssetDetail as TimelineAssetDetailType } from '../catalog/catalog';
import { useNostr } from '../utils/nostr';
import { useGlobalContext } from '../GlobalState';
import { useServerInfo, type ServerInfo } from '../utils/useServerInfo';
import { formatDate, formatFileSize } from '../utils/utils';
import { useToast } from '@/hooks/use-toast';
import { probeNativeUrl } from '../catalog/availabilityFetch';
import { eventKindLabel } from '../catalog/eventKinds';
import { eventBody } from '../catalog/timelineMetadata';
import { NostrText } from '../components/NostrText';
import { HexDumpViewer } from '../components/HexDumpViewer';

import { ReportDialog } from '../components/Browse/ReportDialog';
import { BrowseActionPlanDialog } from '../components/Browse/BrowseActionPlanDialog';
import { DescribeUnlinkedFileDialog } from '../components/Browse/DescribeUnlinkedFileDialog';
import type { FileEventData } from '../components/FileEventEditor/FileEventEditor';
import { mergeRelays } from '../nostr/core';
import {
  AVAILABILITY_CLASS,
  AVAILABILITY_ICON,
  AVAILABILITY_LABEL,
  TYPE_ICON,
} from '../components/Browse/browseConstants';

type CopyState = 'confirmed' | 'confirmed-missing' | 'unreachable' | 'unchecked';

const COPY_STATE_LABEL: Record<CopyState, string> = {
  confirmed: 'Available',
  'confirmed-missing': 'Missing',
  unreachable: 'Unreachable',
  unchecked: 'Unknown',
};

const COPY_STATE_BADGE: Record<CopyState, 'success' | 'destructive' | 'warning' | 'outline'> = {
  confirmed: 'success',
  'confirmed-missing': 'destructive',
  unreachable: 'warning',
  unchecked: 'outline',
};

const AVAILABILITY_BADGE = {
  complete: 'success',
  partial: 'warning',
  unavailable: 'destructive',
  unknown: 'outline',
} as const;

function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

type ServerCopyRow = { name: string; state: CopyState; url?: string };
type LiveResult = { serverId: string; state: string; httpStatus?: number };

/** One row per configured server, using only URLs the catalog already recorded
    (from a server listing or an event tag) - never a synthesized `${server}/${sha256}`,
    since not every server type addresses blobs that way (ADR-0006, NIP-96 servers). */
function serverCopyRows(
  sha256: string,
  urls: string[],
  servers: ServerInfo[],
  liveResults: LiveResult[] | undefined
): ServerCopyRow[] {
  return servers.map(server => {
    const matchedUrl = urls.find(url => sameHost(url, server.url));
    const live = liveResults?.find(result => result.serverId === server.url);
    if (live) {
      const state: CopyState =
        live.state === 'present' ? 'confirmed' : live.state === 'unreachable' ? 'unreachable' : 'confirmed-missing';
      return { name: server.name, state, url: state === 'confirmed' ? matchedUrl : undefined };
    }
    if (server.isLoading) return { name: server.name, state: 'unchecked' };
    if (server.isError) return { name: server.name, state: 'unreachable' };
    if (server.blobs) {
      const present = server.blobs.some(blob => blob.sha256 === sha256);
      return {
        name: server.name,
        state: present ? 'confirmed' : 'confirmed-missing',
        url: present ? matchedUrl : undefined,
      };
    }
    return { name: server.name, state: 'unchecked' };
  });
}

/** URLs that came from a Nostr event tag rather than a configured server's own
    listing - shown separately so a confirmed server copy is never confused with
    an unverified external link (issue #23). */
function eventUrlsFor(urls: string[], servers: ServerInfo[]): string[] {
  return urls.filter(url => !servers.some(server => sameHost(url, server.url)));
}

type DetailReturnState = { timelineLocationKey?: string };

export default function TimelineAssetDetail() {
  const { user, signEventTemplate } = useNostr();
  const { toast } = useToast();
  const [reportOpen, setReportOpen] = useState(false);
  const [describeOpen, setDescribeOpen] = useState(false);
  const { configuredServers, serverInfo } = useServerInfo();
  const { dispatch } = useGlobalContext();
  const { assetId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<TimelineAssetDetailType>();
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [availableChecked, setAvailableChecked] = useState(false);
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  const [serverResults, setServerResults] = useState<Record<string, LiveResult[]>>({});
  const [rawEventOpen, setRawEventOpen] = useState(false);
  const [detailAction, setDetailAction] = useState<'mirror' | 'delete'>();
  const availabilityStarted = useRef(false);

  const checkAvailability = useCallback(
    async (blobHashes: string[]) => {
      if (!user?.pubkey || !assetId || availabilityStarted.current) return;
      availabilityStarted.current = true;
      setCheckingAvailability(true);
      setServerResults({});
      const probe = async (server: { id: string; baseUrl: string }, sha256: string) => {
        const url = `${server.baseUrl}/${sha256}`;
        try {
          const response = await fetch(url, { method: 'HEAD' });
          return {
            status: response.status,
            size: response.status === 200 ? Number(response.headers.get('content-length') ?? 0) : undefined,
            mimeType: response.headers.get('content-type') ?? undefined,
          };
        } catch {
          return { status: 0 };
        }
      };
      try {
        await Promise.all([
          getCatalogClient().refreshReplicaAvailability(
            user.pubkey,
            probe,
            1_000_000,
            blobHashes,
            (sha256, serverId, state, httpStatus) => {
              setServerResults(prev => ({
                ...prev,
                [sha256]: [...(prev[sha256] ?? []), { serverId, state, httpStatus }],
              }));
            }
          ),
          getCatalogClient().refreshEventUrlAvailability(user.pubkey, probeNativeUrl, 1_000_000, blobHashes),
        ]);
      } catch {
        // Show whatever the catalog holds now; the check can run again next visit.
      }
      setCheckingAvailability(false);
      setAvailableChecked(true);
      getCatalogClient()
        .getCatalogTimelineAsset(user.pubkey, assetId)
        .then(result => {
          if (result) setDetail(result);
        })
        .catch(() => undefined);
    },
    [user?.pubkey, assetId]
  );

  useEffect(() => {
    if (!user?.pubkey || !assetId) return;
    let active = true;
    setState('loading');
    void getCatalogClient()
      .getCatalogTimelineAsset(user.pubkey, assetId)
      .then(result => {
        if (!active) return;
        setDetail(result);
        setState(result ? 'ready' : 'missing');
        if (result && result.blobs.length < 10) void checkAvailability(result.blobs.map(b => b.sha256));
      })
      .catch(() => {
        if (active) setState('failed');
      });
    return () => {
      active = false;
    };
  }, [assetId, user?.pubkey, loadAttempt, checkAvailability]);

  const returnToTimeline = () => {
    const timelineLocationKey = (location.state as DetailReturnState | null)?.timelineLocationKey;
    navigate('/browse', { state: timelineLocationKey ? { timelineLocationKey } : null });
  };

  const copyToClipboard = (text: string) =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => toast({ title: 'Copied' }),
        () =>
          toast({ variant: 'destructive', title: "Couldn't copy", description: 'Clipboard access was blocked.' })
      );

  const closeDetailAction = () => setDetailAction(undefined);
  const handleActionCompleted = () => {
    const completedAction = detailAction;
    setDetailAction(undefined);
    if (completedAction === 'delete') {
      navigate('/browse');
    } else {
      setLoadAttempt(attempt => attempt + 1);
    }
  };

  if (!user?.pubkey)
    return (
      <DetailMessage
        title="Sign in to open this item"
        detail="Item details are kept in your local catalog."
        onBack={returnToTimeline}
      />
    );
  if (state === 'loading')
    return (
      <div
        role="status"
        className="mx-auto flex min-h-[50vh] items-center justify-center gap-2 text-xs text-muted-foreground"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading item…
      </div>
    );
  if (state === 'missing')
    return (
      <DetailMessage
        title="Item not found"
        detail="It may have been removed from this local catalog."
        onBack={returnToTimeline}
      />
    );
  if (state === 'failed' || !detail)
    return (
      <DetailMessage
        title="Item details unavailable"
        detail="Reading this item from your local catalog failed. Your data is intact."
        onBack={returnToTimeline}
        onRetry={() => setLoadAttempt(attempt => attempt + 1)}
      />
    );

  const { projection, blobs } = detail;
  const primaryBlob = blobs.find(blob => blob.sha256 === projection.primaryBlobSha256) ?? blobs[0];
  const describeData: FileEventData = {
    content: projection.displaySubtitle ?? '',
    url: primaryBlob?.urls.length ? primaryBlob.urls : projection.primaryUrl ? [projection.primaryUrl] : [],
    x: primaryBlob?.sha256 ?? projection.primaryBlobSha256 ?? '',
    m: primaryBlob?.eventMimeType ?? primaryBlob?.mimeType ?? projection.displayMimeType,
    size: primaryBlob?.size ?? 0,
    dim: primaryBlob?.dimensions ?? projection.displayDimensions,
    title: projection.displayTitleIsFallback ? undefined : projection.displayTitle,
    tags: [],
    publish: {},
    events: [],
  };
  const handleDescribePublished = async (event: NostrEvent) => {
    await getCatalogClient().ingestAuthoredEvents(user.pubkey, [event], mergeRelays(user.relayUrls)[0] ?? '');
    setLoadAttempt(attempt => attempt + 1);
  };
  const playAudio = () => {
    if (!projection.primaryUrl) return;
    dispatch({ type: 'SET_CURRENT_SONG', song: { url: projection.primaryUrl } });
  };
  const body = detail.event ? eventBody(detail.event) : undefined;
  const subtitle =
    body && (!projection.displaySubtitle || projection.displaySubtitle === body)
      ? undefined
      : projection.displaySubtitle;
  const titleHidden = body !== undefined && projection.displayTitle === body;
  const Icon = TYPE_ICON[projection.displayType];
  const AvailabilityIcon = AVAILABILITY_ICON[projection.availabilityState];
  const dateLabel =
    projection.displayDateSource === 'event'
      ? 'Published'
      : projection.displayDateSource === 'blob-uploaded'
        ? 'Uploaded'
        : 'Discovered';
  const eventIdentifier = (() => {
    try {
      if (projection.eventAddress?.startsWith('naddr1') || projection.eventAddress?.startsWith('nevent1'))
        return projection.eventAddress;
      if (!projection.eventId || !projection.eventAuthor || projection.eventKind === undefined) return undefined;
      return nip19.neventEncode({
        id: projection.eventId,
        kind: projection.eventKind,
        author: projection.eventAuthor,
      });
    } catch {
      return undefined;
    }
  })();
  const authorNpub = (() => {
    try {
      return projection.eventAuthor ? nip19.npubEncode(projection.eventAuthor) : undefined;
    } catch {
      return undefined;
    }
  })();
  const shortAuthor = authorNpub ? `${authorNpub.slice(0, 12)}…${authorNpub.slice(-6)}` : undefined;

  return (
    <div className="mx-auto w-full max-w-6xl pb-6">
      {/* Compact top header bar */}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            onClick={returnToTimeline}
            className="h-7 shrink-0 px-2 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">Back to Browse</span>
          </Button>
          <span className="h-4 w-px bg-border" aria-hidden="true" />
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-muted/60 text-muted-foreground">
            <Icon className="h-3.5 w-3.5" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1
                className={`truncate text-lg font-semibold tracking-tight ${
                  projection.displayTitleIsFallback || titleHidden ? 'text-muted-foreground' : 'text-foreground'
                }`}
              >
                {titleHidden ? eventKindLabel(projection.eventKind) : projection.displayTitle}
              </h1>
              <Badge variant={projection.eventId ? 'default' : 'outline'} className="hidden shrink-0 sm:inline-flex">
                {eventKindLabel(projection.eventKind)}
              </Badge>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setDetailAction('mirror')}>
            Copy
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" className="h-7 w-7" aria-label="More actions">
                <MoreVertical className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setReportOpen(true)} className="text-xs">
                <Flag className="mr-2 h-3.5 w-3.5" aria-hidden />
                Report
              </DropdownMenuItem>
              {detail.event && (
                <DropdownMenuItem onSelect={() => setRawEventOpen(true)} className="text-xs">
                  <Code2 className="mr-2 h-3.5 w-3.5" aria-hidden />
                  Raw event (JSON)
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="text-xs text-destructive focus:text-destructive"
                onSelect={() => setDetailAction('delete')}
              >
                <Trash2 className="mr-2 h-3.5 w-3.5" aria-hidden />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Two-column workspace layout */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Main left column: Media Preview + Post Content + Files */}
        <div className="min-w-0 space-y-4">
          <div className="overflow-hidden rounded-lg border bg-card">
            <MediaPreview projection={projection} onPlayAudio={playAudio} />
          </div>

          {projection.eventId ? (
            (subtitle || body) && (
              <section className="rounded-lg border bg-card p-4">
                <div className={`max-w-prose text-sm leading-relaxed text-foreground ${descExpanded ? '' : 'line-clamp-4'}`}>
                  {subtitle && <p className="mb-1.5 font-medium">{subtitle}</p>}
                  {body && <NostrText text={body} />}
                </div>
                {(subtitle?.length ?? 0) + (body?.length ?? 0) > 200 && (
                  <button
                    onClick={() => setDescExpanded(v => !v)}
                    className="mt-2 text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {descExpanded ? 'Show less' : 'Show more'}
                  </button>
                )}
              </section>
            )
          ) : (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">Unlinked file</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Stored in your local catalog without a linked post. You can publish metadata for it anytime.
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => setDescribeOpen(true)}
                disabled={!describeData.x || !describeData.url.length}
              >
                Describe and publish
              </Button>
            </section>
          )}

          {/* Attached files list */}
          <section aria-labelledby="attached-blobs-heading" className="rounded-lg border bg-card">
            <div className="flex items-center justify-between border-b px-4 py-2.5">
              <h2 id="attached-blobs-heading" className="text-[15px] font-semibold">
                File details
              </h2>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{blobs.length} total</span>
            </div>
            <ul className="divide-y">
              {blobs.map(blob => {
                const copyRows = serverCopyRows(blob.sha256, blob.urls, configuredServers, serverResults[blob.sha256]);
                const eventUrls = eventUrlsFor(blob.urls, configuredServers);
                const type =
                  projection.displayType === 'video' && blob.eventMimeType
                    ? blob.eventMimeType
                    : (blob.mimeType ?? 'Unknown type');
                return (
                  <li key={`${blob.sha256}:${blob.role}:${blob.ordinal}`} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold capitalize text-foreground">{blob.role}</span>
                          <span className="text-muted-foreground">·</span>
                          <span className="font-mono text-muted-foreground">{type}</span>
                          <span className="text-muted-foreground">·</span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {blob.size !== undefined ? formatFileSize(blob.size) : 'Unknown size'}
                          </span>
                          {blob.dimensions && (
                            <>
                              <span className="text-muted-foreground">·</span>
                              <span className="font-mono tabular-nums text-muted-foreground">{blob.dimensions}</span>
                            </>
                          )}
                        </div>
                        <div className="mt-1.5 flex min-w-0 items-center gap-1">
                          <code
                            className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                            title={blob.sha256}
                          >
                            {blob.sha256}
                          </code>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
                            aria-label="Copy hash"
                            onClick={() => copyToClipboard(blob.sha256)}
                          >
                            <Copy className="h-3 w-3" aria-hidden />
                          </Button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {checkingAvailability && serverResults[blob.sha256]?.length ? (
                          <>
                            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-success" aria-hidden />
                            <span className="sr-only">Checking availability</span>
                          </>
                        ) : null}
                        <Badge variant={AVAILABILITY_BADGE[blob.availabilityState]}>
                          {AVAILABILITY_LABEL[blob.availabilityState]}
                        </Badge>
                      </div>
                    </div>

                    {configuredServers.length > 0 && (
                      <div className="mt-3 rounded-md border bg-muted/25">
                        <div className="border-b px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                          Server copies
                        </div>
                        <ul className="divide-y">
                          {copyRows.map(row => (
                            <li key={row.name} className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]">
                              {row.url ? (
                                <a
                                  href={row.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-primary underline-offset-4 hover:underline"
                                >
                                  <span className="truncate">{row.name}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                                </a>
                              ) : (
                                <span className="truncate text-foreground">{row.name}</span>
                              )}
                              <Badge variant={COPY_STATE_BADGE[row.state]} className="shrink-0">
                                {COPY_STATE_LABEL[row.state]}
                              </Badge>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {eventUrls.length > 0 && (
                      <div className="mt-3 rounded-md border bg-muted/25">
                        <div className="border-b px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                          From post metadata
                        </div>
                        <ul className="divide-y">
                          {eventUrls.map(url => (
                            <li key={url} className="px-3 py-1.5">
                              <a
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex max-w-full items-center gap-1 break-all font-mono text-[11px] text-primary underline-offset-4 hover:underline"
                              >
                                <span>{url}</span>
                                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                                <span className="sr-only">(opens in a new tab)</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        {/* Right sidebar: Metadata & Status */}
        <aside className="space-y-3 lg:sticky lg:top-16">
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b">
              <span className="text-sm font-semibold text-foreground">Summary</span>
              <Badge variant={AVAILABILITY_BADGE[projection.availabilityState]}>
                <AvailabilityIcon className={`h-3 w-3 ${AVAILABILITY_CLASS[projection.availabilityState]}`} aria-hidden />
                {AVAILABILITY_LABEL[projection.availabilityState]}
              </Badge>
            </div>

            <dl className="mt-3 space-y-2.5 text-[13px]">
              <DetailRow label="Type" value={eventKindLabel(projection.eventKind)} />
              <DetailRow label={dateLabel} value={formatDate(projection.displayDate)} mono />
              <DetailRow label="Attached files" value={`${projection.blobCount}`} mono />
              <DetailRow label="Total size" value={formatFileSize(projection.totalBlobSize)} mono />
              <DetailRow label="Available copies" value={`${projection.replicaCount}`} mono />
              {projection.displayDimensions && (
                <DetailRow label="Dimensions" value={projection.displayDimensions} mono />
              )}
            </dl>

            {projection.unknownBlobSizeCount > 0 && (
              <p className="mt-3 border-t pt-2.5 text-[11px] text-muted-foreground">
                Size is unknown for {projection.unknownBlobSizeCount} attached{' '}
                {projection.unknownBlobSizeCount === 1 ? 'file' : 'files'}.
              </p>
            )}

            {(shortAuthor || eventIdentifier) && (
              <div className="mt-3 space-y-2 border-t pt-3 text-[13px]">
                {shortAuthor && authorNpub && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Author</span>
                    <button
                      type="button"
                      title={`Copy ${authorNpub}`}
                      onClick={() => copyToClipboard(authorNpub)}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground underline-offset-4 hover:text-primary hover:underline"
                    >
                      {shortAuthor}
                      <Copy className="h-3 w-3 text-muted-foreground" aria-hidden />
                    </button>
                  </div>
                )}
                {eventIdentifier && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Nostr post</span>
                    <a
                      href={`https://njump.me/${eventIdentifier}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
                    >
                      Open elsewhere <ExternalLink className="h-3 w-3" aria-hidden />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                  </div>
                )}
              </div>
            )}

            {blobs.length >= 10 && !availableChecked && (
              <div className="mt-3 border-t pt-3">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={checkingAvailability}
                  onClick={() => void checkAvailability(blobs.map(b => b.sha256))}
                  className="w-full"
                >
                  {checkingAvailability ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Check availability ({blobs.length} files)
                </Button>
              </div>
            )}
            {availableChecked && (
              <p className="mt-3 border-t pt-2.5 text-[11px] text-muted-foreground">Availability checked</p>
            )}
          </div>
        </aside>
      </div>

      {detail.event && (
        <Dialog open={rawEventOpen} onOpenChange={setRawEventOpen}>
          <DialogContent className="flex max-h-[85vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
            <DialogHeader className="border-b px-5 py-4">
              <DialogTitle className="text-base">Raw event (JSON)</DialogTitle>
              <DialogDescription className="text-xs">This post's data as stored in your local catalog.</DialogDescription>
            </DialogHeader>
            <pre className="min-h-0 overflow-auto bg-muted/30 px-5 py-4 font-mono text-xs leading-5 text-foreground">
              {rawEventOpen ? JSON.stringify(detail.event, null, 2) : null}
            </pre>
          </DialogContent>
        </Dialog>
      )}
      <ReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        hashes={blobs.map(b => b.sha256)}
        event={detail.event ? { id: detail.event.id, pubkey: detail.event.pubkey } : undefined}
        signEventTemplate={signEventTemplate}
      />
      {!projection.eventId && (
        <DescribeUnlinkedFileDialog
          open={describeOpen}
          onOpenChange={setDescribeOpen}
          initialData={describeData}
          onPublished={handleDescribePublished}
        />
      )}
      {detailAction && user?.pubkey && (
        <BrowseActionPlanDialog
          open
          action={detailAction}
          assets={[projection]}
          pubkey={user.pubkey}
          serverInfo={serverInfo}
          signEventTemplate={signEventTemplate}
          onClose={closeDetailAction}
          onDeleted={handleActionCompleted}
        />
      )}
    </div>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`truncate font-medium text-foreground ${mono ? 'font-mono text-[11px] tabular-nums' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

/** The direct, playable media for this item - not the proxied static thumbnail
    used on cards - so images read at real size and audio/video are interactive
    in place instead of forcing a raw link open in a new tab (issue #24). */
function MediaPreview({
  projection,
  onPlayAudio,
}: {
  projection: TimelineAssetDetailType['projection'];
  onPlayAudio: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const url = projection.primaryUrl;
  if (!url) {
    return (
      <div className="flex aspect-video items-center justify-center bg-muted/30 text-xs text-muted-foreground">
        Media unavailable
      </div>
    );
  }
  if (projection.displayType === 'image' && !failed) {
    return (
      <div className="flex items-center justify-center bg-muted/20 p-2">
        <img
          src={url}
          alt={projection.displayTitle}
          onError={() => setFailed(true)}
          className="max-h-[65vh] w-auto max-w-full rounded object-contain"
        />
      </div>
    );
  }
  if (projection.displayType === 'video' && !failed) {
    return <video src={url} controls onError={() => setFailed(true)} className="max-h-[65vh] w-full bg-black" />;
  }
  if (projection.displayType === 'audio') {
    return (
      <div className="flex items-center justify-between gap-3 p-4">
        <span className="text-xs text-muted-foreground">Audio track ready to play</span>
        <Button onClick={onPlayAudio} size="sm">
          <Play className="h-3.5 w-3.5" aria-hidden />
          Play
        </Button>
      </div>
    );
  }
  return <HexDumpViewer url={url} totalSize={projection.totalBlobSize || undefined} />;
}

function DetailMessage({
  title,
  detail,
  onBack,
  onRetry,
}: {
  title: string;
  detail: string;
  onBack: () => void;
  onRetry?: () => void;
}) {
  return (
    <div className="mx-auto my-12 max-w-md rounded-lg border bg-card p-6 text-center">
      <h1 className="text-base font-semibold tracking-tight">{title}</h1>
      <p className="mt-1.5 text-xs text-muted-foreground">{detail}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Back to Browse
        </Button>
        {onRetry && (
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
