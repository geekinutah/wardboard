# T-145: OIDC config, migration 005, session store, and invite-link access

**Milestone:** 9 — Hosted OIDC sign-in (Google & optional Apple) and invite links
**Depends on:** T-021, T-022, T-135
**Spec refs:** `SPEC.md` §2, §9, §10, §16

## Goal
Build the server foundation for native OpenID Connect sign-in (`WARDBOARD_AUTH_MODE=oidc`, keeping `tailscale` as the default): extend `parseConfig` with OIDC provider settings, add SQLite migration `005` (`user_identities`, `auth_sessions`, `invite_links`), implement a hashed SQLite session store + `sessionCookieIdentityProvider()` implementing `IdentityProvider`, extend `Access` with immutable `(provider, subject)` identity binding, single-use expiring invite links, and immediate session revocation on `revokeUser`, and ensure backup/restore clears `auth_sessions` while preserving `user_identities` and `invite_links`.

## Scope
May change:
- `apps/server/src/config.ts`
- `apps/server/src/index.ts`
- `apps/server/src/db/migrations/005-oidc-auth.ts`
- `apps/server/src/db/migrations/index.ts`
- `apps/server/src/identity/session.ts`
- `apps/server/src/identity/index.ts`
- `apps/server/src/access/index.ts`
- `apps/server/src/backup/backup.ts`
- `apps/server/test/config.test.ts`
- `apps/server/test/db/**`
- `apps/server/test/identity/**`
- `apps/server/test/access/**`
- `apps/server/test/backup/**`

Must not change:
- `apps/server/src/db/migrations/001-initial.ts`, `002-board-persistence.ts`, `003-gender.ts`, `004-constraints.ts`
- `apps/server/src/server.ts`, `apps/server/src/main.ts`, `apps/server/src/ws/**`, `apps/server/src/store/**`, `apps/server/src/import/**`, `apps/server/src/photos/**`
- `apps/web/**`, `packages/**`, `tools/**`, `docker/**`, `scripts/**`, anything else

New dependencies allowed: none (use built-in `node:crypto`, `node:sqlite`, etc.).

## Design decisions (binding)
- **Config (`apps/server/src/config.ts`):**
  - Add `authMode: 'tailscale' | 'oidc'` parsed from `WARDBOARD_AUTH_MODE` (default `'tailscale'`; any other non-empty value fails with `ConfigError`).
  - Add optional `oidc?: OidcConfig`:
    - `google?: { readonly clientId: string; readonly clientSecret: string; readonly issuer?: string }` parsed from `WARDBOARD_GOOGLE_CLIENT_ID`, `WARDBOARD_GOOGLE_CLIENT_SECRET`, and optional `WARDBOARD_GOOGLE_ISSUER` (http/https URL override for local mock OIDC testing; defaults to `'https://accounts.google.com'`). Setting only one of client ID or secret fails with `ConfigError`.
    - `apple?: { readonly clientId: string; readonly teamId: string; readonly keyId: string; readonly privateKey: string; readonly issuer?: string }` parsed from `WARDBOARD_APPLE_CLIENT_ID`, `WARDBOARD_APPLE_TEAM_ID`, `WARDBOARD_APPLE_KEY_ID`, `WARDBOARD_APPLE_PRIVATE_KEY` (accepting either raw PEM with literal `\n` escapes normalized to newlines or PEM file text), and optional `WARDBOARD_APPLE_ISSUER` (defaults to `'https://appleid.apple.com'`). Setting a partial subset of the 4 required Apple vars fails with `ConfigError`.
    - `sessionTtlSeconds: number` parsed from optional `WARDBOARD_SESSION_TTL_SECONDS` (positive integer, default `1209600` = 14 days, max `7776000` = 90 days).
  - When `authMode === 'oidc'`, at least one provider (`google` or `apple`) MUST be configured — otherwise `parseConfig` throws `ConfigError`. When `authMode === 'tailscale'`, OIDC env vars are ignored or optional without breaking any existing config tests.
- **SQLite migration `005` (`apps/server/src/db/migrations/005-oidc-auth.ts`, `id: 5`, `name: 'oidc-auth'`):**
  - `user_identities`:
    - `id TEXT PRIMARY KEY`
    - `user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE`
    - `provider TEXT NOT NULL CHECK (provider IN ('google', 'apple'))`
    - `subject TEXT NOT NULL CHECK (length(trim(subject)) > 0)`
    - `email TEXT` (normalized lowercase email if provided by provider, nullable)
    - `created_at TEXT NOT NULL`
    - `UNIQUE (provider, subject)`
  - `auth_sessions`:
    - `token_hash TEXT PRIMARY KEY` (hex SHA-256 of the random session token; plaintext token is NEVER stored in SQLite)
    - `user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE`
    - `created_at TEXT NOT NULL`
    - `expires_at TEXT NOT NULL`
    - `revoked_at TEXT`
    - Index on `user_id` for fast revocation.
  - `invite_links`:
    - `id TEXT PRIMARY KEY`
    - `token_hash TEXT NOT NULL UNIQUE` (hex SHA-256 of the random invite token; plaintext token returned only once on creation)
    - `label TEXT NOT NULL CHECK (length(trim(label)) > 0 AND length(label) <= 120)`
    - `invited_by TEXT REFERENCES users (id)`
    - `created_at TEXT NOT NULL`
    - `expires_at TEXT NOT NULL`
    - `used_by TEXT REFERENCES users (id)`
    - `used_at TEXT`
    - `revoked_at TEXT`
  - Existing migrations `001`–`004` stay strictly immutable.
- **Session store & `sessionCookieIdentityProvider()` (`apps/server/src/identity/session.ts` + `index.ts`):**
  - Cookie name constant: `SESSION_COOKIE_NAME = 'wardboard_session'`.
  - `createSessionStore(db, clock)`:
    - `createSession(userId, ttlSeconds)`: generates 32 random bytes (`base64url`), stores SHA-256 hex `token_hash` with `created_at` and `expires_at`, returns `{ token, expiresAt }`.
    - `lookupSession(token)`: hashes `token`, joins `auth_sessions` with `users`, returns `{ userId, login, displayName, expiresAt }` ONLY if `auth_sessions.revoked_at IS NULL`, `users.revoked_at IS NULL`, and `expires_at > clock().toISOString()`; otherwise `null`.
    - `revokeSession(token)`: sets `revoked_at = clock().toISOString()` on that `token_hash`.
    - `revokeUserSessions(userId)`: sets `revoked_at = clock().toISOString()` on all active sessions for `userId`.
    - `pruneExpiredSessions()`: deletes expired/revoked sessions older than `clock()`.
  - `sessionCookieIdentityProvider(sessions)`: implements `IdentityProvider.identify(req)` by parsing the `Cookie` header for `wardboard_session` (rejecting duplicate `wardboard_session` cookies or malformed values with `{ ok: false, reason: 'malformed' }`, missing cookie or unknown/expired/revoked session with `{ ok: false, reason: 'missing' }`, valid active session with `{ ok: true, identity: { login, displayName } }`).
  - Keep `apps/server/test/identity/isolation.test.ts` passing (only `apps/server/src/identity/**` reads identity headers/session cookies).
- **Access & invite links (`apps/server/src/access/index.ts`):**
  - Keep ALL existing `Access` methods (`resolve`, `bootstrapAdmin`, `listUsers`, `listInvitations`, `invite`, `revokeInvitation`, `revokeUser`, `setRole`, `transferAdmin`) 100% backward compatible!
  - In `revokeUser(actorId, userId)`: inside the same SQLite `BEGIN IMMEDIATE` transaction, also revoke all active rows in `auth_sessions` for `userId` (`UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`) so a revoked user's OIDC session dies immediately.
  - Add OIDC & invite-link methods on `Access`:
    - `type OidcProviderName = 'google' | 'apple'`
    - `type OidcClaim = { readonly provider: OidcProviderName; readonly subject: string; readonly email: string | null; readonly emailVerified: boolean; readonly displayName: string }`
    - `type InviteLink = { readonly id: string; readonly label: string; readonly invitedBy: string | null; readonly createdAt: string; readonly expiresAt: string; readonly usedBy: string | null; readonly usedAt: string | null; readonly revokedAt: string | null }`
    - `resolveOidcIdentity(claim: OidcClaim, inviteToken?: string | null): { ok: true; user: User } | { ok: false; reason: 'uninvited' | 'revoked' | 'invalid_invite' | 'already_bound' }` (runs inside `BEGIN IMMEDIATE`):
      1. Look up `(claim.provider, claim.subject)` in `user_identities`. If found: load its user; if `user.revokedAt !== null`, return `{ ok: false, reason: 'revoked' }` (unless an active pending invitation or valid inviteToken re-admits them — specifically, if revoked and no fresh invite, return `'revoked'`; if a valid unused non-expired non-revoked `inviteToken` or matching verified-email pending invitation exists, reactivate as `'editor'` and consume the invite). If active, update `display_name` if changed, and return `{ ok: true, user }`.
      2. Otherwise (new `(provider, subject)`):
         - If `claim.email !== null && claim.emailVerified`: check `users` by normalized email (`login`). If an active user exists (e.g., bootstrapped initial Admin from `WARDBOARD_INITIAL_ADMIN_LOGIN` or existing user migrating from Tailscale), bind `(claim.provider, claim.subject)` to that user and return `{ ok: true, user }`. If a pending email `invitations` row matches normalized email, create/reactivate the user as `'editor'`, delete pending invitation, bind `(provider, subject)`, and return `{ ok: true, user }`.
         - If `inviteToken` is provided: hash it and look up `invite_links` where `token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now`. If missing/expired/used/revoked, return `{ ok: false, reason: 'invalid_invite' }`. Otherwise atomically mark `used_by` + `used_at`, create (or reactivate if matching email) an `'editor'` user (synthesizing a deterministic stable `login` like normalized verified email or `oidc:${provider}:${subject}` when email is absent/unverified/colliding), bind `(provider, subject)`, and return `{ ok: true, user }`.
         - Otherwise return `{ ok: false, reason: 'uninvited' }`.
    - `createInviteLink(actorId: string, label: string, ttlSeconds?: number): AccessResult<{ readonly link: InviteLink; readonly token: string }>` (Admin only; default 7 days = `604800`s; trims & validates `label` 1..120 chars; stores only SHA-256 `token_hash`).
    - `listInviteLinks(actorId: string): AccessResult<readonly InviteLink[]>` (Admin only; returns active/recent invite links without any `token_hash`).
    - `revokeInviteLink(actorId: string, linkId: string): AccessResult<void>` (Admin only; marks `revoked_at`).
- **Backup & restore (`apps/server/src/backup/backup.ts`):**
  - On `createBackup` or `restoreBackup`: ensure `auth_sessions` rows are NOT persisted/carried across restores (clear `auth_sessions` inside the restored SQLite snapshot/DB before swapping into place, or delete `auth_sessions` from the backup copy before tar archiving — doing BOTH guarantees no session tokens ever leave in a backup archive AND restoring an old backup never resurrects old sessions!). Meanwhile `user_identities` and `invite_links` ARE preserved across backup/restore.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Server config, DB, identity, access & backup tests pass | `pnpm --filter @wardboard/server exec vitest run test/config.test.ts test/db/ test/identity/ test/access/ test/backup/` | all pass |
| 2 | Typecheck & lint pass | `pnpm -r typecheck && pnpm -r lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `test/config.test.ts`: `authMode` defaults to `'tailscale'`, rejects invalid values; `oidc` requires at least one provider; partial Google or Apple env vars throw `ConfigError`; Apple `\n`-escaped PEM normalization; `WARDBOARD_SESSION_TTL_SECONDS` bounds.
- `test/db/schema.test.ts`: migration `005` creates `user_identities`, `auth_sessions`, and `invite_links` with constraints (`UNIQUE(provider, subject)`, valid provider check, non-empty label, FK cascades).
- `test/identity/providers.test.ts`: `sessionCookieIdentityProvider` authenticates valid session cookie, rejects missing, expired, revoked-session, revoked-user, malformed, and duplicate `wardboard_session` cookies; plaintext token never stored in `auth_sessions`.
- `test/access/access.test.ts`:
  - `resolveOidcIdentity`: binds bootstrapped Admin on first verified-email sign-in; binds subsequent sign-in by `(provider, subject)` even if email changes; rejects unverified email (`emailVerified: false`) from matching email invitations or bootstrap Admin; redeems single-use invite link atomically (works with Apple `@privaterelay.appleid.com` or null email; second redemption with same token returns `invalid_invite`); rejects expired/revoked invite links; rejects uninvited strangers with `uninvited`.
  - `revokeUser` immediately revokes all active rows in `auth_sessions` for that user.
  - Editor cannot `createInviteLink`, `listInviteLinks`, or `revokeInviteLink` (`forbidden`).
- `test/backup/backup.test.ts`: backup archive omits `auth_sessions` rows (zero session tokens leaked into backup tar), restore clears any sessions, and `user_identities` + `invite_links` survive backup/restore intact.

## Edge cases (each needs a test)
- Two concurrent/sequential calls to `resolveOidcIdentity` with the same single-use invite token: first succeeds, second returns `{ ok: false, reason: 'invalid_invite' }`.
- Unverified email claim (`emailVerified: false`) matching an Admin's email MUST NOT bind to that Admin account.
- Apple Hide My Email (`xyz@privaterelay.appleid.com`) or `email: null` signing in with an invite link succeeds and logs back in via `(apple, subject)`.

## Human checks
none

## Out of scope
- HTTP `/api/auth/*` OIDC redirect/callback routes, JWKS fetching, `server.ts`/`main.ts`/`ws/channel.ts` wiring (`T-146`), web UI (`T-147`), and deployment docs (`T-148`).
