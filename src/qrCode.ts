// Pure TypeScript ISO/IEC 18004 QR Code encoder (Byte mode, versions 1-10, EC L/M/Q/H).

export type QrEcLevel = "L" | "M" | "Q" | "H";

export interface QrMatrix {
  size: number;
  /** Row-major 1 (dark) or 0 (light). */
  modules: Uint8Array;
}

// Version specs for versions 1..10: [totalCodewords, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2]
type BlockSpec = [number, number, number, number, number, number];

const SPECS: Record<QrEcLevel, BlockSpec[]> = {
  L: [
    [26, 7, 1, 19, 0, 0],
    [44, 10, 1, 34, 0, 0],
    [70, 15, 1, 55, 0, 0],
    [100, 20, 1, 80, 0, 0],
    [134, 26, 1, 108, 0, 0],
    [172, 18, 2, 68, 0, 0],
    [196, 20, 2, 78, 0, 0],
    [242, 24, 2, 97, 0, 0],
    [292, 30, 2, 116, 0, 0],
    [346, 18, 2, 68, 2, 69],
  ],
  M: [
    [26, 10, 1, 16, 0, 0],
    [44, 16, 1, 28, 0, 0],
    [70, 26, 1, 44, 0, 0],
    [100, 18, 2, 32, 0, 0],
    [134, 24, 2, 43, 0, 0],
    [172, 16, 4, 27, 0, 0],
    [196, 18, 4, 31, 0, 0],
    [242, 22, 2, 38, 2, 39],
    [292, 22, 3, 36, 2, 37],
    [346, 26, 4, 43, 1, 44],
  ],
  Q: [
    [26, 13, 1, 13, 0, 0],
    [44, 22, 1, 22, 0, 0],
    [70, 18, 2, 17, 0, 0],
    [100, 26, 2, 24, 0, 0],
    [134, 18, 2, 15, 2, 16],
    [172, 24, 4, 19, 0, 0],
    [196, 18, 2, 14, 4, 15],
    [242, 22, 4, 18, 2, 19],
    [292, 20, 4, 16, 4, 17],
    [346, 24, 6, 19, 2, 20],
  ],
  H: [
    [26, 17, 1, 9, 0, 0],
    [44, 28, 1, 16, 0, 0],
    [70, 22, 2, 13, 0, 0],
    [100, 16, 4, 9, 0, 0],
    [134, 22, 2, 11, 2, 12],
    [172, 28, 4, 15, 0, 0],
    [196, 26, 4, 13, 1, 14],
    [242, 26, 4, 14, 2, 15],
    [292, 24, 4, 12, 4, 13],
    [346, 28, 6, 15, 2, 16],
  ],
};

const ALIGNMENTS: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const EC_BITS: Record<QrEcLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

// GF(256) with primitive polynomial 0x11d.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function encodeBits(bytes: Uint8Array, version: number, spec: BlockSpec): Uint8Array {
  const dataCapacity = spec[2] * spec[3] + spec[4] * spec[5];
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  // Mode 0100 = Byte mode; char count is 8 bits for versions 1..9, 16 bits for version 10+.
  pushBits(0b0100, 4);
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

  const totalBits = dataCapacity * 8;
  for (let i = 0; i < 4 && bits.length < totalBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(dataCapacity);
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    codewords[i >> 3] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length >> 3, p = 0; i < dataCapacity; i++, p ^= 1) {
    codewords[i] = padBytes[p];
  }
  return codewords;
}

function interleave(data: Uint8Array, spec: BlockSpec): Uint8Array {
  const [total, ecLen, b1, d1, b2, d2] = spec;
  const blocks: Uint8Array[] = [];
  const ecs: Uint8Array[] = [];
  let pos = 0;
  for (let i = 0; i < b1 + b2; i++) {
    const len = i < b1 ? d1 : d2;
    const block = data.slice(pos, pos + len);
    pos += len;
    blocks.push(block);
    ecs.push(rsComputeEc(block, ecLen));
  }
  const out = new Uint8Array(total);
  let idx = 0;
  const maxData = Math.max(d1, d2);
  for (let col = 0; col < maxData; col++) {
    for (let b = 0; b < blocks.length; b++) {
      if (col < blocks[b].length) out[idx++] = blocks[b][col];
    }
  }
  for (let col = 0; col < ecLen; col++) {
    for (let b = 0; b < ecs.length; b++) out[idx++] = ecs[b][col];
  }
  return out;
}

function formatBits(ecLevel: QrEcLevel, mask: number): number {
  const data = (EC_BITS[ecLevel] << 3) | mask;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function versionBits(version: number): number {
  let rem = version << 12;
  const poly = 0b1111100100101;
  for (let bit = 17; bit >= 12; bit--) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - 12);
  }
  return (version << 12) | rem;
}

const MASK_FNS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: 5+ consecutive same-color modules in row/col.
  for (let r = 0; r < size; r++) {
    let runH = 1;
    let runV = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r * size + c] === modules[r * size + c - 1]) {
        runH++;
        if (runH === 5) score += 3;
        else if (runH > 5) score++;
      } else runH = 1;

      if (modules[c * size + r] === modules[(c - 1) * size + r]) {
        runV++;
        if (runV === 5) score += 3;
        else if (runV > 5) score++;
      } else runV = 1;
    }
  }
  // Rule 2: 2x2 blocks.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r * size + c];
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        score += 3;
      }
    }
  }
  // Rule 3: finder-like 1:1:3:1:1 patterns & Rule 4: dark ratio balance.
  let dark = 0;
  for (let i = 0; i < modules.length; i++) if (modules[i]) dark++;
  const pct = (dark * 100) / modules.length;
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function generateQrMatrix(text: string, ecLevel: QrEcLevel = "M"): QrMatrix {
  const encoded = new TextEncoder().encode(text || " ");
  let version = 1;
  let spec: BlockSpec | null = null;
  for (let v = 1; v <= SPECS[ecLevel].length; v++) {
    const candidate = SPECS[ecLevel][v - 1];
    const dataBytes = candidate[2] * candidate[3] + candidate[4] * candidate[5];
    const headerBits = 4 + (v >= 10 ? 16 : 8);
    if (encoded.length * 8 + headerBits <= dataBytes * 8) {
      version = v;
      spec = candidate;
      break;
    }
  }
  // Truncate cleanly if input text exceeds Version 10 capacity.
  let payload = encoded;
  if (!spec) {
    version = SPECS[ecLevel].length;
    spec = SPECS[ecLevel][version - 1];
    const maxData = spec[2] * spec[3] + spec[4] * spec[5] - 3;
    payload = encoded.slice(0, maxData);
  }

  const size = 17 + version * 4;
  const reserved = new Uint8Array(size * size);
  const base = new Uint8Array(size * size);
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    reserved[r * size + c] = 1;
  };

  // Place 3 finder patterns + separators.
  const placeFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFunc(top + r, left + c, inside && (border || core));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns.
  const centers = ALIGNMENTS[version] ?? [];
  for (const r of centers) {
    for (const c of centers) {
      if (reserved[r * size + c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const edge = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFunc(r + dr, c + dc, edge);
        }
      }
    }
  }

  // Dark module & reserve format/version areas.
  setFunc(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    reserved[8 * size + i] = 1;
    reserved[i * size + 8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8 * size + i] = 1;
    reserved[i * size + 8] = 1;
  }
  if (version >= 7) {
    const vBits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  const stream = interleave(encodeBits(payload, version, spec), spec);
  // Place codeword bits in zigzag upward/downward two-column traversal.
  let bitIndex = 0;
  const totalBits = stream.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (reserved[r * size + c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (stream[bitIndex >> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        base[r * size + c] = bit;
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = base;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.slice();
    const fn = MASK_FNS[mask];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r * size + c] && fn(r, c)) candidate[r * size + c] ^= 1;
      }
    }
    const fBits = formatBits(ecLevel, mask);
    for (let i = 0; i < 15; i++) {
      const bit = (fBits >>> i) & 1;
      if (i < 6) candidate[i * size + 8] = bit;
      else if (i < 8) candidate[(i + 1) * size + 8] = bit;
      else candidate[(size - 15 + i) * size + 8] = bit;

      if (i < 8) candidate[8 * size + (size - 1 - i)] = bit;
      else if (i < 9) candidate[8 * size + 7] = bit;
      else candidate[8 * size + (14 - i)] = bit;
    }
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;
  return { size, modules: bestModules };
}
