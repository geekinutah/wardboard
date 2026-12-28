import type { PdfDocument, PdfRow, PdfTextItem } from '../pdf/index.ts';
import {
  columnBoundary,
  extractUnitNameFromText,
  joinColumnItems,
  pageFurnitureBounds,
  parseReportDateText,
} from './column-utils.ts';

export type OutOfUnitReportErrorCode =
  | 'WRONG_REPORT'
  | 'COUNT_MISMATCH'
  | 'UNRECOGNIZED_LAYOUT';

export class OutOfUnitReportError extends Error {
  readonly code: OutOfUnitReportErrorCode;
  readonly page: number; // 1-based

  constructor(code: OutOfUnitReportErrorCode, page: number, message: string) {
    super(message);
    this.name = 'OutOfUnitReportError';
    this.code = code;
    this.page = page;
  }
}

export type OutOfUnitSection = 'stake' | 'serving-outside-unit' | 'living-outside-unit';

export interface ExternalCallingRecord {
  readonly section: OutOfUnitSection;
  /** Display name exactly as printed, e.g. 'Melford, Leo'. */
  readonly name: string;
  /** Calling title exactly as printed. */
  readonly calling: string;
  /** 'Serving in Unit' value for 'serving-outside-unit' (e.g. 'Cedar Peak Utah Temple'); null for 'stake' and 'living-outside-unit'. */
  readonly servingUnit: string | null;
}

export interface OutOfUnitReport {
  readonly kind: 'out-of-unit';
  /** Unit name with the unit number removed, e.g. 'Cedar 14th Ward'. */
  readonly unitName: string;
  /** Report date from the footer as ISO `YYYY-MM-DD`. */
  readonly reportDate: string;
  /** Report order: Stake Callings rows, then Serving outside of assigned unit rows, then Living outside of Unit rows. */
  readonly externalCallings: readonly ExternalCallingRecord[];
}

const SECTION_HEADERS: Record<string, OutOfUnitSection> = {
  'Stake Callings': 'stake',
  'Serving outside of assigned unit': 'serving-outside-unit',
  'Living outside of Unit': 'living-outside-unit',
};

const EXPECTED_COLUMNS: Record<OutOfUnitSection, readonly string[]> = {
  stake: ['Calling', 'Name', 'Sustained'],
  'serving-outside-unit': ['Serving in Unit', 'Calling', 'Name', 'Sustained'],
  'living-outside-unit': ['Calling', 'Name', 'Sustained'],
};

function extractUnitName(items: readonly PdfTextItem[]): string | null {
  for (const item of items) {
    const text = item.text.trim();
    if (text === 'Out-of-Unit Callings') continue;
    const candidate = extractUnitNameFromText(text);
    if (candidate) return candidate;
  }
  for (const item of items) {
    const text = item.text.trim();
    if (text === 'Out-of-Unit Callings') continue;
    if (text.endsWith('Stake')) continue;
    if (text.length > 0) {
      return text.replace(/\s*\(\d+\)\s*$/, '').trim();
    }
  }
  return null;
}

function extractReportDate(items: readonly PdfTextItem[]): string | null {
  for (const item of items) {
    const parsed = parseReportDateText(item.text);
    if (parsed !== null) return parsed;
  }
  return null;
}

function isSectionColumnHeader(row: PdfRow, section: OutOfUnitSection): boolean {
  const expected = EXPECTED_COLUMNS[section];
  const items = row.items;
  return (
    items.length === expected.length &&
    items.every((it, idx) => it.bold && it.text.trim() === expected[idx])
  );
}

function columnBoundariesFromHeader(items: readonly PdfTextItem[]): number[] {
  const bounds: number[] = [];
  for (let i = 0; i < items.length - 1; i++) {
    const left = items[i];
    const right = items[i + 1];
    if (left && right) {
      bounds.push(columnBoundary(left.x, right.x));
    }
  }
  return bounds;
}

export function parseOutOfUnitReport(doc: PdfDocument): OutOfUnitReport {
  if (doc.title !== 'Out-of-Unit Callings') {
    throw new OutOfUnitReportError(
      'WRONG_REPORT',
      1,
      'Expected document title "Out-of-Unit Callings"',
    );
  }

  const page1 = doc.pages[0];
  if (!page1) {
    throw new OutOfUnitReportError('UNRECOGNIZED_LAYOUT', 1, 'Document contains no pages');
  }

  const p1Bounds = pageFurnitureBounds(page1);
  const headerItems = page1.rows.filter((r) => r.y < p1Bounds.headerMaxY).flatMap((r) => r.items);
  const footerItems = page1.rows.filter((r) => r.y > p1Bounds.footerMinY).flatMap((r) => r.items);

  const unitName = extractUnitName(headerItems);
  if (!unitName) {
    throw new OutOfUnitReportError('UNRECOGNIZED_LAYOUT', 1, 'Missing unit name in header');
  }

  const reportDate = extractReportDate(footerItems);
  if (!reportDate) {
    throw new OutOfUnitReportError('UNRECOGNIZED_LAYOUT', 1, 'Missing report date in footer');
  }

  let currentSection: OutOfUnitSection | null = null;
  let currentSectionTitle: string | null = null;
  let awaitingHeaderFor: OutOfUnitSection | null = null;
  let boundaries: number[] = [];
  const seenSections = new Set<OutOfUnitSection>();
  const stakeRecords: ExternalCallingRecord[] = [];
  const servingRecords: ExternalCallingRecord[] = [];
  const livingRecords: ExternalCallingRecord[] = [];
  let sectionRowCount = 0;

  for (const page of doc.pages) {
    const bounds = pageFurnitureBounds(page);
    const bodyRows = page.rows.filter((r) => r.y >= bounds.headerMaxY && r.y <= bounds.footerMinY);

    for (let rowIndex = 0; rowIndex < bodyRows.length; rowIndex++) {
      const row = bodyRows[rowIndex];
      if (!row) continue;
      const rowText = row.items
        .map((it) => it.text.trim())
        .filter(Boolean)
        .join(' ');
      if (!rowText) continue;

      if (awaitingHeaderFor !== null) {
        if (!isSectionColumnHeader(row, awaitingHeaderFor)) {
          const title = currentSectionTitle ?? '';
          throw new OutOfUnitReportError(
            'UNRECOGNIZED_LAYOUT',
            page.pageNumber,
            `Expected bold column header row for "${title}"`,
          );
        }

        boundaries = columnBoundariesFromHeader(row.items);
        currentSection = awaitingHeaderFor;
        awaitingHeaderFor = null;
        sectionRowCount = 0;
        continue;
      }

      if (currentSection !== null) {
        if (isSectionColumnHeader(row, currentSection)) {
          // Repeated column header on a continuation page — refresh boundaries and skip.
          boundaries = columnBoundariesFromHeader(row.items);
          continue;
        }

        const countMatch = rowText.match(/^Count:\s*(\d+)$/);
        if (countMatch && countMatch[1]) {
          const expectedCount = parseInt(countMatch[1], 10);

          if (sectionRowCount !== expectedCount) {
            const title = currentSectionTitle ?? '';
            throw new OutOfUnitReportError(
              'COUNT_MISMATCH',
              page.pageNumber,
              `Row count (${String(sectionRowCount)}) does not match expected count (${String(expectedCount)}) in ${title}`,
            );
          }

          currentSection = null;
          currentSectionTitle = null;
          boundaries = [];
          sectionRowCount = 0;
          continue;
        }

        if (SECTION_HEADERS[rowText] !== undefined) {
          const title = currentSectionTitle ?? '';
          throw new OutOfUnitReportError(
            'UNRECOGNIZED_LAYOUT',
            page.pageNumber,
            `Encountered section header "${rowText}" before closing "${title}" with Count`,
          );
        }

        const colBuckets: PdfTextItem[][] = boundaries.map(() => []);
        colBuckets.push([]);

        for (const item of row.items) {
          if (!item.text.trim()) continue;
          let colIdx = 0;
          let b = boundaries[colIdx];
          while (b !== undefined && item.x >= b) {
            colIdx++;
            b = boundaries[colIdx];
          }
          colBuckets[colIdx]?.push(item);
        }

        const cells = colBuckets.map((bucket) => joinColumnItems(bucket));

        if (currentSection === 'stake') {
          const calling = cells[0]?.trim();
          const name = cells[1]?.trim();
          if (!calling || !name) {
            throw new OutOfUnitReportError(
              'UNRECOGNIZED_LAYOUT',
              page.pageNumber,
              'Malformed data row in Stake Callings',
            );
          }
          stakeRecords.push({
            section: 'stake',
            name,
            calling,
            servingUnit: null,
          });
          sectionRowCount++;
        } else if (currentSection === 'serving-outside-unit') {
          const servingUnit = cells[0]?.trim();
          const calling = cells[1]?.trim();
          const name = cells[2]?.trim();
          if (!servingUnit || !calling || !name) {
            throw new OutOfUnitReportError(
              'UNRECOGNIZED_LAYOUT',
              page.pageNumber,
              'Malformed data row in Serving outside of assigned unit',
            );
          }
          servingRecords.push({
            section: 'serving-outside-unit',
            name,
            calling,
            servingUnit,
          });
          sectionRowCount++;
        } else {
          // currentSection is 'living-outside-unit'
          const calling = cells[0]?.trim();
          const name = cells[1]?.trim();
          if (!calling || !name) {
            throw new OutOfUnitReportError(
              'UNRECOGNIZED_LAYOUT',
              page.pageNumber,
              'Malformed data row in Living outside of Unit',
            );
          }
          livingRecords.push({
            section: 'living-outside-unit',
            name,
            calling,
            servingUnit: null,
          });
          sectionRowCount++;
        }
        continue;
      }

      const sectionType = SECTION_HEADERS[rowText];
      if (sectionType === undefined) {
        throw new OutOfUnitReportError(
          'UNRECOGNIZED_LAYOUT',
          page.pageNumber,
          `Unexpected row or unrecognized section header on page ${String(page.pageNumber)} at row ${String(rowIndex + 1)}`,
        );
      }

      if (seenSections.has(sectionType)) {
        throw new OutOfUnitReportError(
          'UNRECOGNIZED_LAYOUT',
          page.pageNumber,
          `Duplicate section header: "${rowText}"`,
        );
      }

      seenSections.add(sectionType);
      awaitingHeaderFor = sectionType;
      currentSectionTitle = rowText;
    }
  }

  if (awaitingHeaderFor !== null || currentSection !== null) {
    const lastPage = doc.pages.length > 0 ? doc.pages.length : 1;
    throw new OutOfUnitReportError(
      'UNRECOGNIZED_LAYOUT',
      lastPage,
      'Incomplete section at end of document',
    );
  }

  if (
    !seenSections.has('stake') ||
    !seenSections.has('serving-outside-unit') ||
    !seenSections.has('living-outside-unit')
  ) {
    throw new OutOfUnitReportError(
      'UNRECOGNIZED_LAYOUT',
      1,
      'Document is missing required sections',
    );
  }

  return {
    kind: 'out-of-unit',
    unitName,
    reportDate,
    externalCallings: [...stakeRecords, ...servingRecords, ...livingRecords],
  };
}
