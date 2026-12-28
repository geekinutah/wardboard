import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
  type webcrypto,
} from 'node:crypto';
import type { OidcProviderName } from '../access/index.ts';
import type { AppleOidcConfig } from '../config.ts';

const DISCOVERY_CACHE_TTL_MS = 60 * 60 * 1000;
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;
const GOOGLE_CANONICAL_ISSUER = 'https://accounts.google.com';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const FETCH_TIMEOUT_MS = 10_000;

export type OidcDiscoveryDocument = {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
};

type JwkEntry = webcrypto.JsonWebKey & {
  readonly kid?: string;
  readonly use?: string;
  readonly alg?: string;
};

export type VerifiedIdTokenClaims = {
  readonly sub: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
};

export interface OidcClient {
  getDiscovery(issuer: string): Promise<OidcDiscoveryDocument>;
  exchangeCode(input: {
    tokenEndpoint: string;
    code: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
    codeVerifier: string;
  }): Promise<string>;
  verifyIdToken(input: {
    idToken: string;
    provider: OidcProviderName;
    issuer: string;
    jwksUri: string;
    clientId: string;
    expectedNonce: string;
  }): Promise<VerifiedIdTokenClaims>;
}

export function generateCodeVerifier(): string {
  return randomBytes(32).toString('base64url');
}

export function computeCodeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export function createAppleClientSecret(config: AppleOidcConfig, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + 300;
  const header = { alg: 'ES256', kid: config.keyId, typ: 'JWT' };
  const payload = {
    iss: config.teamId,
    iat,
    exp,
    aud: config.issuer,
    sub: config.clientId,
  };
  const encodedHeader = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii');
  const privateKey = createPrivateKey(config.privateKey);
  const signature = sign('sha256', signingInput, {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${encodedHeader}.${encodedPayload}.${signature.toString('base64url')}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeJwtJson(segment: string): Record<string, unknown> | null {
  if (!BASE64URL_PATTERN.test(segment)) return null;
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

function issuerMatches(
  provider: OidcProviderName,
  configuredIssuer: string,
  tokenIssuer: string,
): boolean {
  const normalizedConfigured = configuredIssuer.replace(/\/+$/, '');
  if (provider === 'google' && normalizedConfigured === GOOGLE_CANONICAL_ISSUER) {
    return tokenIssuer === GOOGLE_CANONICAL_ISSUER || tokenIssuer === 'accounts.google.com';
  }
  return tokenIssuer === normalizedConfigured;
}

function audienceMatches(payload: Record<string, unknown>, clientId: string): boolean {
  const aud = payload['aud'];
  if (typeof aud === 'string') {
    return aud === clientId;
  }
  if (Array.isArray(aud) && aud.every((entry) => typeof entry === 'string')) {
    if (!aud.includes(clientId)) return false;
    if (aud.length > 1 && payload['azp'] !== undefined) {
      return payload['azp'] === clientId;
    }
    return true;
  }
  return false;
}

function jwkMatchesAlg(jwk: JwkEntry, alg: 'RS256' | 'ES256'): boolean {
  if (jwk.use !== undefined && jwk.use !== 'sig') return false;
  if (jwk.alg !== undefined && jwk.alg !== alg) return false;
  if (alg === 'RS256') return jwk.kty === 'RSA';
  return jwk.kty === 'EC' && jwk.crv === 'P-256';
}

function findMatchingKey(
  keys: readonly JwkEntry[],
  alg: 'RS256' | 'ES256',
  kid: string | undefined,
): JwkEntry | undefined {
  if (kid !== undefined) {
    return keys.find((k) => k.kid === kid && jwkMatchesAlg(k, alg));
  }
  const compatible = keys.filter((k) => jwkMatchesAlg(k, alg));
  return compatible.length === 1 ? compatible[0] : undefined;
}

function verifyJwtSignature(
  alg: 'RS256' | 'ES256',
  signingInput: Buffer,
  signature: Buffer,
  jwk: JwkEntry,
): boolean {
  let publicKey: KeyObject;
  try {
    publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    return false;
  }
  try {
    if (alg === 'RS256') {
      return verify('sha256', signingInput, publicKey, signature);
    }
    return verify('sha256', signingInput, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
  } catch {
    return false;
  }
}

export function createOidcClient(clock: () => Date): OidcClient {
  const discoveryCache = new Map<string, { doc: OidcDiscoveryDocument; expiresAtMs: number }>();
  const jwksCache = new Map<string, { keys: readonly JwkEntry[]; expiresAtMs: number }>();

  async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (!res.ok) {
        throw new Error(`OIDC HTTP ${String(res.status)}`);
      }
      return (await res.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getDiscovery(issuer: string): Promise<OidcDiscoveryDocument> {
    const normalized = issuer.replace(/\/+$/, '');
    const nowMs = clock().getTime();
    const cached = discoveryCache.get(normalized);
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      return cached.doc;
    }

    const raw = await fetchJson(`${normalized}/.well-known/openid-configuration`);
    if (!isRecord(raw)) {
      throw new Error('Invalid OIDC discovery document');
    }
    const authorizationEndpoint = raw['authorization_endpoint'];
    const tokenEndpoint = raw['token_endpoint'];
    const jwksUri = raw['jwks_uri'];
    const docIssuer = typeof raw['issuer'] === 'string' ? raw['issuer'] : normalized;
    if (!isHttpUrl(authorizationEndpoint) || !isHttpUrl(tokenEndpoint) || !isHttpUrl(jwksUri)) {
      throw new Error('OIDC discovery document missing required endpoints');
    }

    const doc: OidcDiscoveryDocument = {
      issuer: docIssuer,
      authorizationEndpoint,
      tokenEndpoint,
      jwksUri,
    };
    discoveryCache.set(normalized, { doc, expiresAtMs: nowMs + DISCOVERY_CACHE_TTL_MS });
    return doc;
  }

  async function getJwks(jwksUri: string, forceRefresh: boolean): Promise<readonly JwkEntry[]> {
    const nowMs = clock().getTime();
    if (!forceRefresh) {
      const cached = jwksCache.get(jwksUri);
      if (cached !== undefined && cached.expiresAtMs > nowMs) {
        return cached.keys;
      }
    }

    const raw = await fetchJson(jwksUri);
    if (!isRecord(raw) || !Array.isArray(raw['keys'])) {
      throw new Error('Invalid JWKS response');
    }
    const keys = raw['keys'].filter((entry): entry is JwkEntry => isRecord(entry));
    jwksCache.set(jwksUri, { keys, expiresAtMs: nowMs + JWKS_CACHE_TTL_MS });
    return keys;
  }

  async function exchangeCode(input: {
    tokenEndpoint: string;
    code: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
    codeVerifier: string;
  }): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code_verifier: input.codeVerifier,
    });

    const raw = await fetchJson(input.tokenEndpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: body.toString(),
    });
    if (!isRecord(raw) || typeof raw['id_token'] !== 'string' || raw['id_token'].length === 0) {
      throw new Error('OIDC token response missing id_token');
    }
    return raw['id_token'];
  }

  async function verifyIdToken(input: {
    idToken: string;
    provider: OidcProviderName;
    issuer: string;
    jwksUri: string;
    clientId: string;
    expectedNonce: string;
  }): Promise<VerifiedIdTokenClaims> {
    const parts = input.idToken.split('.');
    if (parts.length !== 3) {
      throw new Error('Malformed JWT');
    }
    const [encodedHeader, encodedPayload, encodedSig] = parts;
    if (
      encodedHeader === undefined ||
      encodedPayload === undefined ||
      encodedSig === undefined ||
      encodedSig.length === 0 ||
      !BASE64URL_PATTERN.test(encodedSig)
    ) {
      throw new Error('Malformed JWT segments');
    }

    const header = decodeJwtJson(encodedHeader);
    const payload = decodeJwtJson(encodedPayload);
    if (header === null || payload === null) {
      throw new Error('Invalid JWT JSON');
    }

    const alg = header['alg'];
    if (alg !== 'RS256' && alg !== 'ES256') {
      throw new Error('Unsupported JWT alg');
    }
    const kid = typeof header['kid'] === 'string' && header['kid'].length > 0 ? header['kid'] : undefined;

    let keys = await getJwks(input.jwksUri, false);
    let jwk = findMatchingKey(keys, alg, kid);
    if (jwk === undefined && kid !== undefined) {
      // Automatic 1-time JWKS refresh on unknown kid
      keys = await getJwks(input.jwksUri, true);
      jwk = findMatchingKey(keys, alg, kid);
    }
    if (jwk === undefined) {
      throw new Error('No matching JWK for id_token');
    }

    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii');
    const signature = Buffer.from(encodedSig, 'base64url');
    if (!verifyJwtSignature(alg, signingInput, signature, jwk)) {
      throw new Error('Invalid JWT signature');
    }

    const iss = payload['iss'];
    if (typeof iss !== 'string' || !issuerMatches(input.provider, input.issuer, iss)) {
      throw new Error('JWT iss mismatch');
    }
    if (!audienceMatches(payload, input.clientId)) {
      throw new Error('JWT aud mismatch');
    }

    const nowSeconds = Math.floor(clock().getTime() / 1000);
    const exp = payload['exp'];
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSeconds - CLOCK_SKEW_SECONDS) {
      throw new Error('JWT expired');
    }
    const iat = payload['iat'];
    if (
      typeof iat !== 'number' ||
      !Number.isFinite(iat) ||
      iat <= 0 ||
      iat > nowSeconds + CLOCK_SKEW_SECONDS
    ) {
      throw new Error('JWT invalid iat');
    }
    const nbf = payload['nbf'];
    if (
      nbf !== undefined &&
      (typeof nbf !== 'number' || !Number.isFinite(nbf) || nbf > nowSeconds + CLOCK_SKEW_SECONDS)
    ) {
      throw new Error('JWT not yet valid');
    }

    const nonce = payload['nonce'];
    if (typeof nonce !== 'string' || !safeEqualStrings(nonce, input.expectedNonce)) {
      throw new Error('JWT nonce mismatch');
    }

    const sub = payload['sub'];
    if (typeof sub !== 'string' || sub.trim().length === 0) {
      throw new Error('JWT missing sub');
    }

    const rawEmail = payload['email'];
    const email = typeof rawEmail === 'string' && rawEmail.trim().length > 0 ? rawEmail.trim() : null;
    const rawVerified = payload['email_verified'];
    const emailVerified = rawVerified === true || rawVerified === 'true';
    const rawName = payload['name'];
    const name = typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : null;

    return {
      sub: sub.trim(),
      email,
      emailVerified,
      name,
    };
  }

  return {
    getDiscovery,
    exchangeCode,
    verifyIdToken,
  };
}
