# T-131: Fix async TOCTOU races, shutdown cleanup, and unbounded/symlink reads in photo-collection/job.ts

**Milestone:** — (backlog: B-090)
**Depends on:** none
**Spec refs:** `SPEC.md` §15, Milestone 8

## Goal
Eliminate concurrent `start()` / `cancel()` TOCTOU races, unhandled staging-cleanup errors during `shutdown()`, and unbounded/symlink file reads in `bundleRequest()` inside `apps/server/src/photo-collection/job.ts`.

## Scope
May change:
- `apps/server/src/photo-collection/**`
- `apps/server/test/photo-collection/**`

Must not change:
- anything outside `apps/server/src/photo-collection/**` and `apps/server/test/photo-collection/**`

New dependencies allowed: none.

## Design decisions (binding)
- Serialize `start()`, `cancel()`, and `shutdown()` state transitions (e.g. explicit `'starting'`/`'cancelling'` guards or an internal operation lock/queue) so:
  - Two concurrent `start()` calls never both pass the guard: the second deterministically returns `409 {"error":"already_running"}` and only one collector executes.
  - A `cancel()` awaiting `removeStaging()` cannot race with a concurrent `start()` and wipe the new run's staging dir or `controller`/`inflight`.
- In `shutdown()`: catch/suppress any `removeStaging()` filesystem error (`EACCES`/`EBUSY`) so `server.ts` `close()` always proceeds to `operationChannel.terminate()`, `closeServer()`, and SQLite `close()`.
- In `bundleRequest()`: enforce `MAX_BUNDLE_BYTES` and `MAX_PHOTO_BYTES` before reading files into RAM/base64 (check `lstat().size` and running byte budget), and reject symlinks inside `bundleDir` (`lstat().isSymbolicLink()` + `realpath` containment under `bundleDir`).

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Photo-collection tests pass | `pnpm --filter @wardboard/server test -- photo-collection` | all existing + new tests pass |
| 2 | Server typecheck & lint pass | `pnpm --filter @wardboard/server typecheck && pnpm --filter @wardboard/server lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
In `apps/server/test/photo-collection/`:
- `concurrent start() calls launch only one collector and return 409 to the second`
- `cancel() overlapping start() never deletes the new run's staging dir or orphans its collector`
- `shutdown() resolves cleanly even when staging removal fails`
- `bundleRequest() rejects symlinks inside bundleDir and enforces size caps before loading`

## Edge cases (each needs a test)
- `start()` during `prepareStaging` async yield.
- `cancel()` from `review` or `failed` overlapping a new `start()`.
- Symlinked portrait file pointing outside `bundleDir` (e.g., `/etc/hosts` or sibling file).
- Oversized portrait file or cumulative bundle exceeding byte budget.

## Human checks
none

## Out of scope
- Wiring `photoCollector` into `apps/server/src/main.ts` or `dev-server.ts` (`B-088`, Wave 2).
