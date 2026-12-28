import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { IdentityProvider, IdentityResult } from './index.ts';

export const SESSION_COOKIE_NAME = 'wardboard_session';

const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

export type CreatedSession = {
  readonly token: string;
  readonly expiresAt: string;
};

export type SessionRecord = {
  readonly userId: string;
  readonly login: string;
  readonly displayName: string;
  readonly expiresAt: string;
};

export interface SessionStore {
  createSession(userId: string, ttlSeconds: number): CreatedSession;
  lookupSession(token: string): SessionRecord | null;
  revokeSession(token: string): void;
  revokeUserSessions(userId: string): void;
  pruneExpiredSessions(): number;
}

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function text(row: Record<string, SQLOutputValue>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`${key} is not text`);
  }
  return value;
}

export function createSessionStore(db: DatabaseSync, clock: () => Date): SessionStore {
  const insertSession = db.prepare(
    `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, NULL)`,
  );
  const selectActiveSession = db.prepare(
    `SELECT s.user_id, u.login, u.display_name, s.expires_at
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.revoked_at IS NULL
       AND u.revoked_at IS NULL
       AND s.expires_at > ?`,
  );
  const revokeByHash = db.prepare(
    `UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`,
  );
  const revokeByUser = db.prepare(
    `UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
  );
  const pruneSessions = db.prepare(
    `DELETE FROM auth_sessions
     WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)`,
  );

  return {
    createSession(userId: string, ttlSeconds: number): CreatedSession {
      if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
        throw new RangeError('ttlSeconds must be a positive integer');
      }
      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(token);
      const now = clock();
      const createdAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
      insertSession.run(tokenHash, userId, createdAt, expiresAt);
      return { token, expiresAt };
    },

    lookupSession(token: string): SessionRecord | null {
      if (token.length === 0) return null;
      const tokenHash = hashSessionToken(token);
      const row = selectActiveSession.get(tokenHash, clock().toISOString());
      if (row === undefined) return null;
      return {
        userId: text(row, 'user_id'),
        login: text(row, 'login'),
        displayName: text(row, 'display_name'),
        expiresAt: text(row, 'expires_at'),
      };
    },

    revokeSession(token: string): void {
      if (token.length === 0) return;
      revokeByHash.run(clock().toISOString(), hashSessionToken(token));
    },

    revokeUserSessions(userId: string): void {
      revokeByUser.run(clock().toISOString(), userId);
    },

    pruneExpiredSessions(): number {
      const nowIso = clock().toISOString();
      const result = pruneSessions.run(nowIso, nowIso);
      return Number(result.changes);
    },
  };
}

function extractSessionCookie(
  req: IncomingMessage,
): { ok: true; token: string } | { ok: false; reason: 'missing' | 'malformed' } {
  const cookieHeaders: string[] = [];
  const rawHeaders = req.rawHeaders;
  if (Array.isArray(rawHeaders)) {
    for (let i = 0; i < rawHeaders.length; i += 2) {
      const headerName = (rawHeaders[i] ?? '').toLowerCase();
      if (headerName === 'cookie') {
        cookieHeaders.push(rawHeaders[i + 1] ?? '');
      }
    }
  } else if (typeof req.headers.cookie === 'string') {
    cookieHeaders.push(req.headers.cookie);
  }

  const matches: string[] = [];
  for (const headerValue of cookieHeaders) {
    const parts = headerValue.split(';');
    for (const part of parts) {
      const segment = part.trim();
      if (segment.length === 0) continue;
      const eq = segment.indexOf('=');
      if (eq === -1) {
        if (segment === SESSION_COOKIE_NAME) {
          return { ok: false, reason: 'malformed' };
        }
        continue;
      }
      const name = segment.slice(0, eq).trim();
      if (name === SESSION_COOKIE_NAME) {
        matches.push(segment.slice(eq + 1).trim());
      }
    }
  }

  if (matches.length === 0) {
    return { ok: false, reason: 'missing' };
  }
  if (matches.length > 1) {
    return { ok: false, reason: 'malformed' };
  }

  const token = matches[0];
  if (token === undefined || !SESSION_TOKEN_PATTERN.test(token)) {
    return { ok: false, reason: 'malformed' };
  }

  return { ok: true, token };
}

export function sessionCookieIdentityProvider(sessions: SessionStore): IdentityProvider {
  return {
    identify(req: IncomingMessage): IdentityResult {
      const extracted = extractSessionCookie(req);
      if (!extracted.ok) return extracted;

      const session = sessions.lookupSession(extracted.token);
      if (session === null) {
        return { ok: false, reason: 'missing' };
      }

      return {
        ok: true,
        identity: {
          login: session.login,
          displayName: session.displayName,
        },
      };
    },
  };
}
