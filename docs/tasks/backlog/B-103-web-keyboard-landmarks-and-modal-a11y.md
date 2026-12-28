# B-103: Desktop canvas lacks keyboard navigation; phone nests main and duplicate h1; modal focus-trap/Escape gaps

**Priority:** P2  
**Area:** web a11y  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-137, T-141

## Finding

Accessibility review of `apps/web/src/` surfaced three structural issues:

1. **Desktop canvas has no keyboard navigation (`Canvas.tsx:346-352`, `WardOverview.tsx:100-108`, `OrganizationView.tsx:157-166`):** `Canvas.onKeyDown` handles only `Escape` (`up`). Organization tiles (`wb-overview-tile`), group rows (`wb-org-group-row`), and member cards (`wb-group-card`/`wb-org-card-wrapper`) have no `tabIndex` or `Enter`/`Space` handlers, so keyboard-only users cannot select an organization, drill Level 1 → 2 → 3, or open `PersonPanel`/`NotesDialog` from the board.
2. **Phone layout nests `<main>` inside `<main>` and renders multiple `<h1>`s (`PhoneShell.tsx:160, 167`, `PhoneBoard.tsx:114, 260`, `PhoneChanges.tsx:14-33`, `PhoneDugout.tsx:64, 196`):** `PhoneShell` wraps `{children}` in `<main>` and renders `<h1 className="wb-phone-board-title">`, while `PhoneBoard` and `PhoneChanges` render a nested `<main>` and child screens render another `<h1>`. Also `PhoneDugout` omits `aria-hidden="true"` on the avatar span (`:196`) and renders non-interactive `<article>` rows when `!editable` (preventing profile/notes inspection on Current/Accepted).
3. **Inconsistent modal focus management & hardcoded IDs (`PhotoCompareDialog.tsx`, `SettingsPage.tsx:266, 285, 671, 719, 783`, `RestoreSection.tsx:125`, `dnd/dialogs.tsx`, `person/NotesDialog.tsx`, `proposals/StartProposalDialog.tsx`):** `PhotoCompareDialog` has no `Escape` handler and no focus management; `SettingsPage`, `RestoreSection`, `DropDialog`, `NotesDialog`, and `StartProposalDialog` lack focus trapping and focus restoration on close (unlike `TagLibrary.tsx:105-127`, which implements both); `SettingsPage` and `RestoreSection` use hardcoded element IDs rather than `useId()`.

## Risk

Keyboard-only and screen-reader users cannot navigate the desktop board, encounter invalid landmark nesting on phones, and lose focus or escape modals unexpectedly.

## Direction

- Make desktop tiles, group rows, and member cards keyboard-focusable and activatable (`Enter`/`Space` to select/drill/inspect).
- Keep a single `<main>` and heading hierarchy in `PhoneShell` + child phone views, and let users open read-only profiles from `PhoneDugout` on Current/Accepted.
- Extract a shared accessible dialog hook/primitive (focus trap, return focus, `Escape` handling, `useId()`) and apply it consistently across all modals.

## Evidence

- `apps/web/src/features/canvas/Canvas.tsx:346-352`, `WardOverview.tsx:100-108`, `OrganizationView.tsx:157-166`
- `apps/web/src/features/phone-shell/PhoneShell.tsx:160, 167`, `PhoneBoard.tsx:114, 260`, `PhoneChanges.tsx:14-33`, `PhoneDugout.tsx:64, 194-205`
- `apps/web/src/features/photos/PhotoCompareDialog.tsx`, `SettingsPage.tsx:266-783`, `RestoreSection.tsx:125`, `TagLibrary.tsx:105-127`
