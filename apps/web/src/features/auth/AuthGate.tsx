import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { defaultAuthClient, parseAuthError, parseInviteToken } from './client.ts';
import { SignInPage } from './SignInPage.tsx';
import type { AuthClient, AuthMode, OidcProvider } from './types.ts';
import './auth.css';

export type AuthGateRenderProps = {
  readonly authMode: AuthMode;
  readonly onSignOut?: (() => Promise<void>) | undefined;
  readonly onAuthForbidden?: (() => void) | undefined;
};

export interface AuthGateProps {
  authClient?: AuthClient;
  children: (props: AuthGateRenderProps) => ReactNode;
}

type GateState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'tailscale' }
  | {
      readonly kind: 'oidc_authenticated';
      readonly providers: readonly OidcProvider[];
    }
  | {
      readonly kind: 'oidc_signin';
      readonly providers: readonly OidcProvider[];
      readonly inviteToken: string | null;
      readonly authError: string | null;
      readonly forbidden: boolean;
    };

function stripQueryErrorAndInvite(): void {
  const url = new URL(window.location.href);
  let changed = false;
  if (parseInviteToken(url.pathname) !== null) {
    url.pathname = '/';
    changed = true;
  }
  if (url.searchParams.has('auth_error')) {
    url.searchParams.delete('auth_error');
    changed = true;
  }
  if (changed) {
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, '', next);
  }
}

export function AuthGate({ authClient = defaultAuthClient, children }: AuthGateProps): ReactElement {
  const [gate, setGate] = useState<GateState>({ kind: 'loading' });
  const [signingOut, setSigningOut] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    const inviteToken = parseInviteToken(window.location.pathname);
    const authError = parseAuthError(window.location.search);

    void (async () => {
      let config;
      try {
        config = await authClient.fetchConfig();
      } catch {
        config = { mode: 'tailscale' as const, providers: [] as const };
      }
      if (isAborted()) return;

      if (config.mode !== 'oidc') {
        setGate({ kind: 'tailscale' });
        return;
      }

      let session;
      try {
        session = await authClient.fetchSession();
      } catch {
        session = { status: 'unauthenticated' as const };
      }
      if (isAborted()) return;

      if (session.status === 'authenticated') {
        stripQueryErrorAndInvite();
        setGate({ kind: 'oidc_authenticated', providers: config.providers });
        return;
      }

      setGate({
        kind: 'oidc_signin',
        providers: config.providers,
        inviteToken,
        authError,
        forbidden: session.status === 'forbidden',
      });
    })();

    return () => {
      controller.abort();
    };
  }, [authClient]);

  const providers =
    gate.kind === 'oidc_authenticated' || gate.kind === 'oidc_signin' ? gate.providers : [];

  const handleSignOut = useCallback(async (): Promise<void> => {
    setSigningOut(true);
    try {
      await authClient.logout();
    } catch {
      // Clear client state even if the network request fails.
    } finally {
      if (mountedRef.current) {
        if (window.location.pathname !== '/' || window.location.search !== '') {
          window.history.replaceState({}, '', '/');
        }
        setSigningOut(false);
        setGate({
          kind: 'oidc_signin',
          providers,
          inviteToken: null,
          authError: null,
          forbidden: false,
        });
      }
    }
  }, [authClient, providers]);

  const handleAuthForbidden = useCallback((): void => {
    void (async () => {
      let session;
      try {
        session = await authClient.fetchSession();
      } catch {
        session = { status: 'unauthenticated' as const };
      }
      if (!mountedRef.current) return;
      if (session.status === 'authenticated') return;
      setGate({
        kind: 'oidc_signin',
        providers,
        inviteToken: null,
        authError: null,
        forbidden: session.status === 'forbidden',
      });
    })();
  }, [authClient, providers]);

  if (gate.kind === 'loading') {
    return (
      <main className="wb-auth-loading">
        <p role="status">Checking sign-in…</p>
      </main>
    );
  }

  if (gate.kind === 'tailscale') {
    return <>{children({ authMode: 'tailscale' })}</>;
  }

  if (gate.kind === 'oidc_signin') {
    return (
      <SignInPage
        providers={gate.providers}
        inviteToken={gate.inviteToken}
        authError={gate.authError}
        forbidden={gate.forbidden}
        signingOut={signingOut}
        onSignOut={gate.forbidden ? handleSignOut : undefined}
      />
    );
  }

  return (
    <>
      {children({
        authMode: 'oidc',
        onSignOut: handleSignOut,
        onAuthForbidden: handleAuthForbidden,
      })}
    </>
  );
}
