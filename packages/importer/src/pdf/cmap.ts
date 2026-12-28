/**
 * Linear-time parser for PDF ToUnicode CMap streams.
 */

interface MultiCodePointTarget {
  readonly prefix: string;
  readonly lastCodePoint: number;
}

type RangeTarget = number | readonly string[] | MultiCodePointTarget;

interface CMapRange {
  readonly start: number;
  readonly end: number;
  readonly target: RangeTarget;
}

interface CodespaceRange {
  readonly start: number;
  readonly end: number;
  readonly byteLength: number;
}

export class CMap {
  private readonly chars = new Map<number, string>();
  private readonly ranges: CMapRange[] = [];
  private readonly codespaceRanges: CodespaceRange[] = [];
  private inferredMaxByteLength = 0;

  addCodespaceRange(start: number, end: number, byteLength: number): void {
    this.codespaceRanges.push({ start, end, byteLength });
  }

  addChar(code: number, unicode: string, srcByteLength?: number): void {
    this.chars.set(code, unicode);
    if (srcByteLength !== undefined && srcByteLength > this.inferredMaxByteLength) {
      this.inferredMaxByteLength = srcByteLength;
    }
  }

  addRange(start: number, end: number, target: RangeTarget, srcByteLength?: number): void {
    this.ranges.push({ start, end, target });
    if (srcByteLength !== undefined && srcByteLength > this.inferredMaxByteLength) {
      this.inferredMaxByteLength = srcByteLength;
    }
  }

  /**
   * Returns whether this CMap maps 2-byte codes (`true`) or 1-byte codes (`false`),
   * determined from `begincodespacerange` when present, or inferred from source code
   * hex lengths otherwise. Returns `undefined` when the CMap has no entries.
   */
  isTwoByte(): boolean | undefined {
    if (this.codespaceRanges.length > 0) {
      return this.codespaceRanges.some((r) => r.byteLength >= 2);
    }
    if (this.inferredMaxByteLength > 0) {
      return this.inferredMaxByteLength >= 2;
    }
    return undefined;
  }

  lookup(code: number): string | undefined {
    const direct = this.chars.get(code);
    if (direct !== undefined) return direct;

    for (const r of this.ranges) {
      if (code >= r.start && code <= r.end) {
        const offset = code - r.start;
        if (typeof r.target === 'number') {
          const cp = r.target + offset;
          if (cp >= 0 && cp <= 0x10ffff) {
            return String.fromCodePoint(cp);
          }
          return undefined;
        }
        if (Array.isArray(r.target)) {
          const items: readonly string[] = r.target;
          return items[offset];
        }
        const multi = r.target as MultiCodePointTarget;
        const cp = multi.lastCodePoint + offset;
        if (cp >= 0 && cp <= 0x10ffff) {
          return multi.prefix + String.fromCodePoint(cp);
        }
        return undefined;
      }
    }
    return undefined;
  }
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x46) || // A-F
    (code >= 0x61 && code <= 0x66) // a-f
  );
}

function parseHexUnicode(hex: string): string {
  if (hex.length === 0) return '';
  if (hex.length === 2) {
    return String.fromCharCode(parseInt(hex, 16));
  }
  if (hex.length % 4 === 0) {
    // UTF-16BE big-endian code units (covers BMP 4-hex, non-BMP surrogate pairs 8-hex, and ligatures)
    let result = '';
    for (let i = 0; i < hex.length; i += 4) {
      result += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    }
    return result;
  }
  const cp = parseInt(hex, 16);
  if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
    return String.fromCodePoint(cp);
  }
  return '';
}

function parseRangeTarget(targetHex: string): RangeTarget | null {
  const decoded = parseHexUnicode(targetHex);
  if (decoded.length === 0) return null;
  const codePoints = Array.from(decoded);
  if (codePoints.length === 1) {
    const cp = decoded.codePointAt(0);
    return cp !== undefined ? cp : null;
  }
  const lastChar = codePoints[codePoints.length - 1];
  const lastCp = lastChar?.codePointAt(0);
  if (lastCp === undefined) return null;
  return {
    prefix: codePoints.slice(0, -1).join(''),
    lastCodePoint: lastCp,
  };
}

function skipWsAndComments(text: string, start: number): number {
  let i = start;
  const len = text.length;
  while (i < len) {
    const code = text.charCodeAt(i);
    if (code <= 32) {
      i++;
      continue;
    }
    if (code === 0x25) {
      // '%' comment
      i++;
      while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) {
        i++;
      }
      continue;
    }
    break;
  }
  return i;
}

function readHexToken(text: string, start: number): { hex: string; next: number } | null {
  let i = skipWsAndComments(text, start);
  if (i >= text.length || text.charCodeAt(i) !== 0x3c) {
    return null;
  }
  i++;
  let hex = '';
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x3e) {
      return { hex, next: i + 1 };
    }
    if (isHexDigit(code)) {
      hex += text.charAt(i);
    }
    i++;
  }
  // Unterminated hex token
  return null;
}

function readHexArray(text: string, start: number): { items: string[]; next: number } | null {
  let i = skipWsAndComments(text, start);
  if (i >= text.length || text.charCodeAt(i) !== 0x5b) {
    return null;
  }
  i++;
  const items: string[] = [];
  while (i < text.length) {
    i = skipWsAndComments(text, i);
    if (i >= text.length) return null;
    const code = text.charCodeAt(i);
    if (code === 0x5d) {
      return { items, next: i + 1 };
    }
    if (code === 0x3c) {
      const tok = readHexToken(text, i);
      if (!tok) return null;
      items.push(parseHexUnicode(tok.hex));
      i = tok.next;
      continue;
    }
    // Unexpected char inside array: advance strictly
    i++;
  }
  return null;
}

function forEachSection(
  text: string,
  startKeyword: string,
  endKeyword: string,
  callback: (body: string) => void,
): void {
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    const startIdx = text.indexOf(startKeyword, pos);
    if (startIdx === -1) break;
    const bodyStart = startIdx + startKeyword.length;
    const endIdx = text.indexOf(endKeyword, bodyStart);
    if (endIdx === -1) break;
    callback(text.slice(bodyStart, endIdx));
    pos = endIdx + endKeyword.length;
  }
}

export function parseCMap(cmapText: string): CMap {
  const cmap = new CMap();

  // 1. begincodespacerange ... endcodespacerange
  forEachSection(cmapText, 'begincodespacerange', 'endcodespacerange', (body) => {
    let i = 0;
    while (i < body.length) {
      i = skipWsAndComments(body, i);
      if (i >= body.length) break;
      const startTok = readHexToken(body, i);
      if (!startTok) {
        i++;
        continue;
      }
      const endTok = readHexToken(body, startTok.next);
      if (!endTok) break;
      if (startTok.hex.length > 0 && endTok.hex.length > 0) {
        const byteLength = Math.max(1, Math.ceil(Math.max(startTok.hex.length, endTok.hex.length) / 2));
        cmap.addCodespaceRange(
          parseInt(startTok.hex, 16),
          parseInt(endTok.hex, 16),
          byteLength,
        );
      }
      i = endTok.next;
    }
  });

  // 2. beginbfchar ... endbfchar
  forEachSection(cmapText, 'beginbfchar', 'endbfchar', (body) => {
    let i = 0;
    while (i < body.length) {
      i = skipWsAndComments(body, i);
      if (i >= body.length) break;
      const srcTok = readHexToken(body, i);
      if (!srcTok) {
        i++;
        continue;
      }
      const dstTok = readHexToken(body, srcTok.next);
      if (!dstTok) break;
      if (srcTok.hex.length > 0 && dstTok.hex.length > 0) {
        const srcCode = parseInt(srcTok.hex, 16);
        const srcByteLength = Math.max(1, Math.ceil(srcTok.hex.length / 2));
        cmap.addChar(srcCode, parseHexUnicode(dstTok.hex), srcByteLength);
      }
      i = dstTok.next;
    }
  });

  // 3. beginbfrange ... endbfrange
  forEachSection(cmapText, 'beginbfrange', 'endbfrange', (body) => {
    let i = 0;
    while (i < body.length) {
      i = skipWsAndComments(body, i);
      if (i >= body.length) break;
      const startTok = readHexToken(body, i);
      if (!startTok) {
        i++;
        continue;
      }
      const endTok = readHexToken(body, startTok.next);
      if (!endTok) break;

      const afterEnd = skipWsAndComments(body, endTok.next);
      if (afterEnd >= body.length) break;

      const start = parseInt(startTok.hex, 16);
      const end = parseInt(endTok.hex, 16);
      const srcByteLength = Math.max(1, Math.ceil(Math.max(startTok.hex.length, endTok.hex.length) / 2));

      const nextCode = body.charCodeAt(afterEnd);
      if (nextCode === 0x3c) {
        // Form 1: <start> <end> <targetStart>
        const targetTok = readHexToken(body, afterEnd);
        if (!targetTok) break;
        if (startTok.hex.length > 0 && endTok.hex.length > 0 && targetTok.hex.length > 0) {
          const target = parseRangeTarget(targetTok.hex);
          if (target !== null) {
            cmap.addRange(start, end, target, srcByteLength);
          }
        }
        i = targetTok.next;
      } else if (nextCode === 0x5b) {
        // Form 2: <start> <end> [ <t1> <t2> ... ]
        const arrTok = readHexArray(body, afterEnd);
        if (!arrTok) break;
        if (startTok.hex.length > 0 && endTok.hex.length > 0) {
          cmap.addRange(start, end, arrTok.items, srcByteLength);
        }
        i = arrTok.next;
      } else {
        i = afterEnd + 1;
      }
    }
  });

  return cmap;
}
