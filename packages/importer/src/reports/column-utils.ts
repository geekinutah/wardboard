import { estimateTextWidth } from '../pdf/content-stream.ts';
import type { PdfTextItem } from '../pdf/index.ts';

const COLUMN_BOUNDARY_TOLERANCE = 4;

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
