# T-148: Hosted OIDC deployment docs and Docker env config

## Context

`SPEC.md` §10 and §16 (Milestone 9) add optional native OpenID Connect sign-in (`WARDBOARD_AUTH_MODE=oidc`, Google primary + optional Sign in with Apple) alongside the default Tailscale mode (`WARDBOARD_AUTH_MODE=tailscale`).

`T-145` and `T-146` shipped the server config (`WARDBOARD_AUTH_MODE`, `WARDBOARD_GOOGLE_CLIENT_ID`, `WARDBOARD_GOOGLE_CLIENT_SECRET`, `WARDBOARD_APPLE_CLIENT_ID`, `WARDBOARD_APPLE_TEAM_ID`, `WARDBOARD_APPLE_KEY_ID`, `WARDBOARD_APPLE_PRIVATE_KEY`, `WARDBOARD_SESSION_TTL_SECONDS`) and OIDC endpoints (`/api/auth/callback/google`, `/api/auth/callback/apple`, etc.).

This task wires the optional OIDC environment variables through `docker/compose.yaml` and `docker/.env.example`, documents hosted HTTPS OIDC deployment in `docs/deploy.md` and `README.md`, and adds structural tests verifying both Tailscale (default) and hosted OIDC configuration without breaking or weakening any existing deployment/Docker tests.

## Scope

**May change:**
- `docker/compose.yaml`
- `docker/.env.example`
- `docs/deploy.md`
- `README.md`
- `scripts/deploy.test.mjs`
- `scripts/docker.test.mjs`

**Must not change:**
- `apps/**`
- `packages/**`
- `tools/**`
- `docker/Dockerfile`
- `scripts/verify.sh`
- `scripts/docker-smoke.sh`
- Existing tests in `scripts/deploy.test.mjs` and `scripts/docker.test.mjs` must not be deleted, skipped, or weakened.

## Requirements

1. **`docker/compose.yaml`:**
   - Preserve every existing invariant verified by `scripts/deploy.test.mjs` and `scripts/docker.test.mjs`:
     - `name: wardboard`
     - loopback-only port binding (`127.0.0.1:${WARDBOARD_PORT:-8080}:8080`)
     - required `WARDBOARD_BASE_URL: ${WARDBOARD_BASE_URL}` (no fallback)
     - required `WARDBOARD_INITIAL_ADMIN_LOGIN: ${WARDBOARD_INITIAL_ADMIN_LOGIN}` (no fallback)
     - `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK: "1"` (or configurable via `${WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK:-1}` — note: in `oidc` mode the server ignores Tailscale headers anyway, keeping `"1"` or `${...:-1}` preserves Tailscale default cleanly; check `scripts/deploy.test.mjs` and `scripts/docker.test.mjs`!)
     - container hardening (`cap_drop: ALL`, `no-new-privileges:true`, `read_only: true`, `tmpfs: /tmp`), `wardboard-data:/data`, `restart: unless-stopped`.
   - Pass through optional OIDC environment variables with safe empty/default fallbacks so Tailscale deployments require zero extra variables:
     - `WARDBOARD_AUTH_MODE: ${WARDBOARD_AUTH_MODE:-tailscale}`
     - `WARDBOARD_GOOGLE_CLIENT_ID: ${WARDBOARD_GOOGLE_CLIENT_ID:-}`
     - `WARDBOARD_GOOGLE_CLIENT_SECRET: ${WARDBOARD_GOOGLE_CLIENT_SECRET:-}`
     - `WARDBOARD_APPLE_CLIENT_ID: ${WARDBOARD_APPLE_CLIENT_ID:-}`
     - `WARDBOARD_APPLE_TEAM_ID: ${WARDBOARD_APPLE_TEAM_ID:-}`
     - `WARDBOARD_APPLE_KEY_ID: ${WARDBOARD_APPLE_KEY_ID:-}`
     - `WARDBOARD_APPLE_PRIVATE_KEY: ${WARDBOARD_APPLE_PRIVATE_KEY:-}`
     - `WARDBOARD_SESSION_TTL_SECONDS: ${WARDBOARD_SESSION_TTL_SECONDS:-1209600}` (explicit 14-day default matching `DEFAULT_SESSION_TTL_SECONDS` in `apps/server/src/config.ts`, because `parseSessionTtl` rejects an empty string `""`)

2. **`docker/.env.example`:**
   - Keep `WARDBOARD_BASE_URL` and `WARDBOARD_INITIAL_ADMIN_LOGIN` as the ONLY uncommented `KEY=VALUE` lines, with `<...>` placeholders (strictly preserving `scripts/deploy.test.mjs`'s `.env.example` test).
   - Add clearly commented sections for:
     - `WARDBOARD_AUTH_MODE=oidc` (default `tailscale`)
     - Google OIDC (`WARDBOARD_GOOGLE_CLIENT_ID`, `WARDBOARD_GOOGLE_CLIENT_SECRET`) with note about callback URL `<WARDBOARD_BASE_URL>/api/auth/callback/google`
     - Optional Sign in with Apple (`WARDBOARD_APPLE_CLIENT_ID`, `WARDBOARD_APPLE_TEAM_ID`, `WARDBOARD_APPLE_KEY_ID`, `WARDBOARD_APPLE_PRIVATE_KEY` with single-line `\n`-escaped PEM format) with note about callback URL `<WARDBOARD_BASE_URL>/api/auth/callback/apple`
     - Optional `WARDBOARD_SESSION_TTL_SECONDS` (default 14 days / `1209600`).
   - Include zero real credentials or real emails (only `<...>` placeholders).

3. **`docs/deploy.md`:**
   - Keep all 10 top-level `## ` headings in the exact contract order tested by `scripts/deploy.test.mjs` (`What this is`, `Prerequisites`, `First install`, `Verify install`, `Counselor access`, `Upgrade`, `Backup`, `Restore`, `Teardown`, `Troubleshooting`), and keep every existing Tailscale runbook assertion intact!
   - Use `###` subsections under the relevant sections to document hosted HTTPS OIDC deployment clearly and accurately:
     - Under `## What this is`: explain both authentication modes — **Tailscale (default, `WARDBOARD_AUTH_MODE=tailscale`)** and **Hosted OIDC (`WARDBOARD_AUTH_MODE=oidc`)** behind an HTTPS reverse proxy (Caddy, Nginx, Cloudflare Tunnel, Railway/Fly.io/Render TLS termination), noting why Church accounts are not used and that only Google (and optionally Apple) OIDC + single-use invite links are used.
     - Under `## Prerequisites`: add a `### Hosted OIDC (optional)` list covering an HTTPS domain/reverse proxy terminating TLS in front of loopback `127.0.0.1:8080` (forwarding `Host` and WebSocket `Upgrade`), a Google Cloud OAuth 2.0 Web Client, and optionally an Apple Developer Services ID + `.p8` key.
     - Under `## First install`: add a `### Hosted OIDC setup (Google & optional Apple)` subsection with step-by-step instructions:
       1. Google Cloud Console: create an OAuth 2.0 Web Application client and register the exact Authorized redirect URI `<WARDBOARD_BASE_URL>/api/auth/callback/google`.
       2. Optional Sign in with Apple: create a Services ID (`WARDBOARD_APPLE_CLIENT_ID`), configure Return URL `<WARDBOARD_BASE_URL>/api/auth/callback/apple`, create a Sign in with Apple key (`WARDBOARD_APPLE_KEY_ID`, `.p8` PEM formatted with `\n` escapes for `WARDBOARD_APPLE_PRIVATE_KEY`), and note `WARDBOARD_APPLE_TEAM_ID`.
       3. Configure `docker/.env` with `WARDBOARD_AUTH_MODE=oidc`, `WARDBOARD_BASE_URL=https://<your-domain>`, `WARDBOARD_INITIAL_ADMIN_LOGIN=<your-google-or-apple-email>`, and provider credentials; point your HTTPS reverse proxy to `http://127.0.0.1:8080`.
     - Under `## Verify install`: add brief OIDC verification steps (`GET /api/auth/config` returns `mode: "oidc"` and configured providers, opening `/` shows the sign-in screen, signing in as initial admin opens the board).
     - Under `## Counselor access`: add a `### Hosted OIDC (email invite or single-use invite link)` subsection explaining both email invitations and Settings → People & access → **Invite links** (required/recommended when a counselor uses Apple "Hide My Email" or signs in with a different email).
     - Under `## Troubleshooting`: add OIDC rows (redirect URI mismatch, `WARDBOARD_AUTH_MODE=oidc` startup refusal when no provider is configured, `uninvited` / `invalid_invite` / `already_bound` errors, HTTPS requirement for `Secure` session cookies and Apple `SameSite=None` callback).

4. **`README.md`:**
   - Update the summary line and `## Run with Docker` section to mention both deployment modes: Tailscale (default) and optional hosted HTTPS OIDC (`WARDBOARD_AUTH_MODE=oidc`, Google + optional Sign in with Apple), linking to `docs/deploy.md`.

5. **Structural tests (`scripts/deploy.test.mjs`, `scripts/docker.test.mjs`):**
   - Add new tests (Red-before-Green, without weakening any existing test) asserting:
     - `docker/compose.yaml` passes through `WARDBOARD_AUTH_MODE` defaulting to `tailscale`, `WARDBOARD_SESSION_TTL_SECONDS` defaulting to `1209600`, and all 6 optional Google/Apple OIDC variables with empty `:-` fallbacks (never hardcoded secrets).
     - `docker/.env.example` documents `WARDBOARD_AUTH_MODE`, `WARDBOARD_GOOGLE_CLIENT_ID`, `WARDBOARD_GOOGLE_CLIENT_SECRET`, `WARDBOARD_APPLE_CLIENT_ID`, `WARDBOARD_APPLE_TEAM_ID`, `WARDBOARD_APPLE_KEY_ID`, `WARDBOARD_APPLE_PRIVATE_KEY`, and `WARDBOARD_SESSION_TTL_SECONDS` as commented entries with placeholders only.
     - `docs/deploy.md` documents `WARDBOARD_AUTH_MODE=oidc`, `/api/auth/callback/google`, `/api/auth/callback/apple`, reverse-proxy HTTPS termination, single-use invite links (including Apple "Hide My Email"), and OIDC troubleshooting, while preserving the 10-heading contract order.
     - `README.md` mentions `WARDBOARD_AUTH_MODE=oidc` and links to `docs/deploy.md`.

## Acceptance Criteria

1. `node --test scripts/deploy.test.mjs scripts/docker.test.mjs` passes with new structural tests failing before the doc/config edits (Red-before-Green) and passing after, plus a mutation check proving the new structural checks catch a realistic defect (e.g., missing callback path or dropped compose env passthrough).
2. `./scripts/verify.sh` exits 0 (including Docker smoke build & run against the updated `docker/compose.yaml` context).
