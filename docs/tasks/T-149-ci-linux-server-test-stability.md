# T-149: Fix Linux CI failures in server photo-collection and WS backpressure tests

**Milestone:** — (backlog: B-117)
**Depends on:** none (T-131, T-135, and T-142 are done)
**Spec refs:** `SPEC.md` §13, `AGENTS.md`

## Goal
Make `apps/server/test/photo-collection/job.test.ts` and `apps/server/test/ws/broadcast.test.ts` pass reliably on both Linux (`ubuntu-latest` CI) and macOS without weakening any existing assertions: eliminate `http.globalAgent` keep-alive socket reuse in `job.test.ts`'s `call()` helper so post-close probes always open a fresh TCP connection and deterministically observe `ECONNREFUSED`, and increase per-broadcast payload volume and headroom in `broadcast.test.ts`'s slow-client backpressure test so it reliably fills Linux loopback TCP kernel buffers and triggers server-side `maxBufferedBytes` disconnection.

## Scope
May change:
- `apps/server/test/photo-collection/job.test.ts`
- `apps/server/test/ws/broadcast.test.ts`

Must not change:
- `apps/server/src/**`, `apps/web/**`, `packages/**`, `tools/**`, `scripts/**`, `docker/**`, `docs/**`, anything else

New dependencies allowed: none

## Design decisions (binding)
1. **`apps/server/test/photo-collection/job.test.ts`:**
   - Pass `agent: false` to `httpRequest(...)` inside `call()` so requests never pool or reuse idle keep-alive sockets in `http.globalAgent`.
   - Keep the exact `await expect(call(started.server.port, 'GET', COLLECTION)).rejects.toMatchObject({ code: 'ECONNREFUSED' })` assertion intact — do **not** weaken it to accept `ECONNRESET`.
   - Add an assertion in the `shutdown() resolves cleanly even when staging removal fails` test (immediately after `get(started)` and before `started.server.close()`) proving `http.globalAgent.freeSockets` contains no pooled socket for `127.0.0.1:${String(started.server.port)}` (verifying `call()` truly does not rely on `http.globalAgent` keep-alive pooling).
2. **`apps/server/test/ws/broadcast.test.ts`:**
   - In `drops slow clients whose bufferedAmount exceeds maxBufferedBytes while healthy clients stay connected`, seed additional fictional members (with deterministic IDs and 250–260 char notes, using the core `createWard` / fixture helpers and only fictional names) so that each `ward` broadcast JSON frame is at least `100 * 1024` bytes (`>= 100 KiB`).
   - Keep `wsMaxBufferedBytes: 32 * 1024`, keep `expect(slowClosed).toBe(true)` and `expect(healthy.readyState).toBe(WebSocket.OPEN)`, and use a bounded loop whose total volume ceiling is at least `40 MiB` (e.g., up to `400` iterations of `>= 100 KiB` frames, exiting immediately once `slow.readyState !== WebSocket.OPEN`) with periodic `slow.ping()` probes (e.g., every 5 iterations) and a generous `waitForClose(slow, 2_000)` after `slow.resume()` so Linux runners have headroom to drain/observe close without timing out.
   - Assert on the first received `ward` broadcast frame on `healthy` that `Buffer.byteLength(JSON.stringify(firstWard)) >= 100 * 1024` so a regression shrinking the payload back below Linux loopback TCP buffer capacity fails immediately on every OS.
   - Also keep the test fast on both macOS and Linux (exiting the loop as soon as `slow` closes, well before the iteration cap).
3. **Zero test weakening:** Do not delete, skip, `.only`, or loosen any existing test or assertion in either file.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Both server test files pass | `pnpm --filter @wardboard/server exec vitest run test/photo-collection/job.test.ts test/ws/broadcast.test.ts` | all tests in both files pass (28 in `job.test.ts`, 7 in `broadcast.test.ts`) |
| 2 | Repeated stability run on both files | `for i in 1 2 3; do pnpm --filter @wardboard/server exec vitest run test/photo-collection/job.test.ts test/ws/broadcast.test.ts || exit 1; done` | 3 consecutive runs exit 0 with 0 failures |
| 3 | Full quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
| Test name | Behavior it proves | A bug that would make it fail |
|---|---|---|
| `shutdown() resolves cleanly even when staging removal fails` (strengthened in `apps/server/test/photo-collection/job.test.ts`) | `call()` does not leave pooled keep-alive sockets in `http.globalAgent.freeSockets` for the server's loopback port, and after `server.close()` a fresh TCP probe deterministically rejects with `ECONNREFUSED` | Removing `agent: false` leaves a pooled socket in `http.globalAgent.freeSockets` (and races with `ECONNRESET` on Linux); bypassing `closeServer(listening)` in `apps/server/src/server.ts` causes the probe to return HTTP 200 instead of `ECONNREFUSED` |
| `drops slow clients whose bufferedAmount exceeds maxBufferedBytes while healthy clients stay connected` (strengthened in `apps/server/test/ws/broadcast.test.ts`) | Seeded ward broadcasts `>= 100 KiB` frames (with `>= 40 MiB` total volume budget) so kernel loopback buffers fill on both macOS and Linux, terminating `slow` via `maxBufferedBytes` while `healthy` stays `WebSocket.OPEN` | Shrinking the seeded ward below `100 KiB` fails the payload-size assertion; disabling the `bufferedAmount > maxBufferedBytes` check in `apps/server/src/ws/channel.ts` leaves `slowClosed === false` |

## Edge cases (each needs a test)
- `job.test.ts`: `http.globalAgent.freeSockets` has zero entries targeting `127.0.0.1:${port}` immediately after `get(started)` (proving no stale keep-alive socket can be reused after `server.close()`), and the post-close `call()` still strictly rejects with `ECONNREFUSED`.
- `broadcast.test.ts`: `healthy` continues receiving valid `memberUpdated` + `ward` frames (`>= 100 KiB` each) and remains `WebSocket.OPEN` even after `slow` is terminated under high-volume broadcasts.

## Human checks
none

## Out of scope
- Modifying `apps/server/src/**`, `apps/web/**`, `packages/**`, `tools/**`, `scripts/**`, or `.github/workflows/ci.yml`.
- Any changes to `actions/cache@v4` Node 20 deprecation warning in `.github/workflows/ci.yml`.
