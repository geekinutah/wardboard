# T-127: Harden PDF parser against infinite loops, DoS, PII error leaks, and column extraction bugs

**Milestone:** — (backlog: B-082, B-083, B-084)
**Depends on:** none
**Spec refs:** `SPEC.md` §8, §9, §14, §15

## Goal
Eliminate synchronous infinite loops, unbounded decompression/recursion DoS vectors, raw PDF PII leakage in parser errors, and PDF column/cell extraction bugs across `packages/importer/src/pdf/` and `packages/importer/src/reports/`.

## Scope
May change:
- `packages/importer/src/pdf/**`
- `packages/importer/src/reports/**`
- `packages/importer/test/**`

Must not change:
- `packages/importer/src/reconcile/**`, `packages/importer/src/allowlist/**`, `apps/**`, `packages/core/**`, `tools/**`, anything else

New dependencies allowed: none.

## Design decisions (binding)
- **B-082 (Infinite loops & DoS):**
  - `content-stream.ts`: parse `<< ... >>` inline dictionaries (such as `/Span << /MCID 0 >> BDC` in tagged Chromium/Skia PDFs) cleanly and guarantee every loop iteration strictly advances `i` even on stray delimiters (`)`, `]`, `>`, `{`, `}`).
  - `pdf-reader.ts`: in `parseValueAt`, never loop without advancing `i` inside `[ ... ]` or `<< ... >>` on stray delimiters; throw a clean parse error instead. Enforce `maxOutputLength` per `inflateSync` (e.g. 16 MiB) and a cumulative decompressed byte budget per PDF (e.g. 64 MiB). Track resolving/visited object numbers in `getObject` (before resolving `/Length`/`/Filter`) and `traversePages`, plus recursion/nesting depth cap (e.g. 64) and max page cap (e.g. 500).
- **B-083 (PII error leaks):**
  - `out-of-unit.ts:122-128, 310-314` and `without-callings.ts:137-141`: remove all interpolated `rowText` and `doc.title` values from `Error.message`; emit fixed, non-PII diagnostic strings (page/row index only). Extend canary leakage tests to assert error messages on malformed/shifted PDFs never contain canary PII.
- **B-084 (Column/cell extraction, row grouping & CMap decoding):**
  - `content-stream.ts`: flush pending text item on horizontal `x` jump within a `BT ... ET` block (preventing same-line column gluing) and insert spaces for large negative `TJ` kerning offsets. Fix literal-string backslash line-continuation escapes inside arrays.
  - `organizations.ts:288-307`: map calling table cells using detected column header x-bounds (merging multi-span items inside each column rather than reading `row.items[0]` / `row.items[1]`), and trim/check `'Calling Vacant'` safely so a blank occupant never pulls column 3 (`Sustained` date) into `position.occupant`.
  - `without-callings.ts`, `member-list.ts`, `out-of-unit.ts`: place column cutoffs near the next column's x-start (with a small tolerance) rather than the midpoint between column headers so multi-span cells in the right half of a column stay in their own column.
  - `extract.ts` / `group-rows.ts`: replace the non-transitive `Math.abs(a.y - b.y) > 1.5` sort comparator with deterministic `y`-bucketing (strict weak order), support 3+ line and multi-column wrapped rows, and remove the `<= 8.5` pt cap blocking 9pt/10pt top-aligned wraps.
  - `extract.ts:154`, `cmap.ts`, `pdf-reader.ts`: determine 1-byte vs 2-byte CMap decoding from `codespacerange` (or `Identity-H`) instead of forcing 2-byte for all `ToUnicode` CMaps; handle non-BMP UTF-16BE `bfrange` targets via `String.fromCodePoint`; replace backtracking `beginbfchar`/`beginbfrange` lazy regexes with linear scanning; prefer the *last* object offset in `scanObjectOffsets` for incremental PDF updates.
- All four committed fictional fixtures in `fixtures/lcr-reports/` MUST continue parsing cleanly with exact expected results.

## Acceptance criteria
| # | Check | Command | Expected result |
|---|---|---|---|
| 1 | Importer tests pass | `pnpm --filter @wardboard/importer test` | all existing + new tests pass |
| 2 | Typecheck & lint pass | `pnpm --filter @wardboard/importer typecheck && pnpm --filter @wardboard/importer lint` | exits 0 |
| 3 | Quality gate | `./scripts/verify.sh` | exits 0, `verify: all steps passed` |

## Unit tests to write
- Tagged PDF with `/Span << /MCID 0 >> BDC` and stray `)` / `]` / `>` delimiters in content streams and object arrays completes cleanly / throws promptly (never hangs).
- High-compression `FlateDecode` zip bomb, cyclic `/Pages`, DAG page blowup, cyclic `/Length` ref, and deeply nested `[[[` / `<<<` throw promptly within bounds.
- Shifted/wrong PDF in `out-of-unit` and `without-callings` with canary PII in row text and `/Title` produces error messages containing zero canary substrings.
- Multi-column single `BT...ET`, `TJ` word-spacing kerning, font-split accented occupant in `organizations`, blank occupant with `Sustained` date in column 3, right-half multi-span cells in `member-list`/`without-callings`/`out-of-unit`, 3-line & 9pt wraps, 1-byte `ToUnicode` CMap, and incremental object update.

## Edge cases (each needs a test)
- Empty content stream, truncated stream, non-BMP surrogate-pair `bfrange`, non-transitive jittered `y` coordinates.

## Human checks
none

## Out of scope
- Identity reconciliation / namesake logic (`B-085`), report-level edge cases in `B-102` (multi-page out-of-unit, `"No Callings"`, Stake header, page sizes).
