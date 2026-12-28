# B-102: Report parser edge cases (multi-page out-of-unit, No Callings, without-callings Stake/Count page, name punctuation/suffixes, page-size/dedup)

**Priority:** P2  
**Area:** importer  
**State:** resolved  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-133

## Finding

Several real-world LCR PDF formatting and member-name edge cases are unhandled across `packages/importer/src/reports/` and `reconcile/`:

1. **Multi-page `parseOutOfUnitReport` fails (`out-of-unit.ts:195-299`):** Does not skip repeated bold column headers (`Calling | Name | Sustained` or `Serving in Unit | Calling | Name | Sustained`) at the top of page 2+, parsing them as bogus member rows and failing with `COUNT_MISMATCH` (diverges from SPEC §14).
2. **`"No Callings"` & org heading before roster (`organizations.ts:135-148, 288-358`):** SPEC §14 notes empty groups may say `"No Callings"` (not a vacancy), but `organizations.ts` turns `"No Callings"` into a bogus organization or throws `UNRECOGNIZED_LAYOUT`. Also, `if (nextRow && isRosterTableHeader(nextRow)) continue;` skips an org heading immediately followed by a roster table, attaching later calling tables in that org to the *previous* organization.
3. **`without-callings` Stake banner & Count-only final page (`without-callings.ts:152-165, 198-211`, `member-list.ts:241-244`):** `without-callings.ts` does not skip `... Stake (\d+)` banners or require a numeric unit suffix (and splits on the first `(`), risking `inconsistentReports = true` on Stake-first headers or parenthesized ward names. If `Count: N` lands alone on a final page without a repeated column header, `without-callings.ts` fails with `Missing Count footer` and `member-list.ts` throws `Missing column headings`.
4. **Name normalization & `resembles()` bugs (`reconcile.ts:52, 81-83, 100-125`):** Curly apostrophe (`O’Brien` decoded from WinAnsi `0x92` vs `O'Brien`) fails both exact match and `resembles()`; suffixes (`Jr.`, `Sr.`, `III`) misparse `last` or cause unrelated `"Smith, John Jr."` / `"Smith, Bob Jr."` to falsely resemble each other; `"Smith,John"` (no space after comma) fails `COMMA_NAME`.
5. **Hardcoded US-Letter coordinates, date parsing & missing `member-list` dedup (`organizations.ts:69-94, 192-219`, `without-callings.ts:154-219`, `out-of-unit.ts:91-116, 135-158`, `member-list.ts:86-98, 175-177`, `reconcile.ts:16, 320-335`):** Hardcoded `y < 30` / `y > 770` assumes 792pt US-Letter portrait (breaking A4/Landscape); `member-list` is omitted from `reportFingerprint()` / `reconcile().duplicates`, and its footer/date parsing diverges from the other three parsers.

## Risk

Real wards with multi-page out-of-unit reports, empty `"No Callings"` groups, A4 printouts, or apostrophes/suffixes in member names will hit import failures or spurious removed/new member churn.

## Direction

Handle repeated headers in `out-of-unit.ts`, ignore `"No Callings"` rows and preserve org context across roster sections in `organizations.ts`, align unit-header and final-page `Count` handling across all four parsers, normalize curly punctuation/suffixes/comma-spacing in `reconcile.ts`, derive furniture bounds from page height, and include `member-list` in duplicate fingerprinting.

## Evidence

- `packages/importer/src/reports/out-of-unit.ts:91-116, 135-158, 195-299`
- `packages/importer/src/reports/organizations.ts:69-94, 135-148, 192-219, 288-358`
- `packages/importer/src/reports/without-callings.ts:152-219`, `packages/importer/src/reports/member-list.ts:86-98, 175-177, 241-244`
- `packages/importer/src/reconcile/reconcile.ts:16, 52, 81-125, 320-335`
