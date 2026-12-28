import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { deflateSync } from 'node:zlib';
import { describe, it } from 'vitest';
import {
  extractPdf,
  groupPageRows,
  OrganizationsReportError,
  OutOfUnitReportError,
  parseMemberList,
  parseOrganizationsReport,
  parseOutOfUnitReport,
  parseWithoutCallingsReport,
  PdfParseError,
  WithoutCallingsReportError,
  type PdfDocument,
  type PdfPage,
  type PdfRow,
  type PdfTextItem,
} from '../src/index.ts';
import { parseCMap } from '../src/pdf/cmap.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fixturesDir = join(__dirname, '../../../fixtures/lcr-reports');
const importerIndexUrl = pathToFileURL(resolve(__dirname, '../src/index.ts')).href;

function loadFixture(filename: string): Uint8Array {
  return new Uint8Array(readFileSync(join(fixturesDir, filename)));
}

function encodePdf(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'latin1'));
}

function buildSimplePdf(contentStream: string, title = 'Test Doc'): Uint8Array {
  return encodePdf(`%PDF-1.4
1 0 obj
<</Type /Catalog /Pages 2 0 R>>
endobj
2 0 obj
<</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792] /Resources <</Font <</F1 4 0 R>>>>>>
endobj
3 0 obj
<</Type /Page /Parent 2 0 R /Contents 5 0 R>>
endobj
4 0 obj
<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>
endobj
5 0 obj
<</Length ${String(contentStream.length)}>>
stream
${contentStream}
endstream
endobj
trailer
<</Root 1 0 R /Info <</Title (${title})>>>>
%%EOF`);
}

interface WorkerExtractResult {
  readonly ok: boolean;
  readonly doc?: PdfDocument;
  readonly errorName?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

/**
 * Runs extractPdf in a disposable Worker thread with a strict timeout so a
 * synchronous infinite loop fails fast instead of hanging the test runner.
 */
function extractPdfBounded(bytes: Uint8Array, timeoutMs = 1000): Promise<WorkerExtractResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const workerCode = `
      import { parentPort, workerData } from 'node:worker_threads';
      const { extractPdf } = await import(workerData.moduleUrl);
      try {
        const doc = extractPdf(new Uint8Array(workerData.bytes));
        parentPort.postMessage({ ok: true, doc });
      } catch (err) {
        parentPort.postMessage({
          ok: false,
          errorName: err instanceof Error ? err.name : typeof err,
          errorCode: err && typeof err === 'object' && 'code' in err ? String(err.code) : undefined,
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    `;

    const worker = new Worker(workerCode, {
      eval: true,
      resourceLimits: { maxOldGenerationSizeMb: 64 },
      workerData: {
        moduleUrl: importerIndexUrl,
        bytes: Array.from(bytes),
      },
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      rejectPromise(new Error(`extractPdf timed out after ${String(timeoutMs)}ms (infinite loop)`));
    }, timeoutMs);

    worker.on('message', (msg: WorkerExtractResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolvePromise(msg);
    });

    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err instanceof Error ? err : new Error(String(err)));
    });

    worker.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(new Error(`Worker exited unexpectedly with code ${String(code)}`));
    });
  });
}

function makeItem(
  text: string,
  x: number,
  y: number,
  opts: { fontSize?: number; fontName?: string; bold?: boolean; italic?: boolean } = {},
): PdfTextItem {
  return {
    text,
    x,
    y,
    fontSize: opts.fontSize ?? 8,
    fontName: opts.fontName ?? 'LiberationSans',
    bold: opts.bold ?? false,
    italic: opts.italic ?? false,
  };
}

describe('T-127: PDF parser DoS, infinite loops, and structural limits (B-082)', () => {
  it('parses tagged PDFs containing /Span << /MCID 0 >> BDC inline dictionaries without hanging', async () => {
    const stream = `
/Span << /MCID 0 >> BDC
BT
/F1 10 Tf
1 0 0 1 50 700 Tm
(Tagged Header) Tj
ET
EMC
/P << /MCID 1 /ActualText (Ignored) /Nested << /K 2 >> >> BDC
BT
/F1 10 Tf
1 0 0 1 50 680 Tm
(Tagged Body) Tj
ET
EMC`;

    const result = await extractPdfBounded(buildSimplePdf(stream));
    assert.equal(result.ok, true, `Expected tagged PDF to parse cleanly, got: ${result.errorMessage ?? ''}`);
    const texts = result.doc?.pages[0]?.items.map((it) => it.text) ?? [];
    assert.deepEqual(texts, ['Tagged Header', 'Tagged Body']);
  });

  it('completes cleanly on stray ), ], >, {, } delimiters in content streams', async () => {
    const stream = `
) ] > { }
BT
/F1 10 Tf
1 0 0 1 50 700 Tm
) (After Stray) Tj ] > { }
ET`;

    const result = await extractPdfBounded(buildSimplePdf(stream));
    assert.equal(result.ok, true, `Expected stray-delimiter stream to complete, got: ${result.errorMessage ?? ''}`);
    const texts = result.doc?.pages[0]?.items.map((it) => it.text) ?? [];
    assert.deepEqual(texts, ['After Stray']);
  });

  it('throws PdfParseError promptly on stray delimiters inside PDF object arrays and dictionaries', async () => {
    const cases = [
      `%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R /Extra [ ) ]>> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R>> endobj\ntrailer <</Root 1 0 R>> %%EOF`,
      `%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R /Extra [ > ]>> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R>> endobj\ntrailer <</Root 1 0 R>> %%EOF`,
      `%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R /Extra [ { ]>> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R>> endobj\ntrailer <</Root 1 0 R>> %%EOF`,
      `%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R /Extra [ } ]>> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R>> endobj\ntrailer <</Root 1 0 R>> %%EOF`,
      `%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R /Extra << /Key ) >> >> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R>> endobj\ntrailer <</Root 1 0 R>> %%EOF`,
    ];

    for (const pdfText of cases) {
      const result = await extractPdfBounded(encodePdf(pdfText));
      assert.equal(result.ok, false, 'Expected malformed PDF to throw');
      assert.equal(result.errorName, 'PdfParseError');
      assert.equal(result.errorCode, 'INVALID_PDF');
    }
  });

  it('rejects high-compression FlateDecode zip bombs exceeding per-stream and cumulative caps', () => {
    // Single stream decompressing to 17 MiB (> 16 MiB per-stream limit)
    const compressed17MiB = deflateSync(Buffer.alloc(17 * 1024 * 1024, 0x20));
    const head1 = Buffer.from(
      `%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents 4 0 R>> endobj
4 0 obj <</Filter /FlateDecode /Length ${String(compressed17MiB.length)}>>
stream\n`,
      'latin1',
    );
    const tail1 = Buffer.from(`\nendstream\nendobj\ntrailer <</Root 1 0 R>>\n%%EOF`, 'latin1');
    const bombPdf = new Uint8Array(Buffer.concat([head1, compressed17MiB, tail1]));

    assert.throws(
      () => extractPdf(bombPdf),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );

    // Cumulative budget: 6 streams of 12 MiB each = 72 MiB (> 64 MiB cumulative limit)
    const compressed12MiB = deflateSync(Buffer.alloc(12 * 1024 * 1024, 0x20));
    const parts: Buffer[] = [
      Buffer.from(
        `%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents [4 0 R 5 0 R 6 0 R 7 0 R 8 0 R 9 0 R]>> endobj\n`,
        'latin1',
      ),
    ];
    for (let objNum = 4; objNum <= 9; objNum++) {
      parts.push(
        Buffer.from(
          `${String(objNum)} 0 obj <</Filter /FlateDecode /Length ${String(compressed12MiB.length)}>>\nstream\n`,
          'latin1',
        ),
        compressed12MiB,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
      );
    }
    parts.push(Buffer.from('trailer <</Root 1 0 R>>\n%%EOF', 'latin1'));
    const cumulativeBombPdf = new Uint8Array(Buffer.concat(parts));

    assert.throws(
      () => extractPdf(cumulativeBombPdf),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );
  });

  it('rejects cyclic /Pages trees with PdfParseError', () => {
    const cyclicPages = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj
3 0 obj <</Type /Pages /Kids [2 0 R] /Count 1>> endobj
trailer <</Root 1 0 R>> %%EOF`);

    assert.throws(
      () => extractPdf(cyclicPages),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );
  });

  it('rejects DAG page trees with exponential blowup and documents exceeding max page count', () => {
    // 12-level binary DAG -> 2^12 = 4096 logical leaves from 13 objects
    const lines: string[] = [
      '%PDF-1.4',
      '1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj',
    ];
    for (let i = 2; i <= 13; i++) {
      const next = i + 1;
      lines.push(
        `${String(i)} 0 obj <</Type /Pages /Kids [${String(next)} 0 R ${String(next)} 0 R] /Count 2 /MediaBox [0 0 612 792]>> endobj`,
      );
    }
    lines.push('14 0 obj <</Type /Page /Parent 13 0 R /Contents 15 0 R>> endobj');
    lines.push('15 0 obj <</Length 0>>\nstream\n\nendstream\nendobj');
    lines.push('trailer <</Root 1 0 R>> %%EOF');

    assert.throws(
      () => extractPdf(encodePdf(lines.join('\n'))),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );

    // 505 distinct pages (> 500 cap)
    const manyLines: string[] = ['%PDF-1.4', '1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj'];
    const kidRefs: string[] = [];
    for (let p = 0; p < 505; p++) {
      const objNum = 3 + p;
      kidRefs.push(`${String(objNum)} 0 R`);
    }
    manyLines.push(`2 0 obj <</Type /Pages /Kids [${kidRefs.join(' ')}] /Count 505 /MediaBox [0 0 612 792]>> endobj`);
    for (let p = 0; p < 505; p++) {
      const objNum = 3 + p;
      manyLines.push(`${String(objNum)} 0 obj <</Type /Page /Parent 2 0 R>> endobj`);
    }
    manyLines.push('trailer <</Root 1 0 R>> %%EOF');

    assert.throws(
      () => extractPdf(encodePdf(manyLines.join('\n'))),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );
  });

  it('rejects cyclic /Length references with PdfParseError', () => {
    const cyclicLength = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents 4 0 R>> endobj
4 0 obj <</Length 4 0 R>>
stream
BT ET
endstream
endobj
trailer <</Root 1 0 R>> %%EOF`);

    assert.throws(
      () => extractPdf(cyclicLength),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );
  });

  it('rejects deeply nested arrays ([[[) and dictionaries (<<<) with PdfParseError', () => {
    const deepArrays = `${'['.repeat(100)}1${']'.repeat(100)}`;
    const deepArrayPdf = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R /Deep ${deepArrays}>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R>> endobj
trailer <</Root 1 0 R>> %%EOF`);

    assert.throws(
      () => extractPdf(deepArrayPdf),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );

    const deepDicts = `${'<</A '.repeat(100)}1${'>>'.repeat(100)}`;
    const deepDictPdf = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R /Deep ${deepDicts}>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R>> endobj
trailer <</Root 1 0 R>> %%EOF`);

    assert.throws(
      () => extractPdf(deepDictPdf),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );
  });

  it('edge cases: handles empty content streams cleanly and rejects truncated streams', async () => {
    const emptyDoc = extractPdf(buildSimplePdf(''));
    assert.equal(emptyDoc.pageCount, 1);
    const emptyPage = emptyDoc.pages[0];
    assert.ok(emptyPage);
    assert.deepEqual(emptyPage.items, []);
    assert.deepEqual(emptyPage.rows, []);

    // Truncated stream: /Length exceeds actual remaining bytes
    const truncatedByLength = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents 4 0 R>> endobj
4 0 obj <</Length 5000>>
stream
BT ET
trailer <</Root 1 0 R>> %%EOF`);

    const truncResult = await extractPdfBounded(truncatedByLength);
    assert.equal(truncResult.ok, false, 'Expected truncated /Length stream to throw');
    assert.equal(truncResult.errorName, 'PdfParseError');
    assert.equal(truncResult.errorCode, 'INVALID_PDF');

    // Truncated stream: missing endstream with no /Length
    const truncatedNoEnd = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792]>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents 4 0 R>> endobj
4 0 obj <<>>
stream
BT ET
trailer <</Root 1 0 R>> %%EOF`);

    assert.throws(
      () => extractPdf(truncatedNoEnd),
      (err: unknown) => err instanceof PdfParseError && err.code === 'INVALID_PDF',
    );
  });
});

describe('T-127: PII error leakage prevention (B-083)', () => {
  const CANARY_TITLE = 'CANARY-TITLE-SECRET-9988';
  const CANARY_ROW = 'CANARY-MEMBER-555-0199-1974-01-31';

  it('out-of-unit parser never interpolates raw row text or document title in errors', () => {
    const oouDoc = extractPdf(loadFixture('out-of-unit-callings.pdf'));

    // Wrong title with canary PII
    const wrongTitleDoc: PdfDocument = { ...oouDoc, title: CANARY_TITLE };
    assert.throws(
      () => parseOutOfUnitReport(wrongTitleDoc),
      (err: unknown) => {
        assert.ok(err instanceof OutOfUnitReportError);
        assert.equal(err.code, 'WRONG_REPORT');
        assert.equal(err.message.includes(CANARY_TITLE), false, `Error leaked title: ${err.message}`);
        return true;
      },
    );

    // Shifted row with canary PII outside any section
    const shiftedDoc = structuredClone(oouDoc);
    const page1 = shiftedDoc.pages[0];
    assert.ok(page1);
    const bodyInsertIdx = page1.rows.findIndex((r) => r.y >= 30);
    assert.ok(bodyInsertIdx !== -1);
    const shiftedRows = [...page1.rows];
    shiftedRows.splice(bodyInsertIdx, 0, {
      y: 40,
      items: [makeItem(CANARY_ROW, 42, 40)],
    });
    (page1 as unknown as { rows: PdfRow[] }).rows = shiftedRows;

    assert.throws(
      () => parseOutOfUnitReport(shiftedDoc),
      (err: unknown) => {
        assert.ok(err instanceof OutOfUnitReportError);
        assert.equal(err.code, 'UNRECOGNIZED_LAYOUT');
        assert.equal(err.message.includes(CANARY_ROW), false, `Error leaked row text: ${err.message}`);
        assert.equal(err.message.includes('CANARY'), false, `Error leaked canary: ${err.message}`);
        return true;
      },
    );
  });

  it('without-callings parser never interpolates document title in WRONG_REPORT errors', () => {
    const wcDoc = extractPdf(loadFixture('members-without-callings.pdf'));
    const wrongTitleDoc: PdfDocument = { ...wcDoc, title: CANARY_TITLE };

    assert.throws(
      () => parseWithoutCallingsReport(wrongTitleDoc),
      (err: unknown) => {
        assert.ok(err instanceof WithoutCallingsReportError);
        assert.equal(err.code, 'WRONG_REPORT');
        assert.equal(err.message.includes(CANARY_TITLE), false, `Error leaked title: ${err.message}`);
        return true;
      },
    );
  });
});

describe('T-127: Column/cell extraction, row grouping & CMap decoding (B-084)', () => {
  it('splits same-line columns separated by horizontal x-jumps inside one BT...ET block', () => {
    const stream = `BT
/F1 10 Tf
1 0 0 1 40 700 Tm
(Bishop) Tj
1 0 0 1 260 700 Tm
(Stanley, Zed) Tj
120 0 Td
(7 Jan 2024) Tj
ET`;
    const doc = extractPdf(buildSimplePdf(stream));
    const items = doc.pages[0]?.items ?? [];
    assert.deepEqual(
      items.map((it) => ({ text: it.text, x: it.x })),
      [
        { text: 'Bishop', x: 40 },
        { text: 'Stanley, Zed', x: 260 },
        { text: '7 Jan 2024', x: 380 },
      ],
    );
  });

  it('inserts word spaces for large negative TJ kerning offsets while preserving tight kerning', () => {
    const stream = `BT
/F1 10 Tf
1 0 0 1 40 700 Tm
[(Bishopric) -250 (First) -250 (Counselor)] TJ
1 0 0 1 40 680 Tm
[(V) 80 (A) -30 (N) -250 (Zandt)] TJ
ET`;
    const doc = extractPdf(buildSimplePdf(stream));
    const texts = doc.pages[0]?.items.map((it) => it.text) ?? [];
    assert.deepEqual(texts, ['Bishopric First Counselor', 'VAN Zandt']);
  });

  it('handles literal-string backslash line-continuation escapes inside TJ arrays', () => {
    const stream = `BT
/F1 10 Tf
1 0 0 1 40 700 Tm
[(Hello \\\nWorld) ( Foo\\\r\nBar)] TJ
ET`;
    const doc = extractPdf(buildSimplePdf(stream));
    const texts = doc.pages[0]?.items.map((it) => it.text) ?? [];
    assert.deepEqual(texts, ['Hello World FooBar']);
  });

  it('organizations parser uses column x-bounds for font-split accented names and rejects blank occupant with Sustained date', () => {
    const buildOrgDoc = (dataRows: PdfRow[], count: number): PdfDocument => {
      const rows: PdfRow[] = [
        { y: 12, items: [makeItem('Cedar 14th Ward (100001)', 477, 12)] },
        { y: 40, items: [makeItem('Bishopric', 35.25, 40, { fontSize: 12 })] },
        {
          y: 60,
          items: [
            makeItem('Calling', 35.25, 60, { bold: true }),
            makeItem('Name', 310, 60, { bold: true }),
            makeItem('Sustained', 420, 60, { bold: true }),
            makeItem('Set Apart', 510, 60, { bold: true }),
          ],
        },
        ...dataRows,
        { y: 200, items: [makeItem(`Count: ${String(count)}`, 35.25, 200)] },
        { y: 780, items: [makeItem('25 Oct 2026', 35.25, 780)] },
      ];
      const items = rows.flatMap((r) => r.items);
      const page: PdfPage = { pageNumber: 1, width: 612, height: 792, items, rows };
      return { title: 'Organizations and Callings', pageCount: 1, pages: [page] };
    };

    // 1. Font-split accented occupant and padded italic Calling Vacant
    const accentedDoc = buildOrgDoc(
      [
        {
          y: 80,
          items: [
            makeItem('Ward ', 35.25, 80),
            makeItem('Clerk', 57, 80, { fontName: 'FallbackFont' }),
            makeItem('Garc', 311.5, 80),
            makeItem('í', 328.5, 80, { fontName: 'FallbackFont' }),
            makeItem('a, Jos', 330.5, 80),
            makeItem('é', 353.5, 80, { fontName: 'FallbackFont' }),
            makeItem('7 Jan 2024', 421.5, 80),
          ],
        },
        {
          y: 100,
          items: [
            makeItem('Assistant Clerk', 35.25, 100),
            makeItem(' Calling Vacant ', 311.5, 100, { italic: true, fontName: 'LiberationSans-Italic' }),
          ],
        },
      ],
      2,
    );

    const parsed = parseOrganizationsReport(accentedDoc);
    assert.deepEqual(parsed.organizations[0]?.groups[0]?.positions, [
      { title: 'Ward Clerk', custom: false, occupant: 'García, José' },
      { title: 'Assistant Clerk', custom: false, occupant: null },
    ]);

    // 2. Blank occupant cell with Sustained date in column 3 must NEVER import date as occupant
    const blankOccupantDoc = buildOrgDoc(
      [
        {
          y: 80,
          items: [
            makeItem('Bishop', 35.25, 80),
            // No item in Name column (310..420); Sustained date is in col 3 at x=421.5
            makeItem('14 Feb 2025', 421.5, 80),
          ],
        },
      ],
      1,
    );

    assert.throws(
      () => parseOrganizationsReport(blankOccupantDoc),
      (err: unknown) => {
        assert.ok(err instanceof OrganizationsReportError);
        assert.equal(err.code, 'UNRECOGNIZED_LAYOUT');
        assert.equal(err.message.includes('14 Feb 2025'), false);
        return true;
      },
    );
  });

  it('keeps right-half multi-span cells in their own column across member-list, without-callings, and out-of-unit', () => {
    // 1. member-list: Name@24, Gender@182.4 (midpoint 103.2); second name span at x=130 (> midpoint, < 178)
    {
      const headerRow: PdfRow = {
        y: 98,
        items: [
          makeItem('Name', 24, 98, { bold: true }),
          makeItem('Gender', 182.4, 98, { bold: true }),
          makeItem('Age', 225.6, 98, { bold: true }),
          makeItem('Birth Date', 261.6, 98, { bold: true }),
          makeItem('Phone Number', 340.8, 98, { bold: true }),
          makeItem('Email', 441.6, 98, { bold: true }),
        ],
      };
      const dataRow: PdfRow = {
        y: 116,
        items: [
          makeItem('Longname, Alexander', 24, 116),
          makeItem('Montague', 128, 116), // right half of Name column (> midpoint 103.2)
          makeItem('M', 182.4, 116),
          makeItem('34', 225.6, 116),
          makeItem('12 Mar 1992', 261.6, 116),
        ],
      };
      const rows: PdfRow[] = [
        { y: 63, items: [makeItem('Member List', 42, 63, { bold: true, fontSize: 14 })] },
        { y: 75, items: [makeItem('Cedar 14th Ward (100001)', 42, 75, { fontSize: 10 })] },
        headerRow,
        dataRow,
        { y: 134, items: [makeItem('Count: 1', 24, 134, { bold: true })] },
        { y: 760, items: [makeItem('25 Oct 2026 For Church Use Only', 156, 760)] },
      ];
      const doc: PdfDocument = {
        title: null,
        pageCount: 1,
        pages: [{ pageNumber: 1, width: 612, height: 792, items: rows.flatMap((r) => r.items), rows }],
      };
      const report = parseMemberList(doc);
      assert.deepEqual(report.entries, [
        { name: 'Longname, Alexander Montague', category: 'adult', gender: 'M' },
      ]);
    }

    // 2. without-callings: Name@40, Gender@260 (midpoint 150); second name span at x=190
    {
      const rows: PdfRow[] = [
        { y: 15, items: [makeItem('Cedar 14th Ward (100001)', 40, 15)] },
        {
          y: 50,
          items: [
            makeItem('Name', 40, 50, { bold: true }),
            makeItem('Gender', 260, 50, { bold: true }),
            makeItem('Age', 310, 50, { bold: true }),
            makeItem('Birth Date', 360, 50, { bold: true }),
          ],
        },
        {
          y: 70,
          items: [
            makeItem('Longname, Beatrice', 40, 70),
            makeItem('Evangeline', 190, 70), // right half of Name column (> midpoint 150)
            makeItem('F', 260, 70),
            makeItem('29', 310, 70),
            makeItem('01 Jan 1997', 360, 70),
          ],
        },
        { y: 95, items: [makeItem('Count: 1', 40, 95)] },
        { y: 780, items: [makeItem('25 Oct 2026', 40, 780)] },
      ];
      const doc: PdfDocument = {
        title: 'Members without Callings',
        pageCount: 1,
        pages: [{ pageNumber: 1, width: 612, height: 792, items: rows.flatMap((r) => r.items), rows }],
      };
      const report = parseWithoutCallingsReport(doc);
      assert.deepEqual(report.candidates, [
        { name: 'Longname, Beatrice Evangeline', category: 'adult', gender: 'F' },
      ]);
    }

    // 3. out-of-unit: Calling@42, Name@260 (midpoint 151); second calling span at x=195
    {
      const rows: PdfRow[] = [
        { y: 15, items: [makeItem('Cedar 14th Ward (100001)', 42, 15)] },
        { y: 40, items: [makeItem('Stake Callings', 42, 40)] },
        {
          y: 55,
          items: [
            makeItem('Calling', 42, 55, { bold: true }),
            makeItem('Name', 260, 55, { bold: true }),
            makeItem('Sustained', 420, 55, { bold: true }),
          ],
        },
        {
          y: 75,
          items: [
            makeItem('Stake Temple and Family History', 42, 75),
            makeItem('Consultant', 195, 75), // right half of Calling column (> midpoint 151)
            makeItem('Melford, Leo', 261.5, 75),
            makeItem('17 May 2026', 421.5, 75),
          ],
        },
        { y: 95, items: [makeItem('Count: 1', 42, 95)] },
        { y: 115, items: [makeItem('Serving outside of assigned unit', 42, 115)] },
        {
          y: 130,
          items: [
            makeItem('Serving in Unit', 42, 130, { bold: true }),
            makeItem('Calling', 200, 130, { bold: true }),
            makeItem('Name', 360, 130, { bold: true }),
            makeItem('Sustained', 480, 130, { bold: true }),
          ],
        },
        { y: 150, items: [makeItem('Count: 0', 42, 150)] },
        { y: 170, items: [makeItem('Living outside of Unit', 42, 170)] },
        {
          y: 185,
          items: [
            makeItem('Calling', 42, 185, { bold: true }),
            makeItem('Name', 260, 185, { bold: true }),
            makeItem('Sustained', 420, 185, { bold: true }),
          ],
        },
        { y: 205, items: [makeItem('Count: 0', 42, 205)] },
        { y: 780, items: [makeItem('25 Oct 2026', 42, 780)] },
      ];
      const doc: PdfDocument = {
        title: 'Out-of-Unit Callings',
        pageCount: 1,
        pages: [{ pageNumber: 1, width: 612, height: 792, items: rows.flatMap((r) => r.items), rows }],
      };
      const report = parseOutOfUnitReport(doc);
      assert.deepEqual(report.externalCallings, [
        {
          section: 'stake',
          calling: 'Stake Temple and Family History Consultant',
          name: 'Melford, Leo',
          servingUnit: null,
        },
      ]);
    }
  });

  it('merges 3-line wrapped rows, multi-column wrapped rows, and 9pt/10pt top-aligned wraps', () => {
    // 3-line top-aligned wrap at 9pt (out-of-unit font size > 8.5pt!) with 2 columns wrapping simultaneously
    const items9pt: PdfTextItem[] = [
      makeItem('Lakeview Married', 42, 100, { fontSize: 9 }),
      makeItem('Stake Temple and', 200, 100, { fontSize: 9 }),
      makeItem('Ivydale, Ryder', 360, 100, { fontSize: 9 }),
      makeItem('1 Jan 2026', 480, 100, { fontSize: 9 }),
      // Line 2: both Serving Unit and Calling wrap
      makeItem('Student 8th Ward', 42, 110.5, { fontSize: 9 }),
      makeItem('Family History', 200, 110.5, { fontSize: 9 }),
      // Line 3: Calling wraps a 3rd time
      makeItem('Lead Consultant', 200, 121, { fontSize: 9 }),
    ];

    const rows9pt = groupPageRows(items9pt);
    assert.equal(rows9pt.length, 1, `Expected 1 merged row, got ${String(rows9pt.length)}`);
    assert.deepEqual(
      rows9pt[0]?.items.map((it) => it.text),
      [
        'Lakeview Married Student 8th Ward',
        'Stake Temple and Family History Lead Consultant',
        'Ivydale, Ryder',
        '1 Jan 2026',
      ],
    );

    // 10pt top-aligned 2-line wrap
    const items10pt: PdfTextItem[] = [
      makeItem('Very Long Calling', 40, 100, { fontSize: 10 }),
      makeItem('Stanley, Zed', 260, 100, { fontSize: 10 }),
      makeItem('Title Continued', 40, 112, { fontSize: 10 }),
    ];
    const rows10pt = groupPageRows(items10pt);
    assert.equal(rows10pt.length, 1);
    assert.deepEqual(
      rows10pt[0]?.items.map((it) => it.text),
      ['Very Long Calling Title Continued', 'Stanley, Zed'],
    );

    // 3-line vertically centered wrap (line0 above, line1 middle + other cols, line2 below)
    const centered3Line: PdfTextItem[] = [
      makeItem('Fairwell, Cameron', 55, 90, { fontSize: 8 }),
      makeItem('Sage Bailey Dakota', 55, 99, { fontSize: 8 }),
      makeItem('M', 194, 99, { fontSize: 8 }),
      makeItem('14', 238, 99, { fontSize: 8 }),
      makeItem('Skyler Jr.', 55, 108, { fontSize: 8 }),
    ];
    const rowsCentered3 = groupPageRows(centered3Line);
    assert.equal(rowsCentered3.length, 1);
    assert.deepEqual(
      rowsCentered3[0]?.items.map((it) => it.text),
      ['Fairwell, Cameron Sage Bailey Dakota Skyler Jr.', 'M', '14'],
    );
  });

  it('produces identical deterministic row grouping across permutations of non-transitive jittered y coordinates', () => {
    // Non-transitive chain under |a.y - b.y| > 1.5 comparator:
    // adjacent y's differ by 1.0 (<= 1.5), so adjacent pairs sort by descending x,
    // while non-adjacent pairs differ by >= 2.0 (> 1.5) and sort by ascending y.
    const i0 = makeItem('I0', 600, 100.0);
    const i1 = makeItem('I1', 500, 101.0);
    const i2 = makeItem('I2', 400, 102.0);
    const i3 = makeItem('I3', 300, 103.0);
    const i4 = makeItem('I4', 200, 104.0);
    const i5 = makeItem('I5', 100, 105.0);
    const chain: PdfTextItem[] = [i0, i1, i2, i3, i4, i5];

    const permutations: PdfTextItem[][] = [
      [...chain],
      [...chain].reverse(),
      [i3, i0, i4, i1, i5, i2],
      [i2, i5, i1, i4, i0, i3],
      [i1, i3, i5, i0, i2, i4],
    ];

    const baseline = groupPageRows(permutations[0] ?? []);
    for (const perm of permutations.slice(1)) {
      assert.deepEqual(groupPageRows(perm), baseline);
    }

    // Also verify extractPdf itself sorts jittered-y content streams deterministically regardless of emission order
    const forwardStream = chain
      .map((it) => `BT /F1 8 Tf 1 0 0 1 ${String(it.x)} ${String(792 - it.y)} Tm (${it.text}) Tj ET`)
      .join('\n');
    const reverseStream = [...chain]
      .reverse()
      .map((it) => `BT /F1 8 Tf 1 0 0 1 ${String(it.x)} ${String(792 - it.y)} Tm (${it.text}) Tj ET`)
      .join('\n');
    const docForward = extractPdf(buildSimplePdf(forwardStream));
    const docReverse = extractPdf(buildSimplePdf(reverseStream));
    assert.deepEqual(docForward.pages[0]?.items, docReverse.pages[0]?.items);
    assert.deepEqual(docForward.pages[0]?.rows, docReverse.pages[0]?.rows);
  });

  it('decodes 1-byte ToUnicode CMaps using codespacerange instead of forcing 2-byte', () => {
    const oneByteCmap = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
1 begincodespacerange
<00> <FF>
endcodespacerange
3 beginbfchar
<01> <0041>
<02> <0042>
<03> <00E9>
endbfchar
endcmap
end
end`;

    const stream = `BT
/F1 10 Tf
1 0 0 1 50 700 Tm
<010203> Tj
ET`;

    const pdf = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792] /Resources <</Font <</F1 4 0 R>>>>>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents 5 0 R>> endobj
4 0 obj <</Type /Font /Subtype /TrueType /BaseFont /Custom1Byte /ToUnicode 6 0 R>> endobj
5 0 obj <</Length ${String(stream.length)}>>
stream
${stream}
endstream
endobj
6 0 obj <</Length ${String(oneByteCmap.length)}>>
stream
${oneByteCmap}
endstream
endobj
trailer <</Root 1 0 R>> %%EOF`);

    const doc = extractPdf(pdf);
    assert.deepEqual(
      doc.pages[0]?.items.map((it) => it.text),
      ['ABé'],
    );
  });

  it('decodes non-BMP UTF-16BE surrogate-pair bfrange targets and parses pathological unclosed CMap blocks in linear time', () => {
    // Non-BMP surrogate-pair bfrange: U+1F600 = D83D DE00
    const nonBmpCmap = parseCMap(`
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0001> <0003> <D83DDE00>
endbfrange`);

    assert.equal(nonBmpCmap.lookup(0x0001), '\u{1F600}');
    assert.equal(nonBmpCmap.lookup(0x0002), '\u{1F601}');
    assert.equal(nonBmpCmap.lookup(0x0003), '\u{1F602}');

    // Pathological backtracking input: thousands of unclosed beginbfchar/beginbfrange tokens
    const pathological = `${'beginbfchar '.repeat(20000)}${'beginbfrange <0001> <0002> ['.repeat(5000)}`;
    const startMs = Date.now();
    const emptyMap = parseCMap(pathological);
    const elapsedMs = Date.now() - startMs;
    assert.equal(emptyMap.lookup(1), undefined);
    assert.ok(elapsedMs < 500, `CMap linear scan took ${String(elapsedMs)}ms (expected < 500ms)`);
  });

  it('resolves the latest object definition in incremental PDF updates', () => {
    const oldStream = `BT /F1 10 Tf 1 0 0 1 50 700 Tm (Old Text) Tj ET`;
    const newStream = `BT /F1 10 Tf 1 0 0 1 50 700 Tm (Updated Text) Tj ET`;
    const incrementalPdf = encodePdf(`%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792] /Resources <</Font <</F1 4 0 R>>>>>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Contents 5 0 R>> endobj
4 0 obj <</Type /Font /Subtype /Type1 /BaseFont /Helvetica>> endobj
5 0 obj <</Length ${String(oldStream.length)}>>
stream
${oldStream}
endstream
endobj
trailer <</Root 1 0 R>>
%%EOF
5 0 obj <</Length ${String(newStream.length)}>>
stream
${newStream}
endstream
endobj
trailer <</Root 1 0 R>>
%%EOF`);

    const doc = extractPdf(incrementalPdf);
    assert.deepEqual(
      doc.pages[0]?.items.map((it) => it.text),
      ['Updated Text'],
    );
  });
});
