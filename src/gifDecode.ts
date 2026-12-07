// Pure-TypeScript GIF87a/89a decoder so animated GIF imports work on iOS Safari without ImageDecoder.

export interface DecodedGif {
  width: number;
  height: number;
  duration: number;
  fps: number;
  frameAt: (seconds: number) => HTMLCanvasElement;
  close: () => void;
}

/** Decodes an animated or still GIF into composited RGBA frames. */
export function decodeGif(bytes: Uint8Array): DecodedGif {
  if (bytes.length < 14) throw new Error("There is no picture in that file");
  const sig = String.fromCharCode(...bytes.subarray(0, 6));
  if (sig !== "GIF87a" && sig !== "GIF89a") throw new Error("That doesn't look like a GIF file");

  let pos = 6;
  const u16 = () => {
    const val = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;
    return val;
  };

  const width = u16();
  const height = u16();
  const packed = bytes[pos++];
  pos += 2; // bgIndex, pixelAspect
  if (!width || !height) throw new Error("There is no picture in that file");

  const readTable = (sizePow: number) => {
    const entries = 1 << (sizePow + 1);
    const table = bytes.subarray(pos, pos + entries * 3);
    pos += entries * 3;
    return table;
  };
  const gct = packed & 0x80 ? readTable(packed & 7) : null;

  const readSubBlocks = (): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      const chunk = bytes.subarray(pos, Math.min(bytes.length, pos + len));
      chunks.push(chunk);
      total += chunk.length;
      pos += len;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  };

  const lzwDecode = (minCodeSize: number, data: Uint8Array, expected: number): Uint8Array => {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    const prefix = new Int32Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4096);
    const out = new Uint8Array(expected);

    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    let bitPos = 0;
    let prev = -1;
    let firstChar = 0;
    let written = 0;

    const reset = () => {
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      prev = -1;
    };

    const next = () => {
      let val = 0;
      for (let i = 0; i < codeSize; i++) {
        const idx = bitPos >> 3;
        if (idx >= data.length) return eoiCode;
        if (data[idx] & (1 << (bitPos & 7))) val |= 1 << i;
        bitPos++;
      }
      return val;
    };

    while (written < expected) {
      const code = next();
      if (code === eoiCode) break;
      if (code === clearCode) {
        reset();
        continue;
      }
      let cur = code;
      let sp = 0;
      if (cur >= nextCode) {
        if (prev < 0) break;
        stack[sp++] = firstChar;
        cur = prev;
      }
      while (cur >= clearCode && sp < 4095) {
        stack[sp++] = suffix[cur];
        cur = prefix[cur];
      }
      firstChar = cur;
      stack[sp++] = firstChar;
      for (let i = sp - 1; i >= 0 && written < expected; i--) out[written++] = stack[i];

      if (prev >= 0 && nextCode < 4096) {
        prefix[nextCode] = prev;
        suffix[nextCode] = firstChar;
        nextCode++;
        if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
      }
      prev = code;
    }
    return out;
  };

  const master = new Uint8ClampedArray(width * height * 4);
  const starts: number[] = [];
  const frames: Uint8ClampedArray[] = [];
  let duration = 0;
  let disposal = 0;
  let hasTrans = false;
  let transIndex = 0;
  let delaySec = 0.1;

  while (pos < bytes.length) {
    const block = bytes[pos++];
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[pos++];
      const ext = readSubBlocks();
      if (label === 0xf9 && ext.length >= 4) {
        disposal = (ext[0] >> 2) & 7;
        hasTrans = (ext[0] & 1) !== 0;
        const cs = ext[1] | (ext[2] << 8);
        delaySec = (cs > 0 ? cs : 10) / 100;
        transIndex = ext[3];
      }
      continue;
    }
    if (block !== 0x2c) break;

    const ix = u16();
    const iy = u16();
    const iw = u16();
    const ih = u16();
    const ipacked = bytes[pos++];
    const table = ipacked & 0x80 ? readTable(ipacked & 7) : gct;
    if (!table) throw new Error("This GIF is missing its palette");
    const minCode = bytes[pos++];
    const compressed = readSubBlocks();
    const indices = lzwDecode(minCode, compressed, iw * ih);

    const backup = disposal === 3 ? master.slice() : null;
    const interlace = (ipacked & 0x40) !== 0;
    const startsY = [0, 4, 2, 1];
    const stepsY = [8, 8, 4, 2];

    let src = 0;
    const paintRow = (row: number) => {
      const dy = iy + row;
      if (dy < 0 || dy >= height) {
        src += iw;
        return;
      }
      for (let x = 0; x < iw; x++) {
        const idx = indices[src++];
        if (hasTrans && idx === transIndex) continue;
        const dx = ix + x;
        if (dx < 0 || dx >= width) continue;
        const p = (dy * width + dx) * 4;
        const t = idx * 3;
        master[p] = table[t];
        master[p + 1] = table[t + 1];
        master[p + 2] = table[t + 2];
        master[p + 3] = 255;
      }
    };

    if (interlace) {
      for (let pass = 0; pass < 4; pass++) {
        for (let row = startsY[pass]; row < ih; row += stepsY[pass]) paintRow(row);
      }
    } else {
      for (let row = 0; row < ih; row++) paintRow(row);
    }

    starts.push(duration);
    duration += delaySec;
    frames.push(master.slice());

    if (disposal === 2) {
      for (let y = 0; y < ih; y++) {
        const dy = iy + y;
        if (dy < 0 || dy >= height) continue;
        for (let x = 0; x < iw; x++) {
          const dx = ix + x;
          if (dx < 0 || dx >= width) continue;
          const p = (dy * width + dx) * 4;
          master[p] = master[p + 1] = master[p + 2] = master[p + 3] = 0;
        }
      }
    } else if (disposal === 3 && backup) {
      master.set(backup);
    }
    disposal = 0;
    hasTrans = false;
    delaySec = 0.1;
  }

  if (!frames.length) throw new Error("There is no picture in that file");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  let shown = -1;

  return {
    width,
    height,
    duration: Math.max(0.05, duration),
    fps: Math.min(60, Math.max(1, Math.round(frames.length / Math.max(0.05, duration)))),
    frameAt: (seconds: number) => {
      let index = 0;
      while (index + 1 < frames.length && starts[index + 1] <= seconds + 1e-4) index++;
      if (shown !== index) {
        context.putImageData(new ImageData(new Uint8ClampedArray(frames[index]), width, height), 0, 0);
        shown = index;
      }
      return canvas;
    },
    close: () => {
      frames.length = 0;
    },
  };
}
