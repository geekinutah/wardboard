# T-143: Core fixture ward gender metadata, Sunday School secretary cascade, distinct-ID helper, and non-zero seeded proposal diff

**Milestone:** — (backlog: B-019, B-021, B-058, B-106)
**Depends on:** T-136
**Spec refs:** `SPEC.md` §5, §8, `docs/handbook-calling-gender.md`

## Goal
Complete all remaining core-fixture and seeded-proposal backlog items: add `leadershipRole: 'secretary'` to Sunday School Secretary (`B-019`), add a reusable distinct-ID helper/option for cross-board lineage tests (`B-021`), populate realistic fictional `gender` and Handbook `genderRule` values on `packages/core/src/fixtures/ward.ts` (`B-106`), and seed the dev/e2e `Spring adjustments` proposal with deterministic gender-valid edits so browser tests exercise a real non-zero diff (`B-058`).

## Scope
May change:
- `packages/core/src/fixtures/**`
- `packages/core/test/fixtures/**`
- `packages/core/test/ops/presidency.test.ts`
- `packages/core/test/diff/diff.test.ts`
- `packages/core/test/rules/gender.test.ts`
- `packages/core/test/ops/move.test.ts`
- `packages/core/test/rules/second-calling.test.ts`
- `packages/core/test/rules/approval.test.ts`
- `apps/server/test/store/members.test.ts`
- `apps/web/src/preview/ward-fixture.ts`
- `apps/web/src/features/aaronic/AaronicView.test.tsx`
- `apps/web/src/features/phone-changes/model.test.ts`
- `apps/web/e2e/accepted-mode.spec.ts`
- `apps/web/e2e/gui/accepted-mode.capture.ts`
- `apps/server/dev/seed-fixture.ts`
- `apps/server/test/dev/**`
- `apps/web/e2e/board-shell.spec.ts`
- `apps/web/e2e/summary-mode.spec.ts`
- `apps/web/e2e/phone-app.spec.ts`
- `apps/web/e2e/phone-changes-live.spec.ts`
- `apps/web/e2e/gui/summary-mode.capture.ts`
- `apps/web/e2e/gui/phone-app.capture.ts`

Must not change:
- `packages/core/src/{model,ops,rules,derive,diff,search,summary,tags,util}/**`, `apps/web/src/{App.tsx,main.tsx,design,shell,sync}/**`, `apps/web/src/features/**/*.tsx` (except `AaronicView.test.tsx`), `apps/web/src/features/**/*.ts` (except `phone-changes/model.test.ts`), `apps/web/e2e/gui/phone-editing.capture.ts`, `apps/web/e2e/gui/phone-profile.capture.ts`, `apps/server/src/**`, `tools/**`, `scripts/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- Read `B-019`, `B-021`, `B-058`, and `B-106` in full before implementing.
- **B-019 (Sunday School Secretary leadership role):** Set `leadershipRole: 'secretary'` on the Sunday School Secretary assignment in `packages/core/src/fixtures/ward.ts` (keeping Ward Clerk and Executive Secretary `leadershipRole: null`). Add a test in `packages/core/test/ops/presidency.test.ts` proving that when the Sunday School Secretary seat is filled and the Sunday School President is released, the secretary cascades while Ward Clerk and Executive Secretary do not.
- **B-021 (Distinct baseline vs proposal IDs helper):** Export a reusable `renameBoardIds(board, prefix)` helper (and optional `{ distinctIds?: boolean }` option on `buildFixtureProposal`) from `packages/core/src/fixtures/` that rewrites every `PositionId` and `AssignmentId` while keeping every `lineageId` intact (keeping `distinctIds` off by default so existing unit tests stay deterministic unless opted in, or verifying all tests pass). Use it in `packages/core/test/fixtures/` and `packages/core/test/diff/diff.test.ts` to verify cross-board diffing matches by lineage rather than ID.
- **B-106 (Fixture member `gender` & calling `genderRule`):** Populate realistic fictional `gender: 'M' | 'F'` on every fixture member in `packages/core/src/fixtures/ward.ts` and Handbook `genderRule` (`'M'`, `'F'`, `'presidency_aligned'`, `'any'` matching `CallingGenderRule`) on fixture assignments matching `docs/handbook-calling-gender.md` / `classifyCallingGender`.
  - Every seeded calling holder MUST satisfy their assignment's `genderRule` (zero invalid initial placements!).
  - Keep `apps/web/src/preview/ward-fixture.ts` in exact lockstep with `packages/core/src/fixtures/ward.ts` (so `apps/web/src/preview/preview.test.tsx` passes).
  - Choose consistent fictional genders (e.g., `Dee Pretend`, `Ivy Notreal`, `Cy Mockup`, `Kai Fictional`, `Bea Placeholder`, `Liv Example`, `Jay Storybook` as `'F'`) so `apps/web/src/**` and `apps/web/e2e/**` tests pass untouched, and in the in-scope pre-gender unit test files (`move.test.ts`, `second-calling.test.ts`, `approval.test.ts`, `diff.test.ts`, `presidency.test.ts`, `store/members.test.ts`), you are explicitly authorized to pick gender-consistent fictional members/target seats where the old genderless fixture previously moved one member into both `'M'` and `'F'` seats — preserving every single behavior assertion unweakened!
- **B-058 (Non-zero seeded `Spring adjustments` proposal diff in `apps/server/dev/seed-fixture.ts`):**
  - Keep `buildFixtureProposal(current, ward)` itself returning a clean baseline copy by default (so unit tests expecting an empty diff continue passing untouched).
  - In `apps/server/dev/seed-fixture.ts`, apply 2 deterministic, gender-valid `@wardboard/core` operations on the seeded `Spring adjustments` proposal (choosing members/positions not mutated by existing e2e specs, e.g., filling a vacant adult calling from the dugout and moving/releasing another unused member so `diffBoards(proposal.baseline, proposal.board)` has both non-zero `suggestedCallings` and non-zero `suggestedReleases`), and verify `apps/server/test/dev/` tests assert the non-zero seeded diff AND every Playwright e2e spec & GUI capture stays green!

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Core & server dev tests pass | `pnpm --filter @wardboard/core test && pnpm --filter @wardboard/server exec vitest run test/dev/` | all pass |
| 2 | Typecheck & lint pass | `pnpm -r typecheck && pnpm -r lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- `packages/core/test/ops/presidency.test.ts`: filled Sunday School Secretary cascades on Sunday School President release; Ward Clerk & Executive Secretary stay unaffected (`B-019`).
- `packages/core/test/fixtures/` & `packages/core/test/diff/diff.test.ts`: `renameBoardIds` / `buildFixtureProposal(..., { distinctIds: true })` produces disjoint position/assignment IDs with identical lineages, and `diffBoards` produces zero spurious diffs on unchanged boards and detects real moves accurately (`B-021`).
- `packages/core/test/fixtures/` & `packages/core/test/rules/gender.test.ts`: every fixture member has explicit `'M' | 'F'` gender, gendered callings carry Handbook `genderRule`s, every seeded placement satisfies `genderRule`, and cross-gender moves on the fixture ward are refused (`B-106`).
- `apps/server/test/dev/`: `seedFixture()` produces a `Spring adjustments` proposal with non-zero `suggestedCallings` and `suggestedReleases` and valid gender placements (`B-058`).

## Edge cases (each needs a test)
- `renameBoardIds` rewrites `approvals` and `oversight` / `positions` / `assignments` consistently so `createBoard` accepts the renamed board without dangling IDs.
- Gender-mismatch drop on the fixture ward (e.g., moving a female member into an `'M'` Bishopric/Elders Quorum seat) is rejected by core `move`.

## Human checks
none

## Out of scope
- Modifying `apps/web/src/**` or `packages/core/src/{model,ops,rules,derive,diff,search,summary,tags,util}/**`.
