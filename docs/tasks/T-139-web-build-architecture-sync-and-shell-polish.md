# T-139: Web build code-splitting, preview gating, sync/me selectors, RequestResult typing, and desktop shell polish

**Milestone:** — (backlog: B-105 build/sync/editing, B-035, B-037, B-041, B-044, B-050, B-081)
**Depends on:** T-137, T-138
**Spec refs:** `SPEC.md` §2, §4, §10

## Goal
Gate `/__gallery` and `/__preview/*` out of production builds (`VITE_DISABLE_PREVIEWS=1`), code-split desktop/phone/settings shells via `React.lazy`, add slice selectors & deduplicate `whoami` in `sync/react.tsx`, extract shared editing helpers between `EditingLayer` and `PhoneEditing` (`B-105`), fix `RequestResult` default typing and remove redundant `as RequestResult` casts (`B-044`), keep the desktop header tabs on a single scrollable row (`B-035`), fix `.shell-account-role` phone clipping (`B-081`), preserve board tab/zoom/camera when returning from Settings (`B-041`), polish desktop editing UX (`B-037`), and clear `TagLibrary` active tag on close (`B-050`).

## Scope
May change:
- `apps/web/vite.config.ts`
- `apps/web/src/main.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/App.test.tsx`
- `apps/web/src/app.css`
- `apps/web/src/design/gallery.test.tsx`
- `apps/web/src/sync/protocol.ts`
- `apps/web/src/sync/react.tsx`
- `apps/web/src/sync/react.test.tsx`
- `apps/web/src/shell/BoardShell.tsx`
- `apps/web/src/shell/BoardShell.test.tsx`
- `apps/web/src/shell/EditingLayer.tsx`
- `apps/web/src/shell/editing.css`
- `apps/web/src/shell/editing.test.tsx`
- `apps/web/src/shell/PhoneEditing.tsx`
- `apps/web/src/shell/shared-edit.ts`
- `apps/web/src/shell/AcceptedMode.tsx`
- `apps/web/src/shell/TagsWiring.tsx`
- `apps/web/src/shell/TagLibrarySection.tsx`
- `apps/web/src/shell/tag-library-section.test.tsx`
- `apps/web/src/shell/photo-bundle-section.test.tsx`
- `apps/web/src/features/search/**`
- `apps/web/src/features/tags/**`
- `apps/web/src/features/accepted/preview.tsx`
- `apps/web/src/features/accepted/AcceptedView.test.tsx`
- `apps/web/src/features/photos/assignPhoto.test.ts`
- `apps/web/e2e/settings-route.spec.ts`

Must not change:
- `apps/web/src/features/settings/**`, `apps/web/src/features/summary/**`, `apps/web/src/features/removed/**`, `apps/web/src/features/presentation/**`, `apps/web/src/features/dugout/**`, `apps/web/src/features/import/**`, `apps/web/src/features/phone-shell/**`, `apps/web/src/features/phone-board/**`, `apps/web/src/features/phone-changes/**`, `apps/web/src/features/phone-dugout/**`, `apps/web/src/features/phone-person/**`, `apps/web/src/shell/PhoneApp.tsx`, `apps/web/src/shell/phone-app.test.tsx`, `apps/web/src/shell/phone-editing.test.tsx`, `apps/web/src/shell/RestoreSection.tsx`, `apps/web/src/shell/PresentMode.tsx`, `apps/web/src/shell/ImportSection.tsx`, `apps/web/src/shell/FirstImport.tsx`, `apps/web/src/shell/StartProposal.tsx`, `apps/server/**`, `packages/**`, `docker/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-105`, `B-035`, `B-037`, `B-041`, `B-044`, `B-050`, and `B-081` in full before implementing.
- **B-105 (Preview gating, code-splitting, sync selectors, `whoami` dedup, shared editing helpers):**
  - Gate `/__gallery` and `/__preview/*` behind `import.meta.env.VITE_DISABLE_PREVIEWS !== '1'` (enabled by default in dev, unit tests, Playwright e2e, and `gui:capture`; omitted from bundle chunks when built with `VITE_DISABLE_PREVIEWS=1` — verify with `VITE_DISABLE_PREVIEWS=1 pnpm --filter web run build` that `dist/assets` contains zero `preview-*` or `Gallery` / `ward-fixture` chunks and rebuild cleanly afterward!).
  - Use `React.lazy()` + `<Suspense>` in `App.tsx` / `main.tsx` to code-split `Gallery` (updating `apps/web/src/design/gallery.test.tsx` to await lazy load) and `PreviewApp` behind `VITE_DISABLE_PREVIEWS !== '1'`. Keep `BoardShell`, `PhoneApp`, and `SettingsRoute` eagerly imported in `T-139` — their `React.lazy()` split (plus extracting `navigation.ts` from `SettingsRoute.tsx` / `PhoneApp.tsx` and updating `first-import.test.tsx` / `phone-app.test.tsx` to async) is deferred to Wave 4 to avoid overlapping `T-140` (`first-import.test.tsx`) and `T-141` (`PhoneApp.tsx`, `phone-app.test.tsx`).
  - In `apps/web/src/sync/react.tsx`: add a `useSyncSelector(selector)` hook (or slice selectors used by consumers) so components subscribing to a slice do not re-render on unrelated `SyncState` patches; share a single `whoami` request/subscription inside `SyncProvider` (or `SyncClient` cache) so multiple `useMe()` mounts issue only ONE `whoami` request per live connect!
  - Extract shared editing helpers (`coreProposal`, `BoardWaiter`, `committedBoard`, `approvePlacement` flow) from `EditingLayer.tsx` and `PhoneEditing.tsx` into `apps/web/src/shell/shared-edit.ts`.
- **B-044 (`RequestResult`):** Change `RequestResult<T = Record<string, never>>` in `apps/web/src/sync/protocol.ts` to `RequestResult<T = Record<never, never>>` (or `object` if clean with `tags/shared.tsx`) so plain `{ ok: true }` type-checks without casts, and remove all redundant `as RequestResult` casts across the in-scope files (`AcceptedMode.tsx`, `TagsWiring.tsx`, `photo-bundle-section.test.tsx`, `accepted/preview.tsx`, `AcceptedView.test.tsx`, `tags/fixtures.ts`, `tags/preview.tsx`, `MemberTagsEditor.test.tsx`, `assignPhoto.test.ts`).
- **B-035 (Fixed-height single-line desktop header tabs):** Keep `.shell-header` / `.shell-tabs` in `apps/web/src/app.css` on a single non-wrapping line (`flex-wrap: nowrap; overflow-x: auto`) so a collaborator creating a proposal tab never wraps the header and shifts the board mid-drag.
- **B-081 (Phone `.shell-account-role` clipping):** In `apps/web/src/app.css`, prevent `BoardShell`'s `.shell-account-role` from shrinking/clipping (`flex-shrink: 0; white-space: nowrap`) so `"Admin"` / `"Editor"` always displays its full word at 390px phone width. (The `.wb-settings-role-badge` clipping inside `SettingsPage` at 390px is resolved by `T-141` in `features/settings/settings.css`.)
- **B-041 (Preserve board tab, zoom, and camera returning from Settings):** In `App.tsx` / `BoardShell.tsx`, keep the active board shell mounted (hidden with `hidden` / `display: none` when Settings is open, without intercepting keyboard shortcuts while hidden) or preserve tab/zoom/camera state across Settings navigation so `"Back to board"` returns to the exact open tab, zoom level, and camera position without re-showing `"Checking server…"`.
- **B-037 (Desktop editing UX polish):**
  - Show a subtle visible hint on a Draft when drag is turned off on narrow desktop windows (`<1024px`, `NO_DRAG_MEDIA`) in `EditingLayer.tsx` / `editing.css`.
  - In `SearchBox.tsx`, hide `"Add to dugout"` for members already in the dugout (implicit OR explicit, not only explicit inclusion).
  - Avoid showing duplicate error messages when a stale/rejected op is already surfaced by the sync banner.
- **B-050 (`TagLibrary` close cleanup):** Add `onDialogClosed` (or `onCloseDialog`) callback on `TagLibrary` and clear `activeTag` in `TagLibrarySection.tsx` so cancelled delete dialogs stop refetching `getTagUsage` on subsequent ward pushes.
- **GUI verification MANDATORY** (`docs/gui-verification.md`): capture and visually inspect desktop (`board-shell`, `editing`, `search`, `settings-route`, `tag-library`) and phone (`photo-bundle` / `settings-route`) screenshots via `read_file` to verify single-line tabs, full `"Admin"` role text at 390px, narrow-desktop drag hint, and preserved board view returning from Settings.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/web typecheck && pnpm --filter @wardboard/web lint` | exits 0, zero warnings |
| 3 | Production build excludes preview/gallery chunks | `VITE_DISABLE_PREVIEWS=1 pnpm --filter @wardboard/web run build` | exits 0, zero `preview`/`Gallery`/`ward-fixture` chunks in `dist/assets` (then rebuild normal dist or let verify.sh build) |
| 4 | GUI verification | Run relevant `WARDBOARD_GUI_CAPTURE=1` scenarios and inspect screenshots visually | clean layout, `BoardShell` `.shell-account-role` `"Admin"` unclipped at 390px, single-line header |
| 5 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `sync/react.test.tsx`: `useSyncSelector` skips unrelated state patches; multiple `useMe()` consumers fire only one `whoami` request per live connect.
- `App.test.tsx` / `BoardShell.test.tsx`: returning from Settings preserves active board tab/zoom/camera without remounting; `VITE_DISABLE_PREVIEWS` gating test.
- `editing.test.tsx` & `SearchBox.test.tsx`: narrow-desktop drag-disabled hint on Draft; `"Add to dugout"` hidden for implicitly-in-dugout members; no duplicate alert on stale/rejected op.
- `tag-library-section.test.tsx`: closing/cancelling delete dialog stops subsequent `getTagUsage` refetches on ward updates.
- `protocol.ts` / `AcceptedView.test.tsx` / `tags`: plain `{ ok: true }` satisfies `RequestResult` without `as RequestResult` casts.

## Edge cases (each needs a test)
- Hidden `BoardShell` while Settings is open does not swallow `Escape` or keyboard shortcuts meant for Settings dialogs.
- `useMe()` still re-fetches after reconnect/identity change.

## Human checks
- Confirm navigating to Settings and clicking "Back to board" returns cleanly to your previous tab and zoom position.

## Out of scope
- Touching `docker/Dockerfile` (`T-142` will set `VITE_DISABLE_PREVIEWS=1` there), `features/settings/**` (`T-141`), `features/summary/**` (`T-140`).
