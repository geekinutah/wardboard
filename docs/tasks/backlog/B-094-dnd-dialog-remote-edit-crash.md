# B-094: DndSurface throws uncaught error on remote edit during DropDialog and ignores readOnly mid-drag

**Priority:** P1  
**Area:** web dnd  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-132

## Finding

In `apps/web/src/features/dnd/DndSurface.tsx:271-278, 304-378`:
1. When a user drops onto an occupied single-person slot, `DropDialog` opens (`stage: 'choose'`). If a collaborator edits that slot or member remotely before the user clicks **Swap** or **Release occupant**, `DndSurface.proceed(op)` calls `preflight(...)` directly. Unlike `PhoneEditing.tsx:329-333` (which checks `trial.ok` first), `resolve.ts:166-175` **throws** `new Error('preflight on a refused ...')` synchronously inside the click handler.
2. `DndSurface` has no effect watching `readOnly`; if a collaborator accepts the proposal while a user is mid-drag, the active drag completes and attempts to call `onCommit`.
3. Minor related hygiene: `suppressNextClick` (`DndSurface.tsx:194-200`) schedules an uncleaned `setTimeout(..., 0)`.

## Risk

Concurrent desktop editing can trigger an unhandled runtime exception when confirming a swap/replace dialog, leaving the user confused instead of showing a clean stale-board message.

## Direction

Check `trial.ok` before `preflight` in `DndSurface.proceed` (closing the dialog and reporting the refusal cleanly when the board changed remotely), cancel any active drag/dialog if `readOnly` flips to `true`, and clear the `suppressNextClick` timer on unmount.

## Evidence

- `apps/web/src/features/dnd/DndSurface.tsx:194-200, 271-278, 304-378`
- `apps/web/src/features/dnd/resolve.ts:166-175`
- Contrast: `apps/web/src/shell/PhoneEditing.tsx:329-333`
