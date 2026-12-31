interface Frame {
  isProgressive: boolean;
  /** The quantization table of each colour component. */
  components: Map<number, string>;
}

interface Picture {
  /** In pixels. */
  longestSide: number;
  /** Whether the image also carries something else, such as a comment or where it was taken. */
  hasExtras: boolean;
}

/**
 * null unless these bytes are a JPEG image that browsers can open. It checks the structure and the tables that decoding
 * needs, but not the pixels. Decoding those takes too long for a request, and browsers still show them when damaged.
 */
export function readJpeg(bytes: Uint8Array): Picture | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const tables = new Set<string>();
  let frame: Frame | null = null;
  let longestSide = 0;
  let hasExtras = false;
  let at = 2;
  while (bytes[at] === 0xff && at + 4 <= bytes.length) {
    const marker = bytes[at + 1];
    const end = at + 2 + bytes[at + 2] * 256 + bytes[at + 3];
    const segment = bytes.subarray(at + 4, end);
    at = end;
    if (marker === 0xdb) {
      if (!readQuantizationTables(segment, tables)) return null;
    } else if (marker === 0xc4) {
      if (!readHuffmanTables(segment, tables)) return null;
    } else if (marker >= 0xc0 && marker <= 0xc2) {
      // Baseline, extended and progressive images. Browsers open no other kind.
      const components: Frame["components"] | null = frame ? null : readComponents(segment);
      if (!components) return null;
      longestSide = Math.max(segment[1] * 256 + segment[2], segment[3] * 256 + segment[4]);
      frame = { isProgressive: marker === 0xc2, components };
    } else if (marker === 0xda) {
      if (!frame || !isScanHeader(segment, frame, tables)) return null;
      at = endOfPixels(bytes, end);
      // Some cameras append more pictures, with their own details.
      if (at > end && bytes[at + 1] === 0xd9) return { longestSide, hasExtras: hasExtras || at + 2 < bytes.length };
    } else if (marker === 0xfe || marker >> 4 === 0xe) {
      // A comment or data for an application.
      hasExtras ||= !belongsToPicture(marker, segment);
    } else if (marker !== 0xdd) {
      // Not a restart interval either.
      return null;
    }
  }
  return null;
}

/** The basic header without a small copy of the picture, a colour profile, or how an Adobe program stored the colours. */
function belongsToPicture(marker: number, segment: Uint8Array) {
  // Other programs use the same markers for their own data, which starts with another name.
  const name = String.fromCharCode(...segment.subarray(0, 12));
  if (marker === 0xe0) return name.startsWith("JFIF\0") && segment.length === 14;
  if (marker === 0xe2) return name === "ICC_PROFILE\0";
  return marker === 0xee && name.startsWith("Adobe") && segment.length === 12;
}

function readQuantizationTables(segment: Uint8Array, tables: Set<string>) {
  let at = 0;
  while (at < segment.length) {
    const [wide, id] = [segment[at] >> 4, segment[at] & 15];
    if (wide > 1 || id > 3) return false;
    tables.add(`quantization ${id}`);
    at += 1 + 64 * (wide + 1);
  }
  return at === segment.length;
}

function readHuffmanTables(segment: Uint8Array, tables: Set<string>) {
  let at = 0;
  while (at < segment.length) {
    const [kind, id] = [segment[at] >> 4, segment[at] & 15];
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
    if (kind > 1 || id > 3 || (kind === 0 && values.some((value) => value > 15))) return false;
    tables.add(`${kind === 0 ? "DC" : "AC"} ${id}`);
    at += 17 + symbols;
  }
  return at === segment.length;
}

/** null when no browser could show the frame. */
function readComponents(segment: Uint8Array) {
  const [precision, high, low, wide, narrow, count] = segment;
  if (precision !== 8 || !(high || low) || !(wide || narrow)) return null;
  if (![1, 3, 4].includes(count) || segment.length !== 6 + 3 * count) return null;
  const components = new Map<number, string>();
  let blocks = 0;
  for (let at = 6; at < segment.length; at += 3) {
    const [id, sampling, table] = segment.subarray(at, at + 3);
    const factors = [sampling >> 4, sampling & 15];
    // Browsers cannot scale a component by a fraction, so 3 is of no use.
    if (!factors.every((factor) => [1, 2, 4].includes(factor))) return null;
    blocks += factors[0] * factors[1];
    components.set(id, `quantization ${table}`);
  }
  // The format allows 10 blocks at once when it mixes components.
  return components.size === count && (count === 1 || blocks <= 10) ? components : null;
}

function isScanHeader(segment: Uint8Array, { isProgressive, components }: Frame, tables: Set<string>) {
  const count = segment[0];
  if (!count || segment.length !== 4 + 2 * count) return false;
  const [first, last, approximation] = segment.subarray(-3);
  const [before, now] = [approximation >> 4, approximation & 15];
  // Only progressive images send the pixels in steps: averages first, then details of one component at a time. Browsers
  // ignore these fields in others.
  if (isProgressive) {
    if (first === 0 ? last > 0 : first > last || last > 63 || count > 1) return false;
    if (now > 13 || (before && before !== now + 1)) return false;
  }
  const scanned = new Set<number>();
  for (let at = 1; at <= 2 * count; at += 2) {
    const [id, huffman] = segment.subarray(at, at + 2);
    const quantization = components.get(id);
    if (scanned.has(id) || !quantization || !tables.has(quantization)) return false;
    if (!(isProgressive && first > 0) && !tables.has(`DC ${huffman >> 4}`)) return false;
    if (!(isProgressive && first === 0) && !tables.has(`AC ${huffman & 15}`)) return false;
    scanned.add(id);
  }
  return true;
}

/** Where the next segment starts. Among pixels, FF is followed by 00 or a restart marker. */
function endOfPixels(bytes: Uint8Array, start: number) {
  let at = bytes.indexOf(0xff, start);
  while (at !== -1 && (bytes[at + 1] === 0 || (bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at = bytes.indexOf(0xff, at + 2);
  return at;
}
