# B-111: Static design reference Zoom.dc.html and docs/design/README.md still mention scroll zoom

**Priority:** P3  
**Area:** design docs  
**State:** resolved  
**Found:** 2026-12-28, T-126 implementer and verifier  
**Promoted to:** T-140

## Finding

After `T-126` removed mouse-wheel zooming and updated `SPEC.md`, the static design reference `docs/design/ui-canvas/Zoom.dc.html:19-20` and `docs/design/README.md:55-56` still mention "scroll" for zooming in/out.

## Risk

Minor documentation drift between `SPEC.md` and the static design reference.

## Direction

Update the caption in `docs/design/ui-canvas/Zoom.dc.html` and the summary line in `docs/design/README.md` to match `SPEC.md` §4 (double-click, pinch, Zoom in/out, Esc, Fit ward).

## Evidence

- `docs/design/ui-canvas/Zoom.dc.html:19-20`, `docs/design/README.md:55-56`
- `docs/tasks/evidence/T-126.md`
