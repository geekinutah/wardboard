# B-090: Async TOCTOU races, unhandled shutdown cleanup, and unbounded/symlink reads in photo-collection/job.ts

**Priority:** P1  
**Area:** server / photo-collection  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-131

## Finding

`apps/server/src/photo-collection/job.ts` has four concurrency, teardown, and filesystem safety bugs:

1. **Concurrent `start()` race (`job.ts:253-271`):** `start()` checks `if (phase === 'running' || phase === 'needs-sign-in')`, then awaits `prepareStaging(staging)` *before* setting `phase = 'running'`. Two concurrent `POST /api/admin/photo-collection` requests both pass the guard, race on `rm`/`mkdir`/`chmod` of `<dataDir>/collector-staging`, and both launch `collector.collect()`, overwriting `controller`/`inflight`/`runId` and leaking the first browser process.
2. **`cancel()` vs `start()` race (`job.ts:284-290`):** When cancelling from `review`/`failed` (or after `stopInFlight()` transitions to `failed`), `cancel()` awaits `removeStaging(staging)` while `phase` is startable. A concurrent `start()` can launch a new run, after which `cancel()` resumes, deletes the active run's staging dir, and calls `resetIdle()`, orphaning the active collector.
3. **Shutdown teardown abort (`job.ts:292-296`, `server.ts:539-546`):** `shutdown()` awaits `removeStaging(staging)` without error handling. If cleanup throws (`EACCES`/`EBUSY`), `server.ts:540` aborts before `operationChannel.terminate()` and `closeServer(listening)` run, closing SQLite in `finally` while leaving the HTTP/WS server listening and clients connected.
4. **Unbounded reads & symlink following in `bundleRequest()` (`job.ts:103-131`):** `bundleRequest()` reads `manifest.json` and every portrait into RAM + base64 without enforcing `MAX_BUNDLE_BYTES` / `MAX_PHOTO_BYTES` before reading, and `containedPortrait()` does not verify `lstat`/`realpath` against symlinks inside `bundleDir`.

## Risk

Double-clicking Start/Cancel or overlapping Admin tabs can leak headless/headed Chromium processes and corrupt staging; a staging permission error during SIGTERM leaves the server in a half-dead state with SQLite closed; oversized or symlinked files in staging can OOM the server or read unintended paths.

## Direction

- Introduce explicit transitional states (`starting`/`cancelling`) or serialize `start`/`cancel`/`shutdown` behind a promise queue.
- Catch/log staging cleanup errors in `shutdown()` (or isolate cleanup in `server.ts` `close()`) so WS/HTTP shutdown always completes before SQLite closes.
- Enforce file-size caps and `lstat`/`realpath` containment before reading staged portrait files in `bundleRequest()`.

## Evidence

- `apps/server/src/photo-collection/job.ts:103-131, 252-296`
- `apps/server/src/server.ts:539-546`
