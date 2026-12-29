import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAccess,
  startServer,
  type Config,
  type RunningServer,
} from '../../src/index.ts';
import { databasePath, migrate, openDatabase } from '../../src/db/index.ts';
import { startMockOidcServer, type MockIdTokenConfig, type MockOidcServer } from './mock-oidc.ts';

const servers: RunningServer[] = [];
const mockIdps: MockOidcServer[] = [];
const dbs: DatabaseSync[] = [];
const tempDirs: string[] = [];

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

afterEach(async () => {
  for (const s of servers.splice(0)) {
    await s.close();
  }
  for (const m of mockIdps.splice(0)) {
    await m.close();
  }
  for (const db of dbs.splice(0)) {
    db.close();
  }
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function getSetCookies(res: Response): string[] {
  const withGetSetCookie = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') {
    return withGetSetCookie.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single === null ? [] : [single];
}

function extractCookiePair(setCookies: readonly string[], name: string): string | undefined {
  for (const line of setCookies) {
    const first = line.split(';')[0]?.trim() ?? '';
    if (first.startsWith(`${name}=`)) {
      return first;
    }
  }
  return undefined;
}

function openAccess(dataDir: string, clock: () => Date) {
  const db = openDatabase(databasePath(dataDir));
  dbs.push(db);
  migrate(db);
  let seq = 0;
  return {
    db,
    access: createAccess(db, clock, () => {
      seq += 1;
      return `test-id-${String(seq)}`;
    }),
  };
}

function openWsWithCookie(
  port: number,
  origin: string,
  cookie?: string,
): Promise<{ status: number; ws?: WebSocket }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (cookie !== undefined) headers.Cookie = cookie;
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/ws`, {
      origin,
      headers,
    });
    let settled = false;
    ws.once('open', () => {
      settled = true;
      ws.on('error', () => undefined);
      resolve({ status: 101, ws });
    });
    ws.once('unexpected-response', (_req, res) => {
      if (settled) return;
      settled = true;
      const status = res.statusCode ?? 0;
      res.resume();
      ws.terminate();
      resolve({ status });
    });
    ws.once('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function waitForClose(ws: WebSocket): Promise<number> {
  if (ws.readyState === WebSocket.CLOSED) return Promise.resolve(1000);
  return new Promise((resolve) => {
    ws.once('close', (code) => {
      resolve(code);
    });
  });
}

function nextWsMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    ws.once('message', (data) => {
      const text = Buffer.isBuffer(data)
        ? data.toString('utf8')
        : Array.isArray(data)
          ? Buffer.concat(data).toString('utf8')
          : Buffer.from(data).toString('utf8');
      resolve(JSON.parse(text) as Record<string, unknown>);
    });
  });
}

type OidcTestHarness = {
  server: RunningServer;
  dataDir: string;
  webDir: string;
  baseUrl: string;
  googleIdp: MockOidcServer;
  appleIdp: MockOidcServer;
  clock: () => Date;
  advanceSeconds: (s: number) => void;
};

async function startOidcHarness(options?: {
  initialAdminLogin?: string;
  enableGoogle?: boolean;
  enableApple?: boolean;
  sessionTtlSeconds?: number;
  baseUrlOverride?: string;
}): Promise<OidcTestHarness> {
  const enableGoogle = options?.enableGoogle ?? true;
  const enableApple = options?.enableApple ?? true;
  let nowMs = Date.parse('2026-12-28T12:00:00.000Z');
  const clock = (): Date => new Date(nowMs);
  const advanceSeconds = (s: number): void => {
    nowMs += s * 1000;
  };

  const googleIdp = await startMockOidcServer({
    expectedClientSecret: 'google-secret-xyz',
    clock,
  });
  mockIdps.push(googleIdp);

  const appleKeypair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const applePrivatePem = appleKeypair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const applePublicPem = appleKeypair.publicKey.export({ type: 'spki', format: 'pem' });
  const appleIdp = await startMockOidcServer({ clock });
  appleIdp.setAppleClientPublicKey(applePublicPem);
  mockIdps.push(appleIdp);

  const parent = await makeTempDir('wardboard-oidc-');
  const dataDir = path.join(parent, 'data');
  const webDir = path.join(parent, 'web');
  await mkdir(path.join(webDir, 'assets'), { recursive: true });
  await writeFile(path.join(webDir, 'index.html'), '<!doctype html><div id="root">WardBoard SignIn Shell</div>');
  await writeFile(path.join(webDir, 'assets', 'app.js'), 'console.log("shell");');

  const baseUrl = options?.baseUrlOverride ?? 'http://wardboard.example';
  const config: Config = {
    dataDir,
    baseUrl,
    port: 0,
    host: '127.0.0.1',
    webDir,
    authMode: 'oidc',
    ...(options?.initialAdminLogin !== undefined ? { initialAdminLogin: options.initialAdminLogin } : {}),
    oidc: {
      sessionTtlSeconds: options?.sessionTtlSeconds ?? 3600,
      ...(enableGoogle
        ? {
            google: {
              clientId: 'google-client-123',
              clientSecret: 'google-secret-xyz',
              issuer: googleIdp.issuer,
            },
          }
        : {}),
      ...(enableApple
        ? {
            apple: {
              clientId: 'org.wardboard.web',
              teamId: 'TEAM123456',
              keyId: 'KEY9876543',
              privateKey: applePrivatePem,
              issuer: appleIdp.issuer,
            },
          }
        : {}),
    },
  };

  const server = await startServer(config, { clock });
  servers.push(server);

  return { server, dataDir, webDir, baseUrl, googleIdp, appleIdp, clock, advanceSeconds };
}

async function runGoogleFlow(
  harness: OidcTestHarness,
  tokenConfig: MockIdTokenConfig,
  options?: { inviteToken?: string; omitTxCookie?: boolean },
): Promise<{
  loginRes: Response;
  callbackRes: Response;
  state: string;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
  code: string;
  txCookie: string | undefined;
  sessionCookie: string | undefined;
}> {
  const inviteQuery =
    options?.inviteToken !== undefined ? `?invite=${encodeURIComponent(options.inviteToken)}` : '';
  const loginRes = await fetch(`${harness.server.url}/api/auth/login/google${inviteQuery}`, {
    redirect: 'manual',
  });
  expect(loginRes.status).toBe(302);
  const authUrl = new URL(loginRes.headers.get('location') ?? '');
  expect(authUrl.origin).toBe(harness.googleIdp.issuer);
  expect(authUrl.pathname).toBe('/authorize');
  expect(authUrl.searchParams.get('response_type')).toBe('code');
  expect(authUrl.searchParams.get('client_id')).toBe('google-client-123');
  expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
  const state = authUrl.searchParams.get('state') ?? '';
  const nonce = authUrl.searchParams.get('nonce') ?? '';
  const codeChallenge = authUrl.searchParams.get('code_challenge') ?? '';
  const redirectUri = authUrl.searchParams.get('redirect_uri') ?? '';
  expect(state.length).toBeGreaterThan(10);
  expect(nonce.length).toBeGreaterThan(10);
  expect(codeChallenge.length).toBeGreaterThan(10);

  const txCookie = extractCookiePair(getSetCookies(loginRes), 'wardboard_oidc_tx');
  expect(txCookie).toBeDefined();

  const code = `google-code-${state.slice(0, 8)}`;
  harness.googleIdp.registerCode({
    code,
    nonce,
    codeChallenge,
    redirectUri,
    clientId: 'google-client-123',
    tokenConfig,
  });

  const headers: Record<string, string> = {};
  if (!options?.omitTxCookie && txCookie !== undefined) {
    headers.Cookie = txCookie;
  }
  const callbackRes = await fetch(
    `${harness.server.url}/api/auth/callback/google?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
    { redirect: 'manual', headers },
  );
  const sessionCookie = extractCookiePair(getSetCookies(callbackRes), 'wardboard_session');
  return {
    loginRes,
    callbackRes,
    state,
    nonce,
    codeChallenge,
    redirectUri,
    code,
    txCookie,
    sessionCookie,
  };
}

describe('OIDC protocol routes and server/WS wiring', () => {
  it('Google PKCE S256 login -> callback -> session cookie -> authenticated /api/auth/session, /api/ws, and /api/photos/*', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });

    const cfgRes = await fetch(`${harness.server.url}/api/auth/config`);
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.headers.get('cache-control')).toBe('no-store');
    expect(await cfgRes.json()).toEqual({ mode: 'oidc', providers: ['google', 'apple'] });

    // Unauthenticated /api/auth/session -> 401
    const preSession = await fetch(`${harness.server.url}/api/auth/session`);
    expect(preSession.status).toBe(401);
    expect(preSession.headers.get('cache-control')).toBe('no-store');

    const { callbackRes, sessionCookie } = await runGoogleFlow(harness, {
      sub: 'google-sub-bishop',
      email: 'bishop@example.test',
      email_verified: true,
      name: 'Bishop Example',
    });

    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe('/');
    expect(sessionCookie).toBeDefined();
    if (sessionCookie === undefined) throw new Error('missing session cookie');

    // Cookie attributes check
    const rawSetCookies = getSetCookies(callbackRes);
    const sessionLine = rawSetCookies.find((c) => c.startsWith('wardboard_session=')) ?? '';
    expect(sessionLine).toContain('HttpOnly');
    expect(sessionLine).toContain('SameSite=Lax');
    expect(sessionLine).toContain('Path=/');

    // Authenticated /api/auth/session -> 200
    const sessionRes = await fetch(`${harness.server.url}/api/auth/session`, {
      headers: { Cookie: sessionCookie },
    });
    expect(sessionRes.status).toBe(200);
    const sessionBody = (await sessionRes.json()) as { mode: string; user: Record<string, unknown> };
    expect(sessionBody.mode).toBe('oidc');
    expect(sessionBody.user).toMatchObject({
      login: 'bishop@example.test',
      displayName: 'Bishop Example',
      role: 'admin',
    });
    expect(typeof sessionBody.user.id).toBe('string');

    // Authenticated WebSocket /api/ws
    const wsAttempt = await openWsWithCookie(harness.server.port, harness.server.url, sessionCookie);
    expect(wsAttempt.status).toBe(101);
    expect(wsAttempt.ws).toBeDefined();
    if (wsAttempt.ws === undefined) throw new Error('missing ws');
    const replyPromise = nextWsMessage(wsAttempt.ws);
    wsAttempt.ws.send(JSON.stringify({ type: 'whoami', requestId: 'oidc-me' }));
    const meMsg = await replyPromise;
    expect(meMsg).toEqual({
      type: 'me',
      requestId: 'oidc-me',
      user: { login: 'bishop@example.test', displayName: 'Bishop Example', role: 'admin' },
    });
    wsAttempt.ws.close();

    // Authenticated /api/photos/* upload and fetch
    const uploadRes = await fetch(`${harness.server.url}/api/photos`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: harness.server.url,
        'Content-Type': 'image/png',
      },
      body: VALID_PNG,
    });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as { photoRef: string };
    expect(typeof uploaded.photoRef).toBe('string');
    const photoGet = await fetch(`${harness.server.url}/api/photos/${encodeURIComponent(uploaded.photoRef)}`, {
      headers: { Cookie: sessionCookie },
    });
    expect(photoGet.status).toBe(200);
    expect(photoGet.headers.get('content-type')).toBe('image/png');
  });

  it('Apple POST form_post callback with ES256 client_secret + first-login user JSON displayName + Hide My Email invite-link redemption', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });
    const { access } = openAccess(harness.dataDir, harness.clock);
    const admin = access.listUsers().find((u) => u.login === 'bishop@example.test');
    if (admin === undefined) throw new Error('missing admin');
    const createdInvite = access.createInviteLink(admin.id, 'First Counselor');
    expect(createdInvite.ok).toBe(true);
    if (!createdInvite.ok) throw new Error(createdInvite.code);

    const loginRes = await fetch(
      `${harness.server.url}/api/auth/login/apple?invite=${encodeURIComponent(createdInvite.value.token)}`,
      { redirect: 'manual' },
    );
    expect(loginRes.status).toBe(302);
    const authUrl = new URL(loginRes.headers.get('location') ?? '');
    expect(authUrl.origin).toBe(harness.appleIdp.issuer);
    expect(authUrl.searchParams.get('response_mode')).toBe('form_post');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const state = authUrl.searchParams.get('state') ?? '';
    const nonce = authUrl.searchParams.get('nonce') ?? '';
    const codeChallenge = authUrl.searchParams.get('code_challenge') ?? '';
    const redirectUri = authUrl.searchParams.get('redirect_uri') ?? '';
    const txCookie = extractCookiePair(getSetCookies(loginRes), 'wardboard_oidc_tx');
    expect(txCookie).toBeDefined();

    const code = 'apple-code-123';
    harness.appleIdp.registerCode({
      code,
      nonce,
      codeChallenge,
      redirectUri,
      clientId: 'org.wardboard.web',
      tokenConfig: {
        alg: 'ES256',
        sub: '001234.apple-hide-my-email.9999',
        email: 'xyz123@privaterelay.appleid.com',
        email_verified: 'true',
      },
    });

    const form = new URLSearchParams({
      code,
      state,
      user: JSON.stringify({
        name: { firstName: 'Counselor', lastName: 'Apple' },
        email: 'xyz123@privaterelay.appleid.com',
      }),
    });
    const callbackRes = await fetch(`${harness.server.url}/api/auth/callback/apple`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(txCookie !== undefined ? { Cookie: txCookie } : {}),
      },
      body: form.toString(),
    });

    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe('/');
    const sessionCookie = extractCookiePair(getSetCookies(callbackRes), 'wardboard_session');
    expect(sessionCookie).toBeDefined();
    if (sessionCookie === undefined) throw new Error('missing session cookie');

    // Verify Apple ES256 client-secret JWT claims received by the mock IdP
    const verifiedSecret = harness.appleIdp.getLastVerifiedAppleClientSecret();
    expect(verifiedSecret).toBeDefined();
    expect(verifiedSecret?.header).toMatchObject({ alg: 'ES256', kid: 'KEY9876543' });
    expect(verifiedSecret?.payload).toMatchObject({
      iss: 'TEAM123456',
      sub: 'org.wardboard.web',
      aud: harness.appleIdp.issuer,
    });

    // Session reflects first-login displayName and editor role
    const sessionRes = await fetch(`${harness.server.url}/api/auth/session`, {
      headers: { Cookie: sessionCookie },
    });
    expect(sessionRes.status).toBe(200);
    const body = (await sessionRes.json()) as { mode: string; user: Record<string, unknown> };
    expect(body.user).toMatchObject({
      displayName: 'Counselor Apple',
      role: 'editor',
    });

    // WS works with that Hide My Email user session
    const wsAttempt = await openWsWithCookie(harness.server.port, harness.server.url, sessionCookie);
    expect(wsAttempt.status).toBe(101);
    wsAttempt.ws?.close();
  });

  it('uninvited Google and Apple users get 302 /?auth_error=uninvited, zero session cookie, and /api/ws + /api/photos/* return 401', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });

    const googleRes = await runGoogleFlow(harness, {
      sub: 'google-stranger',
      email: 'stranger@example.test',
      email_verified: true,
      name: 'Stranger Google',
    });
    expect(googleRes.callbackRes.status).toBe(302);
    expect(googleRes.callbackRes.headers.get('location')).toBe('/?auth_error=uninvited');
    expect(googleRes.sessionCookie).toBeUndefined();

    // Also uninvited Apple
    const loginRes = await fetch(`${harness.server.url}/api/auth/login/apple`, { redirect: 'manual' });
    const authUrl = new URL(loginRes.headers.get('location') ?? '');
    const state = authUrl.searchParams.get('state') ?? '';
    const txCookie = extractCookiePair(getSetCookies(loginRes), 'wardboard_oidc_tx');
    harness.appleIdp.registerCode({
      code: 'apple-stranger-code',
      nonce: authUrl.searchParams.get('nonce') ?? '',
      codeChallenge: authUrl.searchParams.get('code_challenge') ?? '',
      redirectUri: authUrl.searchParams.get('redirect_uri') ?? '',
      clientId: 'org.wardboard.web',
      tokenConfig: {
        alg: 'ES256',
        sub: 'apple-stranger-sub',
        email: 'stranger-apple@example.test',
        email_verified: true,
      },
    });
    const appleCallback = await fetch(`${harness.server.url}/api/auth/callback/apple`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(txCookie !== undefined ? { Cookie: txCookie } : {}),
      },
      body: new URLSearchParams({ code: 'apple-stranger-code', state }).toString(),
    });
    expect(appleCallback.status).toBe(302);
    expect(appleCallback.headers.get('location')).toBe('/?auth_error=uninvited');
    expect(extractCookiePair(getSetCookies(appleCallback), 'wardboard_session')).toBeUndefined();

    // Still 401 on /api/ws and /api/photos/*
    const wsRes = await openWsWithCookie(harness.server.port, harness.server.url);
    expect(wsRes.status).toBe(401);
    const photoRes = await fetch(`${harness.server.url}/api/photos/nonexistent`);
    expect(photoRes.status).toBe(401);
  });

  it('rejects forged/tampered signature, alg=none, wrong nonce, wrong aud, wrong iss, expired exp, replayed state, missing tx cookie, and unverified email matching Admin', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });
    const nowSec = Math.floor(harness.clock().getTime() / 1000);

    const badJwtCases: Array<{ name: string; config: MockIdTokenConfig; expectedLocation: string }> = [
      {
        name: 'tampered signature',
        config: { sub: 's1', email: 'bishop@example.test', email_verified: true, tamperSignature: true },
        expectedLocation: '/?auth_error=auth_failed',
      },
      {
        name: 'alg: none',
        config: { alg: 'none', sub: 's2', email: 'bishop@example.test', email_verified: true },
        expectedLocation: '/?auth_error=auth_failed',
      },
      {
        name: 'wrong nonce',
        config: { sub: 's3', email: 'bishop@example.test', email_verified: true, nonce: 'wrong-nonce' },
        expectedLocation: '/?auth_error=auth_failed',
      },
      {
        name: 'wrong aud',
        config: { sub: 's4', email: 'bishop@example.test', email_verified: true, aud: 'other-client-id' },
        expectedLocation: '/?auth_error=auth_failed',
      },
      {
        name: 'wrong iss',
        config: { sub: 's5', email: 'bishop@example.test', email_verified: true, iss: 'https://evil.example' },
        expectedLocation: '/?auth_error=auth_failed',
      },
      {
        name: 'expired exp',
        config: {
          sub: 's6',
          email: 'bishop@example.test',
          email_verified: true,
          iat: nowSec - 600,
          exp: nowSec - 120,
        },
        expectedLocation: '/?auth_error=auth_failed',
      },
      {
        name: 'unverified email matching Admin',
        config: { sub: 's7', email: 'bishop@example.test', email_verified: false },
        expectedLocation: '/?auth_error=uninvited',
      },
    ];

    for (const c of badJwtCases) {
      const res = await runGoogleFlow(harness, c.config);
      expect(res.callbackRes.status, c.name).toBe(302);
      expect(res.callbackRes.headers.get('location'), c.name).toBe(c.expectedLocation);
      expect(res.sessionCookie, c.name).toBeUndefined();
    }

    // Missing wardboard_oidc_tx cookie
    const missingCookie = await runGoogleFlow(
      harness,
      { sub: 's8', email: 'bishop@example.test', email_verified: true },
      { omitTxCookie: true },
    );
    expect(missingCookie.callbackRes.status).toBe(302);
    expect(missingCookie.callbackRes.headers.get('location')).toBe('/?auth_error=auth_failed');
    expect(missingCookie.sessionCookie).toBeUndefined();

    // Single-use transaction: replaying the exact same state fails before reaching /token,
    // even when a fresh valid authorization code is registered for the same nonce/PKCE challenge.
    const first = await runGoogleFlow(harness, {
      sub: 'google-sub-bishop-replay',
      email: 'bishop@example.test',
      email_verified: true,
      name: 'Bishop',
    });
    expect(first.callbackRes.status).toBe(302);
    expect(first.callbackRes.headers.get('location')).toBe('/');
    expect(first.sessionCookie).toBeDefined();

    const tokenCountAfterFirst = harness.googleIdp.getTokenRequestCount();

    const replaySameCode = await fetch(
      `${harness.server.url}/api/auth/callback/google?code=${encodeURIComponent(first.code)}&state=${encodeURIComponent(first.state)}`,
      {
        redirect: 'manual',
        headers: first.txCookie !== undefined ? { Cookie: first.txCookie } : {},
      },
    );
    expect(replaySameCode.status).toBe(302);
    expect(replaySameCode.headers.get('location')).toBe('/?auth_error=auth_failed');
    expect(extractCookiePair(getSetCookies(replaySameCode), 'wardboard_session')).toBeUndefined();
    expect(harness.googleIdp.getTokenRequestCount()).toBe(tokenCountAfterFirst);

    // Even with a brand-new valid authorization code matching the same nonce/PKCE challenge,
    // the burned single-use state must be rejected locally without calling /token.
    const freshReplayCode = `google-code-replay-fresh-${first.state.slice(0, 8)}`;
    harness.googleIdp.registerCode({
      code: freshReplayCode,
      nonce: first.nonce,
      codeChallenge: first.codeChallenge,
      redirectUri: first.redirectUri,
      clientId: 'google-client-123',
      tokenConfig: {
        sub: 'google-sub-bishop-replay',
        email: 'bishop@example.test',
        email_verified: true,
        name: 'Bishop',
      },
    });
    const replayFreshCode = await fetch(
      `${harness.server.url}/api/auth/callback/google?code=${encodeURIComponent(freshReplayCode)}&state=${encodeURIComponent(first.state)}`,
      {
        redirect: 'manual',
        headers: first.txCookie !== undefined ? { Cookie: first.txCookie } : {},
      },
    );
    expect(replayFreshCode.status).toBe(302);
    expect(replayFreshCode.headers.get('location')).toBe('/?auth_error=auth_failed');
    expect(extractCookiePair(getSetCookies(replayFreshCode), 'wardboard_session')).toBeUndefined();
    expect(harness.googleIdp.getTokenRequestCount()).toBe(tokenCountAfterFirst);

    // A failed callback attempt (wrong wardboard_oidc_tx cookie) must also immediately burn
    // the single-use state so a subsequent attempt with the real cookie cannot succeed.
    const probeLogin = await fetch(`${harness.server.url}/api/auth/login/google`, {
      redirect: 'manual',
    });
    expect(probeLogin.status).toBe(302);
    const probeAuthUrl = new URL(probeLogin.headers.get('location') ?? '');
    const probeState = probeAuthUrl.searchParams.get('state') ?? '';
    const probeTxCookie = extractCookiePair(getSetCookies(probeLogin), 'wardboard_oidc_tx');
    expect(probeTxCookie).toBeDefined();

    const probeCode = `google-code-probe-${probeState.slice(0, 8)}`;
    harness.googleIdp.registerCode({
      code: probeCode,
      nonce: probeAuthUrl.searchParams.get('nonce') ?? '',
      codeChallenge: probeAuthUrl.searchParams.get('code_challenge') ?? '',
      redirectUri: probeAuthUrl.searchParams.get('redirect_uri') ?? '',
      clientId: 'google-client-123',
      tokenConfig: {
        sub: 'google-sub-bishop-probe',
        email: 'bishop@example.test',
        email_verified: true,
        name: 'Bishop',
      },
    });

    const tokenCountBeforeProbe = harness.googleIdp.getTokenRequestCount();
    const wrongCookieAttempt = await fetch(
      `${harness.server.url}/api/auth/callback/google?code=${encodeURIComponent(probeCode)}&state=${encodeURIComponent(probeState)}`,
      {
        redirect: 'manual',
        headers: { Cookie: 'wardboard_oidc_tx=wrong_cookie_value_12345' },
      },
    );
    expect(wrongCookieAttempt.status).toBe(302);
    expect(wrongCookieAttempt.headers.get('location')).toBe('/?auth_error=auth_failed');
    expect(extractCookiePair(getSetCookies(wrongCookieAttempt), 'wardboard_session')).toBeUndefined();
    expect(harness.googleIdp.getTokenRequestCount()).toBe(tokenCountBeforeProbe);

    // Follow-up attempt with the real cookie must still fail because state was burned on first attempt.
    const followupWithRealCookie = await fetch(
      `${harness.server.url}/api/auth/callback/google?code=${encodeURIComponent(probeCode)}&state=${encodeURIComponent(probeState)}`,
      {
        redirect: 'manual',
        headers: probeTxCookie !== undefined ? { Cookie: probeTxCookie } : {},
      },
    );
    expect(followupWithRealCookie.status).toBe(302);
    expect(followupWithRealCookie.headers.get('location')).toBe('/?auth_error=auth_failed');
    expect(extractCookiePair(getSetCookies(followupWithRealCookie), 'wardboard_session')).toBeUndefined();
    expect(harness.googleIdp.getTokenRequestCount()).toBe(tokenCountBeforeProbe);
  });

  it('refreshes JWKS once on unknown kid after IdP key rotation', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });
    const first = await runGoogleFlow(harness, {
      sub: 'sub-rot-1',
      email: 'bishop@example.test',
      email_verified: true,
    });
    expect(first.callbackRes.headers.get('location')).toBe('/');
    const countBefore = harness.googleIdp.getJwksRequestCount();

    harness.googleIdp.rotateKeys();

    const second = await runGoogleFlow(harness, {
      sub: 'sub-rot-1',
      email: 'bishop@example.test',
      email_verified: true,
    });
    expect(second.callbackRes.headers.get('location')).toBe('/');
    expect(second.sessionCookie).toBeDefined();
    expect(harness.googleIdp.getJwksRequestCount()).toBe(countBefore + 1);
  });

  it('POST /api/auth/logout enforces Origin CSRF check, revokes session in SQLite, clears cookie, disconnects active WS, and subsequent requests return 401', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });
    const { sessionCookie } = await runGoogleFlow(harness, {
      sub: 'google-logout-user',
      email: 'bishop@example.test',
      email_verified: true,
      name: 'Bishop Logout',
    });
    if (sessionCookie === undefined) throw new Error('missing session cookie');

    // Open active WS with session cookie
    const wsAttempt = await openWsWithCookie(harness.server.port, harness.server.url, sessionCookie);
    expect(wsAttempt.status).toBe(101);
    const ws = wsAttempt.ws;
    if (ws === undefined) throw new Error('missing ws');

    // Cross-origin logout rejected with 403; session & WS stay alive
    const badOrigin = await fetch(`${harness.server.url}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, Origin: 'https://evil.example' },
    });
    expect(badOrigin.status).toBe(403);
    expect(ws.readyState).toBe(WebSocket.OPEN);

    const stillActive = await fetch(`${harness.server.url}/api/auth/session`, {
      headers: { Cookie: sessionCookie },
    });
    expect(stillActive.status).toBe(200);

    // Valid origin logout revokes session, clears cookie, closes WS
    const closedPromise = waitForClose(ws);
    const logoutRes = await fetch(`${harness.server.url}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, Origin: harness.server.url },
    });
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true });
    const clearLine = getSetCookies(logoutRes).find((c) => c.startsWith('wardboard_session=')) ?? '';
    expect(clearLine).toContain('Max-Age=0');

    await closedPromise;
    expect(ws.readyState).toBe(WebSocket.CLOSED);

    // Subsequent HTTP and WS requests with old cookie return 401
    const afterSession = await fetch(`${harness.server.url}/api/auth/session`, {
      headers: { Cookie: sessionCookie },
    });
    expect(afterSession.status).toBe(401);

    const afterWs = await openWsWithCookie(harness.server.port, harness.server.url, sessionCookie);
    expect(afterWs.status).toBe(401);
  });

  it('revoking a user with an active OIDC session and open WebSocket immediately closes the WS and makes their session cookie return 401', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });
    const { access } = openAccess(harness.dataDir, harness.clock);
    const admin = access.listUsers().find((u) => u.login === 'bishop@example.test');
    if (admin === undefined) throw new Error('missing admin');
    expect(access.invite(admin.id, 'counselor@example.test').ok).toBe(true);

    // Sign in both Admin and Editor via OIDC
    const adminFlow = await runGoogleFlow(harness, {
      sub: 'sub-admin-revoke',
      email: 'bishop@example.test',
      email_verified: true,
    });
    const editorFlow = await runGoogleFlow(harness, {
      sub: 'sub-editor-revoke',
      email: 'counselor@example.test',
      email_verified: true,
    });
    if (adminFlow.sessionCookie === undefined || editorFlow.sessionCookie === undefined) {
      throw new Error('missing session cookies');
    }

    const adminWsAttempt = await openWsWithCookie(
      harness.server.port,
      harness.server.url,
      adminFlow.sessionCookie,
    );
    const editorWsAttempt = await openWsWithCookie(
      harness.server.port,
      harness.server.url,
      editorFlow.sessionCookie,
    );
    expect(adminWsAttempt.status).toBe(101);
    expect(editorWsAttempt.status).toBe(101);
    const adminWs = adminWsAttempt.ws;
    const editorWs = editorWsAttempt.ws;
    if (adminWs === undefined || editorWs === undefined) {
      throw new Error('missing ws');
    }

    const editorUser = access.listUsers().find((u) => u.login === 'counselor@example.test');
    if (editorUser === undefined) throw new Error('missing editor user');

    const editorClosed = waitForClose(editorWs);
    const adminReply = nextWsMessage(adminWs);
    adminWs.send(JSON.stringify({ type: 'revokeUser', requestId: 'rev-1', userId: editorUser.id }));

    expect(await adminReply).toEqual({ type: 'accessUpdated', requestId: 'rev-1' });
    expect(await editorClosed).toBe(4403);
    expect(editorWs.readyState).toBe(WebSocket.CLOSED);

    // Subsequent HTTP requests with editor's session cookie return 401
    const afterSession = await fetch(`${harness.server.url}/api/auth/session`, {
      headers: { Cookie: editorFlow.sessionCookie },
    });
    expect(afterSession.status).toBe(401);

    const afterPhotos = await fetch(`${harness.server.url}/api/photos/anything`, {
      headers: { Cookie: editorFlow.sessionCookie },
    });
    expect(afterPhotos.status).toBe(401);

    adminWs.close();
  });

  it('oidc mode serves static web shell without auth while strictly refusing all protected /api/* routes with 401', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });

    const rootRes = await fetch(`${harness.server.url}/`);
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain('WardBoard SignIn Shell');

    const inviteRes = await fetch(`${harness.server.url}/invite/some-token-value`);
    expect(inviteRes.status).toBe(200);
    expect(await inviteRes.text()).toContain('WardBoard SignIn Shell');

    const assetRes = await fetch(`${harness.server.url}/assets/app.js`);
    expect(assetRes.status).toBe(200);
    expect(await assetRes.text()).toContain('shell');

    // Protected API routes MUST return 401 without a valid session
    expect((await openWsWithCookie(harness.server.port, harness.server.url)).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/photos/abc`)).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/import/preview`, { method: 'POST' })).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/import/replace`, { method: 'POST' })).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/admin/backup`)).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/admin/restore`, { method: 'POST' })).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/admin/photo-collection`)).status).toBe(401);
    expect((await fetch(`${harness.server.url}/api/unknown`)).status).toBe(401);
  });

  it('tailscale mode continues returning 401/403 on / and 404 on /api/auth/login/* and /api/auth/logout', async () => {
    const parent = await makeTempDir('wardboard-ts-auth-');
    const dataDir = path.join(parent, 'data');
    const webDir = path.join(parent, 'web');
    await mkdir(webDir, { recursive: true });
    await writeFile(path.join(webDir, 'index.html'), '<p>Tailscale Shell</p>');

    const server = await startServer({
      dataDir,
      baseUrl: 'http://wardboard.example',
      port: 0,
      host: '127.0.0.1',
      webDir,
      initialAdminLogin: 'bishop@example.test',
    });
    servers.push(server);

    // /api/auth/config reports tailscale with empty providers
    const cfg = await fetch(`${server.url}/api/auth/config`);
    expect(cfg.status).toBe(200);
    expect(await cfg.json()).toEqual({ mode: 'tailscale', providers: [] });

    // Unauthenticated / -> 401
    expect((await fetch(`${server.url}/`)).status).toBe(401);

    // Stranger / -> 403
    expect(
      (await fetch(`${server.url}/`, { headers: { 'Tailscale-User-Login': 'stranger@example.test' } })).status,
    ).toBe(403);

    // Login & logout return 404 in tailscale mode
    expect((await fetch(`${server.url}/api/auth/login/google`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/auth/login/apple`)).status).toBe(404);
    expect(
      (await fetch(`${server.url}/api/auth/logout`, { method: 'POST', headers: { Origin: server.url } })).status,
    ).toBe(404);

    // /api/auth/session works in tailscale mode (401 unauth, 403 stranger, 200 authorized)
    expect((await fetch(`${server.url}/api/auth/session`)).status).toBe(401);
    expect(
      (await fetch(`${server.url}/api/auth/session`, { headers: { 'Tailscale-User-Login': 'stranger@example.test' } })).status,
    ).toBe(403);
    const okSession = await fetch(`${server.url}/api/auth/session`, {
      headers: { 'Tailscale-User-Login': 'bishop@example.test', 'Tailscale-User-Name': 'Bishop TS' },
    });
    expect(okSession.status).toBe(200);
    expect(await okSession.json()).toMatchObject({
      mode: 'tailscale',
      user: { login: 'bishop@example.test', displayName: 'Bishop TS', role: 'admin' },
    });
  });

  it('sets Secure and SameSite=None on HTTPS baseUrl, enforces Apple body cap, and returns 404 for unconfigured providers', async () => {
    const httpsHarness = await startOidcHarness({
      initialAdminLogin: 'bishop@example.test',
      baseUrlOverride: 'https://wardboard.example',
    });

    const appleLogin = await fetch(`${httpsHarness.server.url}/api/auth/login/apple`, { redirect: 'manual' });
    expect(appleLogin.status).toBe(302);
    const appleTxLine = getSetCookies(appleLogin).find((c) => c.startsWith('wardboard_oidc_tx=')) ?? '';
    expect(appleTxLine).toContain('SameSite=None');
    expect(appleTxLine).toContain('Secure');
    expect(appleTxLine).toContain('HttpOnly');

    const googleFlow = await runGoogleFlow(httpsHarness, {
      sub: 'https-sub',
      email: 'bishop@example.test',
      email_verified: true,
    });
    const googleTxLine = getSetCookies(googleFlow.loginRes).find((c) => c.startsWith('wardboard_oidc_tx=')) ?? '';
    expect(googleTxLine).toContain('SameSite=Lax');
    expect(googleTxLine).toContain('Secure');
    const sessionLine = getSetCookies(googleFlow.callbackRes).find((c) => c.startsWith('wardboard_session=')) ?? '';
    expect(sessionLine).toContain('SameSite=Lax');
    expect(sessionLine).toContain('Secure');
    expect(sessionLine).toContain('HttpOnly');

    // Oversized Apple form_post body (> 64 KiB) rejected with 413
    const hugeBody = `code=abc&state=def&user=${'x'.repeat(70 * 1024)}`;
    const tooLarge = await fetch(`${httpsHarness.server.url}/api/auth/callback/apple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: hugeBody,
    });
    expect(tooLarge.status).toBe(413);

    // Malformed invite query param returns 400
    const badInvite = await fetch(`${httpsHarness.server.url}/api/auth/login/google?invite=bad!token`, {
      redirect: 'manual',
    });
    expect(badInvite.status).toBe(400);

    // Google-only harness reports only ['google'] and returns 404 for Apple routes
    const googleOnly = await startOidcHarness({
      initialAdminLogin: 'bishop@example.test',
      enableGoogle: true,
      enableApple: false,
    });
    const cfg = await fetch(`${googleOnly.server.url}/api/auth/config`);
    expect(await cfg.json()).toEqual({ mode: 'oidc', providers: ['google'] });
    expect((await fetch(`${googleOnly.server.url}/api/auth/login/apple`)).status).toBe(404);
    expect(
      (await fetch(`${googleOnly.server.url}/api/auth/callback/apple`, { method: 'POST' })).status,
    ).toBe(404);
  });

  it('expires pending login transactions after 10 minutes', async () => {
    const harness = await startOidcHarness({ initialAdminLogin: 'bishop@example.test' });
    const loginRes = await fetch(`${harness.server.url}/api/auth/login/google`, { redirect: 'manual' });
    const authUrl = new URL(loginRes.headers.get('location') ?? '');
    const state = authUrl.searchParams.get('state') ?? '';
    const txCookie = extractCookiePair(getSetCookies(loginRes), 'wardboard_oidc_tx');

    harness.googleIdp.registerCode({
      code: 'late-code',
      nonce: authUrl.searchParams.get('nonce') ?? '',
      codeChallenge: authUrl.searchParams.get('code_challenge') ?? '',
      redirectUri: authUrl.searchParams.get('redirect_uri') ?? '',
      clientId: 'google-client-123',
      tokenConfig: { sub: 'late-sub', email: 'bishop@example.test', email_verified: true },
    });

    // Advance past 10-minute TTL
    harness.advanceSeconds(601);

    const lateCallback = await fetch(
      `${harness.server.url}/api/auth/callback/google?code=late-code&state=${encodeURIComponent(state)}`,
      { redirect: 'manual', headers: txCookie !== undefined ? { Cookie: txCookie } : {} },
    );
    expect(lateCallback.status).toBe(302);
    expect(lateCallback.headers.get('location')).toBe('/?auth_error=auth_failed');
    expect(extractCookiePair(getSetCookies(lateCallback), 'wardboard_session')).toBeUndefined();
  });
});
