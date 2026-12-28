# B-014: Structural calling order tie-break

**Priority:** P2
**Area:** core ordering
**State:** accepted
**Found:** 2026-10-26, T-014 independent verification
**Promoted to:** T-136

## Finding

`callingsOf` and second-calling `existing` both claim board structural order, but they break ties differently when two siblings share an `order`. Derived views tie-break equal orders on that level's entity id before comparing the next order field, and compare ids with `localeCompare(..., 'en')`. Second-calling notices compare the order chain first and use UTF-16 `<` on the final position id only.

A 2026-12-28 repo-wide review found that structural ordering is duplicated across **8 files** in `packages/core` with two divergent implementations:
- Intermediate ID tie-break + `localeCompare(..., 'en')`: `derive/views.ts`, `derive/overview.ts`, `diff/diff.ts`, `ops/presidency.ts`, `search/search.ts`.
- Order chain first + UTF-16 `<` on `positionId`: `rules/second-calling.ts`, `rules/approval.ts`, `rules/removed.ts` (and `removed.ts:96` also breaks member ties with UTF-16 `<` vs `localeCompare(..., 'en')` in `derive/views.ts:187` and `search/search.ts:87`).
- Additionally, `derive/overview.ts:23-98, 207-230, 313` carries ~115 lines of structural-order helpers and sorts every slot on the board via `slots.sort(compareSlots)`, then only reads `slots.length` and `filledCount` (dead sort).

## Risk

A confirmation list, approval list, or removed-items list can name callings in a different order from the board's calling list when sibling groups or assignments share an `order`. Eight copies also raise maintenance cost and drift risk, and `wardOverview` pays for an unused sort on every call.

## Direction

Decide whether an intermediate entity-id tie-break is part of structural order, extract one shared internal `packages/core/src/util/structural-order.ts`, and delete the dead sort in `derive/overview.ts`. Do not change comparator behavior until that decision is a task contract.

## Evidence

- `packages/core/src/derive/views.ts` `compareChains` and `compareSlots` on `origin/main` after T-008 (`90f84a9`)
- `packages/core/src/rules/second-calling.ts` `compareChains` and `compareSlots` on `t-014-second-calling` (`41d3575`), lines 37-80
- T-014 verifier report, round 1: SPEC.md does not define the tie-break. Not a T-014 acceptance failure.
- 2026-12-28 repo-wide review: `derive/overview.ts:23-98, 207-230, 313`, `diff/diff.ts`, `ops/presidency.ts`, `search/search.ts`, `rules/approval.ts`, `rules/removed.ts:96`
