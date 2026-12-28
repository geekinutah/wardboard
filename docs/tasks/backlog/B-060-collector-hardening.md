# B-060: Collector hardening follow-ups from T-061

**Priority:** P2  
**Area:** tools/collector  
**State:** accepted  
**Found:** 2026-10-29, T-061 implementer and verifiers (rounds 1–3)  
**Promoted to:** T-122 (partial: item 10)

## Finding

T-061 shipped with four known gaps, none of which contradicts its contract:
1. The source-boundary tests (`sources()` in `tools/collector/test/staging.test.ts:281-284`) scan only `*.ts`. A `.js`/`.mjs` helper in `src/` escapes the forbidden-API and network-client rules. The runtime observer still caught it in the verifier's X8 mutation.
2. `signedOut` is detected only on page loads. If the session expires during portrait fetches, those portraits are recorded as `failed` instead of prompting a re-sign-in.
3. Bounded retention is enforced only by refusing `--resume` after 7 days. There is no warning or automatic cleanup when a stale collection is left in staging (SPEC §15 "bounded retention policy").
4. If the real directory serves portraits from a CDN host, `context.request.get` fetches from that host by design. The fixture-host test cannot model this. Mike's first real run will show it.

A 2026-12-28 repo-wide review found six additional hardening issues in `tools/collector`:
5. **Corrupt/oversized WebP handling (`collect.ts:95-123, 314-318`):** `acceptPortrait` checks `bytes.length <= MAX_IMAGE_BYTES` inside `portraitExtension`, then falls through to `isWebp(bytes)` without re-checking size (passing arbitrarily large WebPs as base64 over CDP). A corrupt WebP causes `createImageBitmap` to throw outside the first-attempt retry `try/catch`, aborting the entire run instead of recording `failed`. `bitmap.close()` is never called.
6. **Hard-coded route filter & unbounded RAM cache (`collect.ts:282-308`):** `context.route` blocks household photos via hard-coded `url.includes('/photos/households/')` instead of config, and `memberImages` caches every downloaded portrait `Promise<Buffer | undefined>` for the whole run without clearing between households.
7. **Cleartext `http:` portrait fetches (`collect.ts:375, 323-324`):** Unlike `config.ts:52-63` (which restricts `http:` `startUrl` to loopback), `fetchPortrait` permits `http:` to arbitrary hosts via `context.request.get` (carrying session cookies and following redirects).
8. **CLI `stdin` EOF aborts collection (`cli.ts:104-108`):** `input.on('close', () => controller.abort())` fires on EOF even after sign-in confirmation, aborting piped/automated invocations right as collection begins.
9. **Staging cleanup symlink & corrupt `state.json` edge cases (`staging.ts:78-81, 135-145, 171-190`, `collect.ts:310`):** `cleanup` does not reject a symlinked `wardboard-collector` work directory; unparseable `state.json` causes `recordedFiles()` to return `[]` while still deleting `state.json`, stranding `bundle/*.{jpg,png}` portraits as user files; `writeFile({ mode: 0o600 })` does not tighten permissions on pre-existing files.
10. **Redundant Playwright install in `test` script (`tools/collector/package.json:11`):** `"test": "playwright install chromium && vitest run"` runs on every `pnpm -r test` ahead of `verify.sh`'s own browser step, and `tools/collector`'s `playwright` version is not pinned to `apps/web`'s `@playwright/test`.

## Risk

Items 1, 3, 7, and 9 weaken the SPEC §15 data-handling and staging guarantees. Items 2, 5, 6, and 8 cause silently incomplete or aborted collection runs on real wards.

## Direction

- Scan `*.{ts,mts,cts,js,mjs,cjs}`.
- Check for the signed-out state when a portrait fetch returns HTML or a redirect.
- Warn at startup about collections older than the retention window, and offer cleanup.
- Cap WebP byte size before transcoding, catch `createImageBitmap` failures as per-member `failed` entries, and call `bitmap.close()`.
- Bound/evict `memberImages` between households, restrict non-loopback portrait fetches to `https:`, abort on `stdin` close only while waiting for sign-in, guard `staging.cleanup` against symlinks and corrupt `state.json`, and remove redundant `playwright install` from `tools/collector`'s `test` script.

## Evidence

- docs/tasks/evidence/T-061.md (round 1 implementer notes; round 2 and 3 verifier notes)
- 2026-12-28 repo-wide review: `tools/collector/src/collect.ts:95-123, 282-324, 375`, `tools/collector/src/cli.ts:104-108`, `tools/collector/src/staging.ts:78-81, 135-145, 171-190`, `tools/collector/package.json:11`
