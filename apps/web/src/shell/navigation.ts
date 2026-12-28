import { useEffect, useState } from 'react';

export const SETTINGS_PATH = '/settings';
const NAVIGATE_EVENT = 'wardboard:navigate';

/** Client-side navigation: no reload, so the sync connection survives. */
export function navigate(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** The current pathname, kept in step with `navigate` and browser back/forward. */
export function usePathname(): string {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const update = (): void => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', update);
    window.addEventListener(NAVIGATE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);
  return pathname;
}
