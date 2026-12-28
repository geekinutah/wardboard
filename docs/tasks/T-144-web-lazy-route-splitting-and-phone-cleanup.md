# T-144: Final web route code-splitting (`BoardShell`/`PhoneApp`/`SettingsRoute`) and phone capture/test cleanups

**Milestone:** — (backlog: B-105, B-116)
**Depends on:** T-139, T-141
**Spec refs:** `SPEC.md` §2, §5, §10

## Goal
Finish `B-105` route-level code splitting so `BoardShell`, `PhoneApp`, and `SettingsRoute` load as separate lazy JS chunks without `PhoneApp` pulling `SettingsRoute`, and resolve `B-116` (update `phone-editing.capture.ts` & `phone-profile.capture.ts` for `h2` org headings so unfiltered `gui:capture` passes 100%, wire `dugoutCount` from `PhoneEditing.tsx` into `PhoneFillSheet`, and add `Escape` key test coverage on `RestoreBackupControl`).

## Scope
May change:
- `apps/web/src/shell/navigation.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/App.test.tsx`
- `apps/web/src/shell/BoardShell.tsx`
- `apps/web/src/shell/PhoneApp.tsx`
- `apps/web/src/shell/SettingsRoute.tsx`
- `apps/web/src/shell/PhoneEditing.tsx`
- `apps/web/src/shell/first-import.test.tsx`
- `apps/web/src/shell/phone-app.test.tsx`
- `apps/web/src/shell/phone-editing.test.tsx`
- `apps/web/src/shell/restore-section.test.tsx`
- `apps/web/e2e/gui/phone-editing.capture.ts`
- `apps/web/e2e/gui/phone-profile.capture.ts`

Must not change:
- `packages/**`, `apps/server/**`, `tools/**`, `scripts/**`, `docker/**`, `apps/web/src/features/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-105` and `B-116` in full before implementing.
- **B-105 (Final lazy route splitting):**
  - Extract `SETTINGS_PATH`, `navigate`, `usePathname`, and `SettingsLink` (if shared) from `apps/web/src/shell/SettingsRoute.tsx` into `apps/web/src/shell/navigation.ts` (re-exporting from `SettingsRoute.tsx` if any existing test imports them from `SettingsRoute.tsx`) and update `App.tsx`, `BoardShell.tsx`, `PhoneApp.tsx`, and `SettingsRoute.tsx` to import navigation helpers from `./navigation.ts` so `BoardShell` and `PhoneApp` have zero static dependency on `SettingsRoute.tsx`!
  - Convert `BoardShell`, `PhoneApp`, and `SettingsRoute` in `apps/web/src/App.tsx` to `React.lazy()` + `<Suspense>` (preserving the `B-041` `hidden={isSettings}` mount-retention behavior when navigating between the board and Settings!).
  - Verify with `VITE_DISABLE_PREVIEWS=1 pnpm --filter @wardboard/web run build` that `dist/assets` emits separate chunks for `BoardShell`, `PhoneApp`, and `SettingsRoute` (and still emits zero `preview`/`Gallery`/`ward-fixture` chunks), then rebuild normal dist cleanly.
  - Update synchronous `<App />` assertions in `apps/web/src/shell/first-import.test.tsx` and `apps/web/src/shell/phone-app.test.tsx` to `async`/`findByRole`/`waitFor` so Vitest exercises the real `React.lazy()` + `<Suspense>` path with zero test-only bypasses.
- **B-116 (Phone captures, `dugoutCount`, `RestoreBackupControl` Escape test):**
  - Update `apps/web/e2e/gui/phone-editing.capture.ts:27` and `apps/web/e2e/gui/phone-profile.capture.ts:24` from `level: 1` to `level: 2` (matching `PhoneBoard`'s `<h2>` organization heading from `T-141`).
  - Pass `dugoutCount={dugout(board, ward).length}` (active non-removed dugout count) from `apps/web/src/shell/PhoneEditing.tsx:536` into `<PhoneFillSheet>`, and add a unit test in `apps/web/src/shell/phone-editing.test.tsx` proving the live all-dugout-in-list empty state displays `"Everyone in the dugout is already in this list."`.
  - Add an `Escape`-key dismissal test (and in-flight `isApplyingRestore` Escape-lock assertion) for `RestoreBackupControl` in `apps/web/src/shell/restore-section.test.tsx` (verifying a mutation disabling `Escape` in `RestoreBackupControl.tsx` fails the test!).
- **GUI verification MANDATORY** (`docs/gui-verification.md`): run unfiltered `pnpm --filter @wardboard/web run gui:capture` to prove ALL GUI capture scenarios pass (zero failures across all 220 tests, including `phone-editing.capture.ts` and `phone-profile.capture.ts`), visually inspect `phone-editing`, `phone-profile`, `board-shell`, and `settings-route` PNGs via `read_file` across desktop and phone Chromium/WebKit, and remove `apps/web/gui-artifacts/` before committing.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/web typecheck && pnpm --filter @wardboard/web lint` | exits 0, zero warnings |
| 3 | Lazy chunk build check | `VITE_DISABLE_PREVIEWS=1 pnpm --filter @wardboard/web run build` | emits separate `BoardShell`, `PhoneApp`, and `SettingsRoute` JS chunks and zero preview/gallery/fixture chunks |
| 4 | Full unfiltered GUI capture & visual check | `pnpm --filter @wardboard/web run gui:capture` + `read_file` PNG inspection | 0 failures across all capture files; clean desktop/phone renders |
| 5 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `apps/web/src/App.test.tsx`: `App` lazily loads `BoardShell`, `PhoneApp`, and `SettingsRoute` cleanly while still preserving `B-041` board state & `hidden` guards across Settings navigation.
- `apps/web/src/shell/phone-editing.test.tsx`: opening `PhoneFillSheet` on a list vacancy when all dugout members are already in that list displays `"Everyone in the dugout is already in this list."`.
- `apps/web/src/shell/restore-section.test.tsx`: pressing `Escape` dismisses the restore confirmation dialog when idle and is blocked while apply is in flight.

## Edge cases (each needs a test)
- `first-import.test.tsx` & `phone-app.test.tsx` render `<App />` cleanly through real `React.lazy()` + `<Suspense>` without flaky races on `whoami`.
- `RestoreBackupControl` Escape key does NOT close the dialog while restore apply promise is pending.

## Human checks
none

## Out of scope
- Touching `packages/core/**`, `apps/server/**`, `apps/web/src/features/**`, or `docker/**`.
