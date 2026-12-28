# T-138: Web sync client robustness and view correctness follow-ups

**Milestone:** — (backlog: B-104, B-024, B-034, B-044, B-048, B-076)
**Depends on:** none
**Spec refs:** `SPEC.md` §3, §4, §6, §8, §10

## Goal
Resolve all `SyncClient` edge-case hangs/typing bugs (`B-024`, `B-034`, `B-044`, `B-104`) and view-correctness issues across `StartProposal`, `SummaryMode`, `Summary`, `AaronicView`, `AcceptedMode`, `EditingLayer`/`SearchBox`, `SettingsPage`/`SettingsRoute`/`RestoreSection`, `Presentation`, `PhoneApp`/`PhonePersonSheet`/`PhoneProfileSheet`, and `GroupDetail` (`B-048`, `B-076`, `B-104`).

## Scope
May change:
- `apps/web/src/sync/**`
- `apps/web/src/shell/StartProposal.tsx`
- `apps/web/src/shell/start-proposal.test.tsx`
- `apps/web/src/shell/board-levels.tsx`
- `apps/web/src/shell/board-levels.test.tsx`
- `apps/web/src/shell/SummaryMode.tsx`
- `apps/web/src/shell/summary-mode.test.tsx`
- `apps/web/src/shell/AcceptedMode.tsx`
- `apps/web/src/shell/accepted-mode.test.tsx`
- `apps/web/src/shell/EditingLayer.tsx`
- `apps/web/src/shell/editing.test.tsx`
- `apps/web/src/shell/SettingsRoute.tsx`
- `apps/web/src/shell/settings-route.test.tsx`
- `apps/web/src/shell/RestoreSection.tsx`
- `apps/web/src/shell/restore-section.test.tsx`
- `apps/web/src/shell/PhoneApp.tsx`
- `apps/web/src/shell/phone-app.test.tsx`
- `apps/web/src/features/summary/Summary.tsx`
- `apps/web/src/features/summary/Summary.test.tsx`
- `apps/web/src/features/aaronic/**`
- `apps/web/src/features/search/**`
- `apps/web/src/features/settings/SettingsPage.tsx`
- `apps/web/src/features/settings/SettingsPage.test.tsx`
- `apps/web/src/features/settings/types.ts`
- `apps/web/src/features/settings/messages.ts`
- `apps/web/src/features/settings/messages.test.ts`
- `apps/web/src/features/presentation/Presentation.tsx`
- `apps/web/src/features/presentation/Presentation.test.tsx`
- `apps/web/src/features/phone-person/**`
- `apps/web/src/features/group-view/GroupDetail.tsx`
- `apps/web/src/features/group-view/GroupDetail.test.tsx`

Must not change:
- `apps/web/src/features/canvas/**`, `apps/web/src/features/dnd/**`, `apps/web/src/features/phone-shell/**`, `apps/web/src/features/summary/csv.ts`, `apps/web/src/shell/BoardShell.tsx`, `apps/web/src/shell/PersonPanel.tsx`, `apps/web/src/shell/PhotoBundleSection.tsx`, `apps/server/**`, `packages/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-104`, `B-024`, `B-034`, `B-044`, `B-048`, and `B-076` in full before implementing.
- **SyncClient (`B-024`, `B-034`, `B-044`, `B-104`):**
  - `B-024`: settle pending `send()` waiters cleanly if subscription changes before commit arrives.
  - `B-034`: match non-empty `requestId` when present, and on an empty-`requestId` `settings` broadcast settle only the oldest pending `settings` waiter (matching the unchanged server broadcast shape in `B-034` so real server calls succeed while overlapping calls do not all resolve on one broadcast).
  - `B-044`: fix `RequestResult` success typing so `{ ok: true }` is valid without casts.
  - `B-104`: guard `socket.send(...)` inside `try/catch` in `request()`/`requestResult()` (cleaning up timers/map entries and returning error result instead of rejecting); fail malformed `proposalCreated`/`access` frames immediately with `BAD_REPLY` instead of 10s timeout; clear `this.baselines` on `stop()`/reconnect/restore; handle rejected `subscribe` frames gracefully (falling back to Current instead of hanging on `"Loading board…"`).
- **Views (`B-048`, `B-076`, `B-104`):**
  - `StartProposal.tsx`: add disconnect/unmount cleanup & timeout to `waitForBoard` (`StartProposalDialog` `pendingRef` rejection guard is handled in `T-137`, which owns `StartProposalDialog.tsx`).
  - `Summary.tsx`: defer `URL.revokeObjectURL(url)` (e.g., `setTimeout(..., 1000)`) so Safari/WebKit CSV downloads don't abort.
  - `SummaryMode.tsx`: fetch `getProposal(proposalId)` (or pass real `createdAt`) so the desktop summary subtitle displays the baseline capture date.
  - `AaronicView.tsx` & `board-levels.tsx`: accept and render `RemovedState` (`RemovedCard` / `removed={true}`) for removed members/positions and add `data-zoom-target` on quorum columns for Level 3 drill-down.
  - `AcceptedMode.tsx`: retry `getProposal` when `status` returns to `'live'`, render a Back/Exit button while loading, and add unit test covering stale `getProposal` reply guard (`B-048`).
  - `PhoneApp.tsx`: fix `B-076` so a late phone Changes detail doesn't overwrite/leave the active proposal on `"net only"`.
  - `EditingLayer.tsx` / `SearchBox.tsx`: proactively fetch listed boards for `"All proposals & Current"` search (matching `PhoneApp`), wire `onHighlight` cleanly instead of discarding it, and show outside calling info rather than `'No calling'` for out-of-unit members.
  - `SettingsPage.tsx` / `RestoreSection.tsx` / `Presentation.tsx` / `SettingsRoute.tsx`: guard `Intl.DateTimeFormat` against invalid dates (`Number.isNaN(date.getTime())`), surface `setShowNeedsApproval` failures, block Escape/backdrop dismissal while remove/transfer mutations are in flight, use `useId()` instead of hardcoded modal IDs, and stop coercing unknown errors to `'forbidden'` in `SettingsRoute.toActionResult`.
  - `PhonePersonSheet.tsx` / `PhoneProfileSheet.tsx` / `GroupDetail.tsx`: accurate Current wording (not `"in this proposal"`), hide `"Add to dugout"` when already implicitly in dugout, add `onError` fallback on `PhoneProfileSheet` `<img>`, surface unexpected profile save errors, and pass `needsApproval` on `GroupDetail` `PersonCard`.
- **GUI verification MANDATORY** (`docs/gui-verification.md`): capture and inspect affected views (`aaronic`, `summary-mode`, `accepted-mode`, `settings`, `phone-person`, `phone-profile`, `search`) via `read_file`.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Web unit tests pass | `pnpm --filter @wardboard/web test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/web typecheck && pnpm --filter @wardboard/web lint` | exits 0 |
| 3 | GUI verification | Run relevant `WARDBOARD_GUI_CAPTURE=1` scenarios and inspect screenshots visually | clean layout, no clipping/overflow |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Unit tests covering `B-024`, `B-034`, `B-044`, `B-048`, `B-076`, and every `B-104` bug fixed above.

## Edge cases (each needs a test)
- Invalid date string in `SettingsPage`, `RestoreSection`, and `Presentation` falls back cleanly without throwing `RangeError`.
- Malformed `proposalCreated`/`access` WS frame rejects immediately instead of waiting 10s.

## Human checks
none

## Out of scope
- Touching `BoardShell.tsx`, `Canvas.tsx`, `DndSurface.tsx`, `PhoneShell.tsx`, or `csv.ts`.
