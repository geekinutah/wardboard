# T-133: Importer reconciliation, report parser edge cases, and server import hardening

**Milestone:** — (backlog: B-085, B-102, B-054, B-055, B-056, B-066, B-113, B-101 import/http)
**Depends on:** T-127
**Spec refs:** `SPEC.md` §8, §9, §14, §15

## Goal
Fix in-import namesake collapsing and ambiguous returning-member confirmation (`B-085`), resolve report parser and name-normalization edge cases (`B-102`, `B-113`), align LCR calling-title matching and custom origin preservation (`B-054`, `B-055`), expose `currentVersion` in `/api/import/preview` (`B-056`), harden first-import tests (`B-066`), and fix `import/http.ts` premature `'close'` cleanup and `500 internal_error` mapping.

## Scope
May change:
- `packages/importer/src/reconcile/**`
- `packages/importer/src/reports/**`
- `packages/importer/test/**`
- `apps/server/src/import/**`
- `apps/server/test/import/**`

Must not change:
- `packages/importer/src/pdf/**`, `apps/server/src/server.ts`, `apps/server/src/store/**`, `apps/server/src/ws/**`, `apps/web/**`, `packages/core/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `docs/tasks/backlog/B-085-*.md`, `B-102-*.md`, `B-054-*.md`, `B-055-*.md`, `B-056-*.md`, `B-066-*.md`, and `B-113-*.md` in full before implementing.
- **B-085:** Detect duplicate same-report occurrences in `member-list` and `without-callings` (even with matching category & gender) as ambiguous/conflicting rather than collapsing silently; populate matching existing candidates on report-conflict decisions; in `apps/server/src/import/apply.ts`, require `confirmReturn: true` when an `ambiguous` match targets a member with `removedDate !== null` and surface removed candidates in `plan.ts`.
- **B-102 & B-113:** Skip repeated column header rows on page 2+ in `out-of-unit.ts`; ignore `"No Callings"` empty-group markers and preserve org headings immediately preceding roster tables in `organizations.ts`; emit non-PII page/table index (not raw `groupName`) in `organizations.ts` `COUNT_MISMATCH` (`B-113`); align `without-callings.ts` unit-header Stake skipping and Count-only final page handling (plus `member-list.ts` Count-only final page); normalize curly apostrophes (`’`→`'`), en-dashes, suffixes (`Jr.`, `Sr.`, `III`), and comma spacing (`Smith,John`) in `reconcile.ts`; derive header/footer furniture cutoffs from page height (not hardcoded 792pt); include `member-list` in `reportFingerprint()` / duplicate detection.
- **B-054, B-055, B-056, B-066:** Normalize/alias LCR calling titles against seeded handbook labels during `apps/server/src/import/` reconciliation so standard LCR titles match seeded seats instead of creating parallel duplicates; preserve `origin: 'custom'` when an LCR row carries a custom calling marker; return `currentVersion` in `/api/import/preview` JSON response (nullable when no Current exists yet); add first-import server test hardening per `B-066`.
- **Import HTTP resilience:** In `apps/server/src/import/http.ts`, reject `readBody()` on premature `'close'` (`!req.complete`), avoid draining oversized rejected bodies indefinitely, and map unexpected internal/DB errors to `500 {"error":"internal_error"}` instead of `400 bad_request`.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Importer & server import tests pass | `pnpm --filter @wardboard/importer test && pnpm --filter @wardboard/server test -- test/import/` | all tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/importer typecheck && pnpm --filter @wardboard/importer lint && pnpm --filter @wardboard/server typecheck && pnpm --filter @wardboard/server lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Tests covering every backlog item above: same-category/gender in-import namesakes, ambiguous match to removed member requiring `confirmReturn: true`, multi-page `out-of-unit`, `"No Callings"` & org-before-roster, non-PII `organizations.ts` `COUNT_MISMATCH`, `without-callings` Stake header & count-only final page, `O’Brien`/`Jr.`/`Smith,John` matching, A4 page height, `member-list` duplicate detection, LCR title aliasing, custom calling `origin: 'custom'`, `currentVersion` in preview JSON, `B-066` first-import edge cases, and `import/http.ts` premature close + `500` mapping.

## Edge cases (each needs a test)
- Ensure all 4 committed fixtures in `fixtures/lcr-reports/` still parse and import cleanly.

## Human checks
none

## Out of scope
- Changes outside `packages/importer/src/{reconcile,reports}/**`, `packages/importer/test/**`, `apps/server/src/import/**`, and `apps/server/test/import/**`.
