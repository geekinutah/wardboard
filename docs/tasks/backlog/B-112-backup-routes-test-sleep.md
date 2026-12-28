# B-112: backup routes concurrency test uses a 40ms setTimeout barrier

**Priority:** P3  
**Area:** server tests  
**State:** resolved  
**Found:** 2026-12-28, T-128 independent verifier  
**Promoted to:** T-135

## Finding

`apps/server/test/backup/routes.test.ts:550` uses `await new Promise((resolve) => setTimeout(resolve, 40));` to let the first half-streamed `POST /api/admin/restore?mode=apply` acquire the apply mutex before issuing the second request.

## Risk

Low; could theoretically flake under extreme CPU contention and is a minor exception to `AGENTS.md` Testing Rule 6 (no sleeps).

## Direction

Replace the 40ms sleep with an event-driven signal (for example waiting for `.restore-*.upload` to appear in `dataDir` or synchronizing via an explicit barrier).

## Evidence

- `apps/server/test/backup/routes.test.ts:550`
- `docs/tasks/evidence/T-128.md`
