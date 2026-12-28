import path from 'node:path';
import { normalizeLogin } from './access/login.ts';

export class ConfigError extends Error {
  constructor(problems: readonly string[]) {
    super(problems.join('\n'));
    this.name = 'ConfigError';
  }
}

export type AuthMode = 'tailscale' | 'oidc';

export type GoogleOidcConfig = {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly issuer: string;
};

export type AppleOidcConfig = {
  readonly clientId: string;
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: string;
  readonly issuer: string;
};

export type OidcConfig = {
  readonly google?: GoogleOidcConfig;
  readonly apple?: AppleOidcConfig;
  readonly sessionTtlSeconds: number;
};

export type Config = {
  dataDir: string;
  baseUrl: string;
  port: number;
  host: string;
  webDir?: string;
  trustIdentityHeadersOnNonLoopback?: boolean;
  enablePhotoCollector?: boolean;
  initialAdminLogin?: string;
  authMode?: AuthMode;
  oidc?: OidcConfig;
};

const PORT_PATTERN = /^(?:0|[1-9][0-9]*)$/;
const POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/;
const DEFAULT_GOOGLE_ISSUER = 'https://accounts.google.com';
const DEFAULT_APPLE_ISSUER = 'https://appleid.apple.com';
const DEFAULT_SESSION_TTL_SECONDS = 1209600;
const MAX_SESSION_TTL_SECONDS = 7776000;

function normalizeBaseUrl(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.hostname === '') return undefined;
  return url.href.replace(/\/+$/, '');
}

function parsePort(value: string): number | undefined {
  if (!PORT_PATTERN.test(value)) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port > 65535) return undefined;
  return port;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizePem(value: string): string | undefined {
  const normalized = value.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  return normalized.length > 0 ? normalized : undefined;
}

function parseSessionTtl(value: string): number | undefined {
  if (!POSITIVE_INT_PATTERN.test(value)) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_SESSION_TTL_SECONDS) {
    return undefined;
  }
  return parsed;
}

export function parseConfig(
  env: Record<string, string | undefined>,
): Config & { authMode: AuthMode } {
  const problems: string[] = [];

  const dataDir = env['WARDBOARD_DATA_DIR'];
  if (dataDir === undefined) {
    problems.push('WARDBOARD_DATA_DIR is required and must be an absolute path');
  } else if (!path.isAbsolute(dataDir)) {
    problems.push('WARDBOARD_DATA_DIR must be an absolute path');
  }

  const baseRaw = env['WARDBOARD_BASE_URL'];
  const baseUrl = baseRaw === undefined ? undefined : normalizeBaseUrl(baseRaw);
  if (baseRaw === undefined) {
    problems.push('WARDBOARD_BASE_URL is required and must be an absolute http: or https: URL');
  } else if (baseUrl === undefined) {
    problems.push('WARDBOARD_BASE_URL must be an absolute http: or https: URL');
  }

  const portRaw = env['WARDBOARD_PORT'];
  let port = 8080;
  if (portRaw !== undefined) {
    const parsed = parsePort(portRaw);
    if (parsed === undefined) {
      problems.push('WARDBOARD_PORT must be an integer from 0 to 65535');
    } else {
      port = parsed;
    }
  }

  const hostRaw = env['WARDBOARD_HOST'];
  let host = '127.0.0.1';
  if (hostRaw !== undefined) {
    if (hostRaw.length === 0) {
      problems.push('WARDBOARD_HOST must not be empty');
    } else {
      host = hostRaw;
    }
  }

  const webDir = env['WARDBOARD_WEB_DIR'];
  if (webDir !== undefined && !path.isAbsolute(webDir)) {
    problems.push('WARDBOARD_WEB_DIR must be an absolute path');
  }

  const trustRaw = env['WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK'];
  let trustIdentityHeadersOnNonLoopback = false;
  if (trustRaw !== undefined) {
    if (trustRaw === '1') {
      trustIdentityHeadersOnNonLoopback = true;
    } else {
      problems.push('WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK must be "1" if set');
    }
  }

  const enableCollectorRaw = env['WARDBOARD_ENABLE_PHOTO_COLLECTOR'];
  let enablePhotoCollector = false;
  if (enableCollectorRaw !== undefined) {
    if (enableCollectorRaw === '1') {
      enablePhotoCollector = true;
    } else {
      problems.push('WARDBOARD_ENABLE_PHOTO_COLLECTOR must be "1" if set');
    }
  }

  const initialRaw = env['WARDBOARD_INITIAL_ADMIN_LOGIN'];
  let initialAdminLogin: string | undefined;
  if (initialRaw !== undefined) {
    const normalized = normalizeLogin(initialRaw);
    if (normalized === undefined) {
      problems.push('WARDBOARD_INITIAL_ADMIN_LOGIN is invalid');
    } else {
      initialAdminLogin = normalized;
    }
  }

  const authModeRaw = env['WARDBOARD_AUTH_MODE'];
  let authMode: AuthMode = 'tailscale';
  if (authModeRaw !== undefined && authModeRaw !== '') {
    if (authModeRaw === 'tailscale' || authModeRaw === 'oidc') {
      authMode = authModeRaw;
    } else {
      problems.push('WARDBOARD_AUTH_MODE must be "tailscale" or "oidc"');
    }
  }

  let oidc: OidcConfig | undefined;
  if (authMode === 'oidc') {
    let google: GoogleOidcConfig | undefined;
    const googleClientId = nonEmpty(env['WARDBOARD_GOOGLE_CLIENT_ID']);
    const googleClientSecret = nonEmpty(env['WARDBOARD_GOOGLE_CLIENT_SECRET']);
    const googleIssuerRaw = nonEmpty(env['WARDBOARD_GOOGLE_ISSUER']);
    let googleIssuer = DEFAULT_GOOGLE_ISSUER;
    if (googleIssuerRaw !== undefined) {
      const normalizedIssuer = normalizeBaseUrl(googleIssuerRaw);
      if (normalizedIssuer === undefined) {
        problems.push('WARDBOARD_GOOGLE_ISSUER must be an absolute http: or https: URL');
      } else {
        googleIssuer = normalizedIssuer;
      }
    }
    if (googleClientId !== undefined || googleClientSecret !== undefined) {
      if (googleClientId === undefined || googleClientSecret === undefined) {
        problems.push(
          'WARDBOARD_GOOGLE_CLIENT_ID and WARDBOARD_GOOGLE_CLIENT_SECRET must both be set',
        );
      } else {
        google = {
          clientId: googleClientId,
          clientSecret: googleClientSecret,
          issuer: googleIssuer,
        };
      }
    }

    let apple: AppleOidcConfig | undefined;
    const appleClientId = nonEmpty(env['WARDBOARD_APPLE_CLIENT_ID']);
    const appleTeamId = nonEmpty(env['WARDBOARD_APPLE_TEAM_ID']);
    const appleKeyId = nonEmpty(env['WARDBOARD_APPLE_KEY_ID']);
    const applePrivateKeyRaw = env['WARDBOARD_APPLE_PRIVATE_KEY'];
    const applePrivateKey =
      applePrivateKeyRaw === undefined ? undefined : normalizePem(applePrivateKeyRaw);
    const appleIssuerRaw = nonEmpty(env['WARDBOARD_APPLE_ISSUER']);
    let appleIssuer = DEFAULT_APPLE_ISSUER;
    if (appleIssuerRaw !== undefined) {
      const normalizedIssuer = normalizeBaseUrl(appleIssuerRaw);
      if (normalizedIssuer === undefined) {
        problems.push('WARDBOARD_APPLE_ISSUER must be an absolute http: or https: URL');
      } else {
        appleIssuer = normalizedIssuer;
      }
    }
    const appleRequired: ReadonlyArray<readonly [string, string | undefined]> = [
      ['WARDBOARD_APPLE_CLIENT_ID', appleClientId],
      ['WARDBOARD_APPLE_TEAM_ID', appleTeamId],
      ['WARDBOARD_APPLE_KEY_ID', appleKeyId],
      ['WARDBOARD_APPLE_PRIVATE_KEY', applePrivateKey],
    ];
    const hasAnyApple = appleRequired.some(([, val]) => val !== undefined);
    if (hasAnyApple) {
      const missingApple = appleRequired
        .filter(([, val]) => val === undefined)
        .map(([name]) => name);
      if (missingApple.length > 0) {
        problems.push(`Incomplete Apple OIDC configuration; missing: ${missingApple.join(', ')}`);
      } else if (
        appleClientId !== undefined &&
        appleTeamId !== undefined &&
        appleKeyId !== undefined &&
        applePrivateKey !== undefined
      ) {
        apple = {
          clientId: appleClientId,
          teamId: appleTeamId,
          keyId: appleKeyId,
          privateKey: applePrivateKey,
          issuer: appleIssuer,
        };
      }
    }

    if (google === undefined && apple === undefined) {
      problems.push('WARDBOARD_AUTH_MODE=oidc requires at least one OIDC provider (Google or Apple)');
    }

    let sessionTtlSeconds = DEFAULT_SESSION_TTL_SECONDS;
    const ttlRaw = env['WARDBOARD_SESSION_TTL_SECONDS'];
    if (ttlRaw !== undefined) {
      const parsedTtl = parseSessionTtl(ttlRaw);
      if (parsedTtl === undefined) {
        problems.push(
          `WARDBOARD_SESSION_TTL_SECONDS must be a positive integer up to ${String(MAX_SESSION_TTL_SECONDS)}`,
        );
      } else {
        sessionTtlSeconds = parsedTtl;
      }
    }

    oidc = { sessionTtlSeconds };
    if (google !== undefined) oidc = { ...oidc, google };
    if (apple !== undefined) oidc = { ...oidc, apple };
  }

  if (problems.length > 0) throw new ConfigError(problems);
  if (dataDir === undefined || baseUrl === undefined) throw new ConfigError(problems);

  let config: Config & { authMode: AuthMode } = {
    dataDir,
    baseUrl,
    port,
    host,
    trustIdentityHeadersOnNonLoopback,
    enablePhotoCollector,
    authMode,
  };
  if (webDir !== undefined) config = { ...config, webDir };
  if (initialAdminLogin !== undefined) config = { ...config, initialAdminLogin };
  if (oidc !== undefined) config = { ...config, oidc };
  return config;
}
