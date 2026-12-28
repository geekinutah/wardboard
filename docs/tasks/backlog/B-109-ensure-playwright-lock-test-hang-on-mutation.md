# B-109: ensure-playwright lock test can hang without --test-timeout if a regression skips install()

**Priority:** P3  
**Area:** tooling / test  
**State:** accepted  
**Found:** 2026-12-28, T-122 independent verifier (round 1)  
**Promoted to:** T-142

## Finding

In `scripts/ensure-playwright.test.mjs:179-206` (`re-checks after acquiring lock so concurrent callers do not double-install`), the test awaits `firstInstallStarted`. If a future regression in `findMissingBrowsers` causes `first` to return early without invoking `install()`, `firstInstallStarted` never settles and the test hangs until `--test-timeout` fires.

## Risk

Slow or hung feedback when running `node --test scripts/ensure-playwright.test.mjs` without `--test-timeout` after breaking browser detection.

## Direction

Race `firstInstallStarted` against `first` (failing immediately with a clear assertion if `first` resolves before calling `install()`).

## Evidence

- `scripts/ensure-playwright.test.mjs:179-206`
- T-122 round 1 independent verification mutation 1 (`docs/tasks/evidence/T-122.md`).
