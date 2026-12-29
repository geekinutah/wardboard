# B-117: Two `apps/server` tests fail consistently on GitHub Actions Linux runners

**Priority:** P1  
**Area:** server tests / CI  
**State:** accepted  
**Found:** 2026-12-29 (GitHub Actions CI investigation, runs `52383253935` through `52419501739`)  
**Promoted to:** T-149

## Finding

Every non-cancelled GitHub Actions CI run on `ubuntu-latest` since Wave 1/Wave 2 merged fails during `./scripts/verify.sh` at `test: pnpm -r test` in `apps/server` on two tests that pass locally on macOS:

1. `apps/server/test/photo-collection/job.test.ts` (`shutdown() resolves cleanly even when staging removal fails`, line 993):
   - Expects `{ code: 'ECONNREFUSED' }` after `started.server.close()`, but receives `Error: socket hang up` (`{ code: 'ECONNRESET' }`).
   - `call()` omits `agent: false`, so Node's default `http.globalAgent` (`keepAlive: true`) pools the idle TCP socket from the preceding `get(started)`. Immediately after `started.server.close()` (`server.close()` + `server.closeAllConnections()`), on Ubuntu Linux the next `call()` reuses that pooled socket before the client event loop processes the server's close/FIN, yielding `ECONNRESET` instead of opening a fresh connection and getting `ECONNREFUSED`.
2. `apps/server/test/ws/broadcast.test.ts` (`drops slow clients whose bufferedAmount exceeds maxBufferedBytes while healthy clients stay connected`, line 333):
   - Fails `expect(slowClosed).toBe(true)` (receives `false`).
   - `ws.bufferedAmount` counts only Node user-space queued bytes (`_socket._writableState.length + _sender._bufferedBytes`), staying `0` until OS kernel loopback TCP send/receive buffers fill. With `seedDraftProposals(1)`, each `ward` broadcast is only ~8.8 KiB (~9.0 KiB with the 260-char note), so 300 iterations send only ~2.58 MiB total. On macOS, loopback buffers fill well below 2.58 MiB; on Linux (`ubuntu-latest`), loopback TCP buffers absorb >2.7 MiB (and up to several MiB with TCP auto-tuning), so `bufferedAmount` never exceeds `32 * 1024`, the server never drops `slow`, and `waitForClose` times out.

## Risk

CI on `main` is permanently red and aborts at `pnpm -r test`, preventing GitHub Actions from executing downstream web unit tests, Playwright E2E, and Docker smoke checks on Linux.

## Direction

- In `apps/server/test/photo-collection/job.test.ts`, pass `agent: false` in `call()` so HTTP probes never reuse stale keep-alive sockets from `http.globalAgent`, while preserving the strict `ECONNREFUSED` assertion proving the HTTP listener was torn down.
- In `apps/server/test/ws/broadcast.test.ts`, seed enough fictional members/notes in the backpressure test so each `ward` broadcast exceeds 100 KiB and the loop ceiling exceeds Linux loopback kernel TCP buffers (≥ 32 MiB total ceiling, stopping immediately when `slow` closes), while preserving strict `slowClosed === true` and `healthy.readyState === WebSocket.OPEN` assertions.

## Evidence

- GitHub Actions run `52419501739` (commit `401c606`): `apps/server test: 2 failed | 464 passed` (`test/photo-collection/job.test.ts:993` `ECONNRESET` vs `ECONNREFUSED`; `test/ws/broadcast.test.ts:333` `false` vs `true`).
- Earlier failing runs `52415843582`, `52410904242`, `52404557469`, `52392522379` show the same failures on `ubuntu-latest`.
- Local `node:26.12-slim` Linux Docker probe confirmed loopback TCP buffers on Linux absorb ~2.73 MiB before `ws.bufferedAmount > 32 * 1024`, exceeding the ~2.58 MiB ceiling of 300 × ~9.0 KiB broadcasts.
