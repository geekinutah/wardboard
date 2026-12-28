# B-083: PDF parser error messages leak raw row text and document title

**Priority:** P1  
**Area:** importer / privacy  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-127

## Finding

Three parser error paths interpolate unredacted source PDF text directly into `Error.message`:
- `packages/importer/src/reports/out-of-unit.ts:310-314` throws ``Unexpected row or unrecognized section header: "${rowText}"``. If a shifted, malformed, or wrong PDF places a member row (name, sustained date, phone, DOB, email, etc.) outside an active section, raw personal data enters the exception message.
- `packages/importer/src/reports/out-of-unit.ts:122-128` and `packages/importer/src/reports/without-callings.ts:137-141` interpolate arbitrary PDF `/Title` metadata into `Error.message` (unlike `organizations.ts:183` and `member-list.ts`, which use fixed messages).

## Risk

Violates SPEC §9 and §15 (*"keep diagnostics free of personal values"* and never retain disallowed fields in logs). Although `apps/server/src/import/http.ts:429` currently catches all errors and returns a fixed `bad_request` body without logging `err.message`, any CLI, collector, or future server logger calling `@wardboard/importer` directly will emit raw member PII.

## Direction

Replace all interpolated PDF text/title strings in parser errors with fixed diagnostic messages (optionally including non-PII structural facts like page number or row index), and extend the canary leakage tests in `packages/importer/test/` to assert that error messages never contain canary PII values on malformed/shifted inputs.

## Evidence

- `packages/importer/src/reports/out-of-unit.ts:122-128, 310-314`
- `packages/importer/src/reports/without-callings.ts:137-141`
- `SPEC.md` §9, §15
