# B-104: Web sync and view correctness follow-ups (disconnect hangs, Safari CSV revoke, SummaryMode date, AaronicView removed state, AcceptedMode retry, search)

**Priority:** P2  
**Area:** web sync / shell  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-138

## Finding

Several web sync-client and view-wiring bugs were identified across `apps/web/src/sync/` and `apps/web/src/shell/` + `features/`:

1. **`StartProposal.waitForBoard` hang & listener leak (`StartProposal.tsx:33-46`, `StartProposalDialog.tsx:121-130`):** Subscribes to `client` with no timeout, disconnect check, or unmount cleanup; if the socket drops between `proposalCreated` and `boards`, the dialog stays stuck on `"Creating…"`. `StartProposalDialog.settle` lacks `try/catch`, so an unexpected rejection leaves `pendingRef.current = true`.
2. **`SyncClient` edge-case robustness (`sync/client.ts:368, 436-475, 700-701, 812-851, 926-937, 987-999`):** `request()`/`requestResult()` register timers/entries before unguarded `socket.send(...)`; `applyProposalCreated` and `applyAccess` return early on malformed frames instead of calling `finishResult(..., BAD_REPLY)` (hanging 10s as `offline`); `this.baselines` is never cleared on `stop()`/reconnect/restore; rejected `subscribe` frames without a pending `requestId` leave `BoardShell`/`PhoneApp` stuck on `"Loading board…"` instead of falling back to Current.
3. **Safari/WebKit CSV download failure (`features/summary/Summary.tsx:48-58`):** `downloadCsv` calls `URL.revokeObjectURL(url)` synchronously right after `anchor.click()`, breaking async blob downloads in Safari/WebKit.
4. **Desktop `SummaryMode` omits baseline capture date (`shell/SummaryMode.tsx:31-42`):** Passes hardcoded `createdAt: ''`, so the subtitle always omits the baseline date (unlike `PhoneApp`, which fetches `getProposal`).
5. **`AaronicView` omits `RemovedState` (`features/aaronic/AaronicView.tsx:120-143`, `shell/board-levels.tsx:96-105`):** Does not accept `removed` or render `RemovedCard` for removed members/positions in Aaronic Priesthood quorums, and lacks `data-zoom-target` on quorum columns for Level 3 drill-down.
6. **`AcceptedMode` does not retry `getProposal` after reconnect (`shell/AcceptedMode.tsx:60-74, 111-118`):** Effect omits `status`, so a transient `offline` error never retries when `status` returns to `'live'`, and the loading screen offers no Back/Exit control.
7. **Desktop `ShellSearch` cross-board & filter highlight gaps (`shell/EditingLayer.tsx:308-329, 360-361`, `features/search/SearchBox.tsx:139, 325-327, 588`):** `"All proposals & Current"` only searches previously visited boards (unlike `PhoneApp`, which proactively fetches all listed boards); `onHighlight` is discarded (`const [, setHighlight] = useState(...)`) despite UI copy promising board highlights; `SearchBox` displays `'No calling'` for out-of-unit members.
8. **Unguarded date formatting, ignored errors & minor view polish (`SettingsPage.tsx:28-36, 86-97, 212-220, 663, 713`, `RestoreSection.tsx:9-17`, `Presentation.tsx:52-54`, `SettingsRoute.tsx:74-77`, `PhonePersonSheet.tsx:96, 157-169`, `PhoneProfileSheet.tsx:90-98, 125`, `NotesDialog.tsx:55-76`, `OrganizationView.tsx:100-115`, `GroupDetail.tsx:174-182`):** `Intl.DateTimeFormat.format(new Date(...))` throws `RangeError` on invalid dates; `handleToggleNeedsApproval` ignores failure results; `SettingsPage` dialogs close on Escape/backdrop while mutations are in flight; `SettingsRoute.toActionResult` maps unknown errors to `'forbidden'`; `PhoneProfileSheet` `<img>` lacks `onError` fallback; `OrganizationView` omits `tags`/`needsApproval` and `GroupDetail` omits `needsApproval` on `PersonCard`.

## Risk

Users hit silent failures, stuck loading/creating modals on flaky mobile networks, broken CSV downloads on Safari, missing removed-member warnings in Aaronic Priesthood, and misleading error messages in Settings.

## Direction

Split into small targeted contracts when promoted (e.g., one for `SyncClient`/`StartProposal`/`AcceptedMode`, one for `SummaryMode`/Safari CSV/`AaronicView`/`ShellSearch`, and one for `SettingsPage`/date/card polish), each with unit tests reproducing the failure before fixing.

## Evidence

- `apps/web/src/sync/client.ts:368, 436-475, 700-701, 812-851, 926-937, 987-999`
- `apps/web/src/shell/StartProposal.tsx:33-46`, `SummaryMode.tsx:31-42`, `AcceptedMode.tsx:60-74, 111-118`, `EditingLayer.tsx:308-329`, `SettingsRoute.tsx:74-77`
- `apps/web/src/features/summary/Summary.tsx:48-58`, `aaronic/AaronicView.tsx:120-143`, `settings/SettingsPage.tsx:28-36, 86-97, 212-220`, `phone-person/PhonePersonSheet.tsx:96, 157-169`, `PhoneProfileSheet.tsx:90-98, 125`
