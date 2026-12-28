import { estimateTextWidth } from '../pdf/content-stream.ts';
import type { PdfPage, PdfTextItem } from '../pdf/index.ts';

const COLUMN_BOUNDARY_TOLERANCE = 4;
const DEFAULT_PAGE_HEIGHT = 792;

const MONTH_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Derives top header and bottom footer furniture y-cutoffs from the page's height
 * rather than hardcoding 792pt US Letter coordinates.
 */
export function pageFurnitureBounds(page: Pick<PdfPage, 'height'>): {
  readonly headerMaxY: number;
  readonly footerMinY: number;
} {
  const height = Number.isFinite(page.height) && page.height > 0 ? page.height : DEFAULT_PAGE_HEIGHT;
  const headerMaxY = Math.min(30, height * 0.05);
  const footerBand = Math.min(22, height * 0.04);
  return { headerMaxY, footerMinY: height - footerBand };
}

/**
 * Extracts a ward/branch unit name from a header banner like `"Cedar 14th Ward (100001)"`
 * or `"Cedar (Spanish) Ward (100001)"`, skipping Stake banners like `"Cedar Utah Stake (200002)"`.
 */
export function extractUnitNameFromText(text: string): string | null {
  const match = /^(.+?)\s*\(\d+\)$/.exec(text.trim());
  const name = match?.[1]?.trim();
  if (!name || name.endsWith('Stake')) return null;
  return name;
}

/** Parses a standalone printed report date (`D Mon YYYY` or `Month D, YYYY`) as ISO `YYYY-MM-DD`. */
export function parseReportDateText(raw: string): string | null {
  const trimmed = raw.trim();
  const dMonYear = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(trimmed);
  if (dMonYear?.[1] && dMonYear[2] && dMonYear[3]) {
    const month = MONTH_MAP[dMonYear[2].toLowerCase()];
    const day = parseInt(dMonYear[1], 10);
    if (month && day >= 1 && day <= 31) {
      return `${dMonYear[3]}-${month}-${String(day).padStart(2, '0')}`;
    }
  }
  const monthDYear = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(trimmed);
  if (monthDYear?.[1] && monthDYear[2] && monthDYear[3]) {
    const month = MONTH_MAP[monthDYear[1].toLowerCase()];
    const day = parseInt(monthDYear[2], 10);
    if (month && day >= 1 && day <= 31) {
      return `${monthDYear[3]}-${month}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

/** Extracts an embedded printed report date (`D Mon YYYY` or `Month D, YYYY`) from a footer line. */
export function extractReportDateIn(text: string): string | null {
  for (const match of text.matchAll(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/g)) {
    const parsed = parseReportDateText(match[0]);
    if (parsed !== null) return parsed;
  }
  for (const match of text.matchAll(/([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/g)) {
    const parsed = parseReportDateText(match[0]);
    if (parsed !== null) return parsed;
  }
  return null;
}

/**
 * Computes the x cutoff between two adjacent columns from their header x-starts,
 * placing the cutoff near the right column's x-start (minus a small tolerance)
 * rather than the midpoint so multi-span cells in the right half of the left
 * column stay in their own column.
 */
export function columnBoundary(leftHeaderX: number, rightHeaderX: number): number {
  const tolerance = Math.min(COLUMN_BOUNDARY_TOLERANCE, Math.max(0, (rightHeaderX - leftHeaderX) / 4));
  return rightHeaderX - tolerance;
}

/**
 * Joins multiple text spans within a single table cell.
 * Preserves abutting font-fallback spans (e.g. accented glyphs) without injecting
 * spurious spaces, while inserting a single space between wrapped lines or
 * horizontally separated words.
 */
export function joinColumnItems(items: readonly PdfTextItem[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0]?.text.trim() ?? '';

  let result = '';
  let prev: PdfTextItem | null = null;
  for (const item of items) {
    if (item.text.length === 0) continue;
    if (!prev) {
      result = item.text;
      prev = item;
      continue;
    }

    const hasBoundarySpace = /\s$/.test(result) || /^\s/.test(item.text);
    if (hasBoundarySpace) {
      result += item.text;
    } else if (item.x <= prev.x + 1.5) {
      // Stacked wrapped continuation at the same column x
      result += ` ${item.text}`;
    } else {
      const prevEnd = prev.x + estimateTextWidth(prev.text, prev.fontSize);
      const gap = item.x - prevEnd;
      const spaceThreshold = Math.max(prev.fontSize * 0.22, 1.8);
      if (gap >= spaceThreshold) {
        result += ` ${item.text}`;
      } else {
        result += item.text;
      }
    }
    prev = item;
  }

  return result.trim();
}
