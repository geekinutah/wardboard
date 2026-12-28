# T-126: Remove mouse-wheel zoom and allow vertical canvas scrolling

**Milestone:** — (backlog: B-110, B-036)
**Depends on:** none
**Spec refs:** `SPEC.md` §4 (Visual organization and navigation), §12 (Acceptance scenarios)

## Goal
Remove mouse-wheel zooming completely so desktop/trackpad mouse-wheel scrolling scrolls the page normally, allow normal vertical touch scrolling over `.wb-canvas-viewport` on phones (`B-036`), keep **Zoom in / Zoom out / Fit ward** buttons, double-click drill-down, `Escape` zoom-out, touch pinch, and background drag-pan intact, and update `SPEC.md` and canvas unit/e2e/GUI tests accordingly.

## Scope
May change:
- `SPEC.md`
- `apps/web/src/features/canvas/Canvas.tsx`
- `apps/web/src/features/canvas/camera.ts`
- `apps/web/src/features/canvas/canvas.css`
- `apps/web/src/features/canvas/Canvas.test.tsx`
- `apps/web/src/features/canvas/camera.test.ts`
- `apps/web/e2e/canvas.spec.ts`
- `apps/web/e2e/gui/canvas.capture.ts`

Must not change:
- anything else

New dependencies allowed: none.

## Design decisions (binding)
- `SPEC.md` §4 (lines 79–85) and §12 (line 333): remove mouse-wheel zoom; state that mouse-wheel scrolling scrolls normally while double-click, pinch zoom, **Zoom in / Zoom out / Fit ward**, `Escape`, and pan remain.
- `apps/web/src/features/canvas/Canvas.tsx`: remove the `useEffect` that registers `viewport.addEventListener('wheel', onWheel, { passive: false })`. Do not intercept or `preventDefault()` on `wheel` events.
- `apps/web/src/features/canvas/camera.ts`: remove `WHEEL_FACTOR`, `{ type: 'wheel'; ... }` from `CameraAction`, and `reduceWheel`. Keep `pinch`, `pan`, `enter`, `zoomIn`, `up`, `fit`, `MIN_SCALE`, `ENTER_SCALE`, `MAX_SCALE_DEEPEST` unchanged.
- `apps/web/src/features/canvas/canvas.css`: replace `touch-action: none` on `.wb-canvas-viewport` with `touch-action: pan-y` (or `@media (pointer: coarse)` / `pan-y` so vertical touch swipes on phones scroll the page naturally while single-finger background pan / two-finger pinch continue working without breaking existing pan/pinch tests). Verify no horizontal overflow at 390px.
- `apps/web/src/features/canvas/Canvas.test.tsx`: replace the old wheel-zoom test with a test asserting `WheelEvent` is NOT `defaultPrevented` and does NOT call `onCameraChange`.
- `apps/web/src/features/canvas/camera.test.ts`: migrate every scale-threshold / anchor / clamp test (`ENTER_SCALE`, `MIN_SCALE`, `MAX_SCALE_DEEPEST`, non-finite safety) from `{ type: 'wheel' }` to `{ type: 'pinch' }` or `{ type: 'zoomIn' }` so zero zoom-threshold coverage is lost.
- `apps/web/e2e/canvas.spec.ts` and `apps/web/e2e/gui/canvas.capture.ts`: update the wheel e2e test to prove mouse wheel does NOT change level/scale (scrolls normally) and verify entering Level 2 via double-click / **Zoom in** button. Capture and visually inspect desktop, phone (Chromium + WebKit), and TV screenshots per `docs/gui-verification.md`.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | No wheel-zoom code remains | `grep -rn "WHEEL_FACTOR\|reduceWheel\|addEventListener('wheel'" apps/web/src/features/canvas/` | no matches (exit 1) |
| 2 | Canvas unit tests pass | `pnpm --filter @wardboard/web test -- src/features/canvas/` | all tests pass |
| 3 | Canvas e2e & GUI capture pass | `pnpm --filter @wardboard/web run build && pnpm --filter @wardboard/web exec playwright test -c e2e/playwright.config.ts e2e/canvas.spec.ts` | exits 0 across all projects |
| 4 | GUI capture renders cleanly | `pnpm --filter @wardboard/web exec playwright test -c e2e/playwright.config.ts e2e/gui/canvas.capture.ts` (with `WARDBOARD_GUI_CAPTURE=1`) | exits 0; screenshots inspected visually |
| 5 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `Canvas.test.tsx`: `mouse wheel is not prevented and does not change camera` (proves wheel scrolls normally).
- `camera.test.ts`: migrated `pinch` / `zoomIn` tests covering anchor preservation, `ENTER_SCALE` transition & clamp, `MIN_SCALE` up-level & clamp, `MAX_SCALE_DEEPEST` clamp, and non-finite guard.
- `canvas.spec.ts`: `mouse wheel does not zoom the canvas` + `Zoom in button enters level 2 for selected tile`.

## Edge cases (each needs a test)
- Wheel event over an org tile leaves level at `Ward` and `defaultPrevented === false`.
- `touch-action` on `.wb-canvas-viewport` allows vertical touch scroll (`pan-y`) without horizontal page overflow at 390px.

## Human checks
- In desktop Chrome/Safari and on an iPhone, confirm scrolling with the mouse wheel / trackpad / finger scrolls the board smoothly and **Zoom in / Zoom out / Fit ward** and double-click feel comfortable.

## Out of scope
- Keyboard navigation on tiles (`B-103`), `BoardShell` pan/zoom memoization (`B-097`), or other canvas features.
