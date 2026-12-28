# B-088: Photo collection has no runnable Settings entry point and needs a portable own-computer / hosted-provider path

**Priority:** P1  
**Area:** tools/collector / server  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review + Mike's deployment requirement  
**Promoted to:** T-134

## Finding

Milestone 8 ("Collect from the directory" in Settings) currently has **zero** runnable entry points where it can succeed end-to-end:
1. **Docker production (`docker/Dockerfile:13, 38-39`):** Intentionally sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` and strips `@wardboard/collector` and `tools/`, so Settings always receives `503 {"error":"collector_unavailable"}`.
2. **Native host production (`apps/server/src/main.ts:17`):** Calls `startServer(config)` without passing `photoCollector`, so running WardBoard natively on a user's computer also always returns `503 {"error":"collector_unavailable"}`.
3. **Local dev (`apps/server/dev/dev-server.ts:154-174, 197`):** The only entry point that wires `@wardboard/collector`, yet `dev-server.ts:197` hard-codes `dataDir: path.join(repoRoot, 'data', ...)` inside the Git checkout with no override. `job.ts:43, 205` creates `<repo>/data/dev/collector-staging`, which `collect.ts:173` (`insideGitRepository`) unconditionally refuses.

Additionally, Mike confirmed on 2026-12-28 that a random ward should be able to run the directory collector whether they run WardBoard on their own computer or on a hosted provider. On a hosted provider (or Docker), the server cannot open an interactive browser sign-in window on the leader's computer, so the user-local collector route must also be easy to run without needing a full developer repo checkout.

## Risk

No documented way to run WardBoard (`docker compose`, `node apps/server/src/main.ts`, or `pnpm dev`) can execute Milestone 8's Settings collection workflow, and a non-developer ward running WardBoard on a hosted provider or Docker has no self-contained way to run the collector on their own computer.

## Confirmed Decision (2026-12-28)

Mike confirmed both paths: (1) wire opt-in native `main.ts` + non-repo dev `dataDir` for own-computer servers, and (2) make `@wardboard/collector` cleanly runnable standalone on a user's own computer against any hosted/Docker WardBoard instance (e.g., via `npx`/documented local CLI + Settings bundle upload, with clear remote/Docker guidance in Settings).

## Direction

- **Own-computer / native server:** Support opt-in collector wiring in `apps/server/src/main.ts` (when `@wardboard/collector` is installed and enabled on a desktop/local host) and allow a non-repo `dataDir` (or external staging dir) in `dev-server.ts` so `pnpm dev` can test Settings collection end-to-end.
- **Hosted provider / Docker deployments:** Ensure the own-computer collector + Settings bundle-import path (or a portable/packaged local collector command/helper that a random ward can run on macOS/Windows/Linux without cloning the monorepo) is cleanly packaged, documented in `docs/deploy.md` and `docs/import/guide.md`, and surfaced clearly in Settings when server-side collection is unavailable (`503`).

## Evidence

- `apps/server/src/main.ts:17`
- `apps/server/dev/dev-server.ts:154-174, 197`
- `apps/server/src/photo-collection/job.ts:43, 205`
- `tools/collector/src/collect.ts:173`
- `docker/Dockerfile:13, 38-39`, `docs/import/guide.md:20-34`, `docs/deploy.md`
