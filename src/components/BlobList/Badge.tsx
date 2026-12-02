import {
  KIND_BLOSSOM_DRIVE,
  KIND_FILE_META,
  KIND_PICTURE,
  KIND_SOCIAL_POST,
  KIND_VIDEO_HORIZONTAL,
  KIND_VIDEO_HORIZONTAL_IMMUTABLE,
  KIND_VIDEO_VERTICAL,
  KIND_VIDEO_VERTICAL_IMMUTABLE,
} from '../../utils/useFileMetaEvents';
import { nip19 } from 'nostr-tools';
import type { NostrEvent } from 'nostr-tools';
import { Badge as ShadcnBadge } from '@/components/ui/badge';

const dTag = (ev: NostrEvent) => ev.tags.find(t => t[0] === 'd')?.[1];
const nevent = (ev: NostrEvent) => nip19.neventEncode({ kind: ev.kind, id: ev.id, author: ev.pubkey, relays: [] });
const naddr = (ev: NostrEvent) => nip19.naddrEncode({ kind: ev.kind, identifier: dTag(ev) || '', pubkey: ev.pubkey, relays: [] });
const LINKS: Record<number, { label: string; href: (ev: NostrEvent) => string; title?: (ev: NostrEvent) => string | undefined }> = {
  [KIND_FILE_META]: { label: 'filemeta', href: ev => `https://nostr.at/${nevent(ev)}` },
  [KIND_BLOSSOM_DRIVE]: { label: 'drive', href: ev => `https://blossom.hzrd149.com/#/drive/${naddr(ev)}`, title: dTag },
  [KIND_PICTURE]: { label: 'picture', href: ev => `https://nostr.at/${nevent(ev)}` },
  [KIND_VIDEO_HORIZONTAL_IMMUTABLE]: { label: 'video', href: ev => `https://nostu.be/v/${nevent(ev)}` },
  [KIND_VIDEO_VERTICAL_IMMUTABLE]: { label: 'video', href: ev => `https://nostu.be/v/${nevent(ev)}` },
  [KIND_VIDEO_HORIZONTAL]: { label: 'video', href: ev => `https://nostu.be/v/${naddr(ev)}` },
  [KIND_VIDEO_VERTICAL]: { label: 'video', href: ev => `https://nostu.be/v/${naddr(ev)}` },
  [KIND_SOCIAL_POST]: { label: 'post', href: ev => `https://nostr.at/${nevent(ev)}` },
};

const Badge = ({ ev }: { ev: NostrEvent }) => {
  const link = LINKS[ev.kind];
  if (!link) return <ShadcnBadge className="mr-2">{ev.kind}</ShadcnBadge>;
  return (
    <a target="_blank" rel="noreferrer" href={link.href(ev)} title={link.title?.(ev)}>
      <ShadcnBadge className="mr-2">{link.label}</ShadcnBadge>
    </a>
  );
};

export default Badge;
