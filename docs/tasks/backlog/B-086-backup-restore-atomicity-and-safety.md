# B-086: Backup/restore atomicity, stale-photo retention, post-commit WS race, ~3× RAM spike, and silent deploy integrity check

**Priority:** P1  
**Area:** server / backup  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-128

## Finding

Audit of `apps/server/src/backup/`, `apps/server/src/ws/channel.ts`, and `docs/deploy.md` surfaced six related backup/restore defects:

1. **Non-atomic photo writes & stale photos survive restore (`backup.ts:378-390`):** `copyPhotos()` writes archive photos into `dataDir/photos/` *before* `applySnapshot()`. If `applySnapshot()` rolls back, newly copied photos remain orphaned on disk (violating SPEC §10 atomic restore). On a successful restore, pre-existing photos in `dataDir/photos/` are never pruned and are silently included in every subsequent `createBackup()` (`listPhotos()` packs all matching files on disk).
2. **Post-commit, pre-close WS race & stale `connection.user.id` (`backup.ts:388-393`, `backup/http.ts:168-174`, `ws/channel.ts:392, 407, 520`):** After `applySnapshot()` commits, `restoreBackup()` yields at `await removeDbFiles(staging)` before `onRestored()` calls `operationChannel.closeAll(4000)`. During that async gap, live WS connections can mutate the restored DB, and `operate()`/`applyStatus()` read connection-time cached `connection.user.id` instead of the freshly resolved `actor` from `onMessage()`.
3. **~3× RAM spike & uncapped tar entry count (`backup/http.ts:165`, `tar.ts:127, 148`, `backup/limit.ts:2`):** Under the 1 GiB `MAX_BACKUP_BYTES` limit, restore reads the entire archive into memory (`readFile`), copies the whole buffer again in `readTar()` (`Buffer.from(input)`), and copies each entry again—peaking at ~3 GiB RAM. `readTar()` also does not cap entry count (a 1 GiB tar of 0-byte entries allocates ~2M headers/Map entries before `parseArchive` checks `entries.length`).
4. **Restored photos bypass `sanitizePhoto()` (`backup.ts:144-156, 361-368`):** `parseArchive()` checks SHA-256 against the filename stem but does not validate magic bytes or strip EXIF/metadata.
5. **No restore mutex, incomplete dry-run validation, and active collector not cancelled (`backup/http.ts:140-179`, `backup.ts:227-278`):** Concurrent `restore?mode=apply` requests can interleave; `onRestored()` does not cancel an active/review `photoCollection` job; `validateSnapshot()` omits `PRAGMA foreign_key_check`, table/column parity, and domain checks (e.g., `settings.showNeedsApproval`, accepted proposal fields), allowing `dry-run` to pass archives that fail `apply` or break runtime reads.
6. **`docs/deploy.md:87-89` restore integrity check always exits `0`:** `console.log(db.prepare("PRAGMA integrity_check").get())` exits `0` even on corruption, so a copy-pasted `set -e` runbook restore proceeds to step 4 and overwrites the live volume.

## Risk

A failed restore can leave filesystem state partially mutated; a successful restore retains deleted/stale portraits indefinitely; large backups can OOM a modest Mac Studio container; a concurrent WS edit right at restore commit can corrupt/misattribute data; and following the documented shell restore script on a corrupt archive destroys the live volume.

## Direction

- Serialize restores behind a lock; call `onRestored()` (closing WS connections and cancelling `photoCollection`) synchronously immediately after SQLite `COMMIT` before async temp cleanup; refresh `connection.user` from `resolved.user` in `ws/channel.ts`.
- Stage restored photos and reconcile/prune `dataDir/photos/` atomically alongside the DB commit, validating restored images with magic-byte/sanitization checks.
- Cap tar entry count and avoid full-archive multi-copy buffering in `readTar` / `restoreBackup`.
- Add `PRAGMA foreign_key_check` and domain/table validation to `validateSnapshot()`, plus startup cleanup of stale `.backup-*`/`.restore-*` temp files.
- Update `docs/deploy.md:87-89` so the Node one-liner exits non-zero unless `row.integrity_check === 'ok'`.

## Evidence

- `apps/server/src/backup/backup.ts:144-176, 227-278, 361-394`
- `apps/server/src/backup/http.ts:140-179`, `apps/server/src/backup/tar.ts:125-152`
- `apps/server/src/ws/channel.ts:392, 407, 520, 1049-1064`
- `docs/deploy.md:87-90`
