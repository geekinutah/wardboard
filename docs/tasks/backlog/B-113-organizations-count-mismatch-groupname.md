# B-113: organizations COUNT_MISMATCH error interpolates raw groupName text

**Priority:** P3  
**Area:** importer / privacy  
**State:** accepted  
**Found:** 2026-12-28, T-127 independent verifier  
**Promoted to:** T-133

## Finding

`packages/importer/src/reports/organizations.ts:281` interpolates `activeTable.groupName` into `COUNT_MISMATCH` errors (`Count mismatch in ${targetName}: ...`). On a valid report `groupName` is an organization/group heading, but on a syntactically shifted/malformed PDF where a single-item member row was misclassified as a heading before a mismatched `Count:`, raw row text could surface in `Error.message`.

## Risk

Low; defensive privacy tightening for malformed PDFs (SPEC §15).

## Direction

Emit page/table index rather than raw heading text in `organizations.ts` `COUNT_MISMATCH` errors and add a regression check.

## Evidence

- `packages/importer/src/reports/organizations.ts:281`
- `docs/tasks/evidence/T-127.md`
