# B-118: `waitForCanvasSettled` hangs on Linux WebKit (`phone-webkit`) in CI

**Priority:** P1  
**Area:** web e2e / CI  
**State:** resolved  
**Found:** 2026-12-29 (GitHub Actions CI run `52640050931` on `ubuntu-latest` after `T-149` unblocked `apps/server`)  
**Promoted to:** T-150

## Finding

After `T-149` fixed the two `apps/server` Linux CI failures and unblocked downstream CI steps (`apps/server`: 56/56 passed, `apps/web` unit tests: 107/107 passed, Playwright E2E: 311 passed), a single E2E test timed out on `ubuntu-latest`:

- `[phone-webkit] › e2e/board-views.spec.ts:41:1 › zoom into Aaronic Priesthood and change a counselor oversight on the real server; change persists after reload`
- Failed with `Error: page.evaluate: Test timeout of 30000ms exceeded.` inside `waitForCanvasSettled()` at `apps/web/e2e/board-views.spec.ts:6` (called from `enterAaronicPriesthood` after `page.reload()`).
- The exact same duplicated `waitForCanvasSettled` helper (added in `T-142`, commit `383692b`, which had never executed on Linux WebKit in CI because `apps/server` had been failing earlier) exists in three files:
  - `apps/web/e2e/board-views.spec.ts`
  - `apps/web/e2e/board-shell.spec.ts`
  - `apps/web/e2e/gui/editing.capture.ts`
- All three run an unbounded `await Promise.all(layers.flatMap(el => el.getAnimations().map(a => a.finished.catch(() => undefined))))` followed by an unbounded double `requestAnimationFrame`. In headless Linux WebKit (WebKitGTK), a CSS `transition` (`transition: transform 150ms` on `.wb-canvas-layer`) whose target is retargeted or re-laid-out during zoom can leave a `CSSTransition` in `getAnimations()` whose `.finished` promise never settles, hanging `page.evaluate` until Playwright's 30s timeout kills the test.

## Risk

Blocks GitHub Actions CI from passing on `ubuntu-latest` (and causes intermittent 30s timeouts in any E2E or GUI capture run using `waitForCanvasSettled` on Linux WebKit).

## Direction

Extract a single shared `waitForCanvasSettled` helper (with a self-contained browser settlement function `settleCanvasInBrowser`) in `apps/web/e2e/support/canvas.ts` that bounds both the `animation.finished` wait (e.g., 500ms default, >3× the 150ms CSS transition) and the double `requestAnimationFrame` wait (e.g., 150ms default), cleaning up timers on normal completion. Replace all three duplicated copies with imports of the shared helper and cover normal completion, never-settling `animation.finished`, and stalled `requestAnimationFrame` with unit tests in `scripts/e2e-canvas-settle.test.mjs`.

## Evidence

- GitHub Actions run `52640050931` (commit `a3a10c7`): `apps/server` 56/56 passed, `apps/web` unit 107/107 passed, Playwright E2E 311 passed / 1 failed (`[phone-webkit] › e2e/board-views.spec.ts:41:1`, `page.evaluate: Test timeout of 30000ms exceeded.` at `waitForCanvasSettled` line 6).
- `apps/web/src/features/canvas/canvas.css:58-63`: `.wb-canvas-layer` uses `transition: transform 150ms`.
- Duplicated unbounded helpers in `apps/web/e2e/board-views.spec.ts:5-19`, `apps/web/e2e/board-shell.spec.ts:19-33`, and `apps/web/e2e/gui/editing.capture.ts:25-39`.
