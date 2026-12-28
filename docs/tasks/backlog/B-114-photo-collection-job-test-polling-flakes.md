# B-114: `photo-collection/job.test.ts` polling loops flake under parallel test load

**Priority:** P2  
**Area:** server tests  
**State:** resolved  
**Found:** 2026-12-28, Wave 1 & Wave 2 implementer/verifier reports (`T-133`, `T-134`, `T-135`, `T-136`, `T-137`, `T-138`)  
**Promoted to:** T-142

## Finding

Two wait helpers in `apps/server/test/photo-collection/job.test.ts` use fixed-iteration zero-delay polling loops:
1. `until()` (lines 227–246) performs at most 40 back-to-back loopback `GET /api/admin/photo-collection` requests with no delay or wall-clock deadline.
2. `cancel() overlapping start() never deletes the new run's staging dir or orphans its collector` (lines 832–837) spins `setImmediate` at most 100 times while `writeBundle` performs real async filesystem I/O.

Under concurrent `pnpm -r test` / parallel worktree CPU load, both loops can exhaust their iteration counts in a few milliseconds before async I/O completes, failing intermittently with `Error: photo collection did not become ready: {"status":"running","progress":""}` or `AssertionError: expected 'running' to be 'review'`.

## Risk

Medium. Causes intermittent `./scripts/verify.sh` and CI flakes when all workspace test suites run concurrently.

## Direction

Replace both fixed-count spin loops with bounded wall-clock deadlines with short async yields (or event-driven synchronization hooks in the test collector) so the tests stay deterministic under CPU/IO contention.

## Evidence

- `apps/server/test/photo-collection/job.test.ts:227-246, 832-837`
- `docs/tasks/evidence/T-133.md`, `T-134.md`, `T-135.md`, `T-136.md`, `T-137.md`, `T-138.md`
