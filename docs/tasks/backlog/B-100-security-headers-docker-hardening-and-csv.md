# B-100: Missing HTTP defense-in-depth headers, Docker trust flag and .dockerignore leaks, container hardening, and CSV formula injection

**Priority:** P2  
**Area:** server / docker security  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-135

## Finding

Several defense-in-depth security hardening gaps span the HTTP server, Docker configuration, and CSV export:

1. **Missing HTTP security headers (`apps/server/src/server.ts:79-88, 189-221`):** Responses set only `X-Content-Type-Options: nosniff` (and omit it on raw WS upgrade rejections). There is no `Content-Security-Policy` (with `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, or `Cache-Control: no-store` on authenticated HTML (`/index.html`). Under ambient Tailscale auth (no `SameSite` cookie barrier), another webpage open in a tailnet browser can frame WardBoard for clickjacking. (Similarly, `GET /api/admin/backup` is an ambiently authenticated GET download.)
2. **`WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` baked into image (`docker/Dockerfile:55-56`):** Baking this into image `ENV` rather than `docker/compose.yaml` means any standalone `docker run -p 8080:8080` fails open to trivial `Tailscale-User-Login` header spoofing.
3. **`.dockerignore` omits `docker/.env` and `.DS_Store` (`.dockerignore:10`, `docs/deploy.md:20`, `docker/Dockerfile:17`):** Bare `.env` in BuildKit `.dockerignore` matches only root `.env`, not `docker/.env` (the path `docs/deploy.md` instructs operators to create). `**/.DS_Store`, `*.local`, `staging/`, and `coverage/` are also missing, allowing them into the build context via `COPY . .`.
4. **Minimal container hardening (`docker/compose.yaml:4-19`):** `compose.yaml` omits `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, and `read_only: true` + `tmpfs: [/tmp]`.
5. **CSV formula injection (`apps/web/src/features/summary/csv.ts:20-25`):** `csvField` does not neutralize leading spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`) in member names or custom calling titles exported to CSV (CWE-1236).

## Risk

Weakens defense-in-depth around ambiently authenticated Tailscale sessions, container builds/runtime isolation, and exported summary spreadsheets.

## Direction

- Add `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` headers in `apps/server/src/server.ts` (including upgrade rejection responses).
- Move `WARDBOARD_TRUST_IDENTITY_HEADERS_ON_NON_LOOPBACK=1` from `docker/Dockerfile` into `docker/compose.yaml`, add container hardening flags, and update `.dockerignore` with `**/.env`, `**/.env.*`, `**/.DS_Store`, `staging/`, and `coverage/` (asserting exclusion in `scripts/docker-smoke.sh`).
- Neutralize formula-triggering leading characters in `apps/web/src/features/summary/csv.ts`.

## Evidence

- `apps/server/src/server.ts:79-88, 189-221`, `apps/server/src/backup/http.ts:112-128`
- `docker/Dockerfile:17, 55-56`, `docker/compose.yaml:4-19`, `.dockerignore:10`, `docs/deploy.md:20`
- `apps/web/src/features/summary/csv.ts:20-25`
