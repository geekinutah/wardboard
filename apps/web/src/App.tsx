import { lazy, Suspense, useEffect, useState } from 'react';
import { defaultHealthClient, type HealthClient } from './health.ts';
import { FirstImportGate } from './shell/FirstImport.tsx';
import { SETTINGS_PATH, usePathname } from './shell/navigation.ts';
import { useLayout } from './shell/useLayout.ts';
import { SyncProvider } from './sync/react.tsx';

const Gallery =
  import.meta.env.VITE_DISABLE_PREVIEWS === '1'
    ? null
    : lazy(() => import('./design/Gallery.tsx').then((m) => ({ default: m.Gallery })));
const BoardShell = lazy(() => import('./shell/BoardShell.tsx').then((m) => ({ default: m.BoardShell })));
const PhoneApp = lazy(() => import('./shell/PhoneApp.tsx').then((m) => ({ default: m.PhoneApp })));
const SettingsRoute = lazy(() => import('./shell/SettingsRoute.tsx').then((m) => ({ default: m.SettingsRoute })));

export type AppProps = {
  healthClient?: HealthClient;
};

export function App({ healthClient = defaultHealthClient }: AppProps) {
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
  return <AppShell healthClient={healthClient} />;
}

function AppShell({ healthClient }: { healthClient: HealthClient }) {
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
      {isSettings ? (
        <Suspense fallback={null}>
          <SettingsRoute />
        </Suspense>
      ) : null}
      {!isSettings || visitedBoard ? (
        <div hidden={isSettings}>
          <FirstImportGate>
            <Suspense fallback={null}>
              {layout === 'phone' ? <PhoneApp /> : <BoardShell healthClient={healthClient} hidden={isSettings} />}
            </Suspense>
          </FirstImportGate>
        </div>
      ) : null}
    </SyncProvider>
  );
}
