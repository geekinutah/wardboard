# B-084: PDF column/cell extraction bugs (BT...ET x-jumps, index-based org cells, midpoint cutoffs, wrap/CMap limits)

**Priority:** P1  
**Area:** importer  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-127

## Finding

Several low-level PDF text extraction and column-assignment assumptions can silently corrupt imported names/callings or allow disallowed columns past the allow-list:

1. **Same-line columns glued inside a single `BT ... ET` block (`content-stream.ts:183-191, 209-215, 538-558`):** `checkYShift`, `showText`, and `TJ` merge consecutive text operations whenever `Math.abs(y - pending.y) <= 0.5` and font attributes match, without checking horizontal `x` jumps from `Tm`/`Td`/`TD`. Numeric kerning offsets in `TJ` are also discarded without inserting word spaces on large negative shifts.
2. **Index-based calling cells in `parseOrganizationsReport` (`organizations.ts:288-307`):** Assumes `row.items[0]` is the full calling title and `row.items[1]` is the full occupant name. Font fallback on an accented/non-ASCII glyph splits one cell into two `PdfTextItem`s—putting a title tail into `occupant` or truncating `row.items[2]`. Worse, if an occupant cell is blank and column 3 (`Sustained` date or another disallowed column in a shifted row) lands at `row.items[1]`, that disallowed value is imported as `position.occupant` and passes `allowListImport`. Line 301 also checks `occupantItem.text === 'Calling Vacant'` without `.trim()` or checking `italic`.
3. **Midpoint column cutoffs (`without-callings.ts:214-216`, `member-list.ts:137-140`, `out-of-unit.ts:183-189`):** Column boundaries are placed halfway between adjacent header x-positions rather than near the next column's left edge; a multi-span long name or calling title whose second span starts in the right half of its own column is misassigned to the next column.
4. **Non-transitive row sort & narrow wrap limits (`extract.ts:171-176`, `group-rows.ts:12-17, 47-161`):** The comparator `Math.abs(a.y - b.y) > 1.5` violates strict weak ordering; wrap merging only handles 2-line single-column wraps and Pattern 2 caps `fontSize <= 8.5` (skipping 9pt/10pt reports like `out-of-unit`).
5. **CMap & PDF reader decoding gaps (`extract.ts:154`, `content-stream.ts:96-111, 344-366`, `cmap.ts:29, 58-80`, `pdf-reader.ts:90-124`):** `is2Byte = encodingName === 'Identity-H' || Boolean(cmap)` mis-decodes 1-byte simple fonts that have a `/ToUnicode` CMap; `cmap.ts` uses quadratic-backtracking lazy regexes and truncates non-BMP UTF-16BE targets; `scanObjectOffsets` keeps the first object offset (breaking incremental updates).

## Risk

Real ward LCR PDFs with accented names, wrapped titles, blank cells, or different font/stream emitters can fail to import, truncate names, or leak a non-allow-listed column into an allow-listed string field.

## Direction

- Break `BT...ET` pending text items on significant horizontal `x` jumps and insert spaces on large `TJ` word-spacing offsets.
- Parse `parseOrganizationsReport` cells using detected column header x-bounds (merging spans within each column), and shift column cutoffs in the other parsers to the next column's x-start (minus small tolerance) rather than the midpoint.
- Replace the non-transitive comparator with bucketed row grouping by `y`, generalize multi-line/multi-column wrap merging, fix 1-byte `ToUnicode` CMap handling and non-backtracking CMap scanning, and prefer latest object offsets for incremental updates.

## Evidence

- `packages/importer/src/pdf/content-stream.ts:96-111, 183-215, 344-366, 538-558`
- `packages/importer/src/reports/organizations.ts:288-307`
- `packages/importer/src/reports/without-callings.ts:214-216`, `member-list.ts:137-140`, `out-of-unit.ts:183-189`
- `packages/importer/src/pdf/extract.ts:154, 171-176`, `group-rows.ts:12-17, 47-161`, `cmap.ts:29, 58-80`, `pdf-reader.ts:90-124`
