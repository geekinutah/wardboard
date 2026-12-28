# B-092: useCurrentBoard serves a permanently stale Current board after an LCR import

**Priority:** P1  
**Area:** web sync  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-132

## Finding

When an Admin runs an LCR import (`replaceCurrent`), the server preserves Current's `boardId` and increments `boards.current.version` (`apps/server/src/store/persist.ts:340-345`). However, `useCurrentBoard()` in `apps/web/src/shell/board-levels.tsx:148-174` caches fetched Current boards strictly by `currentBoardId` (`if (currentBoards[currentBoardId] !== undefined) return`) and never re-fetches when `boards.current.version` changes. Additionally, if the effect cleans up while a fetch is in flight (`cancelled = true`), `requestedCurrentIds` is not cleared until the old promise settles.

## Risk

Any desktop or phone client viewing a proposal (or returning from Settings after running an import without a full page reload) computes `useRemovedState()` (removed-member and removed-position markers), `SummaryMode` / `PhoneChanges` divergence summaries, and `AcceptedMode`'s `acceptBlockReasons()` against the pre-import Current snapshot.

## Direction

Key `useCurrentBoard`'s cache and in-flight tracking by `${currentBoardId}:${currentVersion}` (reading `boards?.current?.version`), and clear in-flight tracking cleanly on effect cleanup or version change. Add unit/e2e tests proving removed markers and divergence updates appear immediately after `replaceCurrent` without reload.

## Evidence

- `apps/web/src/shell/board-levels.tsx:148-174`
- `apps/server/src/store/persist.ts:340-345`
