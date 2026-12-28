# B-093: PhotoBundleSection ignores assignPhoto failures and races server cleanup

**Priority:** P1  
**Area:** web photos  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-132

## Finding

`apps/web/src/shell/PhotoBundleSection.tsx` mishandles `assignPhoto()` results and asynchronous cleanup:

1. In `handleImport` (`:513-525`), `await assignPhoto(client, memberId, inc.photoRef)` returns `Promise<RequestResult>` (which never rejects), yet the return value is discarded and `appliedCount` is unconditionally set to `plan.apply.length`—reporting success even when the WebSocket is offline or the server rejects `updateMember`.
2. In `PhotoBatchReview`'s `onUseNew` (`:793-799`), `void assignPhoto(...)` is fire-and-forget, `replacedCount` is incremented unconditionally, and on the final replacement `finishCollected()` immediately calls `postCancel('cleanup')` while the final `updateMember` call is still in flight.
3. Lines `:534-540` build `/api/photos/${photoRef}` directly instead of using `photoUrl()` (`encodeURIComponent`), and `handleReview` (`:451-482`) / `handleImport` (`:496-547`) do not guard state updates with `mounted.current` after awaits.

## Risk

Failed portrait assignments are silently counted as imported/replaced, and collected staging cleanup can run before the last portrait assignment commits.

## Direction

Check `result.ok` on every `assignPhoto()` call, count only confirmed successes, surface failed assignments clearly in the UI, await the final `onUseNew` assignment before calling `finishCollected()`, use `photoUrl()`, and check `mounted.current` across async boundaries.

## Evidence

- `apps/web/src/shell/PhotoBundleSection.tsx:451-547, 793-799`
