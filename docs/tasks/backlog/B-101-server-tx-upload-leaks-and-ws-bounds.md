# B-101: commitBoard transaction boundary (stale vs invalid), HTTP upload close buffer leaks, and WS heartbeat/backpressure

**Priority:** P2  
**Area:** server persistence / ws  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-133, T-135

## Finding

Several server persistence, HTTP streaming, and WebSocket lifecycle issues affect long-running reliability:

1. **Check-then-act outside `BEGIN IMMEDIATE` (`apps/server/src/store/index.ts:165-231`, `store/persist.ts:395-408`):** `commitBoard()` reads `readBoardMeta(db, next.id)` and validates `kind`, `status === 'accepted'`, and `version !== expectedVersion` *outside* `withImmediateTransaction()`. Inside the transaction, `replaceProposalBoard()` updates `WHERE id = ? AND version = ?` without checking `AND status = 'draft'`, and throws a plain `Error` that `commitBoard()` maps to `code: 'invalid'` instead of `code: 'stale'`. `createProposal()` similarly reads source/ward/tab order outside `BEGIN IMMEDIATE`, and `db/migrate.ts:19, 62` uses deferred `BEGIN` with an outside-transaction read.
2. **HTTP upload promise/buffer leaks on client disconnect (`photos/http.ts:137-139`, `import/http.ts:62-65, 116-118, 317-338, 428-430`, `photos/bundle.ts:71-79`):** `readUpload()` and `readBody()` listen only for `'data'`, `'end'`, and `'error'`, omitting `'close'`/`'aborted'`. Abrupt client disconnects leave the Promise unsettled, pinning up to 25 MiB of upload chunks in RAM. `import/http.ts` also drains arbitrarily large rejected bodies with `req.resume()` instead of closing the socket and masks unexpected internal/DB errors as `400 bad_request`. `bundle.ts` caps `manifest.portraits` at 500 but does not cap `manifest.missing`.
3. **Missing WS liveness & backpressure bounds (`ws/channel.ts:116-205, 753-761, 1066-1082`):** No periodic ping/pong heartbeat or idle timeout to reap half-open mobile/laptop sockets, no `ws.bufferedAmount` backpressure limit before broadcasting full board snapshots, `setNeedsApproval(true)` increments affected proposal versions without calling `broadcastBoards()`, and `broadcast()` omits the `connection.open` check used by the other broadcast helpers.

## Risk

Abrupt phone/browser disconnects leak server memory and half-open WS connections over multi-day uptime; concurrent writes can misreport version conflicts as `invalid` instead of `stale`; and unsubscribed clients can retain stale proposal versions after `setNeedsApproval(true)`.

## Direction

- Move board meta/status/version reads inside `withImmediateTransaction()`, add `AND status = 'draft' AND kind = 'proposal'` to `replaceProposalBoard()`, and map version conflicts to typed `stale`.
- Reject on premature `'close'` in `readUpload`/`readBody`, return `500 internal_error` for unexpected server failures in `import/http.ts`, and cap `manifest.missing`.
- Add a WS ping/pong reaper, drop sockets over a `bufferedAmount` threshold, check `connection.open` consistently, and call `broadcastBoards()` after `setNeedsApproval(true)`.

## Evidence

- `apps/server/src/store/index.ts:165-231`, `apps/server/src/store/persist.ts:395-408`, `apps/server/src/db/migrate.ts:19, 62`
- `apps/server/src/photos/http.ts:95-140`, `apps/server/src/photos/bundle.ts:71-79`, `apps/server/src/import/http.ts:62-65, 81-120, 317-338, 428-430`
- `apps/server/src/ws/channel.ts:116-205, 753-761, 1066-1082`
