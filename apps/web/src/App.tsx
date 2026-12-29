import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { AuthMode } from './features/auth/types.ts';
import { defaultHealthClient, type HealthClient } from './health.ts';
import { FirstImportGate } from './shell/FirstImport.tsx';
import { SETTINGS_PATH, usePathname } from './shell/navigation.ts';
import { useLayout } from './shell/useLayout.ts';
import { SyncProvider, useSyncSelector } from './sync/react.tsx';

const Gallery =
  import.meta.env.VITE_DISABLE_PREVIEWS === '1'
    ? null
    : lazy(() => import('./design/Gallery.tsx').then((m) => ({ default: m.Gallery })));
const BoardShell = lazy(() => import('./shell/BoardShell.tsx').then((m) => ({ default: m.BoardShell })));
const PhoneApp = lazy(() => import('./shell/PhoneApp.tsx').then((m) => ({ default: m.PhoneApp })));
const SettingsRoute = lazy(() => import('./shell/SettingsRoute.tsx').then((m) => ({ default: m.SettingsRoute })));

export type AppProps = {
  healthClient?: HealthClient;
  authMode?: AuthMode;
  onSignOut?: (() => void | Promise<void>) | undefined;
  onAuthForbidden?: (() => void) | undefined;
};

export function App({
  healthClient = defaultHealthClient,
  authMode = 'tailscale',
  onSignOut,
  onAuthForbidden,
}: AppProps) {
  if (
    import.meta.env.VITE_DISABLE_PREVIEWS !== '1' &&
    Gallery !== null &&
    window.location.pathname === '/__gallery'
  ) {
    return (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    );
  }
  return (
    <AppShell
      healthClient={healthClient}
      authMode={authMode}
      onSignOut={onSignOut}
      onAuthForbidden={onAuthForbidden}
    />
  );
}

function AuthForbiddenWatcher({
  authMode,
  onAuthForbidden,
}: {
  authMode: AuthMode;
  onAuthForbidden?: (() => void) | undefined;
}): null {
  const status = useSyncSelector((state) => state.status);
  const notifiedRef = useRef(false);

  useEffect(() => {
    if (status !== 'forbidden') {
      notifiedRef.current = false;
      return;
    }
    if (authMode === 'oidc' && onAuthForbidden !== undefined && !notifiedRef.current) {
      notifiedRef.current = true;
      onAuthForbidden();
    }
  }, [authMode, onAuthForbidden, status]);

  return null;
}

function AppShell({
  healthClient,
  authMode,
  onSignOut,
  onAuthForbidden,
}: {
  healthClient: HealthClient;
  authMode: AuthMode;
  onSignOut?: (() => void | Promise<void>) | undefined;
  onAuthForbidden?: (() => void) | undefined;
}) {
  const pathname = usePathname();
  const layout = useLayout();
  const isSettings = pathname === SETTINGS_PATH;
  const [visitedBoard, setVisitedBoard] = useState(!isSettings);

  useEffect(() => {
    if (!isSettings) setVisitedBoard(true);
  }, [isSettings]);

  // One SyncProvider for both routes, so switching never restarts the connection.
  // Keep the board shell mounted (hidden) while Settings is open so returning
  // preserves the open tab, zoom level, camera, and health state (B-041).
  return (
    <SyncProvider>
      <AuthForbiddenWatcher authMode={authMode} onAuthForbidden={onAuthForbidden} />
      {isSettings ? (
        <Suspense fallback={null}>
          <SettingsRoute authMode={authMode} onSignOut={onSignOut} />
        </Suspense>
      ) : null}
      {!isSettings || visitedBoard ? (
        <div hidden={isSettings}>
          <FirstImportGate>
            <Suspense fallback={null}>
              {layout === 'phone' ? (
                <PhoneApp />
              ) : (
                <BoardShell
                  healthClient={healthClient}
                  hidden={isSettings}
                  authMode={authMode}
                  onSignOut={onSignOut}
                />
              )}
            </Suspense>
          </FirstImportGate>
        </div>
      ) : null}
    </SyncProvider>
  );
}
