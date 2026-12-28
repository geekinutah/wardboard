# T-136: Core structural-order consolidation, domain edge cases, validation, timestamps, and O(N) search

**Milestone:** — (backlog: B-014, B-098, B-099, B-002, B-011, B-012, B-022, B-097 core)
**Depends on:** T-129
**Spec refs:** `SPEC.md` §3, §4, §5, §6, §7, §8, §10

## Goal
Consolidate all 8 structural-ordering implementations in `packages/core` and delete dead sorting (`B-014`), fix all core domain edge cases including moving Elders Quorum Secretary to `eq_president` per Mike's confirmed Handbook 30.8.1 decision (`B-098`), fix core validation/prototype-safety/determinism/`readonly` gaps (`B-099`, `B-002`, `B-011`, `B-022`), add optional capture/import timestamp on `Board` and reopen audit on `Proposal` (`B-012`), and optimize `search()` and `dugout()` from quadratic/cubic to linear per board (`B-097` core).

## Scope
May change:
- `packages/core/src/derive/**`
- `packages/core/src/diff/**`
- `packages/core/src/model/**`
- `packages/core/src/ops/**`
- `packages/core/src/rules/**`
- `packages/core/src/search/**`
- `packages/core/src/summary/**`
- `packages/core/src/tags/**`
- `packages/core/src/util/**`
- `packages/core/src/index.ts`
- `packages/core/test/derive/**`
- `packages/core/test/diff/**`
- `packages/core/test/model/**`
- `packages/core/test/ops/**`
- `packages/core/test/rules/**`
- `packages/core/test/search/**`
- `packages/core/test/summary/**`
- `packages/core/test/tags/**`
- `packages/core/test/util/**`

Must not change:
- `packages/core/src/fixtures/**`, `packages/core/test/fixtures/**`, `apps/**`, `packages/importer/**`, `tools/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-014`, `B-098`, `B-099`, `B-002`, `B-011`, `B-012`, `B-022`, and `B-097` in full before implementing.
- **B-014:** Extract one shared internal `packages/core/src/util/structural-order.ts` using intermediate entity-id tie-break with `localeCompare(..., 'en')` across all 8 call sites, and remove the ~115 lines of unused sorting from `derive/overview.ts`. (Update any test that asserted the old divergent UTF-16 tie-break only if genuinely caused by unifying the tie-break, and document why.)
- **B-098 (Mike confirmed EQ Secretary → `eq_president` on 2026-12-28):**
  - `derive/overview.ts`: map baseline releases/removed positions onto `board`'s `BoardGroupId` via `key` (or lineage/group mapping) so cross-ID `changeCount` works when `baseline` and `board` have distinct `BoardGroupId`s; match leadership presidency by `key` rather than `${boardGroup.name} Presidency` string.
  - `ops/positions.ts` / `ops/presidency.ts`: allow custom `presidency_aligned` seats in a presidency group to cascade-release with the president (or set appropriate `leadershipRole` / check `genderRule === 'presidency_aligned'` in `isReleasedWithPresident`) so replacing a Sunday School President with opposite gender succeeds; fix `presidencyReleases(before, after)` so a counselor/secretary promoted to president via `releaseOccupant` is not double-reported as a cascaded release.
  - `rules/gender.ts`: match `'primary'` / `'sunday school'` org names inclusively (e.g. `'Primary Presidency'`, `'Sunday School Presidency'`, `'Ward Primary'`), include `'young men'` in male orgs, include bare `'counselor'` in Primary/Sunday School leadership titles, include `'temple and family history leader'` without `'ward '`, and avoid hardcoding `"Sunday School presidency"` in error text for non-SS `presidency_aligned` groups.
  - `derive/organization.ts`: include calling groups nested under a `presidency`/`bishopric` in `organizationView` rather than dropping them.
  - `summary/summary.ts`: include full ancestor calling-group chain in `lineText`; route **Elders Quorum Secretary** (and custom non-presidency seats inside EQ Presidency) to `eq_president` (only President, First Counselor, Second Counselor route to `eq_presidency_stake` per Handbook 30.8.1 / 8.3.4 — update `test/summary/summary.test.ts:154` as explicitly authorized by Mike); ensure release `positionId` consistency; check `removedState` for `accepted` proposals consistently.
- **B-099, B-002, B-011, B-012, B-022:**
  - Reject empty/whitespace entity IDs in `createWard`/`createBoard` and duplicate `(memberId, positionId)` entries in `validateApprovals`.
  - Guard `tags/tags.ts` and `model/ward.ts` against `Object.prototype` keys (`Object.hasOwn`, null-prototype or `Object.defineProperty`).
  - Validate `gender_mismatch` in `addToList` before consuming `ctx.ids()`, pass `'en'` in `ops/positions.ts:185`, return `OperationError` (`invalid_operation`) for invalid runtime `addAssignment.type` or `swap` `from === null`.
  - Make `SearchResults` fields `readonly` and freeze public query helper returns consistently; fix `model/proposal.ts:26-35` comment/filter; strip unknown keys on `proposal.accepted` and reject `baseline.id === board.id` (`B-011`).
  - Add optional `capturedAt?: string | null` (ISO date/timestamp) on `Board` and optional `reopened?: { by: string; at: string } | null` on `Proposal` (`B-012`), keeping full backward compatibility with all existing callers (`apps/server`, `apps/web`).
  - Strengthen `assertNever` fallback test (`B-002`) and add diff list-correspondence test when a list's first position has a new lineage (`B-022`).
- **B-097 (core performance):** Precompute per-board holder/explicit/vacancy maps once per board in `search/search.ts`, and skip `callingsOf()` for automatic-only dugout members in `derive/views.ts` (eliminating $O(M \cdot B \cdot D \cdot P)$ blowup). Add a 400-member benchmark/regression test proving broad search completes in <50ms.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Core tests pass | `pnpm --filter @wardboard/core test` | all tests pass |
| 2 | Workspace typecheck & lint pass | `pnpm -r typecheck && pnpm -r lint` | exits 0 (zero regressions in server/web) |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Tests for every sub-item above: shared structural ordering, cross-ID `wardOverview` `changeCount`, custom `presidency_aligned` cascade on opposite-gender replacement, promoted counselor not reported in `presidencyReleases`, `classifyCallingGender` variants, nested groups in `organizationView` and `acceptedSummary`, EQ Secretary under `eq_president`, empty/whitespace IDs & duplicate approvals, `Object.prototype` keys in `tags.ts`, `addToList` no ID burn on `gender_mismatch`, `B-011`/`B-012`/`B-002`/`B-022`, and 400-member search performance test.

## Edge cases (each needs a test)
- `tagId('toString')` and `tagId('constructor')` return `{ ok: false, error: { code: 'not_found' } }` without throwing.
- `baseline.id === board.id` rejected by `createProposal`.

## Human checks
none

## Out of scope
- Fixture ward edits (`packages/core/src/fixtures/**`, Wave 3) or server/web UI wiring of `capturedAt`/`reopened`.
