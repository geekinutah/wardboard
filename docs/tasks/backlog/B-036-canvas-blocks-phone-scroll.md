# B-036: The canvas viewport blocks page scrolling on phones

**Priority:** P2  
**Area:** web canvas / phone layout  
**State:** accepted  
**Found:** 2026-10-28, T-077 implementer and verifier  
**Promoted to:** T-126

## Finding

`.wb-canvas-viewport { touch-action: none }` (`apps/web/src/features/canvas/canvas.css:48`) predates T-077. At 390px, a touch swipe that starts on the board doesn't scroll the page (probe: `324 → 324`), while a swipe on the dugout below does.

## Risk

On a phone, a finger that lands on the board can't scroll past it to the dugout or search.

## Direction

Confirmed by Mike (2026-12-28): allow normal vertical scrolling over the canvas (e.g. `touch-action: pan-y` or relaxing `touch-action` when not pinching/dragging) alongside removing desktop mouse-wheel zoom (`B-110`), while preserving pinch, background drag-pan, double-click, and toolbar zoom controls.

## Evidence

- `docs/tasks/evidence/T-077.md` (round 2 verifier notes)
