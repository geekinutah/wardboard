import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
  type webcrypto,
} from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type MockIdTokenConfig = {
  alg?: 'RS256' | 'ES256' | 'none';
  kid?: string;
  iss?: string;
  aud?: string | string[];
  sub?: string;
  email?: string | null;
  email_verified?: boolean | string;
  name?: string;
  nonce?: string;
  iat?: number;
  exp?: number;
  tamperSignature?: boolean;
};

export type IssuedCode = {
  code: string;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
  clientId: string;
  tokenConfig: MockIdTokenConfig;
};

export type MockOidcServer = {
  issuer: string;
  port: number;
  registerCode(entry: IssuedCode): void;
  rotateKeys(): { rsaKid: string; ecKid: string };
  setAppleClientPublicKey(pem: string): void;
  getLastTokenRequest(): Record<string, string> | undefined;
  getLastVerifiedAppleClientSecret(): Record<string, unknown> | undefined;
  getJwksRequestCount(): number;
  getTokenRequestCount(): number;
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

function makeKeypairSet(suffix: string): {
  rsaKid: string;
  rsaPrivate: KeyObject;
  rsaPublicJwk: webcrypto.JsonWebKey & { kid: string; use: string; alg: string };
  ecKid: string;
  ecPrivate: KeyObject;
  ecPublicJwk: webcrypto.JsonWebKey & { kid: string; use: string; alg: string };
} {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const rsaKid = `rsa-${suffix}`;
  const ecKid = `ec-${suffix}`;
  return {
    rsaKid,
    rsaPrivate: rsa.privateKey,
    rsaPublicJwk: {
      ...rsa.publicKey.export({ format: 'jwk' }),
      kid: rsaKid,
      use: 'sig',
      alg: 'RS256',
    },
    ecKid,
    ecPrivate: ec.privateKey,
    ecPublicJwk: {
      ...ec.publicKey.export({ format: 'jwk' }),
      kid: ecKid,
      use: 'sig',
      alg: 'ES256',
    },
  };
}

function signJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  alg: 'RS256' | 'ES256' | 'none',
  key: KeyObject | null,
  tamperSignature: boolean,
): string {
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const signingInput = Buffer.from(`${h}.${p}`, 'ascii');
  if (alg === 'none') {
    return `${h}.${p}.`;
  }
  if (key === null) {
    throw new Error('missing signing key');
  }
  const sig =
    alg === 'RS256'
      ? sign('sha256', signingInput, key)
      : sign('sha256', signingInput, { key, dsaEncoding: 'ieee-p1363' });
  if (tamperSignature) {
    const mutated = Buffer.from(sig);
    const first = mutated[0] ?? 0;
    mutated[0] = first ^ 0xff;
    return `${h}.${p}.${mutated.toString('base64url')}`;
  }
  return `${h}.${p}.${sig.toString('base64url')}`;
}

export async function startMockOidcServer(options?: {
  expectedClientSecret?: string;
  clock?: () => Date;
}): Promise<MockOidcServer> {
  const clock = options?.clock ?? ((): Date => new Date());
  let generation = 1;
  let keys = makeKeypairSet(String(generation));
  const codes = new Map<string, IssuedCode>();
  let appleClientPublicKey: KeyObject | undefined;
  let lastTokenRequest: Record<string, string> | undefined;
  let lastVerifiedAppleClientSecret: Record<string, unknown> | undefined;
  let jwksRequestCount = 0;
  let tokenRequestCount = 0;
  let issuer = '';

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
        jwksRequestCount += 1;
        sendJson(res, 200, {
          keys: [keys.rsaPublicJwk, keys.ecPublicJwk],
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/token') {
        tokenRequestCount += 1;
        const raw = await readBody(req);
        const params = new URLSearchParams(raw);
        const record: Record<string, string> = {};
        for (const [k, v] of params.entries()) {
          record[k] = v;
        }
        lastTokenRequest = record;

        const code = params.get('code') ?? '';
        const issued = codes.get(code);
        if (issued === undefined) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'unknown code' });
          return;
        }
        codes.delete(code);

        if (params.get('grant_type') !== 'authorization_code') {
          sendJson(res, 400, { error: 'unsupported_grant_type' });
          return;
        }
        if (params.get('client_id') !== issued.clientId) {
          sendJson(res, 401, { error: 'invalid_client' });
          return;
        }
        if (params.get('redirect_uri') !== issued.redirectUri) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
          return;
        }

        // Verify PKCE S256
        const verifier = params.get('code_verifier') ?? '';
        const computedChallenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
        if (computedChallenge !== issued.codeChallenge) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
          return;
        }

        // Verify client_secret (either static secret for Google or ES256 JWT for Apple)
        const clientSecret = params.get('client_secret') ?? '';
        if (appleClientPublicKey !== undefined) {
          const parts = clientSecret.split('.');
          if (parts.length !== 3) {
            sendJson(res, 401, { error: 'invalid_client', error_description: 'apple client_secret must be JWT' });
            return;
          }
          const [hPart, pPart, sPart] = parts;
          if (hPart === undefined || pPart === undefined || sPart === undefined) {
            sendJson(res, 401, { error: 'invalid_client' });
            return;
          }
          const header = JSON.parse(Buffer.from(hPart, 'base64url').toString('utf8')) as Record<string, unknown>;
          const payload = JSON.parse(Buffer.from(pPart, 'base64url').toString('utf8')) as Record<string, unknown>;
          const sigBytes = Buffer.from(sPart, 'base64url');
          const sigOk = verify(
            'sha256',
            Buffer.from(`${hPart}.${pPart}`, 'ascii'),
            { key: appleClientPublicKey, dsaEncoding: 'ieee-p1363' },
            sigBytes,
          );
          if (!sigOk || header.alg !== 'ES256') {
            sendJson(res, 401, { error: 'invalid_client', error_description: 'bad apple ES256 signature' });
            return;
          }
          lastVerifiedAppleClientSecret = { header, payload };
        } else if (options?.expectedClientSecret !== undefined && clientSecret !== options.expectedClientSecret) {
          sendJson(res, 401, { error: 'invalid_client', error_description: 'client_secret mismatch' });
          return;
        }

        const cfg = issued.tokenConfig;
        const alg = cfg.alg ?? 'RS256';
        const nowSec = Math.floor(clock().getTime() / 1000);
        const header: Record<string, unknown> = { alg, typ: 'JWT' };
        if (alg === 'RS256') header.kid = cfg.kid ?? keys.rsaKid;
        if (alg === 'ES256') header.kid = cfg.kid ?? keys.ecKid;

        const payload: Record<string, unknown> = {
          iss: cfg.iss ?? issuer,
          aud: cfg.aud ?? issued.clientId,
          sub: cfg.sub ?? 'oidc-user-1',
          iat: cfg.iat ?? nowSec,
          exp: cfg.exp ?? nowSec + 300,
          nonce: cfg.nonce ?? issued.nonce,
        };
        if (cfg.email !== undefined && cfg.email !== null) {
          payload.email = cfg.email;
        }
        if (cfg.email_verified !== undefined) {
          payload.email_verified = cfg.email_verified;
        }
        if (cfg.name !== undefined) {
          payload.name = cfg.name;
        }

        const signingKey = alg === 'RS256' ? keys.rsaPrivate : alg === 'ES256' ? keys.ecPrivate : null;
        const idToken = signJwt(header, payload, alg, signingKey, cfg.tamperSignature === true);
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
    throw new Error('Mock OIDC server did not bind TCP port');
  }
  const port = addr.port;
  issuer = `http://127.0.0.1:${String(port)}`;

  return {
    issuer,
    port,
    registerCode(entry: IssuedCode): void {
      codes.set(entry.code, entry);
    },
    rotateKeys(): { rsaKid: string; ecKid: string } {
      generation += 1;
      keys = makeKeypairSet(String(generation));
      return { rsaKid: keys.rsaKid, ecKid: keys.ecKid };
    },
    setAppleClientPublicKey(pem: string): void {
      appleClientPublicKey = createPublicKey(pem);
    },
    getLastTokenRequest(): Record<string, string> | undefined {
      return lastTokenRequest;
    },
    getLastVerifiedAppleClientSecret(): Record<string, unknown> | undefined {
      return lastVerifiedAppleClientSecret;
    },
    getJwksRequestCount(): number {
      return jwksRequestCount;
    },
    getTokenRequestCount(): number {
      return tokenRequestCount;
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
