/**
 * Whether these bytes are a JPEG image that browsers can open. It checks the structure and the tables that decoding
 * needs, but not the pixels. Decoding those takes too long for a request, and browsers still show them when damaged.
 */
export function isJpeg(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  const tables = new Set<string>();
  let components: Map<number, string> | null = null;
  let at = 2;
  while (bytes[at] === 0xff && at + 4 <= bytes.length) {
    const marker = bytes[at + 1];
    const end = at + 2 + bytes[at + 2] * 256 + bytes[at + 3];
    const segment = bytes.subarray(at + 4, end);
    at = end;
    if (marker === 0xdb) {
      if (!readQuantizationTables(segment, tables)) return false;
    } else if (marker === 0xc4) {
      if (!readHuffmanTables(segment, tables)) return false;
    } else if (marker >= 0xc0 && marker <= 0xc2) {
      // Baseline, extended and progressive images. Browsers open no other kind.
      components = components ? null : readFrame(segment);
      if (!components) return false;
    } else if (marker === 0xda) {
      if (!components || !isScanHeader(segment, components, tables)) return false;
      at = endOfPixels(bytes, end);
      if (at > end && bytes[at + 1] === 0xd9) return true;
    } else if (marker !== 0xdd && marker !== 0xfe && marker >> 4 !== 0xe) {
      // Neither a restart interval, a comment nor data for an application.
      return false;
    }
  }
  return false;
}

function readQuantizationTables(segment: Uint8Array, tables: Set<string>) {
  let at = 0;
  while (at < segment.length) {
    const wide = segment[at] >> 4;
    if (wide > 1) return false;
    tables.add(`quantization ${segment[at] & 15}`);
    at += 1 + 64 * (wide + 1);
  }
  return at === segment.length;
}

function readHuffmanTables(segment: Uint8Array, tables: Set<string>) {
  let at = 0;
  while (at < segment.length) {
    const kind = segment[at] >> 4;
    const counts = segment.subarray(at + 1, at + 17);
    // Codes get longer one bit at a time, and the one of only ones is not allowed.
    let codes = 0;
    let symbols = 0;
    for (const [index, count] of counts.entries()) {
      codes = codes * 2 + count;
      symbols += count;
      if (count && codes >= 2 ** (index + 1)) return false;
    }
    const values = segment.subarray(at + 17, at + 17 + symbols);
    if (kind > 1 || (kind === 0 && values.some((value) => value > 15))) return false;
    tables.add(`${kind === 0 ? "DC" : "AC"} ${segment[at] & 15}`);
    at += 17 + symbols;
  }
  return at === segment.length;
}

/** The quantization table of each colour component, or null when no browser could show the frame. */
function readFrame(segment: Uint8Array) {
  const [precision, high, low, wide, narrow, count] = segment;
  if (precision !== 8 || !(high || low) || !(wide || narrow)) return null;
  if (![1, 3, 4].includes(count) || segment.length !== 6 + 3 * count) return null;
  const components = new Map<number, string>();
  for (let at = 6; at < segment.length; at += 3) {
    const [id, sampling, table] = segment.subarray(at, at + 3);
    if (![sampling >> 4, sampling & 15].every((factor) => factor >= 1 && factor <= 4)) return null;
    components.set(id, `quantization ${table}`);
  }
  return components.size === count ? components : null;
}

function isScanHeader(segment: Uint8Array, components: Map<number, string>, tables: Set<string>) {
  const count = segment[0];
  if (!count || segment.length !== 4 + 2 * count) return false;
  const [first, last, approximation] = segment.subarray(-3);
  const [before, now] = [approximation >> 4, approximation & 15];
  if (first > last || last > 63 || now > 13 || (before && before !== now + 1)) return false;
  for (let at = 1; at <= 2 * count; at += 2) {
    const quantization = components.get(segment[at]);
    if (!quantization || !tables.has(quantization)) return false;
    if (first === 0 && !tables.has(`DC ${segment[at + 1] >> 4}`)) return false;
    if (last > 0 && !tables.has(`AC ${segment[at + 1] & 15}`)) return false;
  }
  return true;
}

/** Where the next segment starts. Among pixels, FF is followed by 00 or a restart marker. */
function endOfPixels(bytes: Uint8Array, start: number) {
  let at = bytes.indexOf(0xff, start);
  while (at !== -1 && (bytes[at + 1] === 0 || (bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at = bytes.indexOf(0xff, at + 2);
  return at;
}
