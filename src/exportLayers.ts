// Multi-layer and archive exporters: PSD (Photoshop / Krita / ibis Paint) and ZIP.
import { crc32 } from "./exportImage";
import { psdBlendKey, type BlendMode } from "./layerBlend";

export interface ExportLayer {
  name: string;
  visible: boolean;
  opacity: number;
  blend?: BlendMode;
  clipped?: boolean;
  canvas: HTMLCanvasElement;
}

/** Ensures safe unique filenames inside a ZIP archive. */
export function safeArchiveName(name: string, fallback: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  return cleaned || fallback;
}

async function deflateRaw(data: Uint8Array): Promise<{ compressed: Uint8Array; method: number }> {
  if (typeof CompressionStream !== "undefined") {
    try {
      const stream = new Blob([data as Uint8Array<ArrayBuffer>])
        .stream()
        .pipeThrough(new CompressionStream("deflate-raw"));
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
      if (compressed.length < data.length) return { compressed, method: 8 };
    } catch {
      // Fall back to Store (uncompressed) if deflate-raw is unavailable.
    }
  }
  return { compressed: data, method: 0 };
}

/** Bundles named byte arrays into a standard UTF-8 ZIP archive. */
export async function exportZip(entries: { name: string; data: Uint8Array }[]): Promise<Blob> {
  const utf8 = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8.encode(entry.name);
    const crc = crc32(entry.data);
    const { compressed, method } = await deflateRaw(entry.data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    parts.push(local, compressed as Uint8Array<ArrayBuffer>);
    central.push(cd);
    offset += local.length + compressed.length;
  }

  let cdSize = 0;
  for (const item of central) cdSize += item.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...parts, ...central, eocd], { type: "application/zip" });
}

// ---- PSD Writer (RGBA 8-bit, PackBits RLE) ----

function packBitsRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < row.length) {
    let run = 1;
    while (i + run < row.length && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 3) {
      out.push(257 - run, row[i]);
      i += run;
      continue;
    }
    const start = i;
    let lit = 0;
    while (i < row.length && lit < 128) {
      if (i + 2 < row.length && row[i] === row[i + 1] && row[i] === row[i + 2]) break;
      i++;
      lit++;
    }
    out.push(lit - 1);
    for (let k = 0; k < lit; k++) out.push(row[start + k]);
  }
  return new Uint8Array(out);
}

/** RLE-compresses one planar channel (or all 4 merged channels) into PSD row-length + data form. */
function encodePlanarRle(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  channels: number[],
): { lengths: Uint16Array; data: Uint8Array } {
  const lengths = new Uint16Array(height * channels.length);
  const rows: Uint8Array[] = [];
  const line = new Uint8Array(width);
  let total = 0;
  let rowIndex = 0;

  for (const channel of channels) {
    for (let y = 0; y < height; y++) {
      let p = y * width * 4 + channel;
      for (let x = 0; x < width; x++, p += 4) line[x] = rgba[p];
      const packed = packBitsRow(line);
      lengths[rowIndex++] = packed.length;
      total += packed.length;
      rows.push(packed);
    }
  }

  const data = new Uint8Array(total);
  let offset = 0;
  for (const packed of rows) {
    data.set(packed, offset);
    offset += packed.length;
  }
  return { lengths, data };
}

class Writer {
  private chunks: Uint8Array<ArrayBuffer>[] = [];
  private size = 0;

  writeBytes(bytes: Uint8Array): void {
    this.chunks.push(bytes as Uint8Array<ArrayBuffer>);
    this.size += bytes.length;
  }
  writeAscii(text: string): void {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0x7f;
    this.writeBytes(out);
  }
  writeU8(v: number): void {
    this.writeBytes(new Uint8Array([v & 0xff]));
  }
  writeU16(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v);
    this.writeBytes(b);
  }
  writeI16(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, v);
    this.writeBytes(b);
  }
  writeU32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0);
    this.writeBytes(b);
  }
  writeI32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0);
    this.writeBytes(b);
  }
  writeZeros(count: number): void {
    if (count > 0) this.writeBytes(new Uint8Array(count));
  }
  length(): number {
    return this.size;
  }
  toUint8Array(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.size);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

function buildLayerExtra(name: string): Uint8Array<ArrayBuffer> {
  const extra = new Writer();
  extra.writeU32(0); // Layer mask data
  extra.writeU32(0); // Layer blending ranges

  // Pascal string padded to a multiple of 4 bytes (ASCII fallback).
  const ascii = Array.from(name, (ch) => (ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 95)).slice(
    0,
    255,
  );
  extra.writeU8(ascii.length);
  extra.writeBytes(new Uint8Array(ascii));
  const pascalTotal = 1 + ascii.length;
  extra.writeZeros((4 - (pascalTotal % 4)) % 4);

  // Unicode layer name ("luni") so non-ASCII characters survive intact.
  const luniBodyLen = 4 + name.length * 2 + (name.length % 2 === 1 ? 2 : 0);
  extra.writeAscii("8BIMluni");
  extra.writeU32(luniBodyLen);
  extra.writeU32(name.length);
  for (let i = 0; i < name.length; i++) extra.writeU16(name.charCodeAt(i));
  if (name.length % 2 === 1) extra.writeU16(0);

  return extra.toUint8Array();
}

/** Encodes a layered artwork (with names, opacity, and visibility) as an 8-bit RGBA .psd file. */
export function exportPsd(
  width: number,
  height: number,
  composite: HTMLCanvasElement,
  layers: ExportLayer[],
  background?: string,
): Blob {
  const allLayers: ExportLayer[] = [];
  if (background) {
    const bgCanvas = document.createElement("canvas");
    bgCanvas.width = width;
    bgCanvas.height = height;
    const ctx = bgCanvas.getContext("2d")!;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    allLayers.push({ name: "Background", visible: true, opacity: 100, canvas: bgCanvas });
  }
  allLayers.push(...layers);

  // PSD channel order in Layer Records: -1 (A), 0 (R), 1 (G), 2 (B)
  const PSD_CHANNELS: [number, number][] = [
    [-1, 3],
    [0, 0],
    [1, 1],
    [2, 2],
  ];

  const encodedLayers = allLayers.map((layer) => {
    const rgba = layer.canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
    const channels = PSD_CHANNELS.map(([psdId, rgbaOffset]) => ({
      psdId,
      ...encodePlanarRle(rgba, width, height, [rgbaOffset]),
    }));
    return {
      layer,
      extra: buildLayerExtra(layer.name),
      channels,
    };
  });

  const layerInfo = new Writer();
  layerInfo.writeI16(encodedLayers.length);
  for (const { layer, extra, channels } of encodedLayers) {
    layerInfo.writeI32(0); // top
    layerInfo.writeI32(0); // left
    layerInfo.writeI32(height); // bottom
    layerInfo.writeI32(width); // right
    layerInfo.writeU16(channels.length);
    for (const ch of channels) {
      layerInfo.writeI16(ch.psdId);
      layerInfo.writeU32(2 + ch.lengths.length * 2 + ch.data.length);
    }
    layerInfo.writeAscii(`8BIM${psdBlendKey(layer.blend)}`);
    layerInfo.writeU8(Math.min(255, Math.max(0, Math.round((layer.opacity / 100) * 255))));
    layerInfo.writeU8(layer.clipped ? 1 : 0); // 1 = non-base (clipped to layer below)
    layerInfo.writeU8(layer.visible ? 0 : 2); // bit 1 = invisible
    layerInfo.writeU8(0); // filler
    layerInfo.writeU32(extra.length);
    layerInfo.writeBytes(extra);
  }
  for (const { channels } of encodedLayers) {
    for (const ch of channels) {
      layerInfo.writeU16(1); // RLE
      for (let i = 0; i < ch.lengths.length; i++) layerInfo.writeU16(ch.lengths[i]);
      layerInfo.writeBytes(ch.data);
    }
  }
  if (layerInfo.length() % 2 === 1) layerInfo.writeU8(0);
  const layerInfoBytes = layerInfo.toUint8Array();

  // Merged composite image (R, G, B, A).
  const mergedRgba = composite
    .getContext("2d", { willReadFrequently: true })!
    .getImageData(0, 0, width, height).data;
  const merged = encodePlanarRle(mergedRgba, width, height, [0, 1, 2, 3]);

  const doc = new Writer();
  doc.writeAscii("8BPS");
  doc.writeU16(1); // version
  doc.writeZeros(6); // reserved
  doc.writeU16(4); // channels: RGBA
  doc.writeU32(height);
  doc.writeU32(width);
  doc.writeU16(8); // depth
  doc.writeU16(3); // RGB color mode
  doc.writeU32(0); // Color Mode Data
  doc.writeU32(0); // Image Resources
  doc.writeU32(4 + layerInfoBytes.length + 4); // Layer and Mask Info length
  doc.writeU32(layerInfoBytes.length);
  doc.writeBytes(layerInfoBytes);
  doc.writeU32(0); // Global layer mask info
  doc.writeU16(1); // Merged image RLE
  for (let i = 0; i < merged.lengths.length; i++) doc.writeU16(merged.lengths[i]);
  doc.writeBytes(merged.data);

  return new Blob([doc.toUint8Array()], { type: "image/vnd.adobe.photoshop" });
}
