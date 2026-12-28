# B-085: In-import namesakes silently merged; ambiguous return clears removedDate without confirmation

**Priority:** P1  
**Area:** importer / server  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-133

## Finding

Two identity-reconciliation edge cases violate SPEC §8's explicit-confirmation rules:

1. **In-import namesakes with matching category and gender are silently merged (`reconcile.ts:132-140, 224-306`):** `readPeople` keys all imported people by `canonicalName(printed)` into a single `PersonDraft`, and `isReportConflict` triggers only on `Set(categories).size > 1`, `Set(genders).size > 1`, or `organizations && without-callings`. Two distinct members with the same name, category, and gender (e.g., two youth namesakes in `without-callings`, or a calling holder appearing twice in `member-list`) collapse into one `PersonDecision` and can silently match a single existing member with no ambiguity prompt. Additionally, when `isReportConflict` *does* fire (`reconcile.ts:285-287`), `candidates` is always `[]` even when existing members share that name.
2. **Ambiguous match to a removed member clears `removedDate` without `confirmReturn: true` (`apps/server/src/import/apply.ts:144-147, 211-223`, `plan.ts:163-178`):** Per SPEC §8 (v0.19), *"Nothing clears `removed_date` without that confirmation."* `apply.ts:86-90` enforces `confirmReturn === true` for exact `matched` decisions, but `apply.ts:144-147` accepts `{ action: 'match', memberId }` on `ambiguous` decisions without checking whether the target member has `removedDate !== null` or requiring `confirmReturn: true`, and `plan.returning` omits removed candidates in ambiguous decisions.

## Risk

Namesakes in the same ward (especially father/son or same-gender relatives) can be silently collapsed into one record on import, and a removed member selected during ambiguous-match review can be resurrected without the required returning-member confirmation.

## Direction

- Detect duplicate same-report occurrences in `member-list` and `without-callings` (even when category and gender match) as distinct/ambiguous people rather than collapsing by canonical name, and populate matching existing candidates on report-conflict decisions.
- Require `confirmReturn: true` whenever an `ambiguous` resolution targets a member with a non-null `removedDate`, and surface removed candidates clearly in the import preview.

## Evidence

- `packages/importer/src/reconcile/reconcile.ts:132-140, 224-306`
- `packages/importer/test/reconcile.test.ts:395-413`
- `apps/server/src/import/apply.ts:86-90, 144-147, 211-223`, `apps/server/src/import/plan.ts:163-178`
- `SPEC.md` §8 (namesakes and returning-member confirmation)
