# B-098: Core domain edge cases (cross-ID wardOverview counts, custom presidency_aligned cascade, classifyCallingGender, nested groups, EQ summary grouping)

**Priority:** P2  
**Area:** core rules / derive  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-136

## Finding

Several pure domain edge cases in `packages/core/src/` diverge from `SPEC.md` or break board-ID independence:

1. **`wardOverview` drops releases & removed positions across distinct `BoardGroupId`s (`derive/overview.ts:277-291, 326`):** `changeCounts` keys releases and removed positions by `baseline`'s `BoardGroupId`, then looks up by `board`'s `group.id`. Currently masked by shared IDs (B-021), but breaks cross-board independence.
2. **Custom `presidency_aligned` seats block opposite-gender president replacement (`ops/positions.ts:552-566`, `ops/presidency.ts:51-53`):** `addAssignment` hardcodes `leadershipRole: null`. A custom Sunday School presidency/secretary seat defaulting to `presidency_aligned` does not cascade-release with the president, so replacing a male Sunday School President with a female President via `releaseOccupant` fails with `gender_mismatch`.
3. **`classifyCallingGender` misses org/title variants (`rules/gender.ts:36-76, 150`):** Primary and Sunday School use exact equality (`=== 'primary'` / `'sunday school'`), missing `'Primary Presidency'`, `'Sunday School Presidency'`, and `'Ward Primary'`; `isMaleOrganization` omits `'young men'`; Primary/Sunday School leadership titles omit bare `'counselor'`; `MALE_TITLES` omits `'temple and family history leader'` without `'ward '`; line 150 hardcodes `"Sunday School presidency"` in error text even for custom `presidency_aligned` seats in other groups.
4. **Nested calling groups dropped in `organizationView` and `acceptedSummary` (`derive/organization.ts:75-138`, `summary/summary.ts:90-96`):** `organizationView` omits any child calling group parented under a top-level `presidency` or `bishopric`. `acceptedSummary` `lineText` joins only `[root.name, callingGroup.name, assignment.title]`, omitting intermediate ancestor calling-group names (e.g., losing a Young Women class name).
5. **`acceptedSummary` EQ Stake Presidency grouping & release positionId (`summary/summary.ts:45, 98-103, 115`):** Any assignment inside an Elders Quorum `kind: 'presidency'` group (including Elders Quorum Secretary or custom roles) routes to `eq_presidency_stake`; per Handbook 30.8.1 / 8.3.4 (`docs/handbook-calling-gender.md`), EQ Secretary is extended by the EQ President, not the Stake Presidency (note `test/summary/summary.test.ts:154` currently pins Secretary under Stake Presidency). Also `classify` emits `baseline`'s `positionId` while classifying against `proposal.board`.
6. **Minor derive/ops edge cases:** `presidencyReleases(before, after)` (`ops/presidency.ts:91-95`) over-reports a counselor/secretary promoted to president via `releaseOccupant`; `wardOverview` (`derive/overview.ts:138-153`) matches presidency groups by `${boardGroup.name} Presidency` string instead of `key`; `removedState` (`rules/removed.ts:68`) ignores `proposal.status === 'accepted'` unlike `approvalRequirements`; `secondCallingNotices` (`rules/second-calling.ts:164-235`) has zero production callers and duplicates `secondCallingNoticesWithOutside`.

## Risk

Unexpected `gender_mismatch` blocks, misclassified imported/custom calling gender defaults, missing nested groups in Organization view or Accepted summary, and broken `changeCount` once baseline/proposal IDs diverge.

## Direction

Confirmed by Mike (2026-12-28): move Elders Quorum Secretary under `Elders Quorum president` (`eq_president`) per General Handbook 30.8.1 / 8.3.4 and update the existing `summary.test.ts:154` assertion accordingly. Fix all sub-items with targeted unit tests in `packages/core/test/`.

## Evidence

- `packages/core/src/derive/overview.ts:138-153, 277-291, 326`
- `packages/core/src/ops/positions.ts:552-566`, `packages/core/src/ops/presidency.ts:51-53, 91-95`
- `packages/core/src/rules/gender.ts:36-76, 150`, `packages/core/src/rules/removed.ts:68`, `packages/core/src/rules/second-calling.ts:164-235`
- `packages/core/src/derive/organization.ts:75-138`, `packages/core/src/summary/summary.ts:45, 90-115`
