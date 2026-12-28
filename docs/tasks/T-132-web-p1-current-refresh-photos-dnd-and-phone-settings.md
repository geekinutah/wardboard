# T-132: Fix stale Current after import, PhotoBundleSection failures/cleanup race, DndSurface remote-edit crash, and Phone /settings navigation

**Milestone:** — (backlog: B-092, B-093, B-094, B-095)
**Depends on:** none
**Spec refs:** `SPEC.md` §3, §5, §8, §10, §14, Milestone 8

## Goal
Resolve all four P1 web client defects: re-fetch Current in `useCurrentBoard` when `boards.current.version` bumps after an LCR import (`B-092`), check `assignPhoto` results and await final replacement before staging cleanup in `PhotoBundleSection` (`B-093`), handle remote board edits gracefully during `DndSurface`'s `DropDialog` and abort active drags on `readOnly` flip (`B-094`), and add a reachable `/settings` navigation control to the Phone UI (`B-095`).

## Scope
May change:
- `apps/web/src/shell/board-levels.tsx`
- `apps/web/src/shell/board-levels.test.tsx`
- `apps/web/src/shell/PhotoBundleSection.tsx`
- `apps/web/src/shell/photo-bundle-section.test.tsx`
- `apps/web/src/features/dnd/DndSurface.tsx`
- `apps/web/src/features/dnd/DndSurface.test.tsx`
- `apps/web/src/features/phone-shell/**`
- `apps/web/src/shell/PhoneApp.tsx`
- `apps/web/src/shell/phone-app.test.tsx`
- `apps/web/e2e/phone-shell.spec.ts`
- `apps/web/e2e/gui/phone-shell.capture.ts`

Must not change:
- `apps/web/src/features/canvas/**`, `apps/web/src/sync/**`, `apps/server/**`, `packages/**`, `tools/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- **B-092 (`useCurrentBoard`):** Key `currentBoards` cache and in-flight tracking by `${currentBoardId}:${currentVersion}` using `boards?.current?.version` (defaulting cleanly when null), and clear in-flight tracking on cancellation/cleanup so a post-import version bump immediately fetches the updated Current board without page reload.
- **B-093 (`PhotoBundleSection`):**
  - Check `result.ok` on every `assignPhoto()` call in both `handleImport` and `PhotoBatchReview`'s `onUseNew`. Count only confirmed successes and surface failed assignments clearly in an alert/summary.
  - Await the final `onUseNew` `assignPhoto()` promise before calling `finishCollected()` / `postCancel('cleanup')`.
  - Use `photoUrl(photoRef)` (which `encodeURIComponent`s the ref) instead of raw `/api/photos/${photoRef}`, and guard async state updates in `handleReview` / `handleImport` with `mounted.current`.
- **B-094 (`DndSurface`):**
  - Before calling `preflight(op)` inside `DndSurface.proceed` (e.g. Swap / Release occupant confirmation), run `runDropOp` / check `trial.ok` first (matching `PhoneEditing.tsx:329-333`). If the board changed remotely and the op is now refused, close the dialog and display a clean user-facing refusal message instead of throwing an uncaught exception.
  - Add an effect watching `readOnly`: if `readOnly` becomes `true` while dragging or while a drop dialog is open, cancel the drag and close the dialog.
  - Clear the `suppressNextClick` timer (`setTimeout(..., 0)`) on unmount and on new pointerdown.
- **B-095 (Phone `/settings` navigation):**
  - Add a reachable, ≥44px touch-target **Settings** link/button in `PhoneShell` (for example in the board-switcher sheet or header, styled consistently with `phone-shell.css` and `docs/design/` tokens) wired in `PhoneApp` to navigate to `/settings` (`onOpenSettings` / `<a href="/settings">`). Ensure zero horizontal overflow at 390px on Chromium and WebKit.
  - Capture and visually inspect `phone-shell` GUI screenshots at phone Chromium & WebKit viewports per `docs/gui-verification.md`.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test -- src/shell/board-levels.test.tsx src/shell/photo-bundle-section.test.tsx src/features/dnd/DndSurface.test.tsx src/features/phone-shell/ src/shell/phone-app.test.tsx` | all tests pass |
| 2 | Phone shell e2e passes | `pnpm --filter @wardboard/web run build && pnpm --filter @wardboard/web exec playwright test -c e2e/playwright.config.ts e2e/phone-shell.spec.ts` | exits 0 on phone-chromium & phone-webkit |
| 3 | GUI capture renders cleanly | `WARDBOARD_GUI_CAPTURE=1 pnpm --filter @wardboard/web exec playwright test -c e2e/playwright.config.ts e2e/gui/phone-shell.capture.ts` | exits 0; screenshots inspected visually (≥44px target, no clipping/overflow) |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `board-levels.test.tsx`: `useCurrentBoard` re-fetches Current when `boards.current.version` increments with the same `boardId`.
- `photo-bundle-section.test.tsx`: failed `assignPhoto` (`{ ok: false }`) is reported and not counted as applied/replaced; final `onUseNew` awaits `assignPhoto` before calling `cleanup`; unmounted `handleImport` does not throw/update stale state.
- `DndSurface.test.tsx`: confirming Swap/Release after a remote board edit makes the op invalid does NOT throw and displays refusal message; flipping `readOnly` to `true` mid-drag cancels the drag without calling `onCommit`.
- `PhoneShell` / `phone-app.test.tsx` & `phone-shell.spec.ts`: Settings control is visible/reachable on phone, meets ≥44px touch target, and navigates to `/settings`.

## Edge cases (each needs a test)
- `useCurrentBoard` effect cleanup mid-flight allows retry on remount/version bump.
- Partial failure in `PhotoBundleSection` (e.g., 1 of 2 `assignPhoto` calls fails).
- `DropDialog` open when `readOnly` switches to `true` (e.g., collaborator accepts proposal).

## Human checks
- On an iPhone at `/`, open the Settings entry from the phone UI and confirm it is comfortable one-handed and navigates cleanly to `/settings` and back.

## Out of scope
- Desktop `SummaryMode`/`AcceptedMode`/`ShellSearch` (`B-104`) or Settings phone badge clipping (`B-063`/`B-081`, Wave 4).
