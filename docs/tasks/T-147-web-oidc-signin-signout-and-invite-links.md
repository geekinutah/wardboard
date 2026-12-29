# T-147: Web sign-in screen, sign-out, and Settings invite links

## Context

`SPEC.md` §10 and §16 (Milestone 9) add optional native OpenID Connect sign-in (`WARDBOARD_AUTH_MODE=oidc`, Google primary + optional Sign in with Apple) with single-use expiring invite links, while keeping `WARDBOARD_AUTH_MODE=tailscale` as the unchanged default with zero login screen.

`T-145` and `T-146` shipped the complete server foundation and protocol endpoints:
- `GET /api/auth/config` → `200 { mode: 'tailscale' | 'oidc', providers: ('google' | 'apple')[] }`
- `GET /api/auth/session` → `200 { mode, user: { id, login, displayName, role } }` | `401 {"error":"unauthenticated"}` | `403 {"error":"forbidden"}`
- `GET /api/auth/login/:provider` (optional `?invite=<token>`) → `302` redirect to provider; callbacks redirect to `/` on success or `/?auth_error=<uninvited|revoked|invalid_invite|already_bound|auth_failed>` on failure
- `POST /api/auth/logout` (same-origin) → `200 {"ok":true}`, clears session cookie, revokes SQLite session, closes the user's WebSockets
- WebSocket Admin access messages: `listAccess` and `broadcastAccess()` include `inviteLinks: readonly InviteLink[]`; `createInviteLink` (`{ type: 'createInviteLink', requestId, label, ttlSeconds? }`) replies `{ type: 'inviteLinkCreated', requestId, link, token, url }`; `revokeInviteLink` (`{ type: 'revokeInviteLink', requestId, linkId }`) replies `{ type: 'accessUpdated', requestId }`.

This task implements the web client UX for OIDC sign-in/sign-out, invite-link redemption (`/invite/<token>`), and Admin invite-link management in Settings.

## Scope

**May change:**
- `apps/web/src/features/auth/**` (new)
- `apps/web/src/features/settings/**`
- `apps/web/src/features/phone-shell/**`
- `apps/web/src/shell/navigation.ts`
- `apps/web/src/shell/SettingsRoute.tsx`
- `apps/web/src/shell/BoardShell.tsx`
- `apps/web/src/shell/PhoneApp.tsx`
- `apps/web/src/shell/settings-route.css`
- `apps/web/src/shell/settings-route.test.tsx`
- `apps/web/src/shell/board-shell.test.tsx`
- `apps/web/src/shell/phone-app.test.tsx`
- `apps/web/src/sync/protocol.ts`
- `apps/web/src/sync/client.ts`
- `apps/web/src/sync/client.test.ts`
- `apps/web/src/sync/react.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/App.test.tsx`
- `apps/web/src/main.tsx`
- `apps/web/src/app.css`
- `apps/web/e2e/oidc-auth.spec.ts` (new)
- `apps/web/e2e/gui/auth.capture.ts` (new)
- `apps/web/e2e/gui/settings.capture.ts`

**Must not change:**
- `apps/server/**`
- `packages/**`
- `docker/**`
- `docs/**`
- `scripts/**`
- Existing unit tests must not be deleted, skipped, or weakened (notably `apps/web/src/App.test.tsx`'s `default health client calls /api/health` assertion on `<App />`).

## Requirements

1. **Auth client and `AuthGate` (`apps/web/src/features/auth/**`, `apps/web/src/main.tsx`, `apps/web/src/App.tsx`):**
   - Wrap `<App />` in `<AuthGate>` inside `Root` (`apps/web/src/main.tsx`) so real browser runs check `GET /api/auth/config` before mounting `<App />` (`<SyncProvider>`), while direct unit renders of `<App />` default to `authMode="tailscale"` (preserving every existing `<App />` test unchanged).
   - Keep `/__preview/*` and `/__gallery` directly accessible (when `VITE_DISABLE_PREVIEWS !== '1'`) without OIDC gating.
   - When `GET /api/auth/config` returns `{ mode: 'tailscale', providers: [] }` (or fails cleanly in an unmocked jsdom test without an auth server), render `<App authMode="tailscale" />` immediately with zero sign-in screen and zero Sign out controls.
   - When `GET /api/auth/config` returns `{ mode: 'oidc', providers }`:
     - Parse `/invite/<token>` from `window.location.pathname` and `auth_error` from `window.location.search`.
     - If on `/invite/<token>`, check `GET /api/auth/session`: if already signed in (`200`), still either navigate to `/` or render a clear signed-in notice; if unauthenticated (`401`), render `<SignInPage>` in invite-link mode WITHOUT opening a WebSocket, passing `?invite=<token>` to `/api/auth/login/<provider>?invite=<encodedToken>`.
     - Otherwise check `GET /api/auth/session`:
       - `200`: strip any stale `?auth_error=...` query param cleanly via `history.replaceState` and render `<App authMode="oidc" onSignOut={...} onAuthForbidden={...} />`.
       - `401`: render `<SignInPage>` without opening a WebSocket.
       - `403`: render `<SignInPage>` with a clear access-required/revoked alert and a **Sign out** action to clear the cookie and try another account.
     - If while signed in (in `oidc` mode) the WebSocket enters `forbidden` (e.g. session expired or admin revoked access), re-check `GET /api/auth/session` and transition back to `<SignInPage>` if `401` or `403`.

2. **`SignInPage` UX & Accessibility (`apps/web/src/features/auth/SignInPage.tsx`, `auth.css`, `preview.tsx`):**
   - Uses existing WardBoard design tokens (`docs/design/tokens.css`, calm editorial light surface, clear focus rings, high contrast, ≥ 44px × 44px touch targets on all buttons/links, zero horizontal overflow at 390px phone and 1440px desktop).
   - Displays WardBoard brand mark and single `<h1>` ("Sign in to WardBoard").
   - When an invite token is present (`/invite/<token>`), shows a clear contextual banner explaining the user has been invited to WardBoard and should sign in with their Google or Apple account to accept.
   - Shows a clear, human-readable `role="alert"` message for each `auth_error` code (`uninvited`, `revoked`, `invalid_invite`, `already_bound`, `auth_failed`, plus safe fallback for unknown codes; never reflects raw untrusted query values into HTML/text).
   - Renders provider sign-in controls strictly matching configured `providers`:
     - `'google'` → **Sign in with Google** link (`<a href="/api/auth/login/google">` or `...?invite=<encoded>`)
     - `'apple'` → **Sign in with Apple** link (`<a href="/api/auth/login/apple">` or `...?invite=<encoded>`)
     - Never renders a provider button that is not in `providers`.
   - Includes a brief privacy note that WardBoard never asks for a Church account password.
   - Register `apps/web/src/features/auth/preview.tsx` so `/__preview/auth` lets developers and GUI capture inspect Google-only, Google + Apple, Invite link, and error states.

3. **Sign-out control (OIDC mode only):**
   - Calls `POST /api/auth/logout` (credentials included), stops/unmounts the active sync session, and transitions to `<SignInPage>` (navigating away from `/settings` to `/`).
   - Shown ONLY when `authMode === 'oidc'`, never when `authMode === 'tailscale'`:
     - In desktop `BoardShell` header alongside account/Settings.
     - In `SettingsPage` (accessible on both desktop and phone, ≥ 44px touch target).

4. **Sync protocol & Settings Invite Links (`apps/web/src/sync/**`, `apps/web/src/features/settings/**`, `apps/web/src/shell/SettingsRoute.tsx`):**
   - Extend `AccessDirectory` / `AccessData` with `inviteLinks: readonly AccessInviteLink[]` (`id`, `label`, `createdBy`, `createdAt`, `expiresAt`, `usedAt`, `usedByUserId`, `revokedAt`), defaulting gracefully to `[]` if omitted by older callers/fixtures.
   - Add `createInviteLink(label: string, ttlSeconds?: number)` and `revokeInviteLink(linkId: string)` to `SyncClient` (`createInviteLink` → waits for `inviteLinkCreated` returning `{ ok: true, link, token, url }`; `revokeInviteLink` → waits for `accessUpdated`), and wire them through `SettingsRoute` into `SettingsPage`.
   - In `SettingsPage` → **People & access** (for Admins, alongside email/login invitations):
     - Add an **Invite links** subsection explaining single-use expiring links (recommended for Apple "Hide My Email" or any counselor whose sign-in email isn't known ahead of time).
     - Form with labeled input (e.g. `"Invite label"`, placeholder `"First Counselor"`) and **Create invite link** button (≥ 44px touch target).
     - Upon creation, display the one-time shareable URL in a prominent callout with a read-only input/code block, a **Copy link** button (using `navigator.clipboard.writeText` with visible `"Copied"` feedback and graceful fallback if clipboard is unavailable), and a reminder that the full link is shown only once.
     - List existing invite links showing label, status badge (`Active`, `Used`, `Expired`, `Revoked`), expiry date, and a **Revoke** button for active links (disabled while pending; ≥ 44px touch target; zero horizontal overflow at 390px phone).
     - Keep `SettingsPreview` (`apps/web/src/features/settings/preview.tsx`) interactive with sample active/used invite links and optional OIDC Sign out toggle for GUI verification.

5. **Real-server Playwright E2E and Mandatory GUI Verification:**
   - Add `apps/web/e2e/oidc-auth.spec.ts` that spins up a real local mock OIDC IdP + real WardBoard server in `WARDBOARD_AUTH_MODE=oidc` (using ephemeral localhost ports, zero external network calls, fictional users only) and verifies in a real browser:
     - Unauthenticated `/` shows Sign-in screen (no board leak, no WS error loop).
     - Clicking **Sign in with Google** completes the real OIDC redirect flow, sets the cookie, and loads the WardBoard shell as the initial Admin.
     - Admin opens Settings → People & access, creates an invite link for `"First Counselor"`, copies the `/invite/<token>` URL.
     - In a fresh browser context, opening `/invite/<token>` shows the invite banner, signing in via mock OIDC redeems the single-use invite link and lands on the board as an Editor.
     - Reusing the same `/invite/<token>` in a third context redirects to `/?auth_error=invalid_invite` and displays the error alert.
     - Clicking **Sign out** calls `POST /api/auth/logout`, returns to the Sign-in screen, and reloading `/` remains signed out.
   - Add `apps/web/e2e/gui/auth.capture.ts` and update `apps/web/e2e/gui/settings.capture.ts` to capture Sign-in states (Google-only, Google+Apple, invite banner, error alert) and Settings Invite Links across desktop (`1440×900`), phone Chromium (`390×844`), and phone WebKit (`390×844`), asserting zero horizontal overflow and ≥ 44px buttons. Visually inspect every captured PNG via `read_file`.

## Acceptance Criteria

1. `pnpm --filter web test` passes with new unit tests (Red-before-Green) covering `AuthGate`, `SignInPage` (providers, invite token URL encoding, every `auth_error` code, XSS-safe unknown error fallback, `403` state), `SyncClient` (`createInviteLink`, `revokeInviteLink`, `inviteLinks` parsing), `SettingsPage` invite-link creation/copy/revoke + Sign out visibility (`oidc` vs `tailscale`), and `BoardShell` Sign out visibility (`oidc` vs `tailscale`).
2. `pnpm --filter web exec playwright test --config e2e/playwright.config.ts e2e/oidc-auth.spec.ts` passes across all configured projects.
3. `pnpm --filter web run gui:capture -- auth.capture.ts settings.capture.ts` succeeds and every captured PNG is visually inspected with zero defects (no clipping, no overlap, no horizontal overflow on 390px phone, ≥ 44px touch targets).
4. `./scripts/verify.sh` exits 0 (including all unit tests, typecheck, lint, Playwright e2e, and Docker smoke).
