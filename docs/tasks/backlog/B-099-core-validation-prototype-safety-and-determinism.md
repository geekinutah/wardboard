# B-099: Core validation, prototype-key safety, determinism, and readonly/deepFreeze consistency

**Priority:** P2  
**Area:** core validation  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-136

## Finding

Several defensive validation, determinism, and type-contract gaps exist in `packages/core/src/`:

1. **Empty/whitespace record keys & duplicate approvals accepted (`model/ward.ts:47, 100`, `model/board.ts:119-123, 421-443`):** `createWard` (`tags`, `members`) and `createBoard` (`boardGroups`, `callingGroups`, `assignments`, `positions`) check `entity.id !== key` but never `isNonEmptyString(entity.id)`. `validateApprovals` does not reject duplicate `(memberId, positionId)` entries.
2. **Prototype-key lookups without `Object.hasOwn` (`tags/tags.ts:91, 102, 121, 126, 206, 232, 237, 267-268`, `model/ward.ts:99, 116`):** Lookups such as `ward.tags[id] === undefined` treat `Object.prototype` keys (`toString`, `constructor`) as present, causing `renameTag`/`deleteTag`/`setMemberTags` to insert bogus keys or throw instead of returning `not_found`. `ward.ts` copies keys into plain objects where `'__proto__'` mutates the prototype.
3. **`addToList` mutates stateful `ctx.ids()` before rejecting `gender_mismatch` (`ops/move.ts:227-241`):** On a full list, `addToList` allocates two IDs before `canPlaceMemberInAssignment` runs, and defers duplicate `lineageId` checking to `finalizeBoard` throw.
4. **Host-locale tie-break (`ops/positions.ts:185`):** `left.id.localeCompare(right.id)` omits `'en'`, making tie-breaking depend on host OS locale.
5. **Runtime validation throws instead of `OperationError` (`ops/positions.ts:217-225, 456`, `ops/occupied.ts:154-156`):** Invalid runtime `request.type` in `addAssignment` or `from: null` in `swap` throws uncaught `Error` instead of returning `{ ok: false, error: { code: 'invalid_operation' } }`.
6. **`readonly` / `deepFreeze` inconsistency (`search/types.ts:68-74`, `derive/overview.ts:311`, `derive/views.ts`, `rules/second-calling.ts`, `ops/presidency.ts`, `tags/tags.ts`):** `SearchResults` fields are typed mutable (`PersonResult[]`) while `search()` returns a `deepFreeze`d value; conversely, several public query helpers return unfrozen mutable objects/arrays. Also `model/proposal.ts:26-35` comment contradicts its filter predicate.

## Risk

Invalid inputs or prototype-property IDs can cause uncaught throws instead of typed `OperationError` results, locale differences can cause non-deterministic ordering, and callers can mutate unfrozen return values or hit runtime `TypeError` mutating mutable-typed `SearchResults`.

## Direction

Enforce `isNonEmptyString` on record IDs, reject duplicate approvals, use `Object.hasOwn` / null-prototype or `Object.defineProperty` guards in `tags.ts` and `ward.ts`, validate before consuming `ctx.ids()` in `addToList`, pass `'en'` in `ops/positions.ts:185`, return `invalid_operation` for invalid runtime args, and align `readonly` types with `deepFreeze`.

## Evidence

- `packages/core/src/model/ward.ts:47, 99-116`, `packages/core/src/model/board.ts:119-123, 421-443`, `packages/core/src/model/proposal.ts:26-35`
- `packages/core/src/tags/tags.ts:91, 102, 121, 126, 206, 232, 237, 267-268`
- `packages/core/src/ops/move.ts:227-241`, `packages/core/src/ops/positions.ts:185, 217-225, 456`, `packages/core/src/ops/occupied.ts:154-156`
- `packages/core/src/search/types.ts:68-74`, `packages/core/src/derive/overview.ts:311`, `packages/core/src/derive/views.ts`
