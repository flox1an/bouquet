import React from 'react';
import { FileEventData } from './FileEventEditor/FileEventEditor';
import type { NostrEvent } from 'nostr-tools';
import { KIND_AUDIO, KIND_FILE_META, KIND_VIDEO_HORIZONTAL, KIND_VIDEO_VERTICAL } from '../utils/useFileMetaEvents';
import { getProxyUrl } from '../utils/imageProxy';
import { nip19 } from 'nostr-tools';
import { ExternalLink, Loader2, RotateCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { publishNeedsRetry, publishStatusLabel, type PublishResult } from '../utils/publish';

type EventVisModel = {
  id: string;
  type: string;
  nevent: string;
  thumbnail?: string;
  title?: string;
  artist?: string;
  album?: string;
  content?: string;
};

const getValueByTag = (tags: string[][], tagName: string, key?: string): string | undefined =>
  tags.find(tag => tag[0] === tagName && (!key || tag[2] === key))?.[1];

const getEventDataByKind = (event: NostrEvent): EventVisModel | undefined => {
  if (!event.id || !event.pubkey) return;
  const nevent = nip19.neventEncode({
    id: event.id,
    kind: event.kind,
    author: event.pubkey,
  });
  const base = { id: event.id, nevent };
  if (event.kind == KIND_FILE_META || event.kind == KIND_VIDEO_HORIZONTAL || event.kind == KIND_VIDEO_VERTICAL) {
    const isFile = event.kind == KIND_FILE_META;
    return {
      ...base,
      type: isFile ? 'file' : 'video',
      thumbnail: getValueByTag(event.tags, 'thumb') || getValueByTag(event.tags, 'image'),
      title: getValueByTag(event.tags, 'title'),
      content: getValueByTag(event.tags, isFile ? 'summary' : 'content'),
    };
  } else if (event.kind == KIND_AUDIO) {
    return {
      ...base,
      type: 'audio',
      thumbnail: getValueByTag(event.tags, 'cover'),
      title: getValueByTag(event.tags, 'title') || getValueByTag(event.tags, 'subject'),
      content: undefined,
      artist: getValueByTag(event.tags, 'c', 'artist'),
      album: getValueByTag(event.tags, 'c', 'album'),
    };
  }
};

const FileEvent = ({ event }: { event: NostrEvent }) => {
  const data = getEventDataByKind(event);

  return (
    data && (
      <div className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
        {data.thumbnail && (
          <img
            width={48}
            height={48}
            src={getProxyUrl(data.thumbnail)}
            className="h-12 w-12 shrink-0 rounded border object-cover"
            alt=""
          />
        )}
        <div className="min-w-0 flex-1 space-y-1 text-xs">
          {data.title && <div className="font-medium text-foreground">{data.title}</div>}
          {data.content && <div className="text-muted-foreground">{data.content}</div>}
          {data.artist && (
            <div className="text-muted-foreground">
              {data.artist} {data.album ? `(${data.album})` : ''}
            </div>
          )}
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer hover:text-foreground">Raw event (JSON)</summary>
            <pre className="mt-2 max-h-56 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-[11px] leading-4 text-foreground">
              {JSON.stringify(event, null, 2)}
            </pre>
          </details>
        </div>
        <a
          className="inline-flex shrink-0 items-center gap-1.5 text-xs text-primary hover:underline"
          target="_blank"
          rel="noreferrer"
          href={`https://njump.me/${data.nevent}`}
        >
          <Badge>{data.type}</Badge>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
    )
  );
};

export type PublishJobKind = 'file' | 'audio' | 'video';
export type PublishOutcome = { kind: PublishJobKind; result: PublishResult } | { kind: PublishJobKind; error: string };
export type FileEventPublishState = FileEventData & { publishOutcomes?: PublishOutcome[] };

const KIND_LABEL: Record<PublishJobKind, string> = { file: 'File post', audio: 'Audio post', video: 'Video post' };

function isRetryable(outcome: PublishOutcome): boolean {
  return 'error' in outcome || publishNeedsRetry(outcome.result);
}

function outcomeStatusLabel(outcome: PublishOutcome): string {
  return 'error' in outcome ? `Signing failed: ${outcome.error}` : publishStatusLabel(outcome.result);
}

function statusClassName(outcome: PublishOutcome): string {
  if ('error' in outcome) return 'text-destructive';
  switch (outcome.result.verdict) {
    case 'delivered':
      return 'text-success';
    case 'disabled':
      return 'text-muted-foreground';
    default:
      return 'text-destructive';
  }
}

const UploadPublished: React.FC<{
  fileEventsToPublish: FileEventPublishState[];
  onRetry: (fileX: string, kind: PublishJobKind) => void;
  retryingKey?: string;
}> = ({ fileEventsToPublish, onRetry, retryingKey }) => {
  const navigate = useNavigate();

  const allEvents = fileEventsToPublish.flatMap(fe =>
    (fe.publishOutcomes ?? [])
      .filter(
        (outcome): outcome is { kind: PublishJobKind; result: PublishResult } =>
          !('error' in outcome) && (outcome.result.verdict === 'delivered' || outcome.result.verdict === 'partial')
      )
      .map(outcome => outcome.result.event)
  );
  const filesWithOutcomes = fileEventsToPublish.filter(fe => (fe.publishOutcomes ?? []).length > 0);
  const allOutcomes = filesWithOutcomes.flatMap(fe => fe.publishOutcomes ?? []);
  const everyPublishFailed =
    allOutcomes.length > 0 && allOutcomes.every(outcome => 'error' in outcome || outcome.result.verdict === 'failed');

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{everyPublishFailed ? 'Publishing failed' : 'Publishing results'}</h2>
      {allEvents.length > 0 && (
        <div className="rounded-lg border bg-card p-4">
          <div className="mb-2 border-b pb-2 text-xs font-medium text-muted-foreground">Published posts</div>
          <div className="divide-y">
            {allEvents.map(event => (
              <FileEvent key={event.id} event={event} />
            ))}
          </div>
        </div>
      )}
      {filesWithOutcomes.length > 0 && (
        <div className="rounded-lg border bg-card p-4">
          <div className="mb-2 border-b pb-2 text-xs font-medium text-muted-foreground">Publish status</div>
          <div className="divide-y">
            {filesWithOutcomes.map(fe => (
              <div key={fe.x} className="space-y-1.5 py-2.5 text-xs first:pt-0 last:pb-0">
                <div className="font-mono text-[11px] text-muted-foreground">
                  {fe.originalFile?.name ?? fe.title ?? fe.url[0] ?? 'Untitled file'}
                </div>
                {(fe.publishOutcomes ?? []).map(outcome => {
                  const retryKey = `${fe.x}:${outcome.kind}`;
                  return (
                    <div key={retryKey} className="flex items-center justify-between gap-2">
                      <span className={`break-words ${statusClassName(outcome)}`}>
                        {KIND_LABEL[outcome.kind]}: {outcomeStatusLabel(outcome)}
                      </span>
                      {isRetryable(outcome) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={retryingKey === retryKey}
                          onClick={() => onRetry(fe.x, outcome.kind)}
                        >
                          {retryingKey === retryKey ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCw className="h-3 w-3" aria-hidden="true" />
                          )}
                          Retry
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex justify-end border-t pt-3">
        <Button
          size="sm"
          onClick={() => {
            navigate('/browse');
          }}
        >
          Close
        </Button>
      </div>
    </div>
  );
};

export default UploadPublished;
