# B-105: Production bundle ships /__gallery and /__preview/* with no route code-splitting; useSync/useMe over-subscription and shell duplication

**Priority:** P2  
**Area:** web build / architecture  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-139, T-140, T-141, T-144

## Finding

Several frontend bundle-size, subscription, and maintainability issues have accumulated across `apps/web/src/`:

1. **Dev/test preview routes shipped in production (`App.tsx:1, 15-17`, `main.tsx:10-28`, `apps/web/dist/assets/`):** `Gallery` (`apps/web/src/design/Gallery.tsx`) is statically imported into the main `App` bundle (`110 KB` JS / `17 KB` CSS), and `PreviewApp` + 25 `preview-*.js` chunks + `ward-fixture.ts` are built into `dist/assets` and reachable at `/__gallery` and `/__preview/*` in production.
2. **No desktop/phone/route code-splitting (`App.tsx`):** `BoardShell`, `PhoneApp`, `SettingsRoute`, `ImportSection`, `PhotoBundleSection`, `SummaryMode`, `AcceptedMode`, and `PresentMode` are all statically imported, so phone clients download desktop DnD/Canvas/Presentation and vice versa.
3. **`useSync()` over-subscription & duplicate `whoami` traffic (`sync/react.tsx:125-145, 200-213, 236-240`):** Every `patch()` creates a new `SyncState`, re-rendering all `useSync()` consumers on every op/access/settings frame (unlike `useAccess()`, which uses a slice selector). Each mounted component calling `useMe()` (`BoardShell`, `MemberTagsSection`, `FirstImport`, `SettingsRoute`, `PhoneApp`) independently fires a `whoami` WS request on live connect.
4. **Shell duplication & imperative DOM/style injection:** `coreProposal`, `BoardWaiter`, `committedBoard`, and `approvePlacement` handling are duplicated between `shell/EditingLayer.tsx:74-200` and `shell/PhoneEditing.tsx:75-282`; backup restore picker/modal is duplicated between `shell/RestoreSection.tsx` and `features/settings/SettingsPage.tsx:582-827`; `shell/PersonPanel.tsx:45-61, 137-155` mutates `#wb-editing-dugout` imperatively via `document.createElement` + `dugout.prepend(panel)` and injects an inline `<style>` tag; `Summary.tsx:61-62` eagerly computes `summaryCsv` on every render (`csv.ts:41, 44` runs `diffBoards` twice).

## Risk

Unnecessary JS payload and 90+ emitted asset files in production, exposed test fixture routes in production deployments, redundant re-renders and WS requests, and higher bug-drift risk across duplicated desktop/phone editing code.

## Direction

- Gate `/__gallery` and `/__preview/*` behind a build-time flag (enabled in dev/e2e/gui-capture builds, omitted from production Docker builds) and `React.lazy()`-split `BoardShell`, `PhoneApp`, and `SettingsRoute`.
- Add slice selectors for `useSync()` consumers, deduplicate `whoami`/`getSettings` inside `SyncClient` or `SyncProvider`, extract shared editing/restore helpers, and replace `PersonPanel.tsx`'s imperative DOM/style injection with declarative JSX + CSS.

## Evidence

- `apps/web/src/App.tsx:1, 15-17`, `apps/web/src/main.tsx:10-28`, `apps/web/src/sync/react.tsx:125-145, 200-254`
- `apps/web/src/shell/EditingLayer.tsx:74-200`, `PhoneEditing.tsx:75-282`, `RestoreSection.tsx`, `PersonPanel.tsx:45-61, 137-155`
- `apps/web/src/features/settings/SettingsPage.tsx:582-827`, `features/summary/Summary.tsx:61-62`, `features/summary/csv.ts:41, 44`
