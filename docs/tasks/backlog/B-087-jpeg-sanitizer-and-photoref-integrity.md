# B-087: JPEG sanitizer skips everything after first SOS; updateMember accepts nonexistent photoRef and rejects null

**Priority:** P1  
**Area:** server / photos  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-128

## Finding

Two photo-handling defects exist in `apps/server/src/photos/` and `apps/server/src/members/`:

1. **JPEG sanitizer bypass after first `SOS` (`apps/server/src/photos/sanitize.ts:52-88`):** Once `sanitizeJpeg()` reaches the first `0xFF 0xDA` (Start of Scan), it checks only that the final two bytes of the file are `0xFF 0xD9` and copies `bytes.subarray(markerStart)` verbatim. Progressive/multi-scan JPEGs can contain `APP1` (EXIF/GPS/XMP), `APP13` (IPTC), or `COM` segments between scans, and crafted JPEGs can append arbitrary polyglot bytes after the real `EOI` before a trailing `FF D9`. Minimal malformed payloads like `FF D8 FF DA FF D9` (no `SOF`, no `SOS` length) also pass. Similarly, `sanitizePng()` (`:122-145`) drops 5 named chunks instead of allow-listing safe chunks and does not require `IDAT`.
2. **Dangling `photoRef` breaks future restores & no portrait removal (`apps/server/src/members/rules.ts:82-85`, `ws/channel.ts:624-644`, `backup/backup.ts:249-253`):** `parsePhotoRef()` validates only `/^[0-9a-f]{64}\.(jpg|png)$/` and `updateMemberProfile()` never verifies that the file exists in `PhotoStore`. Writing a valid-format nonexistent `photoRef` succeeds, and every future `restoreBackup()` then fails permanently with `422 {"error":"missing_photo"}`. Furthermore, `parsePhotoRef()` rejects `null`, so Editors cannot remove a member's portrait once set (SPEC §14) or clear a dangling ref. (Minor related hygiene: `photos/store.ts:28-31` can leave `.tmp-<hex>` files on failed write/rename.)

## Risk

EXIF/GPS metadata from progressive or crafted JPEGs can survive upload into persistent storage (SPEC §9/§15 privacy boundary), and a single dangling `photoRef` permanently breaks backup restoration with no in-app way to clear it.

## Direction

- Scan JPEG entropy-coded scan data (handling `0xFF 0x00` byte-stuffing and `RST0–RST7`) through all scans to the first `EOI`, strip `APP*`/`COM` between scans, reject trailing bytes after `EOI`, and require an `SOF` segment. Prefer an explicit safe-chunk allow-list + `IDAT` check for PNG.
- Verify `photoRef` exists in `PhotoStore` before persisting in `updateMember`, allow `photoRef: null` to clear portraits (and wire portrait removal in the UI per SPEC §14), and clean up `.tmp-*` files on write failure in `PhotoStore`.

## Evidence

- `apps/server/src/photos/sanitize.ts:52-88, 122-145`
- `apps/server/src/members/rules.ts:82-85`
- `apps/server/src/ws/channel.ts:624-644`, `apps/server/src/store/index.ts:311-334`
- `apps/server/src/backup/backup.ts:249-253`, `apps/server/src/photos/store.ts:28-31`
- `SPEC.md` §9, §14, §15
