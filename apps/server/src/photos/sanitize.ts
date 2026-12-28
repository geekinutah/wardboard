export type SanitizeResult =
  | { ok: true; bytes: Uint8Array; ext: 'jpg' | 'png' }
  | { ok: false; code: 'unsupported_type' | 'invalid_image' };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.byteLength;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function mediaType(contentType: string): string {
  const separator = contentType.indexOf(';');
  const raw = separator === -1 ? contentType : contentType.slice(0, separator);
  return raw.trim().toLowerCase();
}

/** TEM, RST0–RST7, SOI, and EOI have no length. T.81 Table B.1. */
function isParameterlessMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9);
}

/** Markers other than SOS that carry a 2-byte length. 0x00 and reserved codes do not. */
function hasSegmentLength(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xfe && marker !== 0xda && !isParameterlessMarker(marker);
}

/** Start of Frame markers (baseline, extended, progressive, lossless, differential, arithmetic). T.81 Table B.1. */
function isSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

/** Strip COM and all APPn segments except APP0 (JFIF) and APP2 (ICC profile). */
function isDroppedJpegMarker(marker: number): boolean {
  return marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2);
}

/**
 * The marker code is the first non-0xFF byte after the introducer.
 * Extra 0xFF bytes are fill, not a marker code and not a length.
 */
function readMarkerCode(bytes: Uint8Array, markerStart: number): { code: number; next: number } | null {
  if (bytes[markerStart] !== 0xff) return null;
  let offset = markerStart + 1;
  while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
  const code = bytes[offset];
  if (code === undefined) return null;
  return { code, next: offset + 1 };
}

function readSegmentEnd(bytes: Uint8Array, lengthOffset: number): number | null {
  if (lengthOffset + 2 > bytes.length) return null;
  const lengthHi = bytes[lengthOffset];
  const lengthLo = bytes[lengthOffset + 1];
  if (lengthHi === undefined || lengthLo === undefined) return null;
  const segmentLength = lengthHi * 256 + lengthLo;
  if (segmentLength < 2) return null;
  const segmentEnd = lengthOffset + segmentLength;
  if (segmentEnd > bytes.length) return null;
  return segmentEnd;
}

/**
 * Scans entropy-coded scan data starting after the SOS header until the next
 * non-RST, non-stuffed marker. Returns the byte offset of that terminating marker,
 * or null if the stream is malformed or truncated before a marker.
 */
function findScanEnd(bytes: Uint8Array, start: number): number | null {
  let offset = start;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let next = offset + 1;
    while (next < bytes.length && bytes[next] === 0xff) next += 1;
    const nextCode = bytes[next];
    if (nextCode === undefined) return null;
    if (nextCode === 0x00) {
      // Single 0xFF 0x00 is byte stuffing for a literal 0xFF inside scan data.
      if (next === offset + 1) {
        offset = next + 1;
        continue;
      }
      return null;
    }
    if (nextCode >= 0xd0 && nextCode <= 0xd7) {
      // RST0–RST7 restart markers are valid inside entropy-coded scan data.
      offset = next + 1;
      continue;
    }
    return offset;
  }
  return null;
}

/**
 * JPEG segment length includes its own two bytes and excludes the marker.
 * Walks every segment and entropy-coded scan through the first EOI, stripping
 * APP* (other than APP0/APP2) and COM everywhere, requiring SOF + SOS, and
 * rejecting any trailing bytes after EOI.
 */
function sanitizeJpeg(bytes: Uint8Array): Uint8Array | null {
  const first = bytes[0];
  const second = bytes[1];
  if (bytes.length < 2 || first !== 0xff || second !== 0xd8) return null;

  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let sawSof = false;
  let sawSos = false;

  while (offset < bytes.length) {
    const markerStart = offset;
    const marker = readMarkerCode(bytes, markerStart);
    if (marker === null) return null;
    offset = marker.next;

    if (marker.code === 0xd9) {
      if (!sawSof || !sawSos || offset !== bytes.length) return null;
      parts.push(bytes.subarray(markerStart, offset));
      return concatBytes(parts);
    }
    if (marker.code === 0xd8 || (marker.code >= 0xd0 && marker.code <= 0xd7)) {
      return null;
    }
    if (marker.code === 0x01) {
      parts.push(bytes.subarray(markerStart, offset));
      continue;
    }
    if (marker.code === 0xda) {
      if (!sawSof) return null;
      const headerEnd = readSegmentEnd(bytes, offset);
      if (headerEnd === null) return null;
      const scanEnd = findScanEnd(bytes, headerEnd);
      if (scanEnd === null) return null;
      parts.push(bytes.subarray(markerStart, scanEnd));
      sawSos = true;
      offset = scanEnd;
      continue;
    }
    // 0x00 is byte-stuffing and 0x02–0xBF are reserved. Neither has a length;
    // reading one would keep a following APP1/APP13/COM segment.
    if (!hasSegmentLength(marker.code)) return null;
    const segmentEnd = readSegmentEnd(bytes, offset);
    if (segmentEnd === null) return null;
    if (isSofMarker(marker.code)) sawSof = true;
    if (!isDroppedJpegMarker(marker.code)) parts.push(bytes.subarray(markerStart, segmentEnd));
    offset = segmentEnd;
  }
  return null;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) return false;
  }
  return true;
}

function readUint32(bytes: Uint8Array, offset: number): number | null {
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined) return null;
  return b0 * 0x1000000 + b1 * 0x10000 + b2 * 0x100 + b3;
}

function chunkType(bytes: Uint8Array, offset: number): string | null {
  let type = '';
  for (let index = 0; index < 4; index += 1) {
    const value = bytes[offset + index];
    if (value === undefined) return null;
    type += String.fromCharCode(value);
  }
  return type;
}

const ALLOWED_PNG_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'tRNS',
  'IDAT',
  'IEND',
  'sRGB',
  'gAMA',
  'cHRM',
  'iCCP',
  'pHYs',
]);

function sanitizePng(bytes: Uint8Array): Uint8Array | null {
  if (!hasPngSignature(bytes)) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let offset: number = PNG_SIGNATURE.length;
  let chunks = 0;
  let lastType = '';
  let sawIdat = false;
  while (offset < bytes.length) {
    if (lastType === 'IEND') return null;
    const available = bytes.length - offset;
    if (available < 12) return null;
    const dataLength = readUint32(bytes, offset);
    if (dataLength === null || dataLength > available - 12) return null;
    const type = chunkType(bytes, offset + 4);
    if (type === null) return null;
    if (chunks === 0 && type !== 'IHDR') return null;
    if (type === 'IEND' && dataLength !== 0) return null;
    if (type === 'IDAT') sawIdat = true;
    const chunkEnd = offset + 12 + dataLength;
    if (ALLOWED_PNG_CHUNKS.has(type)) parts.push(bytes.subarray(offset, chunkEnd));
    lastType = type;
    chunks += 1;
    offset = chunkEnd;
  }
  if (lastType !== 'IEND' || !sawIdat) return null;
  return concatBytes(parts);
}

export function sanitizePhoto(bytes: Uint8Array, contentType: string): SanitizeResult {
  const media = mediaType(contentType);
  if (media === 'image/jpeg') {
    const sanitized = sanitizeJpeg(bytes);
    if (sanitized === null) return { ok: false, code: 'invalid_image' };
    return { ok: true, bytes: sanitized, ext: 'jpg' };
  }
  if (media === 'image/png') {
    const sanitized = sanitizePng(bytes);
    if (sanitized === null) return { ok: false, code: 'invalid_image' };
    return { ok: true, bytes: sanitized, ext: 'png' };
  }
  return { ok: false, code: 'unsupported_type' };
}
