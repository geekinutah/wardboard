# T-128: Harden backup/restore atomicity, JPEG sanitizer, and photoRef integrity

**Milestone:** — (backlog: B-086, B-087)
**Depends on:** none
**Spec refs:** `SPEC.md` §9, §10 (Backup and restore), §14 (Direct upload & portrait removal), §15

## Goal
Fix backup/restore atomicity, stale-photo retention, post-commit WS race/stale `connection.user`, large-archive RAM/tar bounds, dry-run validation, `docs/deploy.md` integrity exit code, JPEG post-`SOS` sanitizer bypass, and `updateMember` `photoRef` existence + `null` removal.

## Scope
May change:
- `apps/server/src/backup/**`
- `apps/server/src/photos/sanitize.ts`
- `apps/server/src/photos/store.ts`
- `apps/server/src/members/**`
- `apps/server/src/store/index.ts`
- `apps/server/src/ws/channel.ts`
- `apps/server/src/server.ts`
- `apps/server/test/backup/**`
- `apps/server/test/photos/**`
- `apps/server/test/members/**`
- `apps/server/test/ws/**`
- `docs/deploy.md`
- `scripts/deploy.test.mjs`

Must not change:
- `apps/server/src/photo-collection/**`, `apps/server/src/import/**`, `apps/web/**`, `packages/**`, `tools/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- **B-086 (Backup/restore & WS close race):**
  - Serialize `POST /api/admin/restore?mode=apply` with a mutex so concurrent restores cannot interleave (return 409 `restore_in_progress` or queue cleanly).
  - Invoke `onRestored()` synchronously immediately after `applySnapshot()` commits (before `await removeDbFiles(staging)`), closing all WS connections and cancelling any active/review `photoCollection` job in `server.ts`.
  - In `ws/channel.ts`: refresh `connection.user = resolved.user` on every authenticated WS message and use the freshly resolved actor in `operate()` and `applyStatus()` instead of connection-time cached IDs.
  - Make photo restoration atomic with the DB commit and prune stale pre-restore photos from `dataDir/photos/` on successful restore (no orphan photos left on rollback; no pre-restore photos surviving into future backups). Validate restored photos with `sanitizePhoto()` / magic-byte checks (reject archives containing non-image or unsanitized EXIF payloads or verify magic bytes + clean format).
  - In `tar.ts` / `backup.ts`: cap tar entry count (e.g. 10,000 entries), avoid unnecessary extra full-buffer copies (`subarray` slices rather than copying the full archive + copying every entry), and add startup cleanup for stale `.backup-*`, `.restore-*`, and `photos/.tmp-*` temp files.
  - In `validateSnapshot()`: run `PRAGMA foreign_key_check`, verify expected tables/columns and `readShowNeedsApproval` / `readWard` / board readability so `dry-run` rejects archives that would fail `apply` or break runtime reads.
  - In `docs/deploy.md` restore step 2: check `row?.integrity_check === 'ok'` and call `process.exit(1)` if not (so `set -e` stops before overwriting the live volume). Update `scripts/deploy.test.mjs` to assert this non-zero exit check.
- **B-087 (JPEG/PNG sanitizer & `photoRef` integrity):**
  - `apps/server/src/photos/sanitize.ts`: scan JPEG entropy-coded scan data (handling `0xFF 0x00` byte-stuffing and `RST0–RST7` markers `0xD0–0xD7`) across *all* scans through the first `EOI` (`0xFF 0xD9`), strip `APP*`/`COM` between scans, reject trailing bytes after `EOI`, and require an `SOF` segment (`0xC0–0xC3`, etc.). For PNG, allow-list safe chunks (`IHDR`, `PLTE`, `tRNS`, `IDAT`, `IEND`, `sRGB`, `gAMA`, `cHRM`, `iCCP`, `pHYs`) and require `IDAT`.
  - `apps/server/src/photos/store.ts`: clean up `.tmp-<hex>` in `catch` if `writeFile` or `rename` fails, and expose a synchronous or async `exists(ref)` check.
  - `apps/server/src/members/rules.ts`, `store/index.ts`, `ws/channel.ts`: allow `photoRef: null` in `updateMember` to clear a member's portrait (SPEC §14), and verify non-null `photoRef` exists in `PhotoStore` before persisting (refuse nonexistent refs with `not_found` / `bad_request` so future restores can never be broken by dangling refs).

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Server unit tests pass | `pnpm --filter @wardboard/server test` | all existing + new tests pass |
| 2 | Deploy runbook structural tests pass | `node --test scripts/deploy.test.mjs` | `# fail 0` |
| 3 | Typecheck & lint pass | `pnpm --filter @wardboard/server typecheck && pnpm --filter @wardboard/server lint` | exits 0 |
| 4 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Backup/restore: rollback leaves zero new photos in `dataDir/photos/`; successful restore prunes stale pre-restore photos; `dry-run` rejects FK-broken/corrupt-settings snapshot; `readTar` rejects excessive entry counts; restored non-image photo rejected; `onRestored` fires synchronously on commit before async staging removal; WS uses refreshed `actor.id` after user/role change.
- Sanitizer: progressive/multi-scan JPEG with `APP1`/EXIF after first `SOS` has EXIF stripped; JPEG with trailing bytes after `EOI` or missing `SOF` (`FF D8 FF DA FF D9`) is rejected; PNG with unknown/private ancillary chunk strips it and PNG without `IDAT` is rejected.
- `updateMember`: nonexistent `photoRef` is refused; `photoRef: null` clears portrait cleanly and backup/restore succeeds afterward.
- `scripts/deploy.test.mjs`: asserts restore step 2 exits non-zero when `integrity_check !== 'ok'`.

## Edge cases (each needs a test)
- `0xFF 0x00` stuffed bytes and `RST` markers inside JPEG scan data are preserved intact without false marker termination.
- Concurrent `restore?mode=apply` requests serialize or return `409` cleanly without corrupting state.

## Human checks
none

## Out of scope
- UI button to clear portrait in `apps/web` (can follow in web polish), `photo-collection/job.ts` races (`T-131`), HTTP security headers (`B-100`).
