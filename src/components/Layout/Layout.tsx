import { Outlet } from 'react-router-dom';
import { TopNav } from '@/components/Layout/TopNav';
import { Toaster } from '@/components/ui/toaster';
import AudioPlayer from '../AudioPlayer';
import { useGlobalContext } from '../../GlobalState';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import Login from './Login';
import { Suspense, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import useLocalStorageState from '../../utils/useLocalStorageState';
import { DiagnosticsNotice } from '../DiagnosticsNotice';

export const Layout = () => {
  const { user, loginWithExtension } = useCurrentUser();
  const { state } = useGlobalContext();
  const autoLoginAttemptedRef = useRef(false);
  const [autoLogin, setAutoLogin] = useLocalStorageState('autologin', {
    defaultValue: false,
  });

  useEffect(() => {
    if (!user && autoLogin && !autoLoginAttemptedRef.current) {
      autoLoginAttemptedRef.current = true;
      loginWithExtension().catch(() => {
        setAutoLogin(false);
      });
    }
  }, [user, autoLogin, loginWithExtension, setAutoLogin]);

  useEffect(() => {
    if (!autoLogin) {
      autoLoginAttemptedRef.current = false;
    }
  }, [autoLogin]);

  const hasAudioPlayer = !!state.currentSong;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <TopNav />
      <DiagnosticsNotice />
      <main className={`container flex-1 py-4 ${hasAudioPlayer ? 'pb-24' : ''}`}>
        {user ? (
          <Suspense
            fallback={
              <div className="flex min-h-[50vh] items-center justify-center gap-2 text-xs text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading…</span>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        ) : (
          <Login />
        )}
      </main>
      {hasAudioPlayer && (
        <div className="fixed bottom-0 left-0 right-0 z-50 border-t bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
          <AudioPlayer />
        </div>
      )}
      <Toaster />
    </div>
  );
};
