# T-129: Align needsApproval list-slot detection with diffBoards

**Milestone:** — (backlog: B-091)
**Depends on:** none
**Spec refs:** `SPEC.md` §3, §6 (v0.19, v0.20)

## Goal
Fix `isSuggestedCalling` in `packages/core/src/rules/approval.ts` so returning a `needsApproval` member to a different slot (or newly added slot) of the same `list` assignment they already held on `baseline` is NOT treated as a suggested calling and does NOT block proposal acceptance.

## Scope
May change:
- `packages/core/src/rules/approval.ts`
- `packages/core/test/rules/approval.test.ts`

Must not change:
- anything else

New dependencies allowed: none.

## Design decisions (binding)
- Align `isSuggestedCalling(baseline, board, slot, member)` with `packages/core/src/diff/diff.ts:130-145`'s list-membership logic:
  - For a `single` assignment, keep exact `lineageId` comparison against `baseline`.
  - For a `list` assignment, find the corresponding `baseline` list assignment (via shared position lineages in that list, matching `diffBoards`'s correspondence rule) and check whether `member` already occupies *any* position in that baseline list assignment. If yes, it is NOT a suggested calling; if no (or if the list assignment is newly added with no baseline correspondence), it IS a suggested calling.
- Verify that whenever `diffBoards(baseline, board).callings` reports zero suggested callings for a flagged member on a list, `approvalRequirements` and `unapprovedPlacements` also report zero requirements for that placement.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Approval unit tests pass | `pnpm --filter @wardboard/core test -- approval` | all existing + new tests pass |
| 2 | Full core tests, typecheck & lint pass | `pnpm --filter @wardboard/core test && pnpm --filter @wardboard/core typecheck && pnpm --filter @wardboard/core lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
In `packages/core/test/rules/approval.test.ts`:
- `flagged member returning to a different slot of their baseline list requires no approval and does not block acceptance`
- `flagged member moved to a newly added slot of their baseline list requires no approval`
- `flagged member placed into a different list calling still requires approval`
- `flagged member moved to a different single-person calling still requires approval`

## Edge cases (each needs a test)
- Baseline and proposal have distinct `PositionId`s and `AssignmentId`s (connected only by `lineageId`).
- Newly added list assignment with no matching baseline lineage still requires approval.

## Human checks
none

## Out of scope
- Other `packages/core` refactors (`B-014`, `B-097`, `B-098`, `B-099`).
