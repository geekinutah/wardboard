# T-130: Fix directory-v2 missing portraits, SPA/resume race, layout messages, and collector hardening

**Milestone:** — (backlog: B-089, B-080, B-060, B-073)
**Depends on:** none
**Spec refs:** `SPEC.md` §14, §15

## Goal
Fix `directory-v2` so members without portraits are still collected as `missing`, eliminate the `collectHousehold` SPA `h1` race and fragile positional `--resume`, separate layout-mismatch diagnostic messages per cause (`B-080`), resolve all collector hardening follow-ups (`B-060`), and update the stale `tools/collector/README.md` (`B-073`).

## Scope
May change:
- `tools/collector/**`

Must not change:
- anything outside `tools/collector/**`

New dependencies allowed: none.

## Design decisions (binding)
- **B-089 (`directory-v2` missing portraits & SPA/resume race):**
  - Update `tools/collector/config/directory.json` `memberEntry` selector so it matches member containers by member link (`a[href*='/members/']`) WITHOUT requiring `img[src*='/photos/members/']`. Members without a portrait `<img>` must appear in `manifest.missing` with `reason: 'none'`.
  - In `tools/collector/src/collect.ts`: wait for actual household route/content transition after clicking a household link (e.g. URL change to target `href` or waiting for the new household's heading/member links rather than immediately resolving on a stale `h1`), and track completed households in `state.json` by stable non-PII household key (e.g. SHA-256 hash of the household `href` path, keeping backward compatibility or clear rejection of incompatible state) instead of positional array index so `--resume` survives directory reorders.
- **B-080 (Distinct layout-mismatch diagnostics):**
  - Emit distinct fixed, non-PII messages for distinct layout failures (e.g., household list did not appear in time vs. household list had no household links vs. household page had no member entries), never logging URLs, page text, or selector match text.
- **B-060 (Hardening follow-ups 1–9):**
  - `staging.test.ts`: scan `*.{ts,mts,cts,js,mjs,cjs}` in source-boundary rules (not just `*.ts`).
  - Detect session sign-out during portrait fetches (HTML response or redirect to sign-in triggers re-sign-in handoff rather than silently marking portraits `failed`).
  - Warn at startup (fixed message, no PII/paths leaked beyond staging summary) when a stale collection exceeds the 7-day retention window and support explicit cleanup.
  - Enforce `bytes.length <= MAX_IMAGE_BYTES` *before* WebP transcoding, catch `createImageBitmap` / decode errors on corrupt WebPs as per-member `failed` entries (never aborting the whole run), and call `bitmap.close()` in `finally`.
  - Use config `householdImage` pattern / URL shape consistently, clear `memberImages` cache between households so portrait buffers do not accumulate unbounded in RAM, and restrict non-loopback portrait fetches to `https:` (allow `http:` only on `127.0.0.1`/`localhost`).
  - `cli.ts`: abort on `stdin` `'close'` ONLY while actively waiting at a sign-in prompt, not after sign-in confirmation.
  - `staging.ts`: check `lstat(workDir).isSymbolicLink()` before `cleanup` deletion, handle corrupt/unparseable `state.json` safely without stranding `bundle/*` portraits, and explicitly `chmod(0o600)` written files (`writeAtomic` / `savePortrait`).
- **B-073 (`tools/collector/README.md`):**
  - Update `tools/collector/README.md` to accurately reflect shipped bundle import in Settings (T-098) and Settings collection (T-119/T-120), plus the `directory-v2` layout.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Collector unit & Playwright tests pass | `pnpm --filter @wardboard/collector test` | all existing + new tests pass |
| 2 | Collector typecheck & lint pass | `pnpm --filter @wardboard/collector typecheck && pnpm --filter @wardboard/collector lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `directory-selectors.test.ts`: household containing both a member with portrait and a member without portrait (initials/SVG placeholder) records the portrait AND records the photo-less member in `manifest.missing` (`reason: 'none'`).
- `collect.test.ts`: SPA fixture where list page already has an `<h1>` and household content loads asynchronously; `--resume` after household list reorder does not skip/duplicate; corrupt WebP and >5 MiB WebP record per-member `failed` without aborting; sign-out redirect/HTML during portrait fetch triggers re-sign-in; non-loopback `http:` portrait URL refused; distinct fixed messages for list-timeout vs zero-links vs zero-members.
- `cli.test.ts`: piped newline followed immediately by `stdin` EOF confirms sign-in and completes collection without aborting.
- `staging.test.ts`: symlinked `wardboard-collector` rejected by `cleanup`; corrupt `state.json` handled safely; source-boundary scanner scans `.js`/`.mjs` files; stale >7-day collection warning surfaced.

## Edge cases (each needs a test)
- Household where zero members have photos (all appear in `manifest.missing`, zero portraits).
- Corrupt WebP with valid `RIFF....WEBP` header and truncated payload.

## Human checks
- Live Church directory run remains tracked separately under `B-079`.

## Out of scope
- Server-side `photo-collection/job.ts` (`T-131`) or `main.ts` native wiring (`B-088`).
