import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { type DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import type { Identity } from '../identity/index.ts';
import { normalizeLogin } from './login.ts';

export type Role = 'editor' | 'admin';

export type User = {
  id: string;
  login: string;
  displayName: string;
  role: Role;
  createdAt: string;
  revokedAt: string | null;
};

export type Invitation = {
  id: string;
  login: string;
  invitedBy: string | null;
  createdAt: string;
};

export type OidcProviderName = 'google' | 'apple';

export type OidcClaim = {
  readonly provider: OidcProviderName;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly displayName: string;
};

export type InviteLink = {
  readonly id: string;
  readonly label: string;
  readonly invitedBy: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly usedBy: string | null;
  readonly usedAt: string | null;
  readonly revokedAt: string | null;
};

export type OidcResolveResult =
  | { ok: true; user: User }
  | { ok: false; reason: 'uninvited' | 'revoked' | 'invalid_invite' | 'already_bound' };

export type AccessErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'invalid_login'
  | 'already_user'
  | 'already_invited'
  | 'last_admin'
  | 'revoked'
  | 'invalid_label'
  | 'invalid_ttl'
  | 'used';

export type AccessResult<T> = { ok: true; value: T } | { ok: false; code: AccessErrorCode };

export interface Access {
  resolve(identity: Identity): { ok: true; user: User } | { ok: false };
  resolveOidcIdentity(claim: OidcClaim, inviteToken?: string | null): OidcResolveResult;
  bootstrapAdmin(login: string): 'created' | 'exists';
  listUsers(): readonly User[];
  listInvitations(): readonly Invitation[];
  invite(actorId: string, login: string): AccessResult<Invitation>;
  revokeInvitation(actorId: string, invitationId: string): AccessResult<void>;
  createInviteLink(
    actorId: string,
    label: string,
    ttlSeconds?: number,
  ): AccessResult<{ readonly link: InviteLink; readonly token: string }>;
  listInviteLinks(actorId: string): AccessResult<readonly InviteLink[]>;
  revokeInviteLink(actorId: string, linkId: string): AccessResult<void>;
  revokeUser(actorId: string, userId: string): AccessResult<void>;
  setRole(actorId: string, userId: string, role: Role): AccessResult<User>;
  transferAdmin(actorId: string, toUserId: string): AccessResult<void>;
}

type InvitationRow = Invitation & { revokedAt: string | null };

const USER_SQL = `SELECT id, login, display_name, role, created_at, revoked_at FROM users`;
const DEFAULT_INVITE_TTL_SECONDS = 604800;
const MAX_INVITE_TTL_SECONDS = 7776000;

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function sanitizeDisplayName(raw: string): string | undefined {
  let stripped = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 31 || code === 127) continue;
    stripped += raw.charAt(i);
  }
  const trimmed = stripped.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.slice(0, 200);
}

function synthesizeOidcLogin(provider: OidcProviderName, subject: string): string {
  const candidate = `oidc:${provider}:${subject}`;
  if (normalizeLogin(candidate) !== undefined) {
    return candidate;
  }
  return `oidc:${provider}:${hashToken(subject).slice(0, 32)}`;
}

function mapInviteLink(row: Record<string, SQLOutputValue>): InviteLink {
  return {
    id: text(row, 'id'),
    label: text(row, 'label'),
    invitedBy: optionalText(row, 'invited_by'),
    createdAt: text(row, 'created_at'),
    expiresAt: text(row, 'expires_at'),
    usedBy: optionalText(row, 'used_by'),
    usedAt: optionalText(row, 'used_at'),
    revokedAt: optionalText(row, 'revoked_at'),
  };
}

const authenticatedUsers = new WeakMap<IncomingMessage, User>();

export function setAuthenticatedUser(req: IncomingMessage, user: User): void {
  authenticatedUsers.set(req, user);
}

export function getAuthenticatedUser(req: IncomingMessage): User | undefined {
  return authenticatedUsers.get(req);
}

function fail(code: AccessErrorCode): AccessResult<never> {
  return { ok: false, code };
}

function text(row: Record<string, SQLOutputValue>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`${key} is not text`);
  }
  return value;
}

function optionalText(row: Record<string, SQLOutputValue>, key: string): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new Error(`${key} is not text`);
  }
  return value;
}

function roleOf(value: string): Role {
  if (value === 'editor' || value === 'admin') return value;
  throw new Error('users.role is invalid');
}

function mapUser(row: Record<string, SQLOutputValue>): User {
  return {
    id: text(row, 'id'),
    login: text(row, 'login'),
    displayName: text(row, 'display_name'),
    role: roleOf(text(row, 'role')),
    createdAt: text(row, 'created_at'),
    revokedAt: optionalText(row, 'revoked_at'),
  };
}

function mapInvitation(row: Record<string, SQLOutputValue>): InvitationRow {
  return {
    id: text(row, 'id'),
    login: text(row, 'login'),
    invitedBy: optionalText(row, 'invited_by'),
    createdAt: text(row, 'created_at'),
    revokedAt: optionalText(row, 'revoked_at'),
  };
}

function countValue(row: Record<string, SQLOutputValue> | undefined): number {
  const value = row?.['n'];
  if (typeof value !== 'number') {
    throw new Error('count is not a number');
  }
  return value;
}

export function createAccess(db: DatabaseSync, clock: () => Date, ids: () => string): Access {
  const selectById = db.prepare(`${USER_SQL} WHERE id = ?`);
  const selectByLogin = db.prepare(`${USER_SQL} WHERE login = ?`);
  const selectActiveByLogin = db.prepare(`${USER_SQL} WHERE login = ? AND revoked_at IS NULL`);
  const selectUsers = db.prepare(`${USER_SQL} ORDER BY login, id`);
  const selectPendingByLogin = db.prepare(
    `SELECT id, login, invited_by, created_at, revoked_at
     FROM invitations WHERE login = ? AND revoked_at IS NULL ORDER BY id`,
  );
  const selectInvitationById = db.prepare(
    `SELECT id, login, invited_by, created_at, revoked_at FROM invitations WHERE id = ?`,
  );
  const selectPending = db.prepare(
    `SELECT id, login, invited_by, created_at, revoked_at
     FROM invitations WHERE revoked_at IS NULL ORDER BY login, id`,
  );
  const countActiveAdminsStatement = db.prepare(
    `SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND revoked_at IS NULL`,
  );
  const insertUser = db.prepare(
    `INSERT INTO users (id, login, display_name, role, created_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, NULL)`,
  );
  const insertInvitation = db.prepare(
    `INSERT INTO invitations (id, login, invited_by, created_at, revoked_at)
     VALUES (?, ?, ?, ?, NULL)`,
  );
  const updateDisplayName = db.prepare(`UPDATE users SET display_name = ? WHERE id = ?`);
  const reactivateAsEditor = db.prepare(
    `UPDATE users SET role = 'editor', revoked_at = NULL, display_name = ? WHERE id = ?`,
  );
  const promoteAdmin = db.prepare(`UPDATE users SET role = 'admin', revoked_at = NULL WHERE id = ?`);
  const revokeUserStatement = db.prepare(`UPDATE users SET revoked_at = ? WHERE id = ?`);
  const revokeUserSessionsStatement = db.prepare(
    `UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
  );
  const revokeInvitationStatement = db.prepare(`UPDATE invitations SET revoked_at = ? WHERE id = ?`);
  const setRoleStatement = db.prepare(`UPDATE users SET role = ? WHERE id = ?`);
  const deletePending = db.prepare(`DELETE FROM invitations WHERE login = ? AND revoked_at IS NULL`);
  const selectIdentityByProviderSubject = db.prepare(
    `SELECT id, user_id, provider, subject, email, created_at
     FROM user_identities WHERE provider = ? AND subject = ?`,
  );
  const selectIdentityByUserProvider = db.prepare(
    `SELECT id, subject FROM user_identities WHERE user_id = ? AND provider = ?`,
  );
  const insertIdentity = db.prepare(
    `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insertInviteLink = db.prepare(
    `INSERT INTO invite_links (
       id, token_hash, label, invited_by, created_at, expires_at, used_by, used_at, revoked_at
     ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`,
  );
  const selectInviteLinkById = db.prepare(
    `SELECT id, label, invited_by, created_at, expires_at, used_by, used_at, revoked_at
     FROM invite_links WHERE id = ?`,
  );
  const selectInviteLinks = db.prepare(
    `SELECT id, label, invited_by, created_at, expires_at, used_by, used_at, revoked_at
     FROM invite_links ORDER BY created_at DESC, id DESC`,
  );
  const selectRedeemableInviteLink = db.prepare(
    `SELECT id FROM invite_links
     WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
  );
  const consumeInviteLink = db.prepare(
    `UPDATE invite_links SET used_by = ?, used_at = ?
     WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
  );
  const revokeInviteLinkStatement = db.prepare(`UPDATE invite_links SET revoked_at = ? WHERE id = ?`);

  function transaction<T>(body: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = body();
      db.exec('COMMIT');
      return value;
    } catch (error: unknown) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  function userById(id: string): User | undefined {
    const row = selectById.get(id);
    return row === undefined ? undefined : mapUser(row);
  }

  function userByLogin(login: string): User | undefined {
    const row = selectByLogin.get(login);
    return row === undefined ? undefined : mapUser(row);
  }

  function activeUserByLogin(login: string): User | undefined {
    const row = selectActiveByLogin.get(login);
    return row === undefined ? undefined : mapUser(row);
  }

  function pendingByLogin(login: string): InvitationRow | undefined {
    const row = selectPendingByLogin.get(login);
    return row === undefined ? undefined : mapInvitation(row);
  }

  function invitationById(id: string): InvitationRow | undefined {
    const row = selectInvitationById.get(id);
    return row === undefined ? undefined : mapInvitation(row);
  }

  function requireUser(id: string): User {
    const user = userById(id);
    if (user === undefined) {
      throw new Error('user row is missing');
    }
    return user;
  }

  function activeAdmin(actorId: string): User | undefined {
    const actor = userById(actorId);
    if (actor === undefined || actor.revokedAt !== null || actor.role !== 'admin') {
      return undefined;
    }
    return actor;
  }

  function activeAdminCount(): number {
    return countValue(countActiveAdminsStatement.get());
  }

  function timestamp(): string {
    return clock().toISOString();
  }

  return {
    resolve(identity: Identity): { ok: true; user: User } | { ok: false } {
      const active = activeUserByLogin(identity.login);
      if (active !== undefined) {
        if (active.displayName === identity.displayName) {
          return { ok: true, user: active };
        }
        return transaction(() => {
          updateDisplayName.run(identity.displayName, active.id);
          return { ok: true, user: requireUser(active.id) };
        });
      }

      return transaction(() => {
        const current = activeUserByLogin(identity.login);
        if (current !== undefined) {
          return { ok: true, user: current };
        }
        if (pendingByLogin(identity.login) === undefined) {
          return { ok: false };
        }

        const existing = userByLogin(identity.login);
        const userId = existing === undefined ? ids() : existing.id;
        if (existing === undefined) {
          insertUser.run(userId, identity.login, identity.displayName, 'editor', timestamp());
        } else {
          reactivateAsEditor.run(identity.displayName, existing.id);
        }
        deletePending.run(identity.login);
        return { ok: true, user: requireUser(userId) };
      });
    },

    bootstrapAdmin(login: string): 'created' | 'exists' {
      const normalized = normalizeLogin(login);
      if (normalized === undefined) {
        throw new Error('invalid login');
      }
      return transaction(() => {
        if (activeAdminCount() > 0) return 'exists';
        const existing = userByLogin(normalized);
        if (existing !== undefined) {
          promoteAdmin.run(existing.id);
          return 'created';
        }
        insertUser.run(ids(), normalized, normalized, 'admin', timestamp());
        return 'created';
      });
    },

    listUsers(): readonly User[] {
      return selectUsers.all().map((row) => mapUser(row));
    },

    listInvitations(): readonly Invitation[] {
      return selectPending.all().map((row) => {
        const invitation = mapInvitation(row);
        return {
          id: invitation.id,
          login: invitation.login,
          invitedBy: invitation.invitedBy,
          createdAt: invitation.createdAt,
        };
      });
    },

    invite(actorId: string, login: string): AccessResult<Invitation> {
      return transaction(() => {
        if (activeAdmin(actorId) === undefined) return fail('forbidden');
        const normalized = normalizeLogin(login);
        if (normalized === undefined) return fail('invalid_login');
        if (activeUserByLogin(normalized) !== undefined) return fail('already_user');
        if (pendingByLogin(normalized) !== undefined) return fail('already_invited');
        const id = ids();
        const createdAt = timestamp();
        insertInvitation.run(id, normalized, actorId, createdAt);
        const invitation = invitationById(id);
        if (invitation === undefined) {
          throw new Error('invitation insert did not persist');
        }
        return {
          ok: true,
          value: {
            id: invitation.id,
            login: invitation.login,
            invitedBy: invitation.invitedBy,
            createdAt: invitation.createdAt,
          },
        };
      });
    },

    revokeInvitation(actorId: string, invitationId: string): AccessResult<void> {
      return transaction(() => {
        if (activeAdmin(actorId) === undefined) return fail('forbidden');
        const invitation = invitationById(invitationId);
        if (invitation === undefined) return fail('not_found');
        if (invitation.revokedAt !== null) return fail('revoked');
        revokeInvitationStatement.run(timestamp(), invitationId);
        return { ok: true, value: undefined };
      });
    },

    revokeUser(actorId: string, userId: string): AccessResult<void> {
      return transaction(() => {
        if (activeAdmin(actorId) === undefined) return fail('forbidden');
        const target = userById(userId);
        if (target === undefined) return fail('not_found');
        if (target.revokedAt !== null) return fail('revoked');
        if (target.role === 'admin' && activeAdminCount() === 1) return fail('last_admin');
        const now = timestamp();
        revokeUserStatement.run(now, userId);
        revokeUserSessionsStatement.run(now, userId);
        return { ok: true, value: undefined };
      });
    },

    setRole(actorId: string, userId: string, role: Role): AccessResult<User> {
      return transaction(() => {
        if (activeAdmin(actorId) === undefined) return fail('forbidden');
        const target = userById(userId);
        if (target === undefined) return fail('not_found');
        if (target.revokedAt !== null) return fail('revoked');
        if (target.role === 'admin' && role === 'editor' && activeAdminCount() === 1) {
          return fail('last_admin');
        }
        setRoleStatement.run(role, userId);
        return { ok: true, value: requireUser(userId) };
      });
    },

    transferAdmin(actorId: string, toUserId: string): AccessResult<void> {
      return transaction(() => {
        const actor = activeAdmin(actorId);
        if (actor === undefined) return fail('forbidden');
        const target = userById(toUserId);
        if (target === undefined) return fail('not_found');
        if (target.revokedAt !== null) return fail('revoked');
        if (target.id === actor.id) return fail('invalid_login');
        setRoleStatement.run('admin', target.id);
        setRoleStatement.run('editor', actor.id);
        return { ok: true, value: undefined };
      });
    },

    resolveOidcIdentity(claim: OidcClaim, inviteToken?: string | null): OidcResolveResult {
      const subject = claim.subject.trim();
      if (subject.length === 0) {
        return { ok: false, reason: 'uninvited' };
      }
      const normalizedEmail = claim.email === null ? null : (normalizeLogin(claim.email) ?? null);
      const verifiedEmail =
        claim.emailVerified && normalizedEmail !== null ? normalizedEmail : null;
      const cleanedName = sanitizeDisplayName(claim.displayName);
      const trimmedInvite =
        inviteToken !== undefined && inviteToken !== null && inviteToken.length > 0
          ? inviteToken
          : null;

      return transaction(() => {
        const now = timestamp();
        const existingBinding = selectIdentityByProviderSubject.get(claim.provider, subject);

        if (existingBinding !== undefined) {
          const user = requireUser(text(existingBinding, 'user_id'));
          if (user.revokedAt === null) {
            if (cleanedName !== undefined && user.displayName !== cleanedName) {
              updateDisplayName.run(cleanedName, user.id);
            }
            return { ok: true, user: requireUser(user.id) };
          }

          // Revoked user: allow re-admission via matching verified-email invitation or valid invite link
          if (verifiedEmail !== null && pendingByLogin(verifiedEmail) !== undefined) {
            reactivateAsEditor.run(cleanedName ?? user.displayName, user.id);
            deletePending.run(verifiedEmail);
            return { ok: true, user: requireUser(user.id) };
          }

          if (trimmedInvite !== null) {
            const linkRow = selectRedeemableInviteLink.get(hashToken(trimmedInvite), now);
            if (linkRow === undefined) {
              return { ok: false, reason: 'invalid_invite' };
            }
            const linkId = text(linkRow, 'id');
            const consumed = consumeInviteLink.run(user.id, now, linkId, now);
            if (Number(consumed.changes) !== 1) {
              return { ok: false, reason: 'invalid_invite' };
            }
            reactivateAsEditor.run(cleanedName ?? user.displayName, user.id);
            return { ok: true, user: requireUser(user.id) };
          }

          return { ok: false, reason: 'revoked' };
        }

        // New (provider, subject) identity
        if (verifiedEmail !== null) {
          const existingUser = userByLogin(verifiedEmail);
          if (existingUser !== undefined && existingUser.revokedAt === null) {
            if (selectIdentityByUserProvider.get(existingUser.id, claim.provider) !== undefined) {
              return { ok: false, reason: 'already_bound' };
            }
            insertIdentity.run(ids(), existingUser.id, claim.provider, subject, normalizedEmail, now);
            if (cleanedName !== undefined && existingUser.displayName !== cleanedName) {
              updateDisplayName.run(cleanedName, existingUser.id);
            }
            return { ok: true, user: requireUser(existingUser.id) };
          }

          if (pendingByLogin(verifiedEmail) !== undefined) {
            if (existingUser !== undefined) {
              if (selectIdentityByUserProvider.get(existingUser.id, claim.provider) !== undefined) {
                return { ok: false, reason: 'already_bound' };
              }
              reactivateAsEditor.run(cleanedName ?? existingUser.displayName, existingUser.id);
              deletePending.run(verifiedEmail);
              insertIdentity.run(ids(), existingUser.id, claim.provider, subject, normalizedEmail, now);
              return { ok: true, user: requireUser(existingUser.id) };
            }

            const userId = ids();
            insertUser.run(userId, verifiedEmail, cleanedName ?? verifiedEmail, 'editor', now);
            deletePending.run(verifiedEmail);
            insertIdentity.run(ids(), userId, claim.provider, subject, normalizedEmail, now);
            return { ok: true, user: requireUser(userId) };
          }
        }

        if (trimmedInvite !== null) {
          const linkRow = selectRedeemableInviteLink.get(hashToken(trimmedInvite), now);
          if (linkRow === undefined) {
            return { ok: false, reason: 'invalid_invite' };
          }
          const linkId = text(linkRow, 'id');

          const existingUser = verifiedEmail !== null ? userByLogin(verifiedEmail) : undefined;
          if (existingUser !== undefined) {
            if (selectIdentityByUserProvider.get(existingUser.id, claim.provider) !== undefined) {
              return { ok: false, reason: 'already_bound' };
            }
            const consumed = consumeInviteLink.run(existingUser.id, now, linkId, now);
            if (Number(consumed.changes) !== 1) {
              return { ok: false, reason: 'invalid_invite' };
            }
            reactivateAsEditor.run(cleanedName ?? existingUser.displayName, existingUser.id);
            insertIdentity.run(ids(), existingUser.id, claim.provider, subject, normalizedEmail, now);
            return { ok: true, user: requireUser(existingUser.id) };
          }

          let login =
            verifiedEmail !== null && userByLogin(verifiedEmail) === undefined
              ? verifiedEmail
              : synthesizeOidcLogin(claim.provider, subject);
          if (userByLogin(login) !== undefined) {
            login = `oidc:${claim.provider}:${hashToken(`${claim.provider}:${subject}`).slice(0, 32)}`;
          }
          const userId = ids();
          const displayName = cleanedName ?? normalizedEmail ?? login;
          insertUser.run(userId, login, displayName, 'editor', now);
          const consumed = consumeInviteLink.run(userId, now, linkId, now);
          if (Number(consumed.changes) !== 1) {
            throw new Error('invite link could not be consumed');
          }
          insertIdentity.run(ids(), userId, claim.provider, subject, normalizedEmail, now);
          return { ok: true, user: requireUser(userId) };
        }

        if (verifiedEmail !== null) {
          const existingUser = userByLogin(verifiedEmail);
          if (existingUser !== undefined && existingUser.revokedAt !== null) {
            return { ok: false, reason: 'revoked' };
          }
        }

        return { ok: false, reason: 'uninvited' };
      });
    },

    createInviteLink(
      actorId: string,
      label: string,
      ttlSeconds: number = DEFAULT_INVITE_TTL_SECONDS,
    ): AccessResult<{ readonly link: InviteLink; readonly token: string }> {
      return transaction(() => {
        if (activeAdmin(actorId) === undefined) return fail('forbidden');
        const trimmedLabel = label.trim();
        if (trimmedLabel.length === 0 || trimmedLabel.length > 120) {
          return fail('invalid_label');
        }
        if (
          !Number.isSafeInteger(ttlSeconds) ||
          ttlSeconds < 1 ||
          ttlSeconds > MAX_INVITE_TTL_SECONDS
        ) {
          return fail('invalid_ttl');
        }
        const id = ids();
        const token = randomBytes(32).toString('base64url');
        const tokenHash = hashToken(token);
        const nowDate = clock();
        const createdAt = nowDate.toISOString();
        const expiresAt = new Date(nowDate.getTime() + ttlSeconds * 1000).toISOString();
        insertInviteLink.run(id, tokenHash, trimmedLabel, actorId, createdAt, expiresAt);
        const row = selectInviteLinkById.get(id);
        if (row === undefined) {
          throw new Error('invite link insert did not persist');
        }
        return {
          ok: true,
          value: {
            link: mapInviteLink(row),
            token,
          },
        };
      });
    },

    listInviteLinks(actorId: string): AccessResult<readonly InviteLink[]> {
      if (activeAdmin(actorId) === undefined) return fail('forbidden');
      const rows = selectInviteLinks.all();
      return { ok: true, value: rows.map((row) => mapInviteLink(row)) };
    },

    revokeInviteLink(actorId: string, linkId: string): AccessResult<void> {
      return transaction(() => {
        if (activeAdmin(actorId) === undefined) return fail('forbidden');
        const row = selectInviteLinkById.get(linkId);
        if (row === undefined) return fail('not_found');
        const link = mapInviteLink(row);
        if (link.revokedAt !== null) return fail('revoked');
        if (link.usedAt !== null) return fail('used');
        revokeInviteLinkStatement.run(timestamp(), linkId);
        return { ok: true, value: undefined };
      });
    },
  };
}
