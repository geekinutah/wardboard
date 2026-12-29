# Deploying WardBoard on a Mac Studio

Install, upgrade, back up, restore, and tear down WardBoard on the Mac Studio. The only network path in is Tailscale.

## What this is

WardBoard runs as a container on OrbStack. The app port is published on the host loopback interface only. `tailscale serve` is the single entry point and injects the identity headers (for example `Tailscale-User-Login`). The server refuses direct or unauthenticated traffic (401) and traffic without a role (403). Never use `tailscale funnel`, and never publish the port to the LAN.

### Authentication modes

WardBoard supports two production authentication modes via `WARDBOARD_AUTH_MODE`:

- **Tailscale (default, `WARDBOARD_AUTH_MODE=tailscale`)**: The Mac Studio / private-tailnet setup described above, where `tailscale serve` forwards authenticated tailnet traffic to loopback with no login screen or session cookies.
- **Hosted OIDC (`WARDBOARD_AUTH_MODE=oidc`)**: For hosted or non-Tailscale deployments behind an HTTPS reverse proxy (such as Caddy, Nginx, Cloudflare Tunnel, or Railway/Fly.io/Render TLS termination) forwarding to `127.0.0.1:8080`. Users sign in via native OpenID Connect with **Google** (primary, free) and optional **Sign in with Apple**, backed by SQLite `HttpOnly` session cookies and email invitations or single-use expiring invite links.

Church accounts (`id.churchofjesuschrist.org`) are **not** used for WardBoard sign-in because Church OIDC is closed to third-party applications and WardBoard never handles or proxies Church credentials.

## Prerequisites

- OrbStack is running.
- Tailscale is signed in and connected on the host (`tailscale status`).
- HTTPS is enabled in the tailnet. The first `tailscale serve` run may present a consent URL — visit it once from a signed-in device.
- A clone of this repo.

### Hosted OIDC (optional)

If deploying in hosted OIDC mode (`WARDBOARD_AUTH_MODE=oidc`) instead of Tailscale:

- An HTTPS domain and reverse proxy (Caddy, Nginx, Cloudflare Tunnel, or platform TLS termination) terminating TLS in front of loopback `127.0.0.1:8080`, forwarding the `Host` header and WebSocket `Upgrade` / `Connection` headers.
- A Google Cloud OAuth 2.0 Web Application client for Google sign-in.
- Optionally, an Apple Developer **Services ID** and Sign in with Apple `.p8` private key (plus Team ID and Key ID) if you also want Sign in with Apple.

## First install

From the repository root, copy the sample env and edit both values, then start the stack and publish it on the tailnet:

```sh
cp docker/.env.example docker/.env   # edit both values
cd docker && docker compose up -d --build
docker compose ps                    # wait for "healthy"
tailscale serve --bg --yes localhost:8080
```

`WARDBOARD_BASE_URL` is this machine's MagicDNS name from `tailscale status`: `https://<machine-hostname>.<tailnet>.ts.net`, with no trailing slash. `WARDBOARD_INITIAL_ADMIN_LOGIN` is the `Tailscale-User-Login` your device presents (Tailscale admin console → your account). On first start that login becomes the first admin. On later starts it is a no-op once an admin exists. Leave it set: compose always passes the variable through, and a set-but-empty value is a config error.

`--bg` is mandatory (without it the serve handler dies when the terminal closes). The serve target must match `WARDBOARD_PORT` if that is changed (8080 by default). On macOS the app-installed CLI needs no `sudo`.

### Hosted OIDC setup (Google & optional Apple)

To deploy with native OIDC sign-in behind an HTTPS reverse proxy instead of `tailscale serve`:

1. **Google Cloud Console:** Create an OAuth 2.0 Client ID of type **Web application**. Register the exact **Authorized redirect URI**:
   `<WARDBOARD_BASE_URL>/api/auth/callback/google` (no trailing slash). Copy the Client ID (`WARDBOARD_GOOGLE_CLIENT_ID`) and Client Secret (`WARDBOARD_GOOGLE_CLIENT_SECRET`).
2. **Optional — Sign in with Apple:** In Apple Developer, create a **Services ID** (`WARDBOARD_APPLE_CLIENT_ID`), enable Sign in with Apple, and register your domain and the exact **Return URL**:
   `<WARDBOARD_BASE_URL>/api/auth/callback/apple`. Create a Sign in with Apple key (`WARDBOARD_APPLE_KEY_ID`), download the `.p8` PEM file, format it onto one line using literal `\n` escapes for `WARDBOARD_APPLE_PRIVATE_KEY`, and note your Apple **Team ID** (`WARDBOARD_APPLE_TEAM_ID`).
3. **Configure `docker/.env` and reverse proxy:** Copy `docker/.env.example` to `docker/.env` and set `WARDBOARD_AUTH_MODE=oidc`, `WARDBOARD_BASE_URL=https://<your-domain>` (no trailing slash), `WARDBOARD_INITIAL_ADMIN_LOGIN=<your-google-or-apple-email>`, and your Google (and optional Apple) credentials. Optionally set `WARDBOARD_SESSION_TTL_SECONDS` (default `1209600`, 14 days). Start the stack with `cd docker && docker compose up -d --build`, wait for `docker compose ps` to report `healthy`, and point your HTTPS reverse proxy to `http://127.0.0.1:8080` (or your `WARDBOARD_PORT`), preserving `Host` and WebSocket `Upgrade` headers.

## Verify install

(a) From a second signed-in tailnet device (a laptop or a phone), open `https://<machine>.<tailnet>.ts.net/` — the shell loads.

(b) On the host, `curl -s http://127.0.0.1:8080/` returns exactly `{"error":"unauthenticated"}`. If you changed `WARDBOARD_PORT`, use that port instead of 8080.

(c) From the tailnet device, `curl -s https://<machine>.<tailnet>.ts.net/api/health` returns `{"status":"ok"}`.

Note: until the app ships people & access (T-022), every signed-in tailnet user passes the identity gate and the admin variable is inert.

### Hosted OIDC verification

(a) `curl -s https://<your-domain>/api/auth/config` returns `{"mode":"oidc","providers":["google"]}` (and includes `"apple"` when Apple is configured).

(b) Opening `https://<your-domain>/` in a browser displays the WardBoard sign-in screen with the configured provider button(s).

(c) Signing in with the `WARDBOARD_INITIAL_ADMIN_LOGIN` account creates the first Admin and opens the board.

## Counselor access

Each counselor needs a signed-in Tailscale device on the tailnet (human setup: tailnet membership or machine sharing) and an invitation in the app as admin. Do not tag their devices: tagged-device traffic carries no identity headers and 401s forever.

### Hosted OIDC (email invite or single-use invite link)

In hosted OIDC mode, an admin can add each counselor in two ways:

- **Email invitation:** Invite the counselor's verified Google or Apple email in **Settings → People & access**. When they sign in with that matching verified email, their account is bound automatically.
- **Single-use invite link:** In **Settings → People & access → Invite links**, create a single-use, expiring invite link and share it directly with the counselor. This is recommended — and required — when a counselor uses Apple **"Hide My Email"** (which presents a private relay address) or signs in with a different email than the one you know. Once redeemed, access is bound to their immutable `(provider, subject)` identity.

## Upgrade

Back up first (see Backup), including one archive taken right before the upgrade. Then:

```sh
git pull
cd docker && docker compose build && docker compose up -d
```

Migrations run automatically at startup. Re-verify: `docker compose ps` shows healthy, then open the URL from a tailnet device. Leave the existing serve config in place unless `WARDBOARD_PORT` changed; if it did, update the serve target to match.

## Backup

This is the volume-level disaster-recovery path. It still applies alongside in-app backup and restore, for when the app itself cannot start.

```sh
cd docker && docker compose stop       # quiesce first — never tar a live WAL database
mkdir -p ~/wardboard-backups
docker run --rm -v wardboard_wardboard-data:/data \
  -v ~/wardboard-backups:/backup alpine:3 \
  tar -czf /backup/wardboard-$(date +%Y%m%d-%H%M%S).tar.gz -C /data .
docker compose up -d
```

The archive is the whole `/data` tree (SQLite database `wardboard.sqlite` plus WAL sidecars, photos, settings). Stopping first is required: a tar of a live WAL database can be corrupt.

Keep 7 daily archives, plus one taken right before every upgrade and before the first real-data import. Backups contain real member data: keep them in `~/wardboard-backups` on the host — never inside the repo checkout, never in a shared or public location.

Prefer the app's Settings → Backup & restore for routine backups; keep this procedure for disaster recovery.

## Restore

Validate the archive before touching the live volume. The pre-restore snapshot preserves the previous working state. Set `<stamp>` to the archive you are restoring. `set -e` stops the script on the first failed command, before the live volume is replaced and before the unpack directory is removed.

```sh
set -e
cd docker && docker compose stop
ARCHIVE=~/wardboard-backups/wardboard-<stamp>.tar.gz
TMP=$(mktemp -d)
tar -xzf "$ARCHIVE" -C "$TMP"                    # 1. unpack outside the live volume
docker run --rm -v "$TMP:/data" node:26.12-slim node -e \
  'const { DatabaseSync } = require("node:sqlite");
   const db = new DatabaseSync("/data/wardboard.sqlite");
   const row = db.prepare("PRAGMA integrity_check").get();
   console.log(row);
   if (row?.integrity_check !== "ok") process.exit(1);'   # 2. expect { integrity_check: 'ok' }; exits non-zero otherwise
docker run --rm -v wardboard_wardboard-data:/data -v ~/wardboard-backups:/backup alpine:3 \
  sh -c 'mkdir -p /backup && tar -czf /backup/wardboard-pre-restore-$(date +%Y%m%d-%H%M%S).tar.gz -C /data .'   # 3. snapshot current state into ~/wardboard-backups
IMAGE=$(docker compose config --images)          # 4. swap contents via the app image (the wardboard user exists there)
docker run --rm --user root --entrypoint sh -v wardboard_wardboard-data:/data -v "$TMP:/new" "$IMAGE" \
  -c 'find /data -mindepth 1 -delete && tar -cf - -C /new . | tar -xf - -C /data && chown -R wardboard /data'
docker compose up -d                             # 5. verify: healthy, then open the app from a tailnet device
rm -rf "$TMP"
```

Stop at step 2 unless the printed result is `{ integrity_check: 'ok' }`. The check opens `wardboard.sqlite` in the unpacked tree. The archive is the whole `/data` tree, so WAL sidecars beside that file are what the check reads. Step 3 writes `wardboard-pre-restore-<stamp>.tar.gz` into `~/wardboard-backups`, not into `$TMP`, so the swap of `$TMP` cannot copy that snapshot into `/data`. The swap runs as root via the app image (the `wardboard` user exists there) and `chown`s the volume to that user so the non-root server can write. `rm -rf "$TMP"` removes only the unpack directory.

Verify the container is healthy (`docker compose ps`), then open the app from a tailnet device. Never delete the pre-restore snapshot until the restored app has been verified working from a tailnet device.

## Teardown

Stop the container and keep the data volume:

```sh
cd docker && docker compose down
```

`docker compose down -v` deletes all data — back up first. Remove the serve endpoint with `tailscale serve --https=443 localhost:8080 off`, or `tailscale serve reset` to clear every serve config. Keep the last backup in `~/wardboard-backups`.

## Troubleshooting

| Symptom | What to do |
|---|---|
| Everything returns 401 (`{"error":"unauthenticated"}`) | The request is not from a signed-in tailnet user via the serve URL. Check `tailscale status`. A tagged device has no identity headers. Hitting the host or LAN port directly also returns 401. |
| Everything returns 403 while signed in | The login is not in the user list (invite in the app as admin), or the first start did not have `WARDBOARD_INITIAL_ADMIN_LOGIN` set. |
| The page loads but boards do not sync | `WARDBOARD_BASE_URL` is wrong. The client derives the WebSocket endpoint from it, so the value must match the browser's address bar exactly. |
| The container is unhealthy or refuses to start | Run `docker compose logs --tail 100 wardboard`. A bad `WARDBOARD_BASE_URL` or port refuses startup by design. |
| `tailscale serve` shows a consent page | HTTPS is not yet enabled in the tailnet. Open the consent URL once from a signed-in device. |
| The host port is already in use | Change `WARDBOARD_PORT` in `docker/.env` and the serve target together. |
| OrbStack not running | Every `docker` and `compose` command fails on the socket. Start OrbStack. |
| OIDC sign-in fails with a redirect URI mismatch | Verify the provider's Authorized redirect URI / Return URL matches `WARDBOARD_BASE_URL` exactly with no trailing slash: `<WARDBOARD_BASE_URL>/api/auth/callback/google` for Google or `<WARDBOARD_BASE_URL>/api/auth/callback/apple` for Apple. |
| Container refuses to start with `WARDBOARD_AUTH_MODE=oidc` | `WARDBOARD_AUTH_MODE=oidc` requires at least one complete provider (both Google env vars, or all four Apple env vars) and a positive integer `WARDBOARD_SESSION_TTL_SECONDS` (default `1209600`, max `7776000`). Check `docker compose logs --tail 100 wardboard`. |
| Sign-in redirects with `uninvited`, `invalid_invite`, or `already_bound` | `uninvited`: the email is not invited — invite it in Settings or issue a single-use link under **Settings → People & access → Invite links** (required for Apple "Hide My Email"). `invalid_invite`: the invite link is malformed, expired, revoked, or already redeemed — create a new one. `already_bound`: that OIDC identity or user record is already bound to a different account. |
| OIDC sign-in loops or Apple callback fails | Serve WardBoard over HTTPS with `WARDBOARD_BASE_URL=https://...`. Browsers require HTTPS for `Secure` session cookies and for the `SameSite=None; Secure` transaction cookie used by Apple's cross-site `POST /api/auth/callback/apple` callback. |
