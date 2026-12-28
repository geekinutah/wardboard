# B-095: No navigation to /settings anywhere in the Phone UI

**Priority:** P1  
**Area:** web phone  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-132

## Finding

`SettingsLink` is mounted only in desktop `BoardShell` (`apps/web/src/shell/BoardShell.tsx:266`). Phone viewports (`< 768px`) render `PhoneApp` / `PhoneShell`, which have no link, menu item, or button anywhere to navigate to `/settings`, even though `SettingsPage` and its sub-flows (People & access, Tags, Import, Photos, Backup & restore, Presentation toggle) were built and tested at phone widths.

## Risk

Phone users (including an Admin using an iPhone) cannot reach Settings without manually typing `/settings` into the browser address bar.

## Direction

Add a reachable, 44px-compliant Settings navigation entry in `PhoneShell` (for example in the board-switcher sheet or top header) so phone users can open `/settings` and return to the board cleanly.

## Evidence

- `apps/web/src/features/phone-shell/PhoneShell.tsx`
- `apps/web/src/shell/PhoneApp.tsx`
- Compare desktop: `apps/web/src/shell/BoardShell.tsx:266`
