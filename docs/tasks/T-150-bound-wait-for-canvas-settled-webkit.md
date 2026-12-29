# T-150: Bound `waitForCanvasSettled` to prevent Linux WebKit E2E timeouts

**Milestone:** — (backlog: B-118)
**Depends on:** T-149 (done)
**Spec refs:** `SPEC.md` §13, `AGENTS.md`

## Goal
Eliminate the 30-second Linux WebKit (`phone-webkit`) hang in `waitForCanvasSettled` by extracting a single shared, bounded helper in `apps/web/e2e/support/canvas.ts`, wiring `board-views.spec.ts`, `board-shell.spec.ts`, and `gui/editing.capture.ts` to use it, and covering both normal settlement and hung WebKit animation / `requestAnimationFrame` edge cases with deterministic unit tests.

## Scope
May change:
- `apps/web/e2e/support/canvas.ts` (new file)
- `apps/web/e2e/board-views.spec.ts`
- `apps/web/e2e/board-shell.spec.ts`
- `apps/web/e2e/gui/editing.capture.ts`
- `scripts/e2e-canvas-settle.test.mjs` (new file)

Must not change:
- `apps/web/src/**`, `apps/server/**`, `packages/**`, `tools/**`, `docker/**`, `docs/**`, anything else

New dependencies allowed: none

## Design decisions (binding)
1. **Shared helper (`apps/web/e2e/support/canvas.ts`):**
   - Use `import type { Page } from '@playwright/test';` (type-only import so Node 26 can import the `.ts` module directly in `node --test scripts/e2e-canvas-settle.test.mjs` without loading Playwright runtime).
   - Export defaults `DEFAULT_ANIMATION_TIMEOUT_MS = 500` (>3× `.wb-canvas-layer`'s 150ms CSS transition) and `DEFAULT_FRAME_TIMEOUT_MS = 150`.
   - Export a self-contained browser function `settleCanvasInBrowser(options: { animationTimeoutMs: number; frameTimeoutMs: number }): Promise<void>` (zero outer closures so Playwright's `page.evaluate(settleCanvasInBrowser, ...)` serializes it cleanly into the browser context):
     - Collects `Array.from(document.querySelectorAll('.wb-canvas-layer'))` and maps each element's `el.getAnimations()` to `animation.finished.catch(() => undefined)`.
     - When animations are present, races `Promise.all(pending)` against `setTimeout` (`options.animationTimeoutMs`), always calling `clearTimeout` once settled so no dangling timers remain.
     - Then waits for two `requestAnimationFrame` ticks raced against `setTimeout` (`options.frameTimeoutMs`), always calling `clearTimeout` once settled.
   - Export `waitForCanvasSettled(page: Page, options?: { animationTimeoutMs?: number; frameTimeoutMs?: number }): Promise<void>` which calls `page.evaluate(settleCanvasInBrowser, { animationTimeoutMs: options?.animationTimeoutMs ?? DEFAULT_ANIMATION_TIMEOUT_MS, frameTimeoutMs: options?.frameTimeoutMs ?? DEFAULT_FRAME_TIMEOUT_MS })`.
2. **Replace all three duplicated helpers:**
   - Replace the inline `waitForCanvasSettled` definitions in `apps/web/e2e/board-views.spec.ts`, `apps/web/e2e/board-shell.spec.ts`, and `apps/web/e2e/gui/editing.capture.ts` with imports from `./support/canvas.ts` (or `../support/canvas.ts` in `gui/editing.capture.ts`).
   - Do **not** weaken or remove any assertions, tests, or `waitForCanvasSettled` call sites in any of the three files.
3. **Unit & structural tests (`scripts/e2e-canvas-settle.test.mjs`):**
   - Test `settleCanvasInBrowser` directly using stubbed `globalThis.document` and `globalThis.requestAnimationFrame` (restoring originals in `finally`), verifying:
     - Resolves promptly when animations finish normally (and when an animation rejects with `AbortError`).
     - Does NOT hang when an animation has a never-settling `finished` promise (WebKitGTK CSS transition hang) — resolves promptly at `animationTimeoutMs` (using short test timeouts, e.g. 25ms, so tests run fast and deterministically).
     - Does NOT hang when `requestAnimationFrame` never fires — resolves promptly at `frameTimeoutMs`.
     - Resolves immediately through the frame phase when there are zero `.wb-canvas-layer` elements or zero active animations.
   - Structural check: verify `apps/web/e2e/board-views.spec.ts`, `apps/web/e2e/board-shell.spec.ts`, and `apps/web/e2e/gui/editing.capture.ts` all import `waitForCanvasSettled` from `support/canvas.ts` and contain no inline `.getAnimations()` calls.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | New canvas-settle unit and structural tests pass | `node --test scripts/e2e-canvas-settle.test.mjs` | all tests pass |
| 2 | Repeated Playwright stability check on affected specs (including `phone-webkit`) | `cd apps/web && ../../scripts/e2e-slot.pl pnpm exec playwright test -c e2e/playwright.config.ts e2e/board-views.spec.ts e2e/board-shell.spec.ts --repeat-each=3` | all tests pass, 0 flakes/timeouts |
| 3 | Full quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
| Test name | Behavior it proves | A bug that would make it fail |
|---|---|---|
| `resolves promptly when animations finish or abort` | `settleCanvasInBrowser` waits for active `.wb-canvas-layer` animations to resolve or reject (cancelled transition) and then two animation frames before resolving | Dropping the `Promise.all` wait or failing to `.catch()` a rejected `animation.finished` promise |
| `bounds never-settling animation.finished promises` | `settleCanvasInBrowser` resolves within `animationTimeoutMs` even when a WebKitGTK CSS transition's `finished` promise never settles | Removing the `setTimeout` bound on `Promise.all(pending)` causes the test to time out |
| `bounds stalled requestAnimationFrame callbacks` | `settleCanvasInBrowser` resolves within `frameTimeoutMs` even when `requestAnimationFrame` never invokes its callback | Removing the `setTimeout` bound on the double `requestAnimationFrame` causes the test to time out |
| `resolves cleanly with zero canvas layers or zero active animations` | `settleCanvasInBrowser` handles empty `.wb-canvas-layer` query results without error or extra delay | Indexing `layers[0]` unconditionally or waiting for `animationTimeoutMs` when `pending.length === 0` |
| `e2e specs and captures use shared bounded waitForCanvasSettled` | `board-views.spec.ts`, `board-shell.spec.ts`, and `gui/editing.capture.ts` all import `waitForCanvasSettled` from `support/canvas.ts` and contain no inline `.getAnimations()` waits | Leaving an inline unbounded `getAnimations()` helper in any of the three files |

## Edge cases (each needs a test)
- Never-settling `animation.finished` promise (simulating WebKitGTK CSS transition hang).
- Rejected `animation.finished` promise (cancelled transition).
- Stalled `requestAnimationFrame` that never invokes its callback.
- Zero `.wb-canvas-layer` elements or zero running animations on the page.

## Human checks
none

## Out of scope
- Touching `apps/web/src/**`, `apps/server/**`, `packages/**`, `tools/**`, or `.github/workflows/ci.yml`.
