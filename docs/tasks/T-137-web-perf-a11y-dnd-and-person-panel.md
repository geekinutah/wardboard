# T-137: Web pan/zoom & PhoneSearch perf, desktop keyboard canvas nav, phone landmarks, modal focus traps, DnD polish, and PersonPanel layout shift

**Milestone:** — (backlog: B-097 web, B-103, B-047, B-032, B-108)
**Depends on:** T-126, T-132
**Spec refs:** `SPEC.md` §4, §5, §10

## Goal
Eliminate per-frame `BoardShell` re-renders during pan/zoom and $O(N^2)$ dugout computation in `PhoneSearch` (`B-097` web), add desktop canvas keyboard navigation, fix phone nested `<main>` / duplicate `<h1>` landmarks, standardize modal focus-trap & Escape behavior (`B-103`), fix canvas `pointerdown` closing transient pickers (`B-047`), polish DnD hover/error/lockout states (`B-032`), and prevent `PersonPanel` dismissal from shifting canvas layout and dropping org-tile double-clicks (`B-108`).

## Scope
May change:
- `apps/web/src/shell/BoardShell.tsx`
- `apps/web/src/shell/BoardShell.test.tsx`
- `apps/web/src/shell/PersonPanel.tsx`
- `apps/web/src/shell/person-panel.test.tsx`
- `apps/web/src/shell/TagsWiring.tsx`
- `apps/web/e2e/phone-board.spec.ts`
- `apps/web/e2e/gui/phone-board.capture.ts`
- `apps/web/src/features/canvas/**`
- `apps/web/src/features/ward-overview/**`
- `apps/web/src/features/org-view/**`
- `apps/web/src/features/dnd/**`
- `apps/web/src/features/phone-search/**`
- `apps/web/src/features/phone-shell/**`
- `apps/web/src/features/phone-board/**`
- `apps/web/src/features/phone-changes/**`
- `apps/web/src/features/phone-dugout/**`
- `apps/web/src/features/photos/PhotoCompareDialog.tsx`
- `apps/web/src/features/photos/PhotoCompareDialog.test.tsx`
- `apps/web/src/features/person/NotesDialog.tsx`
- `apps/web/src/features/person/NotesDialog.test.tsx`
- `apps/web/src/features/proposals/StartProposalDialog.tsx`
- `apps/web/src/features/proposals/StartProposalDialog.test.tsx`

Must not change:
- `apps/web/src/sync/**`, `apps/web/src/shell/PhotoBundleSection.tsx`, `apps/web/src/shell/PhoneApp.tsx`, `apps/web/src/shell/EditingLayer.tsx`, `apps/web/src/shell/SettingsRoute.tsx`, `apps/web/src/features/settings/**`, `apps/web/src/features/search/**`, `apps/web/src/features/summary/**`, `apps/web/src/features/aaronic/**`, `apps/web/src/features/phone-person/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-097`, `B-103`, `B-047`, `B-032`, and `B-108` in full before implementing.
- **B-097 (Web performance):**
  - `PhoneSearch.tsx:266-268`: precompute dugout `Set<MemberId>` once outside `results.people.map(...)` (or use `person.dugout`).
  - `BoardShell.tsx`: memoize derived core views (`removedState`, `removedRows`, `diffBoards`, `vacancies`, `dugout`, `wardOverview`, etc.) with `useMemo` keyed on `[board, baseline, ward, currentBoard]` so pan/zoom `camera.x`/`camera.y`/`camera.scale` updates do not recompute domain derivations on every frame!
- **B-103 & B-047 (Accessibility & focus):**
  - Desktop canvas (`WardOverview.tsx`, `OrganizationView.tsx`, `Canvas.tsx`): add `tabIndex={0}` and `Enter`/`Space` keyboard activation to org tiles (`data-zoom-target="org:..."`), group rows (`data-zoom-target="group:..."`), and member cards (`data-member-id`) so keyboard-only users can select, drill Level 1 → 2 → 3, and open notes/inspector without a mouse.
  - Phone landmarks (`PhoneBoard.tsx`, `PhoneChanges.tsx`, `PhoneDugout.tsx`): eliminate nested `<main>` inside `PhoneShell`'s `<main>` (use `<section aria-label=...>` / `<div>`, updating `PhoneBoard.test.tsx`, `apps/web/e2e/phone-board.spec.ts`, and `apps/web/e2e/gui/phone-board.capture.ts` to assert the `<section>`/`region` landmark); add `aria-hidden="true"` on `PhoneDugout` avatar spans and make rows interactive when `!editable` so users can inspect profiles on Current/Accepted. (Keep child-tab `<h1>` headings unchanged in `T-137`; heading-level demotion across phone tabs & `phone-app.test.tsx` is deferred to Wave 3 Phone Polish to avoid scope overlap with `T-138`.)
  - Modal focus-trapping & Escape: add Escape handling + focus trap + focus restoration on close to `PhotoCompareDialog`, `NotesDialog`, `StartProposalDialog`, and `dnd/dialogs.tsx` (matching `TagLibrary.tsx:105-127`). Also in `StartProposalDialog.tsx` (`B-104`), guard `onCreate` promise rejection in `try/finally` so `pendingRef` never stays stuck.
  - `B-047`: In `Canvas.tsx`, do not steal focus onto `.wb-canvas` on `pointerdown` when the pointer lands inside an interactive control, dialog, or transient picker inside the canvas, and remove the T-088 `onPointerDown` `stopPropagation` workaround in `TagsWiring.tsx`.
- **B-032 & B-108 (DnD polish & PersonPanel):**
  - `B-032`: polish invalid/can't-drop hover indicator, touch-action on phones, null-label lockout, and human-friendly alert wording in `features/dnd/`.
  - `B-108`: prevent `PersonPanel.tsx` from causing a canvas grid layout shift when dismissed on org-tile click (e.g., render as overlay/fixed sidebar or avoid shifting canvas geometry, and replace inline `<style>` / `document.createElement` if clean within scope).
- **GUI verification MANDATORY** (`docs/gui-verification.md`): capture and visually inspect affected desktop, phone (Chromium + WebKit), and TV screenshots (`canvas`, `phone-shell`, `phone-board`, `phone-changes`, `phone-dugout`, `person-panel`, `dnd`) via `read_file`.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/web typecheck && pnpm --filter @wardboard/web lint` | exits 0 |
| 3 | GUI verification | Run relevant `WARDBOARD_GUI_CAPTURE=1` scenarios and inspect screenshots visually | no clipping, overlap, or overflow |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Keyboard `Enter`/`Space` navigation from Level 1 org tile → Level 2 group row → Level 3 + member inspector.
- Phone shell + child views render a single `<main>` landmark (no nested `<main>`); `PhoneDugout` rows are inspectable when `!editable`.
- `PhotoCompareDialog`, `NotesDialog`, `StartProposalDialog`, and `DropDialog` close on Escape and trap/restore focus.
- `Canvas` `pointerdown` inside a transient picker/button does not steal focus (`B-047`).
- `BoardShell` pan/zoom does not recompute memoized board derivations; `PhoneSearch` computes dugout once per render.
- DnD polish (`B-032`) and `PersonPanel` open while double-clicking an org tile still enters Level 2 (`B-108`).

## Edge cases (each needs a test)
- `NotesDialog` cancel/Escape disabled while save is in flight and unexpected rejections surface an error instead of swallowing.

## Human checks
- Confirm keyboard Tab + Enter/Space navigation on the desktop board and double-clicking an org tile while the Person Inspector is open.

## Out of scope
- `SettingsPage` / `RestoreSection` (`T-138`), route code-splitting (`B-105`, Wave 3/4).
