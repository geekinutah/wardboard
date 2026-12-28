import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Access, OidcProviderName } from '../access/index.ts';
import type { AuthMode, Config } from '../config.ts';
import {
  authenticate,
  formatClearSessionCookie,
  formatSessionCookie,
  readCookieValue,
  readSessionToken,
  type IdentityProvider,
  type SessionStore,
} from '../identity/index.ts';
import type { OperationChannel } from '../ws/channel.ts';
import {
  computeCodeChallenge,
  createAppleClientSecret,
  generateCodeVerifier,
  type OidcClient,
} from './oidc.ts';
import { OIDC_TX_TTL_MS, type OidcTransactionStore } from './transactions.ts';

const OIDC_TX_COOKIE_NAME = 'wardboard_oidc_tx';
const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;
const MAX_FORM_BODY_BYTES = 64 * 1024;

export type AuthRouteContext = {
  readonly config: Config;
  readonly authMode: AuthMode;
  readonly provider: IdentityProvider;
  readonly access: Access;
  readonly sessions: SessionStore;
  readonly channel: OperationChannel;
  readonly oidcClient: OidcClient;
  readonly transactions: OidcTransactionStore;
  readonly appOrigin: string;
  readonly listenOrigin: string;
  readonly clock: () => Date;
};

function writeAuthJson(
  res: ServerResponse,
  status: number,
  body: string,
  method: string,
  extraHeaders?: Readonly<Record<string, string | string[]>>,
): void {
  const payload = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...(extraHeaders ?? {}),
    'content-length': String(payload.byteLength),
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(payload);
}

function writeRedirect(
  res: ServerResponse,
  location: string,
  setCookies?: readonly string[],
): void {
  const headers: Record<string, string | string[]> = {
    location,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': '0',
  };
  if (setCookies !== undefined && setCookies.length > 0) {
    headers['set-cookie'] = [...setCookies];
  }
  res.writeHead(302, headers);
  res.end();
}

function isHttpsBaseUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).protocol === 'https:';
  } catch {
    return false;
  }
}

function formatTxCookie(
  provider: OidcProviderName,
  cookieToken: string,
  isHttps: boolean,
  maxAgeSeconds: number,
): string {
  const sameSite = provider === 'apple' && isHttps ? 'SameSite=None' : 'SameSite=Lax';
  const parts = [
    `${OIDC_TX_COOKIE_NAME}=${cookieToken}`,
    'HttpOnly',
    sameSite,
    'Path=/api/auth/callback',
    `Max-Age=${String(maxAgeSeconds)}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function formatClearTxCookie(provider: OidcProviderName, isHttps: boolean): string {
  return formatTxCookie(provider, '', isHttps, 0);
}

function configuredProviders(config: Config, authMode: AuthMode): OidcProviderName[] {
  if (authMode !== 'oidc') return [];
  const providers: OidcProviderName[] = [];
  if (config.oidc?.google !== undefined) providers.push('google');
  if (config.oidc?.apple !== undefined) providers.push('apple');
  return providers;
}

function originAllowed(
  header: string | string[] | undefined,
  appOrigin: string,
  listenOrigin: string,
): boolean {
  if (typeof header !== 'string' || header.length === 0) return false;
  return header === appOrigin || header === listenOrigin;
}

async function readFormBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; code: 'too_large' }> {
  const contentLength = req.headers['content-length'];
  if (typeof contentLength === 'string' && /^[0-9]+$/.test(contentLength)) {
    if (contentLength.length > 15 || Number(contentLength) > maxBytes) {
      return { ok: false, code: 'too_large' };
    }
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.byteLength;
      if (total > maxBytes) {
        settled = true;
        resolve({ ok: false, code: 'too_large' });
        req.resume();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: true, text: Buffer.concat(chunks).toString('utf8') });
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function extractAppleFirstLoginName(rawUserField: string | null): string | null {
  if (rawUserField === null || rawUserField.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(rawUserField);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const nameObj = (parsed as Record<string, unknown>)['name'];
    if (typeof nameObj !== 'object' || nameObj === null || Array.isArray(nameObj)) return null;
    const first = (nameObj as Record<string, unknown>)['firstName'];
    const last = (nameObj as Record<string, unknown>)['lastName'];
    const parts: string[] = [];
    if (typeof first === 'string' && first.trim().length > 0) parts.push(first.trim());
    if (typeof last === 'string' && last.trim().length > 0) parts.push(last.trim());
    return parts.length > 0 ? parts.join(' ') : null;
  } catch {
    return null;
  }
}

export function isAuthRoute(pathname: string): boolean {
  return (
    pathname === '/api/auth/config' ||
    pathname === '/api/auth/session' ||
    pathname === '/api/auth/logout' ||
    pathname.startsWith('/api/auth/login/') ||
    pathname.startsWith('/api/auth/callback/')
  );
}

export async function handleAuthRequest(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  rawUrl: string,
  ctx: AuthRouteContext,
): Promise<boolean> {
  if (!isAuthRoute(pathname)) return false;

  const isHttps = isHttpsBaseUrl(ctx.config.baseUrl);
  const baseUrl = ctx.config.baseUrl.replace(/\/+$/, '');

  // GET /api/auth/config
  if (pathname === '/api/auth/config') {
    if (method !== 'GET' && method !== 'HEAD') {
      writeAuthJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'GET, HEAD' });
      return true;
    }
    const providers = configuredProviders(ctx.config, ctx.authMode);
    writeAuthJson(res, 200, JSON.stringify({ mode: ctx.authMode, providers }), method);
    return true;
  }

  // GET /api/auth/session
  if (pathname === '/api/auth/session') {
    if (method !== 'GET' && method !== 'HEAD') {
      writeAuthJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'GET, HEAD' });
      return true;
    }
    const auth = authenticate(ctx.provider, req);
    if (!auth.ok) {
      writeAuthJson(res, 401, '{"error":"unauthenticated"}', method);
      return true;
    }
    const resolved = ctx.access.resolve(auth.identity);
    if (!resolved.ok) {
      writeAuthJson(res, 403, '{"error":"forbidden"}', method);
      return true;
    }
    writeAuthJson(
      res,
      200,
      JSON.stringify({
        mode: ctx.authMode,
        user: {
          id: resolved.user.id,
          login: resolved.user.login,
          displayName: resolved.user.displayName,
          role: resolved.user.role,
        },
      }),
      method,
    );
    return true;
  }

  // Remaining auth routes exist ONLY in oidc mode
  if (ctx.authMode !== 'oidc' || ctx.config.oidc === undefined) {
    writeAuthJson(res, 404, '{"error":"not_found"}', method);
    return true;
  }
  const oidcConfig = ctx.config.oidc;

  // POST /api/auth/logout
  if (pathname === '/api/auth/logout') {
    if (method !== 'POST') {
      writeAuthJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'POST' });
      return true;
    }
    if (!originAllowed(req.headers.origin, ctx.appOrigin, ctx.listenOrigin)) {
      writeAuthJson(res, 403, '{"error":"forbidden"}', method);
      return true;
    }
    const token = readSessionToken(req);
    let userIdToClose: string | undefined;
    if (token !== undefined) {
      const activeSession = ctx.sessions.lookupSession(token);
      if (activeSession !== null) {
        userIdToClose = activeSession.userId;
      }
      ctx.sessions.revokeSession(token);
    }
    if (userIdToClose !== undefined) {
      ctx.channel.closeUser(userIdToClose);
    }
    writeAuthJson(res, 200, '{"ok":true}', method, {
      'set-cookie': formatClearSessionCookie(isHttps),
    });
    return true;
  }

  // GET /api/auth/login/:provider
  if (pathname.startsWith('/api/auth/login/')) {
    const providerSegment = pathname.slice('/api/auth/login/'.length);
    if (providerSegment !== 'google' && providerSegment !== 'apple') {
      writeAuthJson(res, 404, '{"error":"not_found"}', method);
      return true;
    }
    const providerCfg = providerSegment === 'google' ? oidcConfig.google : oidcConfig.apple;
    if (providerCfg === undefined) {
      writeAuthJson(res, 404, '{"error":"not_found"}', method);
      return true;
    }
    if (method !== 'GET') {
      writeAuthJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'GET' });
      return true;
    }

    const parsedUrl = new URL(rawUrl, baseUrl);
    const rawInvite = parsedUrl.searchParams.get('invite');
    let inviteToken: string | null = null;
    if (rawInvite !== null && rawInvite.length > 0) {
      if (!INVITE_TOKEN_PATTERN.test(rawInvite)) {
        writeAuthJson(res, 400, '{"error":"invalid_invite"}', method);
        return true;
      }
      inviteToken = rawInvite;
    }

    let discovery;
    try {
      discovery = await ctx.oidcClient.getDiscovery(providerCfg.issuer);
    } catch {
      writeRedirect(res, '/?auth_error=auth_failed');
      return true;
    }

    const codeVerifier = generateCodeVerifier();
    const codeChallenge = computeCodeChallenge(codeVerifier);
    const { tx, cookieToken } = ctx.transactions.create({
      provider: providerSegment,
      codeVerifier,
      inviteToken,
    });

    const redirectUri = `${baseUrl}/api/auth/callback/${providerSegment}`;
    const authUrl = new URL(discovery.authorizationEndpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', providerCfg.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('state', tx.state);
    authUrl.searchParams.set('nonce', tx.nonce);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    if (providerSegment === 'google') {
      authUrl.searchParams.set('scope', 'openid email profile');
    } else {
      authUrl.searchParams.set('scope', 'name email');
      authUrl.searchParams.set('response_mode', 'form_post');
    }

    const txCookie = formatTxCookie(
      providerSegment,
      cookieToken,
      isHttps,
      Math.floor(OIDC_TX_TTL_MS / 1000),
    );
    writeRedirect(res, authUrl.toString(), [txCookie]);
    return true;
  }

  // GET /api/auth/callback/google
  if (pathname === '/api/auth/callback/google') {
    const googleCfg = oidcConfig.google;
    if (googleCfg === undefined) {
      writeAuthJson(res, 404, '{"error":"not_found"}', method);
      return true;
    }
    if (method !== 'GET') {
      writeAuthJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'GET' });
      return true;
    }

    const clearTx = formatClearTxCookie('google', isHttps);
    const parsedUrl = new URL(rawUrl, baseUrl);
    const providerError = parsedUrl.searchParams.get('error');
    const code = parsedUrl.searchParams.get('code') ?? '';
    const state = parsedUrl.searchParams.get('state') ?? '';
    const cookieToken = readCookieValue(req, OIDC_TX_COOKIE_NAME);
    const tx = ctx.transactions.consume('google', state, cookieToken);

    if (providerError !== null || code.length === 0 || tx === null) {
      writeRedirect(res, '/?auth_error=auth_failed', [clearTx]);
      return true;
    }

    let claims;
    try {
      const discovery = await ctx.oidcClient.getDiscovery(googleCfg.issuer);
      const idToken = await ctx.oidcClient.exchangeCode({
        tokenEndpoint: discovery.tokenEndpoint,
        code,
        redirectUri: `${baseUrl}/api/auth/callback/google`,
        clientId: googleCfg.clientId,
        clientSecret: googleCfg.clientSecret,
        codeVerifier: tx.codeVerifier,
      });
      claims = await ctx.oidcClient.verifyIdToken({
        idToken,
        provider: 'google',
        issuer: googleCfg.issuer,
        jwksUri: discovery.jwksUri,
        clientId: googleCfg.clientId,
        expectedNonce: tx.nonce,
      });
    } catch {
      writeRedirect(res, '/?auth_error=auth_failed', [clearTx]);
      return true;
    }

    const resolved = ctx.access.resolveOidcIdentity(
      {
        provider: 'google',
        subject: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        displayName: claims.name ?? claims.email ?? '',
      },
      tx.inviteToken,
    );

    if (!resolved.ok) {
      writeRedirect(res, `/?auth_error=${encodeURIComponent(resolved.reason)}`, [clearTx]);
      return true;
    }

    const session = ctx.sessions.createSession(resolved.user.id, oidcConfig.sessionTtlSeconds);
    writeRedirect(res, '/', [
      formatSessionCookie(session.token, oidcConfig.sessionTtlSeconds, isHttps),
      clearTx,
    ]);
    return true;
  }

  // POST /api/auth/callback/apple
  if (pathname === '/api/auth/callback/apple') {
    const appleCfg = oidcConfig.apple;
    if (appleCfg === undefined) {
      writeAuthJson(res, 404, '{"error":"not_found"}', method);
      return true;
    }
    if (method !== 'POST') {
      writeAuthJson(res, 405, '{"error":"method_not_allowed"}', method, { allow: 'POST' });
      return true;
    }

    const clearTx = formatClearTxCookie('apple', isHttps);
    const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
    const mediaType = (contentType.split(';')[0] ?? '').trim().toLowerCase();
    if (mediaType !== 'application/x-www-form-urlencoded') {
      writeAuthJson(res, 400, '{"error":"bad_request"}', method, { 'set-cookie': clearTx });
      return true;
    }

    const bodyResult = await readFormBody(req, MAX_FORM_BODY_BYTES);
    if (!bodyResult.ok) {
      writeAuthJson(res, 413, '{"error":"too_large"}', method, { 'set-cookie': clearTx });
      return true;
    }

    const params = new URLSearchParams(bodyResult.text);
    const providerError = params.get('error');
    const code = params.get('code') ?? '';
    const state = params.get('state') ?? '';
    const userField = params.get('user');
    const cookieToken = readCookieValue(req, OIDC_TX_COOKIE_NAME);
    const tx = ctx.transactions.consume('apple', state, cookieToken);

    if (providerError !== null || code.length === 0 || tx === null) {
      writeRedirect(res, '/?auth_error=auth_failed', [clearTx]);
      return true;
    }

    let claims;
    try {
      const discovery = await ctx.oidcClient.getDiscovery(appleCfg.issuer);
      const clientSecret = createAppleClientSecret(appleCfg, ctx.clock());
      const idToken = await ctx.oidcClient.exchangeCode({
        tokenEndpoint: discovery.tokenEndpoint,
        code,
        redirectUri: `${baseUrl}/api/auth/callback/apple`,
        clientId: appleCfg.clientId,
        clientSecret,
        codeVerifier: tx.codeVerifier,
      });
      claims = await ctx.oidcClient.verifyIdToken({
        idToken,
        provider: 'apple',
        issuer: appleCfg.issuer,
        jwksUri: discovery.jwksUri,
        clientId: appleCfg.clientId,
        expectedNonce: tx.nonce,
      });
    } catch {
      writeRedirect(res, '/?auth_error=auth_failed', [clearTx]);
      return true;
    }

    const firstLoginName = extractAppleFirstLoginName(userField);
    const resolved = ctx.access.resolveOidcIdentity(
      {
        provider: 'apple',
        subject: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        displayName: firstLoginName ?? claims.name ?? claims.email ?? '',
      },
      tx.inviteToken,
    );

    if (!resolved.ok) {
      writeRedirect(res, `/?auth_error=${encodeURIComponent(resolved.reason)}`, [clearTx]);
      return true;
    }

    const session = ctx.sessions.createSession(resolved.user.id, oidcConfig.sessionTtlSeconds);
    writeRedirect(res, '/', [
      formatSessionCookie(session.token, oidcConfig.sessionTtlSeconds, isHttps),
      clearTx,
    ]);
    return true;
  }

  writeAuthJson(res, 404, '{"error":"not_found"}', method);
  return true;
}
