import React, { useCallback, useState } from 'react';
import { Loader2, AlertTriangle, KeyRound, QrCode, Puzzle, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import useLocalStorageState from '../../utils/useLocalStorageState';
import { useCurrentUser, ExtensionMissingError } from '../../hooks/useCurrentUser';
import { cn } from '@/lib/utils';
import { QRCodeLogin } from './QRCodeLogin';

type LoginMethod = 'extension' | 'qr' | 'bunker' | 'nsec';

const tabs: { id: LoginMethod; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'extension', label: 'Extension', icon: Puzzle },
  { id: 'qr', label: 'QR code', icon: QrCode },
  { id: 'bunker', label: 'Signer', icon: ShieldCheck },
  { id: 'nsec', label: 'Key', icon: KeyRound },
];

const Login: React.FC = () => {
  const { loginWithExtension, loginWithBunker, loginWithNsec } = useCurrentUser();
  const [, setAutoLogin] = useLocalStorageState('autologin', { defaultValue: false });

  const [activeTab, setActiveTab] = useState<LoginMethod>('extension');
  const [bunkerUri, setBunkerUri] = useState('');
  const [nsecKey, setNsecKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Stable identities: QRCodeLogin regenerates its code whenever these change.
  const handleQrLogin = useCallback(() => setAutoLogin(true), [setAutoLogin]);
  const handleQrError = useCallback((err: string) => setError(`Couldn't log in with QR code: ${err}`), []);

  const attempt = async (what: string, fn: () => Promise<void>, auto: boolean) => {
    setError(null);
    setLoading(true);
    try {
      await fn();
      setAutoLogin(auto);
    } catch (err) {
      setError(
        what === 'browser extension' && err instanceof ExtensionMissingError
          ? 'No browser extension found. Install Alby, nos2x, or another Nostr signer extension.'
          : `Couldn't log in with ${what}: ${err instanceof Error ? err.message : 'unknown error'}`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleExtensionLogin = () => attempt('browser extension', loginWithExtension, true);
  const handleBunkerLogin = () => attempt('remote signer', () => loginWithBunker(bunkerUri), true);
  const handleNsecLogin = () => attempt('private key', () => loginWithNsec(nsecKey), false);

  const selectTab = (id: LoginMethod) => {
    setActiveTab(id);
    setError(null);
  };

  // WAI-ARIA tabs pattern: arrow keys move between tabs, only the active tab is in the Tab order.
  const onTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length].id;
    selectTab(next);
    document.getElementById(`login-tab-${next}`)?.focus();
  };

  return (
    <div className="mx-auto flex min-h-[75vh] w-full max-w-sm flex-col items-center justify-center py-8">
      <div className="mb-5 flex flex-col items-center text-center">
        <img src="/bouquet.png" alt="" className="mb-3 h-12 w-12 rounded-lg" />
        <h1 className="text-xl font-semibold tracking-tight">Bouquet</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your media across Blossom and NIP-96 servers.
        </p>
      </div>

      <Card className="w-full">
        <CardContent className="p-4">
          <div role="tablist" aria-label="Login method" className="mb-4 grid grid-cols-4 gap-1 rounded-md bg-muted p-1">
            {tabs.map((tab, i) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  id={`login-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  aria-controls="login-tabpanel"
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  className={cn(
                    'flex items-center justify-center gap-1 rounded px-1.5 py-1.5 text-[13px] font-medium transition-colors',
                    activeTab === tab.id
                      ? 'bg-card text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={e => onTabKeyDown(e, i)}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div id="login-tabpanel" role="tabpanel" aria-labelledby={`login-tab-${activeTab}`} className="space-y-3">
            {activeTab === 'extension' && (
              <>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Sign in with a NIP-07 browser extension such as Alby, nos2x, or Nostr Connect.
                </p>
                <Button className="w-full" onClick={handleExtensionLogin} disabled={loading}>
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  Log in with browser extension
                </Button>
              </>
            )}

            {activeTab === 'qr' && <QRCodeLogin onLogin={handleQrLogin} onError={handleQrError} />}

            {activeTab === 'bunker' && (
              <>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Paste the <code className="font-mono text-foreground">bunker://</code> connection string from your
                  NIP-46 remote signer.
                </p>
                <Input
                  type="text"
                  aria-label="Remote signer connection string"
                  placeholder="bunker://…"
                  value={bunkerUri}
                  onChange={e => setBunkerUri(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !loading && bunkerUri.trim()) void handleBunkerLogin();
                  }}
                  disabled={loading}
                  className="font-mono text-xs"
                />
                <Button className="w-full" onClick={handleBunkerLogin} disabled={loading || !bunkerUri.trim()}>
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  Log in with remote signer
                </Button>
              </>
            )}

            {activeTab === 'nsec' && (
              <>
                <Input
                  type="password"
                  aria-label="Private key"
                  aria-describedby="nsec-hint"
                  placeholder="nsec1… or ncryptsec1…"
                  value={nsecKey}
                  onChange={e => setNsecKey(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !loading && nsecKey.trim()) void handleNsecLogin();
                  }}
                  disabled={loading}
                  className="font-mono text-xs"
                />
                <p id="nsec-hint" className="text-xs leading-relaxed text-muted-foreground">
                  Kept in memory only — you'll need to enter it again next session. A browser extension or remote signer
                  is safer.
                </p>
                <Button className="w-full" onClick={handleNsecLogin} disabled={loading || !nsecKey.trim()}>
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  Log in with private key
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default Login;
