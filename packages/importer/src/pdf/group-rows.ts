import type { PdfRow, PdfTextItem } from './types.ts';

interface MutableLine {
  y: number;
  items: PdfTextItem[];
}

function isFootnoteOrCount(text: string): boolean {
  return text.startsWith('Count:') || text.startsWith('*');
}

function isWrapContinuationItem(item: PdfTextItem): boolean {
  return !item.bold && !isFootnoteOrCount(item.text);
}

/**
 * Deterministic strict-weak-order sort + 1.5 pt horizontal line bucketing.
 * Guarantees identical output regardless of input item permutation.
 */
function bucketLines(items: readonly PdfTextItem[]): MutableLine[] {
  if (items.length === 0) return [];

  // Strict weak order: ascending y, then ascending x, then text tie-breaker
  const sorted = [...items].sort((a, b) => {
    if (a.y !== b.y) return a.y - b.y;
    if (a.x !== b.x) return a.x - b.x;
    return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
  });

  // Group items into horizontal lines (|item.y - line.y| <= 1.5 pt from line anchor)
  const lines: MutableLine[] = [];
  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(item.y - lastLine.y) <= 1.5) {
      lastLine.items.push(item);
    } else {
      lines.push({
        y: item.y,
        items: [item],
      });
    }
  }

  // Sort each line's items strictly left-to-right by ascending x (tie-break by y)
  for (const line of lines) {
    line.items.sort((a, b) => {
      if (a.x !== b.x) return a.x - b.x;
      if (a.y !== b.y) return a.y - b.y;
      return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
    });
  }

  return lines;
}

/**
 * Sorts page text items into deterministic reading order (top-to-bottom by
 * 1.5 pt line buckets, then left-to-right by ascending x within each bucket).
 */
export function sortPageItems(items: readonly PdfTextItem[]): PdfTextItem[] {
  return bucketLines(items).flatMap((line) => line.items);
}

function wrapLineDeltaBounds(fontSize: number): { min: number; max: number } {
  return {
    min: Math.max(5, fontSize * 0.65),
    max: Math.max(12, fontSize * 1.45),
  };
}

function matchByX(
  source: readonly PdfTextItem[],
  targets: readonly PdfTextItem[],
  requireNonBoldTarget: boolean,
): Map<number, number> | null {
  const mapping = new Map<number, number>();
  const usedTargets = new Set<number>();

  for (let sIdx = 0; sIdx < source.length; sIdx++) {
    const src = source[sIdx];
    if (!src) return null;
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let tIdx = 0; tIdx < targets.length; tIdx++) {
      if (usedTargets.has(tIdx)) continue;
      const tgt = targets[tIdx];
      if (!tgt) continue;
      if (requireNonBoldTarget && tgt.bold) continue;
      const dist = Math.abs(tgt.x - src.x);
      if (dist <= 1.5 && dist < bestDist) {
        bestDist = dist;
        bestIdx = tIdx;
      }
    }
    if (bestIdx === -1) return null;
    usedTargets.add(bestIdx);
    mapping.set(sIdx, bestIdx);
  }
  return mapping;
}

export function groupPageRows(items: readonly PdfTextItem[]): PdfRow[] {
  const lines = bucketLines(items);
  if (lines.length === 0) return [];

  const rows: PdfRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const currentLine = lines[i];
    if (!currentLine) break;

    // Pattern 1: Vertically centered LCR table rows (2-line and 3-line, single or multi-column)
    if (i + 2 < lines.length && currentLine.y > 30) {
      const line0 = currentLine;
      const line1 = lines[i + 1];
      const line2 = lines[i + 2];

      if (
        line0.items.length >= 1 &&
        line1 &&
        line1.items.length >= 1 &&
        line2 &&
        line2.items.length >= 1 &&
        line0.items.every(isWrapContinuationItem) &&
        line2.items.every(isWrapContinuationItem)
      ) {
        const maxFs = Math.max(...line0.items.map((it) => it.fontSize));
        const bounds = wrapLineDeltaBounds(maxFs);

        // Pattern 1a: 2-line centered wrap
        // line0 and line2 share the wrapped column(s), line1 holds only other columns at vertical midpoint
        if (line0.items.length === line2.items.length) {
          const deltaY = line2.y - line0.y;
          const midDelta = Math.abs((line0.y + line2.y) / 2 - line1.y);
          const otherColumnsOnly = line1.items.every((it) =>
            line0.items.every((w) => Math.abs(it.x - w.x) > 5),
          );
          if (deltaY >= bounds.min && deltaY <= bounds.max && midDelta <= 1.5 && otherColumnsOnly) {
            const pairMap = matchByX(line0.items, line2.items, true);
            if (pairMap) {
              const mergedWrapped: PdfTextItem[] = [];
              for (let idx0 = 0; idx0 < line0.items.length; idx0++) {
                const item0 = line0.items[idx0];
                const idx2 = pairMap.get(idx0);
                const item2 = idx2 !== undefined ? line2.items[idx2] : undefined;
                if (item0 && item2) {
                  mergedWrapped.push({
                    text: `${item0.text} ${item2.text}`,
                    x: item0.x,
                    y: line1.y,
                    fontSize: item0.fontSize,
                    fontName: item0.fontName,
                    bold: item0.bold,
                    italic: item0.italic,
                  });
                }
              }
              const mergedItems = [...line1.items, ...mergedWrapped].sort((a, b) => a.x - b.x);
              rows.push({ y: line1.y, items: mergedItems });
              i += 3;
              continue;
            }
          }
        }

        // Pattern 1b: 3-line centered wrap
        // line0 and line2 hold wrapped column(s); line1 holds middle line of wrapped column(s) plus other columns
        if (line2.items.length <= line0.items.length && line1.items.length > line0.items.length) {
          const dy01 = line1.y - line0.y;
          const dy12 = line2.y - line1.y;
          if (
            dy01 >= bounds.min &&
            dy01 <= bounds.max &&
            dy12 >= bounds.min &&
            dy12 <= bounds.max &&
            Math.abs(dy01 - dy12) <= 1.5
          ) {
            const map0To1 = matchByX(line0.items, line1.items, true);
            const map2To0 = matchByX(line2.items, line0.items, true);
            const hasOtherCol = line1.items.some((it) =>
              line0.items.every((w) => Math.abs(it.x - w.x) > 5),
            );
            if (map0To1 && map2To0 && hasOtherCol) {
              const updatedItems = [...line1.items];
              // Invert map2To0 so we can look up item2 by idx0
              const idx0ToItem2 = new Map<number, PdfTextItem>();
              for (const [idx2, idx0] of map2To0.entries()) {
                const item2 = line2.items[idx2];
                if (item2) idx0ToItem2.set(idx0, item2);
              }
              for (const [idx0, idx1] of map0To1.entries()) {
                const item0 = line0.items[idx0];
                const item1 = updatedItems[idx1];
                if (item0 && item1) {
                  const item2 = idx0ToItem2.get(idx0);
                  const mergedText = item2
                    ? `${item0.text} ${item1.text} ${item2.text}`
                    : `${item0.text} ${item1.text}`;
                  updatedItems[idx1] = {
                    text: mergedText,
                    x: item1.x,
                    y: line1.y,
                    fontSize: item1.fontSize,
                    fontName: item1.fontName,
                    bold: item1.bold,
                    italic: item1.italic,
                  };
                }
              }
              rows.push({ y: line1.y, items: updatedItems });
              i += 3;
              continue;
            }
          }
        }
      }
    }

    // Pattern 2: Top-aligned wrapped table cells (2+ lines, single or multi-column, any body font size)
    if (
      i + 1 < lines.length &&
      currentLine.items.length >= 2 &&
      currentLine.y > 30 &&
      !currentLine.items.every((it) => it.bold)
    ) {
      const updatedItems = [...currentLine.items];
      let prevY = currentLine.y;
      let nextIdx = i + 1;
      let mergedAny = false;

      while (nextIdx < lines.length) {
        const nextLine = lines[nextIdx];
        if (!nextLine) break;
        // Continuation lines must contain a strict subset of the row's columns
        if (nextLine.items.length === 0 || nextLine.items.length >= currentLine.items.length) {
          break;
        }
        if (!nextLine.items.every(isWrapContinuationItem)) {
          break;
        }

        const maxFs = Math.max(...nextLine.items.map((it) => it.fontSize));
        const deltaY = nextLine.y - prevY;
        const minDy = Math.max(5, maxFs * 0.65);
        const maxDy = Math.max(11, maxFs * 1.45);
        if (deltaY < minDy || deltaY > maxDy) {
          break;
        }

        const matchMap = matchByX(nextLine.items, updatedItems, true);
        if (!matchMap) {
          break;
        }

        for (const [srcIdx, tgtIdx] of matchMap.entries()) {
          const contItem = nextLine.items[srcIdx];
          const targetItem = updatedItems[tgtIdx];
          if (contItem && targetItem) {
            updatedItems[tgtIdx] = {
              text: `${targetItem.text} ${contItem.text}`,
              x: targetItem.x,
              y: targetItem.y,
              fontSize: targetItem.fontSize,
              fontName: targetItem.fontName,
              bold: targetItem.bold,
              italic: targetItem.italic,
            };
          }
        }

        prevY = nextLine.y;
        nextIdx++;
        mergedAny = true;
      }

      if (mergedAny) {
        rows.push({
          y: currentLine.y,
          items: updatedItems,
        });
        i = nextIdx;
        continue;
      }
    }

    // Default: emit row as-is
    rows.push({
      y: currentLine.y,
      items: currentLine.items,
    });
    i += 1;
  }

  return rows;
}
