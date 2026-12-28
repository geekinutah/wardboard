import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { OidcProviderName } from '../access/index.ts';

export const OIDC_TX_TTL_MS = 10 * 60 * 1000;
export const OIDC_TX_MAX_ENTRIES = 1000;

export type OidcTransaction = {
  readonly provider: OidcProviderName;
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly inviteToken: string | null;
  readonly expiresAtMs: number;
};

type StoredTransaction = OidcTransaction & {
  readonly cookieToken: string;
};

export interface OidcTransactionStore {
  create(input: {
    provider: OidcProviderName;
    codeVerifier: string;
    inviteToken: string | null;
  }): { readonly tx: OidcTransaction; readonly cookieToken: string };
  consume(
    provider: OidcProviderName,
    state: string,
    cookieToken: string | undefined,
  ): OidcTransaction | null;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

export function createOidcTransactionStore(
  clock: () => Date,
  options?: { ttlMs?: number; maxEntries?: number },
): OidcTransactionStore {
  const ttlMs = options?.ttlMs ?? OIDC_TX_TTL_MS;
  const maxEntries = options?.maxEntries ?? OIDC_TX_MAX_ENTRIES;
  const entries = new Map<string, StoredTransaction>();

  function prune(nowMs: number): void {
    for (const [key, entry] of entries) {
      if (entry.expiresAtMs <= nowMs) {
        entries.delete(key);
      }
    }
  }

  return {
    create(input): { readonly tx: OidcTransaction; readonly cookieToken: string } {
      const nowMs = clock().getTime();
      prune(nowMs);
      while (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }

      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const cookieToken = randomBytes(32).toString('base64url');
      const tx: OidcTransaction = {
        provider: input.provider,
        state,
        nonce,
        codeVerifier: input.codeVerifier,
        inviteToken: input.inviteToken,
        expiresAtMs: nowMs + ttlMs,
      };
      entries.set(state, { ...tx, cookieToken });
      return { tx, cookieToken };
    },

    consume(
      provider: OidcProviderName,
      state: string,
      cookieToken: string | undefined,
    ): OidcTransaction | null {
      if (state.length === 0) return null;
      const entry = entries.get(state);
      // Single-use: always delete on callback attempt so state cannot be replayed or probed.
      entries.delete(state);
      if (entry === undefined) return null;
      if (entry.provider !== provider) return null;
      if (entry.expiresAtMs <= clock().getTime()) return null;
      if (cookieToken === undefined || !safeEqual(entry.cookieToken, cookieToken)) {
        return null;
      }
      return {
        provider: entry.provider,
        state: entry.state,
        nonce: entry.nonce,
        codeVerifier: entry.codeVerifier,
        inviteToken: entry.inviteToken,
        expiresAtMs: entry.expiresAtMs,
      };
    },
  };
}
