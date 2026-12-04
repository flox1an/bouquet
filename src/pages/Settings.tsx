import { useCallback, useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import { Loader2, Plus, Radio, Server as ServerIcon, Trash2, Users } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { getCatalogClient } from '../catalog/catalogClient';
import type { AdditionalPubkey } from '../catalog/catalog';
import ServerListPopup from '../components/ServerListPopup';
import { useUserServers } from '../utils/useUserServers';
import { syncAdditionalPubkeyFromRelays } from '../catalog/catalogNostr';
import { useProfile } from '../hooks/useProfile';
import { parseAdditionalPubkey } from '../utils/additionalPubkeys';
import { useNostr } from '../utils/nostr';
import RelaySettings from '../components/RelaySettings';

type SettingsTab = 'servers' | 'relays' | 'profiles';

export default function Settings() {
  const { user } = useNostr();
  const [activeTab, setActiveTab] = useState<SettingsTab>('servers');
  const [sources, setSources] = useState<AdditionalPubkey[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState<Set<string>>(new Set());
  const [serversOpen, setServersOpen] = useState(false);
  const [error, setError] = useState<string>();
  const { servers, serversLoading, storeUserServers } = useUserServers();
  const { toast } = useToast();

  const load = useCallback(async () => {
    if (!user?.pubkey) return;
    setSources((await getCatalogClient().listAdditionalPubkeys(user.pubkey)) ?? []);
    setLoading(false);
  }, [user?.pubkey]);

  useEffect(() => {
    void load().catch((error: unknown) => {
      setError(error instanceof Error ? error.message : String(error));
      setLoading(false);
    });
  }, [load]);

  const add: NonNullable<ComponentProps<'form'>['onSubmit']> = async event => {
    event.preventDefault();
    if (!user?.pubkey || adding) return;
    setAdding(true);
    setError(undefined);
    try {
      const source = parseAdditionalPubkey(input);
      if (source.pubkey === user.pubkey) throw new Error("That's your own profile - it's already included.");
      await getCatalogClient().addAdditionalPubkey(user.pubkey, source);
      await load();
      setInput('');
      setSyncing(current => new Set(current).add(source.pubkey));
      void syncAdditionalPubkeyFromRelays(getCatalogClient(), user.pubkey, source, user.relayUrls)
        .catch((error: unknown) => setError(error instanceof Error ? error.message : String(error)))
        .finally(() =>
          setSyncing(current => {
            const next = new Set(current);
            next.delete(source.pubkey);
            return next;
          })
        );
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setAdding(false);
    }
  };

  const remove = async (source: AdditionalPubkey) => {
    if (!user?.pubkey) return;
    const owner = user.pubkey;
    setError(undefined);
    try {
      await getCatalogClient().removeAdditionalPubkey(owner, source.pubkey);
      setSources(current => current.filter(item => item.pubkey !== source.pubkey));
      toast({
        description: 'Profile removed.',
        action: (
          <ToastAction
            altText="Undo removing profile"
            onClick={() =>
              void getCatalogClient()
                .addAdditionalPubkey(owner, { pubkey: source.pubkey, relayHints: source.relayHints })
                .then(load)
                .catch((error: unknown) => setError(error instanceof Error ? error.message : String(error)))
            }
          >
            Undo
          </ToastAction>
        ),
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };

  const tabs: { id: SettingsTab; label: string; icon: typeof ServerIcon; count?: number }[] = [
    { id: 'servers', label: 'Media servers', icon: ServerIcon, count: servers.length },
    { id: 'relays', label: 'Relays', icon: Radio },
    { id: 'profiles', label: 'Other profiles', icon: Users, count: sources.length },
  ];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col pb-6">
      <PageHeader
        title="Settings"
        description="Configure your Blossom/NIP-96 media servers, Nostr relays, and read-only profiles."
      />

      <div className="grid items-start gap-5 md:grid-cols-[200px_minmax(0,1fr)]">
        {/* Compact left nav tabs */}
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto md:flex-col">
          {tabs.map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </span>
                {tab.count !== undefined && (
                  <span className="font-mono text-[11px] tabular-nums opacity-75">{tab.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Active section content */}
        <div className="min-w-0">
          {activeTab === 'servers' && (
            <Card>
              <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
                <div>
                  <CardTitle>Media servers</CardTitle>
                  <CardDescription className="mt-1">
                    The Blossom and NIP-96 servers your media lives on. Bouquet scans these servers to build your local
                    catalog.
                  </CardDescription>
                </div>
                <Button variant="outline" size="sm" onClick={() => setServersOpen(true)}>
                  <ServerIcon className="h-3.5 w-3.5" aria-hidden />
                  Manage servers
                </Button>
              </CardHeader>
              <CardContent>
                {serversLoading ? (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading servers…
                  </p>
                ) : servers.length === 0 ? (
                  <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
                    No servers configured yet.
                  </p>
                ) : (
                  <ul className="divide-y rounded-md border" aria-label="Configured servers">
                    {servers.map(server => (
                      <li key={server.name} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{server.name}</div>
                          <div className="truncate font-mono text-xs text-muted-foreground">{server.url}</div>
                        </div>
                        <Badge variant="secondary" className="shrink-0">
                          {server.type}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {activeTab === 'relays' && <RelaySettings />}

          {activeTab === 'profiles' && (
            <Card>
              <CardHeader>
                <CardTitle>Other profiles' media</CardTitle>
                <CardDescription>
                  Include media and websites published by other Nostr profiles. They're read-only: Bouquet never posts as
                  them or deletes their files.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={add}>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Label htmlFor="additional-pubkey" className="text-sm">
                      Nostr profile (npub)
                    </Label>
                    <Input
                      id="additional-pubkey"
                      value={input}
                      onChange={event => setInput(event.target.value)}
                      placeholder="npub1…"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="font-mono text-sm"
                    />
                  </div>
                  <Button type="submit" size="sm" className="h-8" disabled={!input.trim() || adding}>
                    {adding ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Add profile
                  </Button>
                </form>

                {error && (
                  <p className="mt-2.5 text-xs text-destructive" role="alert">
                    {error}
                  </p>
                )}

                <div className="mt-4 border-t pt-3">
                  {loading ? (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading profiles…
                    </p>
                  ) : sources.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No other profiles added yet.</p>
                  ) : (
                    <ul className="divide-y rounded-md border" aria-label="Other profiles">
                      {sources.map(source => (
                        <AdditionalPubkeyRow
                          key={source.pubkey}
                          source={source}
                          syncing={syncing.has(source.pubkey)}
                          onRemove={() => void remove(source)}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ServerListPopup
        isOpen={serversOpen}
        onClose={() => setServersOpen(false)}
        onSave={storeUserServers}
        initialServers={servers}
      />
    </div>
  );
}

function AdditionalPubkeyRow({
  source,
  syncing,
  onRemove,
}: {
  source: AdditionalPubkey;
  syncing: boolean;
  onRemove: () => void;
}) {
  const profile = useProfile(source.pubkey);
  const npub = nip19.npubEncode(source.pubkey);
  const name = profile?.display_name || profile?.name;

  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0">
        {name && <p className="truncate text-sm font-medium text-foreground">{name}</p>}
        <p className="truncate font-mono text-xs text-muted-foreground" title={npub}>
          {npub}
        </p>
        {syncing && (
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground" role="status">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Scanning relays…
          </p>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground hover:text-destructive"
        onClick={onRemove}
        aria-label={`Remove ${name ?? npub}`}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
      </Button>
    </li>
  );
}
