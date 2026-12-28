# B-091: needsApproval falsely blocks acceptance when a flagged member returns to a different slot of the same list

**Priority:** P1  
**Area:** core rules  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-129

## Finding

In `packages/core/src/rules/approval.ts:53-60`, `isSuggestedCalling(baseline, slot, member)` checks whether `baseline` has a position with the *exact same `lineageId`* occupied by `member`. Unlike `diffBoards` (`packages/core/src/diff/diff.ts:130-145`), it does not treat positions within the same `list` assignment as equivalent.

If a member with `needsApproval: true` holds slot 1 (`ln-0041`) of a list calling (e.g., Primary Teacher) on the baseline, slot 0 (`ln-0040`) becomes vacant, and the user moves that member out and back into Primary Teacher via `addToList` (which fills the lowest vacant slot `ln-0040`, or creates a new slot), `diffBoards` reports **zero** suggested callings, yet `approvalRequirements` and `unapprovedPlacements` flag the member as an unapproved suggested calling and block proposal acceptance.

## Risk

Violates SPEC §6 (v0.19): approval requirements apply to *"suggested callings relative to the baseline."* Leaders experimenting with moves and returning a flagged member to their original list calling get unexpectedly blocked from accepting a proposal that makes no change to that member's calling.

## Direction

Align `isSuggestedCalling` with `diffBoards`'s list-membership logic (for `list` assignments, a member already occupying any position of the corresponding baseline list assignment is not a suggested calling), and add a unit test where a flagged member returns to a different slot of their baseline list.

## Evidence

- `packages/core/src/rules/approval.ts:53-60`
- `packages/core/src/diff/diff.ts:130-145`
- `packages/core/test/diff/diff.test.ts:207` vs `packages/core/test/rules/approval.test.ts:520`
- `SPEC.md` §6 (v0.19)
