# T-140: Web design tokens, Removed/Summary/Presentation/Dugout/Photos/Import polish, and design doc alignment

**Milestone:** — (backlog: B-028, B-029, B-033, B-039, B-051, B-057, B-062, B-064, B-111, B-065 import/present, B-105 summary csv)
**Depends on:** T-136, T-138
**Spec refs:** `SPEC.md` §4, §6, §7, §8, §15

## Goal
Add design tokens for removed summary CSS (`B-028`), surface `Removed {date}` on `RemovedCard` and align artboard 9 (`B-029`), fix Summary singular/plural grammar & lazy CSV generation (`B-033`, `B-105` csv), display ward name & baseline date in the Presentation footer (`B-039`), fix `PhotoUpload` error visibility during replacement & styled 44px button (`B-051`, `B-057`), group/paginate `ImportReview` rows with bulk new-member resolution while keeping namesakes individual (`B-062`), fix the Dugout `"All"` pressed chip invisible label (`B-064`), polish first-import wording & capture coverage (`B-065` import/present), and remove stale scroll-zoom captions in design docs (`B-111`).

## Scope
May change:
- `docs/design/README.md`
- `docs/design/ui-canvas/Removed.dc.html`
- `docs/design/ui-canvas/Summary.dc.html`
- `docs/design/ui-canvas/Zoom.dc.html`
- `apps/web/src/design/tokens.css`
- `apps/web/src/design/tokens.ts`
- `apps/web/src/design/tokens.test.ts`
- `apps/web/src/design/RemovedCard.tsx`
- `apps/web/src/design/components.css`
- `apps/web/src/design/components.test.tsx`
- `apps/web/src/features/removed/**`
- `apps/web/src/features/org-view/OrganizationView.tsx`
- `apps/web/src/features/group-view/GroupDetail.tsx`
- `apps/web/src/features/aaronic/AaronicView.tsx`
- `apps/web/src/features/aaronic/AaronicView.test.tsx`
- `apps/web/src/shell/board-levels.test.tsx`
- `apps/web/src/features/summary/**`
- `apps/web/src/features/presentation/**`
- `apps/web/src/shell/PresentMode.tsx`
- `apps/web/src/shell/present-mode.test.tsx`
- `apps/web/src/features/dugout/**`
- `apps/web/src/features/photos/PhotoUpload.tsx`
- `apps/web/src/features/photos/PhotoUpload.test.tsx`
- `apps/web/src/features/photos/PhotoCompareDialog.tsx`
- `apps/web/src/features/photos/PhotoCompareDialog.test.tsx`
- `apps/web/src/features/photos/photos.css`
- `apps/web/src/features/import/**`
- `apps/web/src/shell/ImportSection.tsx`
- `apps/web/src/shell/import-section.css`
- `apps/web/src/shell/import-section.test.tsx`
- `apps/web/src/shell/FirstImport.tsx`
- `apps/web/src/shell/first-import.test.tsx`
- `apps/web/e2e/import-settings.spec.ts`
- `apps/web/e2e/gui/present-mode.capture.ts`
- `apps/web/e2e/gui/removed.capture.ts`
- `apps/web/e2e/gui/summary.capture.ts`
- `apps/web/e2e/gui/dugout.capture.ts`

Must not change:
- `apps/web/src/features/photos/assignPhoto.test.ts`, `apps/web/src/features/settings/**`, `apps/web/src/features/phone-shell/**`, `apps/web/src/features/phone-board/**`, `apps/web/src/features/phone-changes/**`, `apps/web/src/features/phone-dugout/**`, `apps/web/src/features/phone-person/**`, `apps/web/src/features/search/**`, `apps/web/src/features/tags/**`, `apps/web/src/shell/BoardShell.tsx`, `apps/web/src/shell/EditingLayer.tsx`, `apps/web/src/shell/PhoneApp.tsx`, `apps/web/src/shell/PhoneEditing.tsx`, `apps/web/src/shell/RestoreSection.tsx`, `apps/web/src/sync/**`, `apps/server/**`, `packages/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-028`, `B-029`, `B-033`, `B-039`, `B-051`, `B-057`, `B-062`, `B-064`, `B-111`, `B-065`, and `B-105` (Summary/CSV item) in full before implementing.
- **B-028 (Removed summary tokens):** Define semantic tokens in `docs/design/README.md`, `apps/web/src/design/tokens.ts`, and `apps/web/src/design/tokens.css` for the removed summary panel border (`#b9bec4`) and diff-line fill (`#f1f2f0`), and replace the raw hex values in `apps/web/src/features/removed/removed.css` with those CSS variables.
- **B-029 (`RemovedCard` date & artboard 9 alignment):** Accept optional `removedDate?: string | null` on `RemovedCard` (formatting e.g. `Removed Oct 24` when a valid `YYYY-MM-DD` date is passed, falling back to `Removed from Current` when omitted/null/invalid), wire `member.removedDate` from `OrganizationView`, `GroupDetail`, `AaronicView`, and `removed/preview.tsx`, and remove the non-spec explanatory filler hint line from `docs/design/ui-canvas/Removed.dc.html` so artboard 9 and `docs/design/README.md` agree.
- **B-033 & B-105 (Summary grammar & lazy CSV):**
  - Fix collapsed vacancies copy in `Summary.tsx` to use proper singular/plural grammar (`1 position` vs `{count} positions`, `1 group` vs `{k} groups`) and keep singular/plural divergence heading (`1 difference` vs `{total} differences`); align `docs/design/ui-canvas/Summary.dc.html` and tests (`rows.test.ts`, `Summary.test.tsx`).
  - Compute CSV lazily inside the Download CSV click handler (not eagerly on every render of `Summary.tsx`) and avoid running `diffBoards` twice in `csv.ts`.
- **B-039 (Presentation footer ward name & baseline date):** Accept optional `wardName?: string | null` on `Presentation.tsx` (rendering `${wardName} · Baseline ${date}` / `${wardName} · Imported ${date}` when provided, and `Baseline ${date}` / `Imported ${date}` cleanly when omitted, tested in `Presentation.test.tsx`) and thread real `baselineCapturedAt` in `PresentMode.tsx` (from `baseline?.capturedAt` or `client.getProposal(proposal.id)` `createdAt` fallback for proposals, and `board.capturedAt` / `boards?.current?.importedAt` when presenting Current; leave `wardName` omitted in `PresentMode.tsx` since `Ward` does not store a ward name). Also fix `apps/web/e2e/gui/present-mode.capture.ts` (`B-065`) so the desktop capture does not crop the title row at the top.
- **B-051 & B-057 (`PhotoUpload` error visibility & styled 44px control):**
  - When a replacement photo upload/assign fails while `PhotoCompareDialog` is open, display the error alert inside `PhotoCompareDialog` (or close the dialog cleanly and show the alert clearly on top without treating it as success).
  - Replace the unstyled native file-input chrome in `PhotoUpload.tsx`/`photos.css` with a design-system `Button`-styled `<label>` (≥ 44px target height) wrapping a visually-hidden `<input type="file">`, preserving its accessible label and keyboard focus ring.
- **B-062 & B-065 (`ImportReview` grouping/pagination + `ImportSection` first-import copy):**
  - Group `ImportReview.tsx` identity rows by decision kind (e.g., Namesakes/conflicts requiring individual resolution first, Returning members, New members), paginate or collapse large unambiguous New-member lists, and offer an explicit bulk action (`"Accept all new members"` / `"Treat remaining new as new"`) ONLY for unambiguous `new` rows — **never** bulk-resolving `ambiguous` / namesake / `report_conflict` rows (per `SPEC.md` §8).
  - In `ImportSection.tsx`, when `current === null` (first import), use first-import wording (not `"Replace Current with the three LCR reports"`) and display each selected file name only once (not duplicated between native input + caption). Also tighten `apps/web/e2e/import-settings.spec.ts` (`B-065`) to assert a named member/card instead of whole-body `innerText` diff.
- **B-064 (Dugout `"All"` pressed chip label):** Fix the pressed-state CSS in `apps/web/src/features/dugout/dugout.css` so `"All"` (and all category filter chips) render high-contrast visible text in both pressed and unpressed states.
- **B-111 (Design reference scroll-zoom captions):** Update `docs/design/ui-canvas/Zoom.dc.html` and `docs/design/README.md` to match `SPEC.md` §4 (double-click, pinch, Zoom in/out, Esc, Fit ward — no scroll zoom).
- **GUI verification MANDATORY** (`docs/gui-verification.md`): capture and visually inspect `dugout`, `removed`, `summary`, `present-mode`, `photos`, and `import` screenshots via `read_file` across desktop, phone (Chromium + WebKit), and TV viewports — explicitly confirming `"All"` label is visible in pressed state, `Removed Oct 24` renders cleanly, Presentation footer shows ward name + baseline date without top cropping, and `PhotoUpload` renders as a 44px styled button!

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/web typecheck && pnpm --filter @wardboard/web lint` | exits 0, zero warnings |
| 3 | GUI verification | Run `dugout`, `removed`, `summary`, `present-mode`, `photos`, `import` captures and inspect PNGs visually via `read_file` | `"All"` visible, `Removed {date}` clean, 44px styled photo button, TV footer populated & uncropped |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `tokens.test.ts` & `removed.css`: new removed-summary tokens exist and `removed.css` uses `var(--...)` instead of raw `#b9bec4`/`#f1f2f0`.
- `components.test.tsx`: `RemovedCard` renders `Removed Oct 24` with `removedDate: '2026-10-24'` and falls back to `Removed from Current` when omitted/invalid.
- `Summary.test.tsx` & `csv.test.ts`: singular/plural grammar (`1 position across 1 group`, `2 positions across 1 group`, `1 difference`); `summaryCsv` is not called on initial render (only on Download click) and calls `diffBoards` once.
- `present-mode.test.tsx` & `Presentation.test.tsx`: footer renders ward name and baseline capture date.
- `PhotoUpload.test.tsx` & `PhotoCompareDialog.test.tsx`: failed replacement upload surfaces visible alert inside dialog (or cleanly after close); styled button wraps hidden file input with accessible label.
- `ImportReview.test.tsx` & `import-section.test.tsx`: grouped/collapsible New members with bulk action that leaves namesakes/conflicts unresolved; first-import copy when `current === null` and single file-name display.
- `DugoutPanel.test.tsx`: `"All"` pressed chip keeps visible text and accessible name.

## Edge cases (each needs a test)
- `RemovedCard` with invalid `removedDate` string does not throw `RangeError`.
- Bulk "new members" button in `ImportReview` is disabled/absent when there are no unresolved `new` rows and never auto-resolves `ambiguous`/`report_conflict` rows.

## Human checks
- Confirm Dugout `"All"` chip, `PhotoUpload` button, grouped Import Review, and TV Presentation footer look crisp on desktop and TV.

## Out of scope
- Touching `BoardShell.tsx`, `EditingLayer.tsx`, `PhoneApp.tsx`, `SettingsPage.tsx`, `docker/**`, or `packages/core/**`.
