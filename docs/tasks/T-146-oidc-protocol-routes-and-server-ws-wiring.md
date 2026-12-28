# T-146: OIDC protocol routes (Google & optional Apple) and server/WS wiring

**Milestone:** 9 — Hosted OIDC sign-in (Google & optional Apple) and invite links
**Depends on:** T-145
**Spec refs:** `SPEC.md` §2, §9, §10, §16

## Goal
Implement the complete server-side OpenID Connect authentication flow for Google (primary) and optional Sign in with Apple, wire `WARDBOARD_AUTH_MODE=oidc` into `startServer()` and `OperationChannel`, add Admin-only WebSocket invite-link management (`createInviteLink`, `revokeInviteLink`, `inviteLinks` in `access` snapshots), enforce cookie-parsing isolation in `apps/server/test/identity/isolation.test.ts`, and test every flow end-to-end against a real local ephemeral mock OIDC server with real JWKS/JWT signatures (zero external network calls).

## Scope
May change:
- `apps/server/src/auth/**` (new: OIDC discovery/JWKS verification, PKCE/state/nonce transactions, Apple ES256 client-secret JWT, HTTP auth routes)
- `apps/server/src/identity/session.ts`
- `apps/server/src/identity/index.ts`
- `apps/server/src/server.ts`
- `apps/server/src/ws/channel.ts`
- `apps/server/src/index.ts`
- `apps/server/test/auth/**` (new: real local mock OIDC server + full Google/Apple/invite-link/logout/security tests)
- `apps/server/test/identity/isolation.test.ts`
- `apps/server/test/identity/loopback.test.ts`
- `apps/server/test/ws/access-messages.test.ts`
- `apps/server/test/ws/helpers.ts`
- `apps/server/test/http.test.ts`

Must not change:
- `apps/server/src/db/migrations/**`, `apps/server/src/access/**`, `apps/server/src/backup/**`, `apps/server/src/store/**`, `apps/server/src/import/**`, `apps/server/src/photos/**`
- `apps/web/**`, `packages/**`, `tools/**`, `docker/**`, `scripts/**`, anything else

New dependencies allowed: none (use Node built-in `node:crypto`, `fetch`, `node:http`).

## Design decisions (binding)
- **Identity-header & cookie parsing isolation (`SPEC.md` §10):**
  - Keep ALL request cookie reading inside `apps/server/src/identity/session.ts` (add a small helper e.g. `readCookieValue(req, name)` and `readSessionToken(req)` in `apps/server/src/identity/session.ts`, exported via `apps/server/src/identity/index.ts`, used by `apps/server/src/auth/**` for `wardboard_oidc_tx` and `wardboard_session` during logout).
  - Extend `apps/server/test/identity/isolation.test.ts` to assert that NO file outside `apps/server/src/identity/**` accesses `headers.cookie`, `wardboard_session`, or `tailscale-user`.
- **OIDC discovery & cryptographic JWT/JWKS verification (`apps/server/src/auth/`):**
  - Support real OIDC discovery (`GET <issuer>/.well-known/openid-configuration` → `authorization_endpoint`, `token_endpoint`, `jwks_uri`, cached with TTL and automatic 1-time JWKS refresh on unknown `kid`).
  - Cryptographically verify `id_token` signatures using `node:crypto` (`RS256` and `ES256` via `createPublicKey({ key: jwk, format: 'jwk' })` + `crypto.verify`), strictly checking:
    - `alg` is `'RS256'` or `'ES256'` (never `'none'` or symmetric `'HS*'`)
    - `iss` matches configured issuer (`https://accounts.google.com` or `accounts.google.com` for Google, configured issuer URL otherwise)
    - `aud` matches `clientId` (string or array containing `clientId`)
    - `exp` > `clock()` (with small clock skew <= 60s) and `iat` is valid
    - `nonce` matches the pending login transaction's `nonce`
  - **Google:** Authorization Code + **PKCE S256** + `state` + `nonce`; `GET /api/auth/callback/google`; token exchange uses `client_id` + `client_secret` + `code_verifier`.
  - **Apple:** Authorization Code + **PKCE S256** + `state` + `nonce` + `response_mode=form_post`; `POST /api/auth/callback/apple` (`application/x-www-form-urlencoded`, capped body size e.g. 64 KiB); generates ES256 client-secret JWT signed with `apple.privateKey` (`kid: apple.keyId`, `iss: apple.teamId`, `sub: apple.clientId`, `aud: apple.issuer`, `exp: iat + 300`); extracts optional first-login `user` JSON `name.firstName`/`name.lastName` for `displayName`.
  - **Pending login transaction binding:** Store `{ provider, state, nonce, codeVerifier, inviteToken, expiresAt }` in a bounded in-memory Map (TTL 10 min, max 1000 entries, single-use — deleted immediately on callback attempt) AND bind it to an `HttpOnly` cookie `wardboard_oidc_tx` (`SameSite=Lax` for Google; `SameSite=None; Secure` for Apple when `baseUrl` is `https:`, `SameSite=Lax` on local `http:` tests). Missing/mismatched/replayed `state` or cookie fails cleanly with `400` or redirect `/?auth_error=auth_failed`.
- **HTTP auth routes (`apps/server/src/auth/routes.ts` wired in `apps/server/src/server.ts`):**
  - `GET /api/auth/config` (public, `Cache-Control: no-store`): returns `200` JSON `{ mode: config.authMode, providers: ('google' | 'apple')[] }` (empty array in `tailscale` mode).
  - `GET /api/auth/session` (public-reachable, `Cache-Control: no-store`): runs `authenticate` + `access.resolve`; returns `401 {"error":"unauthenticated"}` if unauthenticated, `403 {"error":"forbidden"}` if uninvited/revoked, or `200 { mode: config.authMode, user: { id, login, displayName, role } }` if authorized.
  - `GET /api/auth/login/:provider`: only in `oidc` mode for a configured provider (else `404`); accepts optional `?invite=<token>` (validates token shape, stores in transaction); redirects `302` to provider authorization URL with `Set-Cookie: wardboard_oidc_tx=...`.
  - `GET /api/auth/callback/google` & `POST /api/auth/callback/apple`: verifies transaction/state/PKCE/JWKS/claims, calls `access.resolveOidcIdentity(claim, tx.inviteToken)`:
    - On `{ ok: true, user }`: calls `sessions.createSession(user.id, config.oidc.sessionTtlSeconds)`, sets `Set-Cookie: wardboard_session=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=...` (+ `; Secure` when `baseUrl` is `https:`), clears `wardboard_oidc_tx`, and redirects `302` to `/`.
    - On `{ ok: false, reason }`: clears `wardboard_oidc_tx`, creates NO session, and redirects `302` to `/?auth_error=<reason>`.
  - `POST /api/auth/logout`: only in `oidc` mode (else `404`); enforces CSRF `Origin` check matching `appOrigin` or `listenOrigin` (`403` otherwise); revokes current session token if present, closes active WS connections for that user if authenticated, clears `wardboard_session` cookie (`Max-Age=0`), returns `200 {"ok":true}`.
- **Server gating & loopback behavior (`apps/server/src/server.ts`):**
  - In `tailscale` mode (default): **100% unchanged** — loopback guard still applies, `tailscaleIdentityProvider()` is used, unauthenticated `/` returns `401` and stranger `/` returns `403`.
  - In `oidc` mode:
    - Do NOT require `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` on non-loopback hosts (OIDC uses signed/hashed session cookies, never forwarded identity headers).
    - Default `identityProvider` is `sessionCookieIdentityProvider(sessions)` (overridable by `options?.identityProvider` in tests).
    - Publicly serve static web shell files (`GET`/`HEAD` on non-`/api/*` paths when `config.webDir` is set, e.g. `/`, `/invite/...`, `/assets/*`) so the browser can load the React Sign-in screen (`T-147`). NEVER expose `/api/ws`, `/api/photos/*`, `/api/import/*`, `/api/backup/*`, `/api/admin/*`, or any ward data without a valid session + authorized user!
- **WebSocket invite-link management (`apps/server/src/ws/channel.ts`):**
  - Include `inviteLinks` (list from `access.listInviteLinks(actor.id)`) in `listAccess` (`type: 'access'`) and `broadcastAccess()` for Admin connections (never sent to Editors!).
  - Add Admin-only `createInviteLink` (`{ type: 'createInviteLink', requestId, label, ttlSeconds? }`) → replies `{ type: 'inviteLinkCreated', requestId, link, token, url: `${baseUrl}/invite/${encodeURIComponent(token)}` }` and broadcasts updated access to Admins. Refuses Editors with `forbidden`!
  - Add Admin-only `revokeInviteLink` (`{ type: 'revokeInviteLink', requestId, linkId }`) → replies `{ type: 'accessUpdated', requestId }` and broadcasts updated access to Admins. Refuses Editors with `forbidden`!
  - Expose `closeUser(userId)` on `OperationChannel` (used on `POST /api/auth/logout` and user revocation).

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Auth, identity, HTTP, and WS server tests pass | `pnpm --filter @wardboard/server exec vitest run test/auth/ test/identity/ test/http.test.ts test/ws/access-messages.test.ts` | all pass |
| 2 | Full server test suite, typecheck, and lint pass | `pnpm --filter @wardboard/server test && pnpm -r typecheck && pnpm -r lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `test/auth/oidc.test.ts`: real local ephemeral HTTP mock OIDC server with generated RSA + EC P-256 keypairs, `/.well-known/openid-configuration`, `/jwks`, `/token`:
  - Full Google PKCE S256 login -> callback -> `wardboard_session` cookie -> authenticated `/api/auth/session` + authenticated WebSocket `/api/ws` + authenticated `/api/photos/*`.
  - Full Apple `POST /api/auth/callback/apple` (`form_post`) with ES256 client-secret verification + first-login `user` JSON displayName + Hide My Email invite-link redemption.
  - Uninvited Google/Apple user gets `302 /?auth_error=uninvited`, zero session cookie, and `/api/ws` / `/api/photos/*` still return `401`.
  - Security rejections: forged/tampered JWT signature, `alg: "none"`, wrong `nonce`, wrong `aud`, wrong `iss`, expired `exp`, replayed `state`, missing `wardboard_oidc_tx` cookie, unverified email matching Admin.
  - `POST /api/auth/logout`: cross-origin rejected with `403`, valid origin revokes session in SQLite, clears cookie, disconnects active WebSocket, and subsequent requests return `401`.
  - `oidc` mode serves static web shell `/` without auth while strictly refusing `/api/ws`, `/api/photos/*`, `/api/import/*`, `/api/backup/*`, `/api/admin/*` with `401`.
  - `tailscale` mode continues returning `401`/`403` on `/` and `404` on `/api/auth/login/*` and `/api/auth/logout`.
- `test/identity/loopback.test.ts`: `oidc` mode allows non-loopback `0.0.0.0` without `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1`, while `tailscale` mode still refuses.
- `test/identity/isolation.test.ts`: enforces request cookie/header reading stays strictly inside `apps/server/src/identity/**`.
- `test/ws/access-messages.test.ts`: Admin `createInviteLink`, `listAccess` includes `inviteLinks`, `revokeInviteLink` works and broadcasts; Editor is refused `createInviteLink` and `revokeInviteLink` with `forbidden`.

## Edge cases (each needs a test)
- Replaying the same OIDC `state` + `code` callback a second time fails cleanly (single-use transaction).
- Revoking a user while they hold an active OIDC session + open WebSocket immediately closes the WebSocket AND subsequent HTTP requests with their session cookie return `401`.

## Human checks
none

## Out of scope
- Web Sign-in screen & Settings invite-link UI (`T-147`) and deployment docs (`T-148`).
