import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowLeftRight,
  FolderOpen,
  LogOut,
  Menu,
  Server as ServerIcon,
  Settings as SettingsIcon,
  Upload,
  User,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ThemeToggle } from '@/components/Layout/ThemeToggle';
import ServerListPopup from '@/components/ServerListPopup';
import { cn } from '@/lib/utils';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useProfile } from '@/hooks/useProfile';
import { useServerInfo } from '@/utils/useServerInfo';
import { useUserServers } from '@/utils/useUserServers';

const navItems = [
  { to: '/browse', label: 'Browse', icon: FolderOpen },
  { to: '/sync', label: 'Copy', icon: ArrowLeftRight },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

function isNavItemActive(pathname: string, to: string): boolean {
  if (to === '/sync' && pathname.startsWith('/transfer/')) return true;
  return pathname === to || pathname.startsWith(`${to}/`);
}

function BouquetMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" className="fill-primary/15 stroke-primary" strokeWidth="1.5" />
      <circle cx="12" cy="9" r="2.25" className="fill-primary" />
      <circle cx="8.5" cy="13.5" r="2.25" className="fill-primary/75" />
      <circle cx="15.5" cy="13.5" r="2.25" className="fill-primary/75" />
      <path d="M12 11.25V17.5" className="stroke-primary" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function ServerStatusTrigger() {
  const [open, setOpen] = useState(false);
  const { serverInfo, configuredServers } = useServerInfo();
  const { storeUserServers } = useUserServers();

  const total = configuredServers.length;
  const errorCount = configuredServers.filter(s => serverInfo[s.name]?.isError).length;
  const loadingCount = configuredServers.filter(s => serverInfo[s.name]?.isLoading).length;

  const dotClass =
    total === 0
      ? 'bg-muted-foreground/50'
      : errorCount > 0
        ? 'bg-warning'
        : loadingCount > 0
          ? 'bg-info animate-pulse'
          : 'bg-success';

  const statusTitle =
    total === 0
      ? 'No media servers configured'
      : errorCount > 0
        ? `${total - errorCount}/${total} servers reachable`
        : `${total} ${total === 1 ? 'server' : 'servers'} connected`;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        title={statusTitle}
        className="h-7 gap-1.5 px-2 text-[13px] text-muted-foreground hover:text-foreground"
      >
        <span className={cn('h-1.5 w-1.5 rounded-full', dotClass)} aria-hidden="true" />
        <ServerIcon className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="tabular-nums">{total}</span>
        <span className="hidden lg:inline">{total === 1 ? 'server' : 'servers'}</span>
      </Button>
      <ServerListPopup
        isOpen={open}
        onClose={() => setOpen(false)}
        onSave={storeUserServers}
        initialServers={configuredServers}
      />
    </>
  );
}

function AccountMenu({ pubkey, onLogout }: { pubkey: string; onLogout: () => void }) {
  const profile = useProfile(pubkey);
  const displayName = profile?.display_name || profile?.name;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Account menu"
          className="h-8 gap-1.5 px-2 text-[13px] text-muted-foreground hover:text-foreground"
        >
          {profile?.picture ? (
            <img src={profile.picture} alt="" className="h-5 w-5 rounded-full object-cover ring-1 ring-border" />
          ) : (
            <User className="h-4 w-4" aria-hidden="true" />
          )}
          {displayName && <span className="hidden max-w-28 truncate font-medium text-foreground xl:inline">{displayName}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {displayName && (
          <>
            <DropdownMenuLabel className="truncate text-xs font-medium">{displayName}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild>
          <Link to="/settings" className="flex items-center gap-2 text-xs">
            <SettingsIcon className="h-3.5 w-3.5" aria-hidden="true" />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onLogout} className="flex items-center gap-2 text-xs text-destructive focus:text-destructive">
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TopNav() {
  const location = useLocation();
  const { user, logout } = useCurrentUser();
  const uploadActive = isNavItemActive(location.pathname, '/upload');

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
      <div className="container flex h-12 items-center gap-3">
        {/* Logo */}
        <Link to="/" className="flex shrink-0 items-center gap-2 text-[15px] font-semibold tracking-tight text-foreground">
          <BouquetMark className="h-6 w-6" />
          <span>Bouquet</span>
        </Link>

        {/* Desktop Nav */}
        {user && (
          <nav className="ml-2 hidden items-center gap-1 md:flex" aria-label="Primary">
            {navItems.map(item => {
              const active = isNavItemActive(location.pathname, item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary/12 text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        )}

        {/* Right Side */}
        <div className="ml-auto flex items-center gap-1.5">
          {user && (
            <div className="hidden items-center gap-1.5 md:flex">
              <ServerStatusTrigger />
              <Button
                asChild
                size="sm"
                variant={uploadActive ? 'secondary' : 'default'}
                className="h-7 px-2.5 text-[13px]"
              >
                <Link to="/upload" aria-current={uploadActive ? 'page' : undefined}>
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload
                </Link>
              </Button>
              <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
            </div>
          )}

          <div className="hidden items-center gap-1 md:flex">
            <ThemeToggle />
            {user && <AccountMenu pubkey={user.pubkey} onLogout={logout} />}
          </div>

          {/* Mobile quick Upload + Menu */}
          {user && (
            <Button asChild size="sm" variant="default" className="h-7 px-2.5 text-xs md:hidden">
              <Link to="/upload">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Upload
              </Link>
            </Button>
          )}
          <Sheet>
            <SheetTrigger asChild className="md:hidden">
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Open navigation menu">
                <Menu className="h-4 w-4" aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[260px] p-4">
              <MobileNav isSignedIn={Boolean(user)} onLogout={logout} />
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

function MobileNav({ isSignedIn, onLogout }: { isSignedIn: boolean; onLogout: () => void }) {
  const location = useLocation();
  const mobileItems = [{ to: '/upload', label: 'Upload', icon: Upload }, ...navItems];

  return (
    <div className="mt-6 flex flex-col gap-4">
      {isSignedIn && (
        <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
          {mobileItems.map(item => {
            const active = isNavItemActive(location.pathname, item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <item.icon className="h-4 w-4" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
      <div className="flex items-center justify-between border-t pt-3">
        <span className="text-xs font-medium text-muted-foreground">Theme</span>
        <ThemeToggle />
      </div>
      {isSignedIn && (
        <div className="border-t pt-3">
          <Button variant="outline" size="sm" className="w-full justify-start text-destructive hover:text-destructive" onClick={onLogout}>
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      )}
    </div>
  );
}
