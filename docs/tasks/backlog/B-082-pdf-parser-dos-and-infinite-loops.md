# B-082: PDF parser infinite loops, zip-bomb decompression, and cyclic object-tree DoS

**Priority:** P0  
**Area:** importer  
**State:** accepted  
**Found:** 2026-12-28, repo-wide review  
**Promoted to:** T-127

## Finding

The pure-TypeScript PDF parser in `packages/importer/src/pdf/` has multiple synchronous infinite-loop and resource-exhaustion bugs on legitimate tagged PDFs and malformed inputs:

1. **Infinite loop on tagged PDFs / stray delimiters (`content-stream.ts:294-305, 415-434`):** When a content stream contains an inline dictionary such as `/Span << /MCID 0 >> BDC` (standard in Chromium/Skia tagged PDF output), `code === 60` (`<`) consumes through the first `>` and leaves the second `>` (charCode `62`) as the next byte. On the next iteration, `62` (or any stray `)` or `]`) enters the regular-token loop, breaks immediately on the delimiter *without advancing `i`*, resets `operands.length = 0`, and loops forever at the same index.
2. **Infinite OOM loop in `PdfReader.parseValueAt` (`pdf-reader.ts:341-356, 396-417`):** Inside `[ ... ]`, any unexpected delimiter such as `[ ) ]`, `[ > ]`, `[ { ]`, or `[ } ]` breaks immediately in the fallback token loop with `this.lastParsedIndex = i` unchanged and returns `''`, pushing `''` into the array until V8 OOMs.
3. **Unbounded synchronous `inflateSync` (`pdf-reader.ts:207-214`):** `decompressStream` calls `inflateSync(Buffer.from(raw))` with no `maxOutputLength` and no cumulative decompressed byte cap across streams. A small crafted `FlateDecode` stream under the 2 MiB HTTP upload cap expands synchronously to gigabytes and crashes Node.
4. **Unbounded recursion & exponential page-tree blowup (`extract.ts:47-75`, `pdf-reader.ts:133-192, 251-274`):** `traversePages` has no visited-object set, recursion-depth limit, or page-count cap (cyclic `/Pages` throws stack overflow; a DAG repeating a child reference twice per level produces $2^N$ pages). `getObject(num)` caches only after resolving `/Length` and `/Filter`, so a cyclic reference recurses infinitely; `parseValueAt` has no nesting depth limit for `<< ... >>` / `[ ... ]`.

## Risk

A real browser-printed tagged PDF or a malformed/hostile 30-byte upload freezes the Node event loop permanently at 100% CPU or crashes the entire WardBoard server with OOM/stack overflow.

## Direction

- Parse `<< ... >>` inline dictionaries in `content-stream.ts` and guarantee every loop iteration in both `content-stream.ts` and `pdf-reader.ts` advances `i` or throws a structured parse error on unexpected delimiters.
- Enforce `maxOutputLength` per `inflateSync` call and a cumulative decompressed byte budget per PDF.
- Add visited-object tracking, max recursion/nesting depth, and max page count in `traversePages`, `getObject`, and `parseValueAt`.
- Add regression tests with tagged PDFs (`<< /MCID 0 >> BDC`), stray delimiters, cyclic refs, deep nesting, and high-compression `FlateDecode` payloads.

## Evidence

- `packages/importer/src/pdf/content-stream.ts:294-305, 415-434, 577-580`
- `packages/importer/src/pdf/pdf-reader.ts:133-192, 207-214, 251-274, 341-356, 396-417`
- `packages/importer/src/pdf/extract.ts:47-75`
