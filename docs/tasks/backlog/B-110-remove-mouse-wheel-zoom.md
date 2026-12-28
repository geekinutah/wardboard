# B-110: Remove mouse-wheel zooming so scrolling works normally

**Priority:** P1  
**Area:** web canvas  
**State:** resolved  
**Found:** 2026-12-28, Mike's design revision  
**Promoted to:** T-126

## Finding

`apps/web/src/features/canvas/Canvas.tsx:266-284` attaches a non-passive `wheel` event listener calling `event.preventDefault()` on `.wb-canvas-viewport` to turn mouse-wheel/trackpad scroll into zoom (`camera.ts` `WHEEL_FACTOR`, `{ type: 'wheel' }`, `reduceWheel`). Even though `apps/web/src/app.css:322-331` sets `height: auto; overflow: visible;` for natural page scrolling, hijacking the wheel makes scrolling unusable and feels poor. The app already provides explicit **Zoom in**, **Zoom out**, and **Fit ward** toolbar buttons, double-click drill-down, `Escape` zoom-out, touch pinch, and background drag-pan.

Mike confirmed on 2026-12-28 to remove mouse-wheel zooming completely (and pair with `B-036` so vertical touch scrolling over the canvas works cleanly too).

## Risk

Desktop and trackpad users cannot scroll the board normally with the mouse wheel/trackpad, causing accidental zooming and unusable vertical scrolling on larger wards.

## Direction

- Update `SPEC.md` (§4 lines 79–85 and §12 line 333) to remove mouse-wheel zoom and state that mouse-wheel scrolling scrolls the page normally while **Zoom in / Zoom out / Fit ward**, double-click, `Escape`, touch pinch, and background drag-pan remain.
- Remove the `wheel` listener effect in `Canvas.tsx` and remove `WHEEL_FACTOR`, `{ type: 'wheel' }`, and `reduceWheel` from `camera.ts`.
- Update `Canvas.test.tsx` to assert `WheelEvent` is not `defaultPrevented` and does not dispatch a camera change; migrate `camera.test.ts` scale-threshold tests (`ENTER_SCALE`, `MIN_SCALE`, `MAX_SCALE_DEEPEST`) from `'wheel'` to `'pinch'`/`'zoomIn'` so no zoom-threshold coverage is lost.
- Update `apps/web/e2e/canvas.spec.ts` and `apps/web/e2e/gui/canvas.capture.ts` to verify wheel does not zoom and drive Level 2 via double-click / **Zoom in** button.

## Evidence

- `apps/web/src/features/canvas/Canvas.tsx:266-284`, `apps/web/src/features/canvas/camera.ts:25-31, 118-160`
- `apps/web/src/app.css:322-331`
- `apps/web/src/features/canvas/Canvas.test.tsx:423-455`, `camera.test.ts`, `apps/web/e2e/canvas.spec.ts:41-72`, `apps/web/e2e/gui/canvas.capture.ts:50-56`
- `SPEC.md:79-85, 333`
- Mike's decision on 2026-12-28: remove mouse-wheel zooming completely.
