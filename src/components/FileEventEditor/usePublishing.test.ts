/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  signAndPublish: vi.fn(),
  writeRelays: vi.fn((relays?: string[]) => relays ?? ['wss://default.example']),
  useNostr: vi.fn(),
}));

vi.mock('../../utils/nostr', () => ({ useNostr: () => mocks.useNostr() }));
vi.mock('../../nostr/core', () => ({
  writeRelays: (relays?: string[]) => mocks.writeRelays(relays),
}));
vi.mock('../../utils/publish', () => ({
  signAndPublish: (...args: unknown[]) => mocks.signAndPublish(...args),
}));

import { usePublishing } from './usePublishing';
import type { FileEventData } from './FileEventEditor';
import { KIND_AUDIO, KIND_FILE_META, KIND_VIDEO_HORIZONTAL, KIND_VIDEO_VERTICAL } from '../../utils/useFileMetaEvents';

const PUBKEY = 'p'.repeat(64);
const HASH = 'a'.repeat(64);

const baseData = (overrides: Partial<FileEventData> = {}): FileEventData => ({
  content: 'A cool file',
  url: [`https://media.example/${HASH}`, `https://media.example/${HASH}`, 'https://mirror.example/' + HASH],
  x: HASH,
  size: 1234,
  tags: ['music', 'live'],
  publish: {},
  events: [],
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2025-05-01T12:00:00Z'));
  mocks.signAndPublish.mockReset();
  mocks.signAndPublish.mockResolvedValue({ verdict: 'delivered', targets: [], event: {} });
  mocks.writeRelays.mockClear();
  mocks.useNostr.mockReturnValue({ user: { pubkey: PUBKEY, writeRelayUrls: ['wss://write.example'] } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('usePublishing', () => {
  it('publishes a file metadata event with deduplicated urls, base tags and optional metadata', async () => {
    const { result } = renderHook(() => usePublishing());
    await result.current.publishFileEvent(
      baseData({
        title: 'My clip',
        dim: '1920x1080',
        m: 'video/mp4',
        blurHash: 'LEHV6n',
        publishedThumbnail: 'https://media.example/thumb.jpg',
      })
    );

    expect(mocks.signAndPublish).toHaveBeenCalledOnce();
    const [template, relays] = mocks.signAndPublish.mock.calls[0];
    expect(relays).toEqual(['wss://write.example']);
    expect(template).toMatchObject({
      kind: KIND_FILE_META,
      pubkey: PUBKEY,
      content: 'A cool file',
      created_at: Math.floor(Date.parse('2025-05-01T12:00:00Z') / 1000),
    });
    expect(template.tags).toEqual([
      ['url', `https://media.example/${HASH}`],
      ['url', `https://mirror.example/${HASH}`],
      ['x', HASH],
      ['summary', 'A cool file'],
      ['t', 'music'],
      ['t', 'live'],
      ['alt', 'My clip'],
      ['size', '1234'],
      ['dim', '1920x1080'],
      ['m', 'video/mp4'],
      ['blurhash', 'LEHV6n'],
      ['thumb', 'https://media.example/thumb.jpg'],
      ['image', 'https://media.example/thumb.jpg'],
    ]);
  });

  it('omits optional file tags when absent and accepts missing size', async () => {
    const { result } = renderHook(() => usePublishing());
    await result.current.publishFileEvent(baseData({ size: 0, title: undefined }));

    const [template] = mocks.signAndPublish.mock.calls[0];
    const tagNames = template.tags.map((tag: string[]) => tag[0]);
    expect(tagNames).not.toContain('alt');
    expect(tagNames).not.toContain('size');
    expect(tagNames).not.toContain('m');
    expect(tagNames).not.toContain('thumb');
  });

  it('publishes an audio event with imeta tags, artist/album/genre tags and published_at', async () => {
    const { result } = renderHook(() => usePublishing());
    await result.current.publishAudioEvent(
      baseData({
        content: 'description',
        title: 'Song title',
        artist: 'Artist A',
        album: 'Album B',
        genre: 'Electronic',
        subgenre: 'Ambient',
        m: 'audio/mpeg',
        publishedThumbnail: 'https://media.example/cover.jpg',
      })
    );

    const [template] = mocks.signAndPublish.mock.calls[0];
    expect(template).toMatchObject({
      kind: KIND_AUDIO,
      pubkey: PUBKEY,
      content: 'Artist A - Song title',
    });
    expect(template.tags).toEqual([
      ['d', HASH],
      ['media', `https://media.example/${HASH}`],
      ['media', `https://mirror.example/${HASH}`],
      ['imeta', `url https://media.example/${HASH}`, 'm audio/mpeg', `x ${HASH}`],
      ['imeta', `url https://mirror.example/${HASH}`, 'm audio/mpeg', `x ${HASH}`],
      ['t', 'music'],
      ['t', 'live'],
      ['title', 'Song title'],
      ['subject', 'Song title'],
      ['c', 'Artist A', 'artist'],
      ['c', 'Album B', 'album'],
      ['cover', 'https://media.example/cover.jpg'],
      ['c', 'Electronic', 'genre'],
      ['c', 'Ambient', 'subgenre'],
      ['published_at', String(Math.floor(Date.parse('2025-05-01T12:00:00Z') / 1000))],
    ]);
  });

  it('only emits a subgenre when a genre is present and omits missing optional tags', async () => {
    const { result } = renderHook(() => usePublishing());
    await result.current.publishAudioEvent(baseData({ subgenre: 'Ambient', m: 'audio/mpeg' }));

    const [template] = mocks.signAndPublish.mock.calls[0];
    const tagNames = template.tags.map((tag: string[]) => tag[0]);
    expect(tagNames).not.toContain('title');
    expect(tagNames).not.toContain('c');
    expect(tagNames).not.toContain('cover');
  });

  it.each([
    ['horizontal when width exceeds height', { width: 1920, height: 1080 }, KIND_VIDEO_HORIZONTAL],
    ['vertical when height exceeds width', { width: 1080, height: 1920 }, KIND_VIDEO_VERTICAL],
    ['horizontal when dimensions are unknown', {}, KIND_VIDEO_HORIZONTAL],
  ])('publishes a video event as %s', async (_label, dimensions, kind) => {
    const { result } = renderHook(() => usePublishing());
    await result.current.publishVideoEvent(
      baseData({
        ...dimensions,
        title: 'Video',
        dim: '1920x1080',
        duration: '42',
        m: 'video/mp4',
        publishedThumbnail: 'https://media.example/thumb.jpg',
      })
    );

    const [template] = mocks.signAndPublish.mock.calls[0];
    expect(template).toMatchObject({ kind, pubkey: PUBKEY, content: 'A cool file' });
    expect(template.tags).toEqual([
      ['d', HASH],
      ['x', HASH],
      ['url', `https://media.example/${HASH}`],
      ['summary', 'A cool file'],
      ['published_at', String(Math.floor(Date.parse('2025-05-01T12:00:00Z') / 1000))],
      ['client', 'bouquet'],
      ['t', 'music'],
      ['t', 'live'],
      ['title', 'Video'],
      ['size', '1234'],
      ['dim', '1920x1080'],
      ['duration', '42'],
      ['m', 'video/mp4'],
      ['thumb', 'https://media.example/thumb.jpg'],
      ['image', 'https://media.example/thumb.jpg'],
    ]);
  });

  it('omits optional video tags and falls back to default write relays without a user', async () => {
    mocks.useNostr.mockReturnValue({ user: undefined });
    const { result } = renderHook(() => usePublishing());
    await result.current.publishVideoEvent(baseData({ size: 0 }));

    const [template, relays] = mocks.signAndPublish.mock.calls[0];
    expect(template.pubkey).toBe('');
    expect(relays).toEqual(['wss://default.example']);
    const tagNames = template.tags.map((tag: string[]) => tag[0]);
    expect(tagNames).toEqual(['d', 'x', 'url', 'summary', 'published_at', 'client', 't', 't']);
  });
});
