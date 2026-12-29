import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthClient, HealthResponse } from '../../health.ts';
import { BoardShell } from '../../shell/BoardShell.tsx';
import { SyncClient, type SyncDeps, type WebSocketLike } from '../../sync/client.ts';
import { SyncProvider } from '../../sync/react.tsx';
import { AuthGate } from './AuthGate.tsx';
import {
  authErrorMessage,
  buildLoginHref,
  defaultAuthClient,
  parseAuthError,
  parseInviteToken,
} from './client.ts';
import { SignInPage } from './SignInPage.tsx';
import type { AuthClient } from './types.ts';

const pendingHealth: HealthClient = () => new Promise<HealthResponse>(() => undefined);

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code?: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  send(frame: string): void {
    this.sent.push(frame);
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  close(code = 1000): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function makeBoardClient(): { client: SyncClient; sockets: FakeSocket[] } {
  const sockets: FakeSocket[] = [];
  let req = 0;
  const deps: SyncDeps = {
    url: 'ws://example.test/api/ws',
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    timers: {
      setTimeout: () => 1,
      clearTimeout: () => undefined,
    },
    requestIds: () => {
      req += 1;
      return `r-${String(req)}`;
    },
  };
  return { client: new SyncClient(deps), sockets };
}

beforeEach(() => {
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('auth URL and error helpers', () => {
  it('parses /invite/<token> paths and ignores other paths', () => {
    expect(parseInviteToken('/invite/abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(parseInviteToken('/invite/tok%20with%20space/')).toBe('tok with space');
    expect(parseInviteToken('/invite/')).toBeNull();
    expect(parseInviteToken('/invite/a/b')).toBeNull();
    expect(parseInviteToken('/')).toBeNull();
    expect(parseInviteToken('/settings')).toBeNull();
    expect(parseInviteToken('/invite/%E0%A4%A')).toBeNull();
  });

  it('parses auth_error query parameter', () => {
    expect(parseAuthError('?auth_error=uninvited')).toBe('uninvited');
    expect(parseAuthError('?foo=1&auth_error=invalid_invite')).toBe('invalid_invite');
    expect(parseAuthError('?auth_error=')).toBeNull();
    expect(parseAuthError('')).toBeNull();
  });

  it('builds encoded login hrefs with optional invite token', () => {
    expect(buildLoginHref('google')).toBe('/api/auth/login/google');
    expect(buildLoginHref('apple', null)).toBe('/api/auth/login/apple');
    expect(buildLoginHref('google', 'tok+1/2=3')).toBe('/api/auth/login/google?invite=tok%2B1%2F2%3D3');
    expect(buildLoginHref('apple', 'inv-abc')).toBe('/api/auth/login/apple?invite=inv-abc');
  });

  it('maps every known auth_error code and uses a safe generic fallback for unknown codes', () => {
    const codes = ['uninvited', 'revoked', 'invalid_invite', 'already_bound', 'auth_failed'] as const;
    for (const code of codes) {
      const text = authErrorMessage(code);
      expect(text.length, code).toBeGreaterThan(10);
      expect(text, code).not.toContain(code);
    }
    const hostile = '<script>alert("xss")</script>';
    const fallback = authErrorMessage(hostile);
    expect(fallback).toBe(authErrorMessage('auth_failed'));
    expect(fallback).not.toContain('<script>');
    expect(fallback).not.toContain('alert');
  });

  it('defaultAuthClient fetches config, session, and logout cleanly', async () => {
    const fetchStub = vi.fn<typeof fetch>((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/api/auth/config') {
        return Promise.resolve(
          new Response(JSON.stringify({ mode: 'oidc', providers: ['google', 'apple'] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (url === '/api/auth/session') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              mode: 'oidc',
              user: { id: 'u1', login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (url === '/api/auth/logout' && init?.method === 'POST') {
        return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchStub);

    expect(await defaultAuthClient.fetchConfig()).toEqual({ mode: 'oidc', providers: ['google', 'apple'] });
    expect(await defaultAuthClient.fetchSession()).toEqual({
      status: 'authenticated',
      user: { id: 'u1', login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
    });
    expect(await defaultAuthClient.logout()).toBe(true);
  });
});

describe('SignInPage', () => {
  it('renders Google-only provider without Apple, single h1, and privacy note', () => {
    render(<SignInPage providers={['google']} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeInTheDocument();

    const googleLink = screen.getByRole('link', { name: 'Sign in with Google' });
    expect(googleLink).toHaveAttribute('href', '/api/auth/login/google');
    expect(screen.queryByRole('link', { name: 'Sign in with Apple' })).not.toBeInTheDocument();
    expect(screen.getByText(/never asks for your Church account password/i)).toBeInTheDocument();
  });

  it('renders Google and Apple links when both providers are configured', () => {
    render(<SignInPage providers={['google', 'apple']} />);

    expect(screen.getByRole('link', { name: 'Sign in with Google' })).toHaveAttribute(
      'href',
      '/api/auth/login/google',
    );
    expect(screen.getByRole('link', { name: 'Sign in with Apple' })).toHaveAttribute(
      'href',
      '/api/auth/login/apple',
    );
  });

  it('shows invite banner and URL-encodes invite token on provider links', () => {
    render(<SignInPage providers={['google', 'apple']} inviteToken="tok+abc/def=" />);

    expect(screen.getByText(/invited to WardBoard/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with Google' })).toHaveAttribute(
      'href',
      '/api/auth/login/google?invite=tok%2Babc%2Fdef%3D',
    );
    expect(screen.getByRole('link', { name: 'Sign in with Apple' })).toHaveAttribute(
      'href',
      '/api/auth/login/apple?invite=tok%2Babc%2Fdef%3D',
    );
  });

  it.each(['uninvited', 'revoked', 'invalid_invite', 'already_bound', 'auth_failed'] as const)(
    'shows an alert for auth_error=%s',
    (code) => {
      render(<SignInPage providers={['google']} authError={code} />);
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(authErrorMessage(code));
    },
  );

  it('shows safe fallback alert and never reflects untrusted auth_error text', () => {
    const raw = '<img src=x onerror=alert(1)>';
    render(<SignInPage providers={['google']} authError={raw} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(authErrorMessage('auth_failed'));
    expect(alert.textContent).not.toContain('onerror');
    expect(alert.innerHTML).not.toContain('<img');
  });

  it('shows forbidden state alert and Sign out button when forbidden=true', async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn().mockResolvedValue(undefined);
    render(<SignInPage providers={['google']} forbidden onSignOut={onSignOut} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/does not currently have access|access/i);
    const signOutBtn = screen.getByRole('button', { name: 'Sign out' });
    await user.click(signOutBtn);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

describe('AuthGate', () => {
  it('renders children immediately in tailscale mode without checking session', async () => {
    const fetchSession = vi.fn();
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'tailscale', providers: [] }),
      fetchSession,
      logout: vi.fn().mockResolvedValue(true),
    };

    render(
      <AuthGate authClient={authClient}>
        {({ authMode, onSignOut }) => (
          <div data-testid="app" data-mode={authMode} data-has-signout={String(onSignOut !== undefined)} />
        )}
      </AuthGate>,
    );

    const app = await screen.findByTestId('app');
    expect(app).toHaveAttribute('data-mode', 'tailscale');
    expect(app).toHaveAttribute('data-has-signout', 'false');
    expect(fetchSession).not.toHaveBeenCalled();
  });

  it('falls back cleanly to tailscale mode when fetchConfig rejects', async () => {
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      fetchSession: vi.fn(),
      logout: vi.fn().mockResolvedValue(true),
    };

    render(
      <AuthGate authClient={authClient}>
        {({ authMode }) => <div data-testid="app" data-mode={authMode} />}
      </AuthGate>,
    );

    expect(await screen.findByTestId('app')).toHaveAttribute('data-mode', 'tailscale');
  });

  it('renders SignInPage in oidc mode when session is 401 and does not mount children', async () => {
    const childSpy = vi.fn(() => <div data-testid="app" />);
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'oidc', providers: ['google', 'apple'] }),
      fetchSession: vi.fn().mockResolvedValue({ status: 'unauthenticated' }),
      logout: vi.fn().mockResolvedValue(true),
    };

    render(<AuthGate authClient={authClient}>{childSpy}</AuthGate>);

    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with Google' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with Apple' })).toBeInTheDocument();
    expect(childSpy).not.toHaveBeenCalled();
  });

  it('renders SignInPage in invite mode for /invite/<token> when unauthenticated', async () => {
    window.history.replaceState({}, '', '/invite/secret-token-99');
    const childSpy = vi.fn(() => <div data-testid="app" />);
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'oidc', providers: ['google'] }),
      fetchSession: vi.fn().mockResolvedValue({ status: 'unauthenticated' }),
      logout: vi.fn().mockResolvedValue(true),
    };

    render(<AuthGate authClient={authClient}>{childSpy}</AuthGate>);

    expect(await screen.findByText(/invited to WardBoard/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with Google' })).toHaveAttribute(
      'href',
      '/api/auth/login/google?invite=secret-token-99',
    );
    expect(childSpy).not.toHaveBeenCalled();
  });

  it('renders SignInPage with forbidden alert and Sign out on 403, then clears session on Sign out', async () => {
    const user = userEvent.setup();
    const logout = vi.fn().mockResolvedValue(true);
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'oidc', providers: ['google'] }),
      fetchSession: vi.fn().mockResolvedValue({ status: 'forbidden' }),
      logout,
    };

    render(
      <AuthGate authClient={authClient}>
        {() => <div data-testid="app" />}
      </AuthGate>,
    );

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    const signOutBtn = screen.getByRole('button', { name: 'Sign out' });
    await user.click(signOutBtn);

    expect(logout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Sign in with Google' })).toBeInTheDocument();
  });

  it('strips stale auth_error on authenticated session, signs out from /settings to /, and handles forbidden re-check', async () => {
    window.history.replaceState({}, '', '/settings?auth_error=uninvited');
    const user = userEvent.setup();
    const logout = vi.fn().mockResolvedValue(true);
    const fetchSession = vi
      .fn<AuthClient['fetchSession']>()
      .mockResolvedValueOnce({
        status: 'authenticated',
        user: { id: 'u1', login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
      })
      .mockResolvedValueOnce({ status: 'forbidden' });
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'oidc', providers: ['google'] }),
      fetchSession,
      logout,
    };

    let triggerForbidden: (() => void) | undefined;
    render(
      <AuthGate authClient={authClient}>
        {({ authMode, onSignOut, onAuthForbidden }) => {
          triggerForbidden = onAuthForbidden;
          return (
            <div data-testid="app" data-mode={authMode}>
              <button
                type="button"
                onClick={() => {
                  void onSignOut?.();
                }}
              >
                Trigger Sign Out
              </button>
            </div>
          );
        }}
      </AuthGate>,
    );

    const app = await screen.findByTestId('app');
    expect(app).toHaveAttribute('data-mode', 'oidc');
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/settings');

    // Trigger WS forbidden -> re-checks session -> transitions to forbidden SignInPage
    act(() => {
      triggerForbidden?.();
    });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('app')).not.toBeInTheDocument();

    // Sign out from forbidden screen resets to /
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  it('navigates from /settings to / on Sign out while authenticated', async () => {
    window.history.replaceState({}, '', '/settings');
    const user = userEvent.setup();
    const logout = vi.fn().mockResolvedValue(true);
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'oidc', providers: ['google'] }),
      fetchSession: vi.fn().mockResolvedValue({
        status: 'authenticated',
        user: { id: 'u1', login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
      }),
      logout,
    };

    render(
      <AuthGate authClient={authClient}>
        {({ onSignOut }) => (
          <button
            type="button"
            onClick={() => {
              void onSignOut?.();
            }}
          >
            Sign out now
          </button>
        )}
      </AuthGate>,
    );

    await user.click(await screen.findByRole('button', { name: 'Sign out now' }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('redirects already-signed-in user from /invite/<token> to / and transitions to sign-in on 401 after WS forbidden', async () => {
    window.history.replaceState({}, '', '/invite/already-signed-in-token');
    const fetchSession = vi
      .fn<AuthClient['fetchSession']>()
      .mockResolvedValueOnce({
        status: 'authenticated',
        user: { id: 'u1', login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
      })
      .mockResolvedValueOnce({ status: 'unauthenticated' });
    const authClient: AuthClient = {
      fetchConfig: vi.fn().mockResolvedValue({ mode: 'oidc', providers: ['google'] }),
      fetchSession,
      logout: vi.fn().mockResolvedValue(true),
    };

    let triggerForbidden: (() => void) | undefined;
    render(
      <AuthGate authClient={authClient}>
        {({ onAuthForbidden }) => {
          triggerForbidden = onAuthForbidden;
          return <div data-testid="app" />;
        }}
      </AuthGate>,
    );

    expect(await screen.findByTestId('app')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');

    act(() => {
      triggerForbidden?.();
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  });
});

describe('BoardShell Sign out visibility', () => {
  async function renderShell(props: { authMode?: 'tailscale' | 'oidc'; onSignOut?: () => Promise<void> }) {
    const { client, sockets } = makeBoardClient();
    client.start();
    const socket = sockets[0];
    if (!socket) throw new Error('expected socket');
    render(
      <SyncProvider client={client}>
        <BoardShell healthClient={pendingHealth} {...props} />
      </SyncProvider>,
    );
    act(() => {
      socket.open();
    });
    const whoami = socket.sent
      .map((raw) => JSON.parse(raw) as Record<string, unknown>)
      .find((f) => f.type === 'whoami');
    act(() => {
      socket.receive({
        type: 'me',
        requestId: typeof whoami?.requestId === 'string' ? whoami.requestId : 'r-1',
        user: { login: 'ada@example.test', displayName: 'Ada Admin', role: 'admin' },
      });
    });
    await within(screen.getByRole('banner')).findByRole('link', { name: 'Settings' });
  }

  it('hides Sign out in tailscale mode (default)', async () => {
    await renderShell({ authMode: 'tailscale', onSignOut: vi.fn().mockResolvedValue(undefined) });
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  });

  it('shows Sign out in oidc mode and invokes onSignOut when clicked', async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn().mockResolvedValue(undefined);
    await renderShell({ authMode: 'oidc', onSignOut });

    const signOutBtn = within(screen.getByRole('banner')).getByRole('button', { name: 'Sign out' });
    await user.click(signOutBtn);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
