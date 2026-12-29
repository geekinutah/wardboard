import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startServer, type RunningServer } from '@wardboard/server';
import { seedFixtureWard, webDistDir } from './checkout-server.ts';

type MockPersona = {
  readonly sub: string;
  readonly email: string;
  readonly name: string;
};

type IssuedAuthCode = {
  readonly nonce: string;
  readonly codeChallenge: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly persona: MockPersona;
};

type InteractiveMockIdp = {
  readonly issuer: string;
  setPersona(persona: MockPersona): void;
  close(): Promise<void>;
};

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(payload)),
  });
  res.end(payload);
}

function signRs256Jwt(header: Record<string, unknown>, payload: Record<string, unknown>, privateKey: KeyObject): string {
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), privateKey);
  return `${h}.${p}.${sig.toString('base64url')}`;
}

async function startInteractiveMockIdp(expectedClientSecret: string): Promise<InteractiveMockIdp> {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'e2e-rsa-1';
  const publicJwk = {
    ...rsa.publicKey.export({ format: 'jwk' }),
    kid,
    use: 'sig',
    alg: 'RS256',
  };
  const codes = new Map<string, IssuedAuthCode>();
  let issuer = '';
  let activePersona: MockPersona = {
    sub: 'google-admin-1',
    email: 'bishop@example.test',
    name: 'Bishop Example',
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', issuer || 'http://127.0.0.1');

      if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
        sendJson(res, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/jwks') {
        sendJson(res, 200, { keys: [publicJwk] });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/authorize') {
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        const nonce = url.searchParams.get('nonce') ?? '';
        const codeChallenge = url.searchParams.get('code_challenge') ?? '';
        const clientId = url.searchParams.get('client_id') ?? '';
        const code = randomBytes(16).toString('base64url');
        codes.set(code, {
          nonce,
          codeChallenge,
          redirectUri,
          clientId,
          persona: activePersona,
        });
        const target = new URL(redirectUri);
        target.searchParams.set('code', code);
        target.searchParams.set('state', state);
        res.writeHead(302, {
          location: target.toString(),
          'cache-control': 'no-store',
          'content-length': '0',
        });
        res.end();
        return;
      }

      if (req.method === 'POST' && url.pathname === '/token') {
        const raw = await readBody(req);
        const params = new URLSearchParams(raw);
        const code = params.get('code') ?? '';
        const issued = codes.get(code);
        if (issued === undefined) {
          sendJson(res, 400, { error: 'invalid_grant' });
          return;
        }
        codes.delete(code);

        const verifier = params.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
        if (
          params.get('grant_type') !== 'authorization_code' ||
          params.get('client_id') !== issued.clientId ||
          params.get('client_secret') !== expectedClientSecret ||
          params.get('redirect_uri') !== issued.redirectUri ||
          challenge !== issued.codeChallenge
        ) {
          sendJson(res, 400, { error: 'invalid_grant' });
          return;
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const idToken = signRs256Jwt(
          { alg: 'RS256', typ: 'JWT', kid },
          {
            iss: issuer,
            aud: issued.clientId,
            sub: issued.persona.sub,
            email: issued.persona.email,
            email_verified: true,
            name: issued.persona.name,
            nonce: issued.nonce,
            iat: nowSec,
            exp: nowSec + 300,
          },
          rsa.privateKey,
        );
        sendJson(res, 200, {
          access_token: 'mock-access-token',
          token_type: 'Bearer',
          expires_in: 300,
          id_token: idToken,
        });
        return;
      }

      sendJson(res, 404, { error: 'not_found' });
    })().catch(() => {
      sendJson(res, 500, { error: 'server_error' });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  if (addr === null || typeof addr === 'string') {
    throw new Error('Mock IdP did not bind a TCP port');
  }
  issuer = `http://127.0.0.1:${String(addr.port)}`;

  return {
    issuer,
    setPersona(persona: MockPersona): void {
      activePersona = persona;
    },
    close(): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
        server.closeAllConnections();
      });
    },
  };
}

async function reserveEphemeralPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address();
      if (addr === null || typeof addr === 'string') {
        probe.close(() => {
          reject(new Error('Could not reserve ephemeral port'));
        });
        return;
      }
      const { port } = addr;
      probe.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function startOidcWardboardServer(idpIssuer: string, clientSecret: string): Promise<{
  server: RunningServer;
  dataDir: string;
}> {
  await access(path.join(webDistDir, 'index.html'));
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wardboard-oidc-e2e-'));
  await seedFixtureWard(dataDir);

  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = await reserveEphemeralPort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    try {
      const server = await startServer({
        dataDir,
        baseUrl,
        port,
        host: '127.0.0.1',
        webDir: webDistDir,
        initialAdminLogin: 'bishop@example.test',
        authMode: 'oidc',
        oidc: {
          sessionTtlSeconds: 3600,
          google: {
            issuer: idpIssuer,
            clientId: 'e2e-google-client',
            clientSecret,
          },
        },
      });
      return { server, dataDir };
    } catch (error: unknown) {
      lastError = error;
    }
  }
  await rm(dataDir, { recursive: true, force: true });
  throw lastError instanceof Error ? lastError : new Error('Failed to start OIDC WardBoard server');
}

async function expectSignedInShell(page: Page): Promise<void> {
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
}

test('OIDC sign-in, invite-link creation & redemption, single-use replay rejection, and sign-out', async ({
  browser,
  page,
}, testInfo) => {
  const clientSecret = 'e2e-google-secret';
  const idp = await startInteractiveMockIdp(clientSecret);
  const { server, dataDir } = await startOidcWardboardServer(idp.issuer, clientSecret);
  const isPhone = testInfo.project.name.startsWith('phone');
  const contextOptions = isPhone
    ? {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 3,
      }
    : {
        viewport: page.viewportSize() ?? { width: 1440, height: 900 },
      };

  try {
    // 1. Unauthenticated / shows Sign-in screen with zero board leak and zero WS attempts.
    let unauthSockets = 0;
    const onWs = (): void => {
      unauthSockets += 1;
    };
    page.on('websocket', onWs);

    await page.goto(server.url);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in with Apple' })).toHaveCount(0);
    await expect(page.getByText('Relief Society')).toHaveCount(0);
    expect(unauthSockets).toBe(0);
    page.off('websocket', onWs);

    // 2. Admin clicks Sign in with Google -> completes real OIDC redirect -> loads WardBoard shell.
    idp.setPersona({
      sub: 'google-admin-1',
      email: 'bishop@example.test',
      name: 'Bishop Example',
    });
    await page.getByRole('link', { name: 'Sign in with Google' }).click();
    await expectSignedInShell(page);

    // 3. Admin opens Settings -> People & access -> creates invite link for "First Counselor".
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Invite links' })).toBeVisible();

    await page.getByLabel('Invite label').fill('First Counselor');
    await page.getByRole('button', { name: 'Create invite link' }).click();

    const urlInput = page.getByLabel('Created invite link URL');
    await expect(urlInput).toBeVisible();
    const inviteUrl = await urlInput.inputValue();
    expect(inviteUrl).toMatch(new RegExp(`^${server.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/invite/`));
    await expect(page.locator('.wb-settings-invite-link-row', { hasText: 'First Counselor' })).toBeVisible();

    // 4. Fresh browser context opens /invite/<token>, sees invite banner, redeems via OIDC as Editor.
    const counselorContext = await browser.newContext(contextOptions);
    try {
      const counselorPage = await counselorContext.newPage();
      let counselorUnauthSockets = 0;
      const onCounselorWs = (): void => {
        counselorUnauthSockets += 1;
      };
      counselorPage.on('websocket', onCounselorWs);

      await counselorPage.goto(inviteUrl);
      await expect(counselorPage.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();
      await expect(counselorPage.getByText(/invited to WardBoard/i)).toBeVisible();
      expect(counselorUnauthSockets).toBe(0);
      counselorPage.off('websocket', onCounselorWs);

      idp.setPersona({
        sub: 'google-counselor-1',
        email: 'private-relay-counselor@example.test',
        name: 'Counselor Example',
      });
      await counselorPage.getByRole('link', { name: 'Sign in with Google' }).click();
      await expectSignedInShell(counselorPage);

      // Confirm Counselor landed as Editor (not Admin) and can sign out from Settings.
      await counselorPage.getByRole('link', { name: 'Settings' }).click();
      await expect(counselorPage.getByText('Only an Admin can manage access.')).toBeVisible();
      await counselorPage.getByRole('button', { name: 'Sign out' }).click();
      await expect(counselorPage.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();

      // Reloading / stays signed out.
      await counselorPage.reload();
      await expect(counselorPage.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();
    } finally {
      await counselorContext.close();
    }

    // 5. Reusing the same /invite/<token> in a third context redirects to /?auth_error=invalid_invite.
    const replayContext = await browser.newContext(contextOptions);
    try {
      const replayPage = await replayContext.newPage();
      await replayPage.goto(inviteUrl);
      await expect(replayPage.getByText(/invited to WardBoard/i)).toBeVisible();

      idp.setPersona({
        sub: 'google-third-1',
        email: 'third@example.test',
        name: 'Third Example',
      });
      await replayPage.getByRole('link', { name: 'Sign in with Google' }).click();
      await expect(replayPage).toHaveURL(/auth_error=invalid_invite/);
      await expect(replayPage.getByRole('alert')).toContainText(/invalid, expired, or has already been used/i);
    } finally {
      await replayContext.close();
    }

    // 6. Admin signs out (via desktop header Sign out on desktop/TV, or Settings Sign out on phone) and reload stays signed out.
    if (!isPhone) {
      await page.getByRole('button', { name: '← Back to board' }).click();
      await expect(page.getByRole('banner')).toBeVisible();
      await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
    } else {
      await page.getByRole('button', { name: 'Sign out' }).click();
    }
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();
  } finally {
    await server.close();
    await idp.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
