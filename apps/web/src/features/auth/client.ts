import type { AuthClient, AuthConfig, AuthErrorCode, AuthSessionResult, OidcProvider } from './types.ts';

const INVITE_PATH_PATTERN = /^\/invite\/([^/]+)\/?$/;

const AUTH_ERROR_MESSAGES: Readonly<Record<AuthErrorCode, string>> = {
  uninvited:
    'This account has not been invited to WardBoard. Ask a bishopric admin for an invitation or invite link.',
  revoked: 'Your access to WardBoard has been removed. Ask a bishopric admin if you need access again.',
  invalid_invite:
    'This invite link is invalid, expired, or has already been used. Ask a bishopric admin for a new link.',
  already_bound:
    'This WardBoard account is already linked to another sign-in. Ask a bishopric admin for help.',
  auth_failed: 'Sign-in could not be completed. Please try again.',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOidcProvider(value: unknown): value is OidcProvider {
  return value === 'google' || value === 'apple';
}

export function parseInviteToken(pathname: string): string | null {
  const match = INVITE_PATH_PATTERN.exec(pathname);
  const raw = match?.[1];
  if (raw === undefined || raw.length === 0) return null;
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function parseAuthError(search: string): string | null {
  if (search.length === 0) return null;
  const params = new URLSearchParams(search);
  const raw = params.get('auth_error');
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildLoginHref(provider: OidcProvider, inviteToken?: string | null): string {
  if (inviteToken !== undefined && inviteToken !== null && inviteToken.length > 0) {
    return `/api/auth/login/${provider}?invite=${encodeURIComponent(inviteToken)}`;
  }
  return `/api/auth/login/${provider}`;
}

export function authErrorMessage(code: string): string {
  if (Object.hasOwn(AUTH_ERROR_MESSAGES, code)) {
    return AUTH_ERROR_MESSAGES[code as AuthErrorCode];
  }
  return AUTH_ERROR_MESSAGES.auth_failed;
}

export const defaultAuthClient: AuthClient = {
  async fetchConfig(): Promise<AuthConfig> {
    try {
      const response = await fetch('/api/auth/config', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) {
        return { mode: 'tailscale', providers: [] };
      }
      const body: unknown = await response.json();
      if (!isRecord(body) || (body.mode !== 'tailscale' && body.mode !== 'oidc')) {
        return { mode: 'tailscale', providers: [] };
      }
      const rawProviders = Array.isArray(body.providers) ? body.providers : [];
      const providers: OidcProvider[] = [];
      for (const item of rawProviders) {
        if (isOidcProvider(item) && !providers.includes(item)) {
          providers.push(item);
        }
      }
      return {
        mode: body.mode,
        providers: body.mode === 'oidc' ? providers : [],
      };
    } catch {
      return { mode: 'tailscale', providers: [] };
    }
  },

  async fetchSession(): Promise<AuthSessionResult> {
    try {
      const response = await fetch('/api/auth/session', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (response.status === 403) {
        return { status: 'forbidden' };
      }
      if (!response.ok) {
        return { status: 'unauthenticated' };
      }
      const body: unknown = await response.json();
      if (!isRecord(body) || !isRecord(body.user)) {
        return { status: 'unauthenticated' };
      }
      const { id, login, displayName, role } = body.user;
      if (
        typeof id !== 'string' ||
        id.length === 0 ||
        typeof login !== 'string' ||
        login.length === 0 ||
        typeof displayName !== 'string' ||
        displayName.length === 0 ||
        (role !== 'editor' && role !== 'admin')
      ) {
        return { status: 'unauthenticated' };
      }
      return {
        status: 'authenticated',
        user: { id, login, displayName, role },
      };
    } catch {
      return { status: 'unauthenticated' };
    }
  },

  async logout(): Promise<boolean> {
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      return response.ok;
    } catch {
      return false;
    }
  },
};
