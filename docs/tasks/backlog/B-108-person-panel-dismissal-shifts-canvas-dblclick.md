# B-108: Dismissing PersonPanel on org-tile click shifts canvas layout and can drop double-click

**Priority:** P3  
**Area:** web shell  
**State:** resolved  
**Found:** 2026-12-28, T-125 implementer (out-of-scope finding)  
**Promoted to:** T-137

## Finding

In `apps/web/src/shell/BoardShell.tsx:161-168`, `onSelect` calls `setSelectedMemberId(null)` immediately on single-click of a canvas organization tile. When the Person Inspector (`PersonPanel.tsx`) is open and a user double-clicks an organization tile, click #1 unmounts `PersonPanel`, shifting layout before click #2 lands so the browser can fail to dispatch `dblclick` and never enter Level 2.

## Risk

Desktop users double-clicking an organization tile while the Person Inspector is open can have their double-click silently dropped due to layout shift between clicks.

## Direction

Render `PersonPanel` as an overlay or avoid shifting the canvas grid dimensions when dismissing the inspector on canvas click.

## Evidence

- `apps/web/src/shell/BoardShell.tsx:161-168`, `apps/web/src/shell/PersonPanel.tsx:140-165`
- Observed twice on `[desktop-chromium] › e2e/tags-in-app.spec.ts:95:1` (`Expected: "Organization", Received: "Ward"`) before `tags-in-app.spec.ts` dismissed the panel first (T-125 implementer report).
