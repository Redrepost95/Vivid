// Animated GIF89a encoder with per-frame local 256-color palettes and transparency.

export interface GifFrame {
  canvas: HTMLCanvasElement;
  /** Duration in 1/100th of a second. */
  delayCs: number;
}

const TRANSPARENT_INDEX = 255;

/** Median-cut quantizer returning up to `limit` RGB colors. */
function buildPalette(pixels: Uint8ClampedArray, limit: number): { palette: Uint8Array; count: number } {
  // Deduplicate into 5-5-5 buckets first so quantization stays fast on large frames.
  const counts = new Uint32Array(32768);
  const rSum = new Uint32Array(32768);
  const gSum = new Uint32Array(32768);
  const bSum = new Uint32Array(32768);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    counts[key]++;
    rSum[key] += r;
    gSum[key] += g;
    bSum[key] += b;
  }

  type Color = { r: number; g: number; b: number; weight: number };
  const initial: Color[] = [];
  for (let key = 0; key < 32768; key++) {
    const w = counts[key];
    if (!w) continue;
    initial.push({
      r: Math.round(rSum[key] / w),
      g: Math.round(gSum[key] / w),
      b: Math.round(bSum[key] / w),
      weight: w,
    });
  }

  const palette = new Uint8Array(256 * 3);
  if (!initial.length) return { palette, count: 1 };

  const buckets: Color[][] = [initial];
  while (buckets.length < limit) {
    let bestIndex = -1;
    let bestRange = 0;
    let bestChannel: "r" | "g" | "b" = "r";
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      if (bucket.length < 2) continue;
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
      for (const c of bucket) {
        if (c.r < minR) minR = c.r;
        if (c.r > maxR) maxR = c.r;
        if (c.g < minG) minG = c.g;
        if (c.g > maxG) maxG = c.g;
        if (c.b < minB) minB = c.b;
        if (c.b > maxB) maxB = c.b;
      }
      const rr = maxR - minR;
      const rg = maxG - minG;
      const rb = maxB - minB;
      const range = Math.max(rr, rg, rb);
      if (range > bestRange) {
        bestRange = range;
        bestIndex = b;
        bestChannel = rr >= rg && rr >= rb ? "r" : rg >= rb ? "g" : "b";
      }
    }
    if (bestIndex < 0) break;
    const split = buckets[bestIndex].sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = split.length >> 1;
    buckets.splice(bestIndex, 1, split.slice(0, mid), split.slice(mid));
  }

  buckets.forEach((bucket, i) => {
    let tr = 0, tg = 0, tb = 0, tw = 0;
    for (const c of bucket) {
      tr += c.r * c.weight;
      tg += c.g * c.weight;
      tb += c.b * c.weight;
      tw += c.weight;
    }
    palette[i * 3] = Math.round(tr / tw);
    palette[i * 3 + 1] = Math.round(tg / tw);
    palette[i * 3 + 2] = Math.round(tb / tw);
  });
  return { palette, count: buckets.length };
}

function indexPixels(
  pixels: Uint8ClampedArray,
  palette: Uint8Array,
  paletteCount: number,
  transparent: boolean,
): Uint8Array {
  const count = pixels.length >> 2;
  const out = new Uint8Array(count);
  const cache = new Int16Array(32768).fill(-1);

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (transparent && pixels[p + 3] < 128) {
      out[i] = TRANSPARENT_INDEX;
      continue;
    }
    const r = pixels[p];
    const g = pixels[p + 1];
    const b = pixels[p + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = cache[key];
    if (idx < 0) {
      let bestDist = Infinity;
      idx = 0;
      for (let c = 0; c < paletteCount; c++) {
        const dr = r - palette[c * 3];
        const dg = g - palette[c * 3 + 1];
        const db = b - palette[c * 3 + 2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          idx = c;
        }
      }
      cache[key] = idx;
    }
    out[i] = idx;
  }
  return out;
}

/** Variable-code GIF LZW compressor (minCodeSize = 8). */
function lzwEncode(indices: Uint8Array): Uint8Array[] {
  const CLEAR = 256;
  const EOI = 257;
  const subBlocks: Uint8Array[] = [];
  let block = new Uint8Array(256);
  let blockLen = 0;

  let bitBuf = 0;
  let bitCount = 0;
  let codeSize = 9;
  let nextCode = 258;
  // Flat hash-free dictionary using Map keyed by `(prefix << 8) | suffix`.
  let table = new Map<number, number>();

  const flushBlock = () => {
    if (!blockLen) return;
    const copy = new Uint8Array(1 + blockLen);
    copy[0] = blockLen;
    copy.set(block.subarray(0, blockLen), 1);
    subBlocks.push(copy);
    blockLen = 0;
  };
  const writeBits = (code: number) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      block[blockLen++] = bitBuf & 0xff;
      if (blockLen === 255) flushBlock();
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };
  const reset = () => {
    table = new Map();
    codeSize = 9;
    nextCode = 258;
  };

  writeBits(CLEAR);
  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const hit = table.get(key);
      if (hit !== undefined) {
        prefix = hit;
      } else {
        writeBits(prefix);
        if (nextCode < 4096) {
          table.set(key, nextCode++);
          if (nextCode > 1 << codeSize && codeSize < 12) codeSize++;
        } else {
          writeBits(CLEAR);
          reset();
        }
        prefix = k;
      }
    }
    writeBits(prefix);
  }
  writeBits(EOI);
  if (bitCount > 0) {
    block[blockLen++] = bitBuf & 0xff;
    if (blockLen === 255) flushBlock();
  }
  flushBlock();
  return subBlocks;
}

export function exportAnimatedGif(
  width: number,
  height: number,
  transparent: boolean,
  frames: GifFrame[],
): Blob {
  const parts: BlobPart[] = [];
  const header = new Uint8Array(13);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a
  const hv = new DataView(header.buffer);
  hv.setUint16(6, width, true);
  hv.setUint16(8, height, true);
  header[10] = 0x70; // no GCT, 8-bit color resolution
  header[11] = 0;
  header[12] = 0;
  parts.push(header);

  // Netscape 2.0 loop forever extension.
  parts.push(
    new Uint8Array([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]),
  );

  const paletteLimit = transparent ? 255 : 256;

  for (const { canvas, delayCs } of frames) {
    const rgba = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
    const { palette, count } = buildPalette(rgba, paletteLimit);
    const indices = indexPixels(rgba, palette, count, transparent);

    const gce = new Uint8Array(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = transparent ? 0x09 : 0x04; // disposal 2 if transparent, 1 if opaque
    new DataView(gce.buffer).setUint16(4, Math.max(2, Math.round(delayCs)), true);
    gce[6] = transparent ? TRANSPARENT_INDEX : 0;
    gce[7] = 0x00;

    const desc = new Uint8Array(10);
    desc[0] = 0x2c;
    const dv = new DataView(desc.buffer);
    dv.setUint16(5, width, true);
    dv.setUint16(7, height, true);
    desc[9] = 0x87; // Local Color Table, size = 2^(7+1) = 256

    parts.push(gce, desc, palette as Uint8Array<ArrayBuffer>);
    parts.push(new Uint8Array([8])); // LZW min code size
    for (const sub of lzwEncode(indices)) parts.push(sub as Uint8Array<ArrayBuffer>);
    parts.push(new Uint8Array([0])); // block terminator
  }

  parts.push(new Uint8Array([0x3b])); // trailer
  return new Blob(parts, { type: "image/gif" });
}
