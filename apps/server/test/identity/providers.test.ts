import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, openDatabase } from '../../src/db/index.ts';
import {
  SESSION_COOKIE_NAME,
  createSessionStore,
  fixtureIdentityProvider,
  sessionCookieIdentityProvider,
  tailscaleIdentityProvider,
  type Identity,
} from '../../src/index.ts';

function makeRequest(rawHeaders: string[]): IncomingMessage {
  const headers: Record<string, string> = {};
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const key = (rawHeaders[i] ?? '').toLowerCase();
    const val = rawHeaders[i + 1] ?? '';
    const existing = headers[key];
    headers[key] = existing !== undefined ? `${existing}, ${val}` : val;
  }
  return {
    rawHeaders,
    headers,
  } as unknown as IncomingMessage;
}

describe('tailscaleIdentityProvider', () => {
  const provider = tailscaleIdentityProvider();

  it('tailscale: valid login and name yield identity', () => {
    const req = makeRequest([
      'Tailscale-User-Login',
      'alice@example.test',
      'Tailscale-User-Name',
      'Alice Example',
    ]);
    const result = provider.identify(req);
    expect(result).toEqual({
      ok: true,
      identity: {
        login: 'alice@example.test',
        displayName: 'Alice Example',
      },
    });
  });

  it('tailscale: login is trimmed and lowercased', () => {
    const req = makeRequest(['Tailscale-User-Login', ' Alice@Example.TEST ']);
    const result = provider.identify(req);
    expect(result).toEqual({
      ok: true,
      identity: {
        login: 'alice@example.test',
        displayName: 'alice@example.test',
      },
    });
  });

  it('tailscale: header name is case-insensitive', () => {
    const req = makeRequest([
      'TAILSCALE-USER-LOGIN',
      'alice@example.test',
      'tailscale-user-name',
      'Alice Example',
    ]);
    const result = provider.identify(req);
    expect(result).toEqual({
      ok: true,
      identity: {
        login: 'alice@example.test',
        displayName: 'Alice Example',
      },
    });
  });

  it('tailscale: missing login is refused as missing', () => {
    const reqWithNameOnly = makeRequest(['Tailscale-User-Name', 'Alice Example']);
    expect(provider.identify(reqWithNameOnly)).toEqual({
      ok: false,
      reason: 'missing',
    });

    const reqEmpty = makeRequest([]);
    expect(provider.identify(reqEmpty)).toEqual({
      ok: false,
      reason: 'missing',
    });
  });

  it('tailscale: empty or whitespace login is malformed', () => {
    expect(provider.identify(makeRequest(['Tailscale-User-Login', '']))).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(provider.identify(makeRequest(['Tailscale-User-Login', '   ']))).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('tailscale: duplicate login headers are malformed', () => {
    const req = makeRequest([
      'Tailscale-User-Login',
      'alice@example.test',
      'Tailscale-User-Login',
      'bob@example.test',
    ]);
    expect(provider.identify(req)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('tailscale: login with comma, inner space or control char is malformed', () => {
    const invalidLogins = [
      'a@x.test, b@x.test',
      'a b@x.test',
      'a\u0007@x.test',
      'a\u0000@x.test',
      'a\u001f@x.test',
      'a\u007f@x.test',
    ];
    for (const login of invalidLogins) {
      const result = provider.identify(makeRequest(['Tailscale-User-Login', login]));
      expect(result, `login: ${JSON.stringify(login)}`).toEqual({
        ok: false,
        reason: 'malformed',
      });
    }
  });

  it('tailscale: login length boundary', () => {
    const login254 = 'a'.repeat(241) + '@example.test';
    expect(login254.length).toBe(254);
    const result254 = provider.identify(makeRequest(['Tailscale-User-Login', login254]));
    expect(result254).toEqual({
      ok: true,
      identity: {
        login: login254,
        displayName: login254,
      },
    });

    const login255 = 'a'.repeat(242) + '@example.test';
    expect(login255.length).toBe(255);
    const result255 = provider.identify(makeRequest(['Tailscale-User-Login', login255]));
    expect(result255).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('tailscale: RFC 2047 Q and B display names are decoded', () => {
    const reqQ = makeRequest([
      'Tailscale-User-Login',
      'ferris@example.test',
      'Tailscale-User-Name',
      '=?utf-8?q?Ferris_B=C3=BCller?=',
    ]);
    expect(provider.identify(reqQ)).toEqual({
      ok: true,
      identity: {
        login: 'ferris@example.test',
        displayName: 'Ferris Büller',
      },
    });

    // B-encoded equivalent: Buffer.from('Ferris Büller', 'utf8').toString('base64') -> 'RmVycmlzIELDvGxsZXI='
    const reqB = makeRequest([
      'Tailscale-User-Login',
      'ferris@example.test',
      'Tailscale-User-Name',
      '=?UTF-8?B?RmVycmlzIELDvGxsZXI=?=',
    ]);
    expect(provider.identify(reqB)).toEqual({
      ok: true,
      identity: {
        login: 'ferris@example.test',
        displayName: 'Ferris Büller',
      },
    });
  });

  it('tailscale: missing, duplicate, empty or malformed name falls back to login', () => {
    const cases: Array<[label: string, headers: string[]]> = [
      ['missing', ['Tailscale-User-Login', 'alice@example.test']],
      [
        'duplicate',
        [
          'Tailscale-User-Login',
          'alice@example.test',
          'Tailscale-User-Name',
          'Alice One',
          'Tailscale-User-Name',
          'Alice Two',
        ],
      ],
      ['empty', ['Tailscale-User-Login', 'alice@example.test', 'Tailscale-User-Name', '']],
      ['whitespace', ['Tailscale-User-Login', 'alice@example.test', 'Tailscale-User-Name', '   ']],
      [
        'malformed Q encoded',
        ['Tailscale-User-Login', 'alice@example.test', 'Tailscale-User-Name', '=?utf-8?q?bad=XX?='],
      ],
      [
        'non-utf8 charset',
        ['Tailscale-User-Login', 'alice@example.test', 'Tailscale-User-Name', '=?iso-8859-1?q?Alice?='],
      ],
      [
        'malformed B encoded',
        ['Tailscale-User-Login', 'alice@example.test', 'Tailscale-User-Name', '=?utf-8?b?invalid*b64?='],
      ],
      [
        'incomplete encoded word',
        ['Tailscale-User-Login', 'alice@example.test', 'Tailscale-User-Name', '=?utf-8?q?incomplete'],
      ],
    ];

    for (const [label, headers] of cases) {
      const result = provider.identify(makeRequest(headers));
      expect(result, label).toEqual({
        ok: true,
        identity: {
          login: 'alice@example.test',
          displayName: 'alice@example.test',
        },
      });
    }
  });

  it('tailscale: display name control chars stripped and truncated to 200', () => {
    const name250WithNull = 'a'.repeat(100) + '\u0000' + 'b'.repeat(150);
    const expected = 'a'.repeat(100) + 'b'.repeat(100);
    expect(expected.length).toBe(200);

    const req = makeRequest([
      'Tailscale-User-Login',
      'alice@example.test',
      'Tailscale-User-Name',
      name250WithNull,
    ]);
    const result = provider.identify(req);
    expect(result).toEqual({
      ok: true,
      identity: {
        login: 'alice@example.test',
        displayName: expected,
      },
    });
  });

  it('tailscale: profile pic and unrelated headers ignored', () => {
    const req = makeRequest([
      'Tailscale-User-Profile-Pic',
      'https://example.test/pic.png',
      'Host',
      'localhost:8080',
      'User-Agent',
      'test-agent',
    ]);
    expect(provider.identify(req)).toEqual({
      ok: false,
      reason: 'missing',
    });
  });
});

describe('fixtureIdentityProvider', () => {
  it('fixture: returns configured identity', () => {
    const identity: Identity = {
      login: 'fixture@example.test',
      displayName: 'Fixture User',
    };
    const provider = fixtureIdentityProvider(identity);
    const req = makeRequest([]);
    expect(provider.identify(req)).toEqual({
      ok: true,
      identity,
    });
  });

  it('fixture: null refuses as missing', () => {
    const provider = fixtureIdentityProvider(null);
    const req = makeRequest(['Tailscale-User-Login', 'alice@example.test']);
    expect(provider.identify(req)).toEqual({
      ok: false,
      reason: 'missing',
    });
  });
});

describe('sessionCookieIdentityProvider and session store', () => {
  const openDbs: DatabaseSync[] = [];

  afterEach(() => {
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  function setupSessionHarness(initialIso = '2026-08-01T12:00:00.000Z') {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    migrate(db);
    let nowMs = new Date(initialIso).getTime();
    const clock = () => new Date(nowMs);
    const advanceSeconds = (seconds: number) => {
      nowMs += seconds * 1000;
    };
    const sessions = createSessionStore(db, clock);
    const provider = sessionCookieIdentityProvider(sessions);
    return { db, sessions, provider, clock, advanceSeconds };
  }

  function insertUser(
    db: DatabaseSync,
    id: string,
    login: string,
    displayName: string,
    revokedAt: string | null = null,
  ): void {
    db.prepare(
      `INSERT INTO users (id, login, display_name, role, created_at, revoked_at)
       VALUES (?, ?, ?, 'editor', '2026-08-01T00:00:00.000Z', ?)`,
    ).run(id, login, displayName, revokedAt);
  }

  it('authenticates valid session cookie and never stores plaintext token in auth_sessions', () => {
    const { db, sessions, provider } = setupSessionHarness();
    insertUser(db, 'u-alice', 'alice@example.test', 'Alice Example');

    const created = sessions.createSession('u-alice', 3600);
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(created.expiresAt).toBe('2026-08-01T13:00:00.000Z');

    // Verify plaintext token is NEVER stored in auth_sessions; only SHA-256 hex hash is stored.
    const expectedHash = createHash('sha256').update(created.token, 'utf8').digest('hex');
    const rows = db.prepare('SELECT token_hash, user_id, expires_at, revoked_at FROM auth_sessions').all();
    expect(rows).toEqual([
      {
        token_hash: expectedHash,
        user_id: 'u-alice',
        expires_at: '2026-08-01T13:00:00.000Z',
        revoked_at: null,
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain(created.token);

    const req = makeRequest(['Cookie', `theme=light; ${SESSION_COOKIE_NAME}=${created.token}; other=1`]);
    expect(provider.identify(req)).toEqual({
      ok: true,
      identity: {
        login: 'alice@example.test',
        displayName: 'Alice Example',
      },
    });
  });

  it('rejects missing, unknown, expired, revoked-session, and revoked-user cookies as missing', () => {
    const { db, sessions, provider, advanceSeconds } = setupSessionHarness();
    insertUser(db, 'u-alice', 'alice@example.test', 'Alice Example');
    insertUser(db, 'u-bob', 'bob@example.test', 'Bob Example');

    // Missing Cookie header / missing session cookie
    expect(provider.identify(makeRequest([]))).toEqual({ ok: false, reason: 'missing' });
    expect(provider.identify(makeRequest(['Cookie', 'other=value']))).toEqual({
      ok: false,
      reason: 'missing',
    });

    // Unknown session token
    expect(
      provider.identify(makeRequest(['Cookie', `${SESSION_COOKIE_NAME}=unknown_session_token_12345`])),
    ).toEqual({ ok: false, reason: 'missing' });

    // Expired session (at exact expiry boundary and past)
    const expSession = sessions.createSession('u-alice', 60);
    advanceSeconds(60);
    expect(
      provider.identify(makeRequest(['Cookie', `${SESSION_COOKIE_NAME}=${expSession.token}`])),
    ).toEqual({ ok: false, reason: 'missing' });

    // Revoked session
    const revSession = sessions.createSession('u-alice', 3600);
    expect(provider.identify(makeRequest(['Cookie', `${SESSION_COOKIE_NAME}=${revSession.token}`])).ok).toBe(
      true,
    );
    sessions.revokeSession(revSession.token);
    expect(
      provider.identify(makeRequest(['Cookie', `${SESSION_COOKIE_NAME}=${revSession.token}`])),
    ).toEqual({ ok: false, reason: 'missing' });

    // revokeUserSessions revokes all sessions for that user only
    const aliceA = sessions.createSession('u-alice', 3600);
    const aliceB = sessions.createSession('u-alice', 3600);
    const bobA = sessions.createSession('u-bob', 3600);
    sessions.revokeUserSessions('u-alice');
    expect(sessions.lookupSession(aliceA.token)).toBeNull();
    expect(sessions.lookupSession(aliceB.token)).toBeNull();
    expect(sessions.lookupSession(bobA.token)?.userId).toBe('u-bob');

    // Revoked user
    db.prepare(`UPDATE users SET revoked_at = '2026-08-01T12:05:00.000Z' WHERE id = 'u-bob'`).run();
    expect(provider.identify(makeRequest(['Cookie', `${SESSION_COOKIE_NAME}=${bobA.token}`]))).toEqual({
      ok: false,
      reason: 'missing',
    });
  });

  it('rejects malformed and duplicate wardboard_session cookies as malformed', () => {
    const { db, sessions, provider } = setupSessionHarness();
    insertUser(db, 'u-alice', 'alice@example.test', 'Alice Example');
    const valid = sessions.createSession('u-alice', 3600);

    const malformedCases: Array<[string, string[]]> = [
      ['empty value', ['Cookie', `${SESSION_COOKIE_NAME}=`]],
      ['whitespace value', ['Cookie', `${SESSION_COOKIE_NAME}=   `]],
      ['missing equals', ['Cookie', SESSION_COOKIE_NAME]],
      ['inner space', ['Cookie', `${SESSION_COOKIE_NAME}=bad token`]],
      ['control char', ['Cookie', `${SESSION_COOKIE_NAME}=bad\u0000token`]],
      ['quoted value', ['Cookie', `${SESSION_COOKIE_NAME}="${valid.token}"`]],
      ['invalid chars', ['Cookie', `${SESSION_COOKIE_NAME}=abc/def+ghi=`]],
      ['too long', ['Cookie', `${SESSION_COOKIE_NAME}=${'a'.repeat(257)}`]],
      [
        'duplicate in single Cookie header',
        ['Cookie', `${SESSION_COOKIE_NAME}=${valid.token}; ${SESSION_COOKIE_NAME}=${valid.token}`],
      ],
      [
        'duplicate across multiple Cookie headers',
        ['Cookie', `${SESSION_COOKIE_NAME}=${valid.token}`, 'Cookie', `${SESSION_COOKIE_NAME}=other`],
      ],
    ];

    for (const [label, rawHeaders] of malformedCases) {
      expect(provider.identify(makeRequest(rawHeaders)), label).toEqual({
        ok: false,
        reason: 'malformed',
      });
    }
  });

  it('pruneExpiredSessions deletes expired and revoked sessions while keeping active sessions', () => {
    const { db, sessions, advanceSeconds } = setupSessionHarness();
    insertUser(db, 'u-alice', 'alice@example.test', 'Alice Example');

    const expired = sessions.createSession('u-alice', 30);
    const revoked = sessions.createSession('u-alice', 3600);
    const active = sessions.createSession('u-alice', 3600);

    sessions.revokeSession(revoked.token);
    advanceSeconds(31);

    const pruned = sessions.pruneExpiredSessions();
    expect(pruned).toBe(2);

    const remaining = db.prepare('SELECT token_hash FROM auth_sessions').all();
    expect(remaining).toHaveLength(1);
    expect(sessions.lookupSession(expired.token)).toBeNull();
    expect(sessions.lookupSession(revoked.token)).toBeNull();
    expect(sessions.lookupSession(active.token)?.userId).toBe('u-alice');
  });
});
