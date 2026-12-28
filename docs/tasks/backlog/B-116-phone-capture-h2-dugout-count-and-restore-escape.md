# B-116: Phone capture `h2` updates, `PhoneEditing` `dugoutCount` wiring, and `RestoreBackupControl` Escape test

**Priority:** P2  
**Area:** web phone / settings tests  
**State:** resolved  
**Found:** 2026-12-28, T-141 implementer and independent verifier notes  
**Promoted to:** T-144

## Finding

Three small follow-ups outside `T-141`'s scope were noted during `T-141` verification:
1. `apps/web/e2e/gui/phone-editing.capture.ts:27` and `apps/web/e2e/gui/phone-profile.capture.ts:24` still assert `page.getByRole('heading', { level: 1, name })` inside `openOrg()` after `T-141` demoted `PhoneBoard`'s organization heading to `<h2>` (`B-103`), causing 4 failures when running unfiltered `pnpm --filter @wardboard/web run gui:capture`.
2. `apps/web/src/shell/PhoneEditing.tsx:536` invokes `<PhoneFillSheet>` without passing `dugoutCount`, so the live all-dugout-already-in-list empty state cannot distinguish `"Everyone in the dugout is already in this list."`.
3. `apps/web/src/shell/restore-section.test.tsx` does not press `Escape` on the restore confirmation dialog, so a regression removing `Escape` dismissal in `RestoreBackupControl.tsx:54` is untested.

## Risk

Medium for unfiltered `gui:capture` (4 failures on `phone-editing.capture.ts` and `phone-profile.capture.ts`); low for `dugoutCount` wording and `RestoreBackupControl` Escape test coverage.

## Direction

Update `level: 1` → `level: 2` in `phone-editing.capture.ts:27` and `phone-profile.capture.ts:24`, pass active non-removed `dugoutCount` from `PhoneEditing.tsx` to `PhoneFillSheet`, and add an `Escape`-key dismissal (and in-flight lock) test for `RestoreBackupControl`.

## Evidence

- `docs/tasks/evidence/T-141.md`
- `apps/web/e2e/gui/phone-editing.capture.ts:27`, `apps/web/e2e/gui/phone-profile.capture.ts:24`
- `apps/web/src/shell/PhoneEditing.tsx:536`
- `apps/web/src/features/settings/RestoreBackupControl.tsx:54`
