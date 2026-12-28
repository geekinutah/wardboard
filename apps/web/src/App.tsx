import { lazy, Suspense, useEffect, useState } from 'react';
import { defaultHealthClient, type HealthClient } from './health.ts';
import { FirstImportGate } from './shell/FirstImport.tsx';
import { BoardShell } from './shell/BoardShell.tsx';
import { PhoneApp } from './shell/PhoneApp.tsx';
import { useLayout } from './shell/useLayout.ts';
import { SETTINGS_PATH, SettingsRoute, usePathname } from './shell/SettingsRoute.tsx';
import { SyncProvider } from './sync/react.tsx';

const Gallery =
  import.meta.env.VITE_DISABLE_PREVIEWS === '1'
    ? null
    : lazy(() => import('./design/Gallery.tsx').then((m) => ({ default: m.Gallery })));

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
      {isSettings ? <SettingsRoute /> : null}
      {!isSettings || visitedBoard ? (
        <div hidden={isSettings}>
          <FirstImportGate>
            {layout === 'phone' ? <PhoneApp /> : <BoardShell healthClient={healthClient} hidden={isSettings} />}
          </FirstImportGate>
        </div>
      ) : null}
    </SyncProvider>
  );
}
