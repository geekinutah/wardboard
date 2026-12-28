# T-141: Phone Settings layout, PhoneShell artboard polish, PhoneFillSheet wording, Current bar scoping, and single-h1 landmarks

**Milestone:** — (backlog: B-040, B-059, B-063, B-065 phone fill, B-077, B-103 phone h1, B-105 restore dedup)
**Depends on:** T-137, T-138
**Spec refs:** `SPEC.md` §2, §5, §10

## Goal
Fix Settings `People & access` phone layout so the Admin badge and user row actions stack cleanly at 390px without clipping or horizontal overflow (`B-040`, `B-063`), deduplicate the restore picker/modal shared by `RestoreSection` and `SettingsPage` (`B-105`), add the `Live`/connection indicator, switcher footnote, and proposal options to `PhoneShell` per `PhoneHome.dc.html`/`PhoneTabs.dc.html` (`B-059`), fix `PhoneFillSheet` empty-state wording (`B-065`), scope `CurrentReadOnlyBar` to the Board tab on phones (`B-077`), and demote phone child-tab `<h1>` headings to `<h2>` so phone pages have a single `<h1>` (`B-103`).

## Scope
May change:
- `apps/web/src/features/settings/**`
- `apps/web/src/shell/RestoreSection.tsx`
- `apps/web/src/shell/restore-section.test.tsx`
- `apps/web/src/features/phone-shell/**`
- `apps/web/src/features/phone-board/**`
- `apps/web/src/features/phone-changes/**`
- `apps/web/src/features/phone-dugout/**`
- `apps/web/src/features/phone-person/PhoneFillSheet.tsx`
- `apps/web/src/features/phone-person/fill-sheet.test.tsx`
- `apps/web/src/shell/PhoneApp.tsx`
- `apps/web/src/shell/phone-app.css`
- `apps/web/src/shell/phone-app.test.tsx`
- `apps/web/src/shell/phone-editing.test.tsx`
- `apps/web/src/shell/StartProposal.tsx`
- `apps/web/src/shell/start-proposal.test.tsx`
- `apps/web/e2e/phone-app.spec.ts`
- `apps/web/e2e/phone-board.spec.ts`
- `apps/web/e2e/phone-changes.spec.ts`
- `apps/web/e2e/phone-changes-live.spec.ts`
- `apps/web/e2e/phone-editing.spec.ts`
- `apps/web/e2e/phone-profile.spec.ts`
- `apps/web/e2e/phone-search-dugout.spec.ts`
- `apps/web/e2e/phone-search-live.spec.ts`
- `apps/web/e2e/phone-shell.spec.ts`
- `apps/web/e2e/worker-isolation.spec.ts`
- `apps/web/e2e/gui/phone-app.capture.ts`
- `apps/web/e2e/gui/phone-board.capture.ts`
- `apps/web/e2e/gui/phone-changes.capture.ts`
- `apps/web/e2e/gui/phone-changes-live.capture.ts`
- `apps/web/e2e/gui/phone-search-dugout.capture.ts`
- `apps/web/e2e/gui/phone-shell.capture.ts`
- `apps/web/e2e/gui/settings-route.capture.ts`
- `apps/web/e2e/gui/settings.capture.ts`

Must not change:
- `apps/web/src/app.css`, `apps/web/src/App.tsx`, `apps/web/src/shell/BoardShell.tsx`, `apps/web/src/shell/EditingLayer.tsx`, `apps/web/src/shell/PhoneEditing.tsx`, `apps/web/src/shell/PhotoBundleSection.tsx`, `apps/web/src/shell/ImportSection.tsx`, `apps/web/src/shell/PresentMode.tsx`, `apps/web/src/sync/**`, `apps/web/src/features/photos/**`, `apps/web/src/features/summary/**`, `apps/web/src/features/removed/**`, `apps/server/**`, `packages/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-040`, `B-059`, `B-063`, `B-065`, `B-077`, `B-103`, and `B-105` (RestoreSection/SettingsPage dedup) in full before implementing.
- **B-040 & B-063 (Settings phone layout):** In `apps/web/src/features/settings/settings.css` (and `SettingsPage.tsx` if needed), stack each user row's badge and action buttons cleanly beneath the user's name/login at phone widths (`<= 640px`), removing the `min-width: 560px` horizontal overflow so the `"Admin"` / `"Editor"` badge and `"Make editor"` / `"Transfer admin"` / `"Remove access"` buttons are 100% readable and reachable with ≥ 44px touch targets and zero horizontal overflow (`scrollWidth <= clientWidth`) at 390px! Add a phone horizontal-overflow assertion in `apps/web/e2e/gui/settings.capture.ts`.
- **B-105 (Restore picker/modal dedup):** Extract the duplicated backup restore confirmation dialog / file-picker logic shared between `apps/web/src/shell/RestoreSection.tsx` and `apps/web/src/features/settings/SettingsPage.tsx` into a shared component under `apps/web/src/features/settings/` (e.g., `RestoreBackupControl.tsx`), preserving all existing accessibility, `useId()`, and invalid-date guard behavior.
- **B-059 (`PhoneShell` artboard parity):**
  - Add a compact connection status indicator (`Live` / `Reconnecting…` / `Offline`, with `role="status"`) in the `PhoneShell` header (matching `PhoneHome.dc.html` and wired from `PhoneApp.tsx` sync `status`, which also makes `apps/web/e2e/gui/settings-route.capture.ts` pass cleanly on phone viewports!).
  - Add the board switcher footnote (`"Each person picks their own board — switching does not move anyone else."`, matching `PhoneTabs.dc.html`).
  - Add per-proposal options (`Options for <name>` button/menu in the switcher supporting rename/delete or archive per `SPEC.md` §6 and `PhoneTabs.dc.html`, wired cleanly in `PhoneApp.tsx` where editable/authorized).
- **B-065 (`PhoneFillSheet` empty-state wording):** Pick the empty message in `PhoneFillSheet.tsx` based on whether unfiltered candidates exist (`candidates.length === 0` vs filtered `visible.length === 0`): empty dugout says `"No one in the dugout."`; all dugout members already in the list says `"Everyone in the dugout is already in this list."` (or clear distinction); non-blank query filtering out existing candidates says `"No matching people."`.
- **B-077 (`CurrentReadOnlyBar` scoping on phones):** In `PhoneApp.tsx` (and `StartProposal.tsx` if helpful), render `CurrentReadOnlyBar` only on the `'board'` tab when viewing Current — hide it on `'changes'`, `'search'`, and `'dugout'` tabs so those tabs aren't crowded by duplicate read-only chrome.
- **B-103 (Single `<h1>` on phone pages):** Demote child-tab top-level `<h1>` headings inside `PhoneBoard.tsx` (organization heading), `PhoneChanges.tsx` (`Changes` heading, with subsections `<h3>`), and `PhoneDugout.tsx` (`Dugout` heading) to `<h2>` (keeping `PhoneShell`'s active board title as the page's sole `<h1>`), updating the heading-level assertions in `PhoneBoard.test.tsx`, `PhoneChanges.test.tsx`, `PhoneDugout.test.tsx`, `PhoneShell.test.tsx`, `phone-app.test.tsx`, `phone-editing.test.tsx`, and the in-scope phone e2e & GUI capture files!
- **GUI verification MANDATORY** (`docs/gui-verification.md`): capture and visually inspect `settings`, `settings-route`, `phone-shell`, `phone-app`, `phone-board`, `phone-changes`, `phone-changes-live`, and `phone-search-dugout` at `phone-chromium` (390×844), `phone-webkit` (390×844), and `desktop-chromium` (1440×900) via `read_file` — confirming `"Admin"` badge and user actions stack cleanly with zero clipping on 390px phone WebKit & Chromium, `Live` badge & switcher footnote appear cleanly in `PhoneShell`, and `CurrentReadOnlyBar` is hidden on phone `Changes`/`Search`/`Dugout` tabs!

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/web typecheck && pnpm --filter @wardboard/web lint` | exits 0, zero warnings |
| 3 | GUI verification | Run `settings`, `settings-route`, `phone-shell`, `phone-app`, `phone-board`, `phone-changes`, `phone-changes-live`, `phone-search-dugout` captures and inspect PNGs via `read_file` | zero clipping/overflow at 390px Chromium & WebKit, `Live` indicator visible |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `SettingsPage.test.tsx` & `restore-section.test.tsx`: shared restore control works identically in both places; phone responsive rules keep zero overflow.
- `PhoneShell.test.tsx`: renders `Live` / `Reconnecting…` / `Offline` status indicator, switcher footnote, proposal options menu, and strictly ONE `<h1>` across `PhoneBoard`, `PhoneChanges`, and `PhoneDugout`.
- `fill-sheet.test.tsx`: distinct empty-state messages for empty dugout, all dugout members already in list, and non-matching search query.
- `phone-app.test.tsx`: `CurrentReadOnlyBar` renders on Current `'board'` tab and is absent on Current `'changes'`, `'search'`, and `'dugout'` tabs.

## Edge cases (each needs a test)
- `PhoneFillSheet` with a non-blank query when the dugout is genuinely empty still says `"No one in the dugout."` (not `"No matching people."`).
- `PhoneShell` header with a long proposal name + `Live` indicator + `Settings` link does not overflow horizontally at 390px.

## Human checks
- On an iPhone (390px Safari), verify Settings People & access rows, PhoneShell `Live` badge + proposal options, and Current tab bar scoping feel comfortable one-handed.

## Out of scope
- Touching `apps/web/src/app.css` (`.shell-account-role` is in `T-139`), `BoardShell.tsx`, `EditingLayer.tsx`, `ImportSection.tsx`, or `PresentMode.tsx`.
