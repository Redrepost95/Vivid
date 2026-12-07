// Shared pixel DSP utilities: premultiplied alpha, fast Gaussian blur, Chamfer distance
// transforms, color space conversions, seeded randomness, gradient/curve LUTs, and masks.

export type FxBlendMode = "replace" | "normal" | "multiply" | "screen" | "overlay" | "add";

export interface FxContext {
  width: number;
  height: number;
  /** Scale factor vs full canvas (`1` when applying final, `< 1` in preview) so pixel radii match. */
  pixelScale: number;
}

export const clampByte = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export function scaledPx(value: number, pixelScale: number, min = 0): number {
  return Math.max(min, value * pixelScale);
}

export function parseHexColor(hex: string): [number, number, number] {
  const clean = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim())?.[1];
  if (!clean) return [0, 0, 0];
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

export function hexFromRgb(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((n) => clampByte(n).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const hn = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2 = (t: number) => {
    const u = ((t % 1) + 1) % 1;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [clampByte(hue2(hn + 1 / 3) * 255), clampByte(hue2(hn) * 255), clampByte(hue2(hn - 1 / 3) * 255)];
}

/** Deterministic PRNG (Mulberry32). */
export function seededRng(seed: number): () => number {
  let state = (Math.floor(seed) | 0) ^ 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D value noise in `[0, 1]`. */
export function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed | 0, 2147483647);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2D(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq, seed + i * 131) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Converts straight RGBA bytes into premultiplied float RGBA. */
export function toPremultiplied(data: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    out[i] = data[i] * a;
    out[i + 1] = data[i + 1] * a;
    out[i + 2] = data[i + 2] * a;
    out[i + 3] = data[i + 3];
  }
  return out;
}

export function fromPremultiplied(pre: Float32Array, out: Uint8ClampedArray): void {
  for (let i = 0; i < pre.length; i += 4) {
    const a = clamp(pre[i + 3], 0, 255);
    if (a <= 0.001) {
      out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
    } else {
      const inv = 255 / a;
      out[i] = clampByte(pre[i] * inv);
      out[i + 1] = clampByte(pre[i + 1] * inv);
      out[i + 2] = clampByte(pre[i + 2] * inv);
      out[i + 3] = clampByte(a);
    }
  }
}

/** Bilinear sample in premultiplied `[pr, pg, pb, a]` space, or transparent outside if `!clampEdge`. */
export function samplePremul(
  pre: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  clampEdge = false,
): [number, number, number, number] {
  if (!clampEdge && (x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5)) return [0, 0, 0, 0];
  const sx = clamp(x, 0, w - 1);
  const sy = clamp(y, 0, h - 1);
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  return [
    pre[i00] * w00 + pre[i10] * w10 + pre[i01] * w01 + pre[i11] * w11,
    pre[i00 + 1] * w00 + pre[i10 + 1] * w10 + pre[i01 + 1] * w01 + pre[i11 + 1] * w11,
    pre[i00 + 2] * w00 + pre[i10 + 2] * w10 + pre[i01 + 2] * w01 + pre[i11 + 2] * w11,
    pre[i00 + 3] * w00 + pre[i10 + 3] * w10 + pre[i01 + 3] * w01 + pre[i11 + 3] * w11,
  ];
}

function boxPassH(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
  clampEdge: boolean,
): void {
  const denom = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    for (let k = -r; k <= r; k++) {
      const kx = clampEdge ? clamp(k, 0, w - 1) : k;
      if (kx >= 0 && kx < w) {
        const idx = row + kx * 4;
        s0 += src[idx];
        s1 += src[idx + 1];
        s2 += src[idx + 2];
        s3 += src[idx + 3];
      }
    }
    for (let x = 0; x < w; x++) {
      const o = row + x * 4;
      dst[o] = s0 / denom;
      dst[o + 1] = s1 / denom;
      dst[o + 2] = s2 / denom;
      dst[o + 3] = s3 / denom;
      const addX = clampEdge ? clamp(x + r + 1, 0, w - 1) : x + r + 1;
      const remX = clampEdge ? clamp(x - r, 0, w - 1) : x - r;
      if (addX >= 0 && addX < w) {
        const idx = row + addX * 4;
        s0 += src[idx];
        s1 += src[idx + 1];
        s2 += src[idx + 2];
        s3 += src[idx + 3];
      }
      if (remX >= 0 && remX < w) {
        const idx = row + remX * 4;
        s0 -= src[idx];
        s1 -= src[idx + 1];
        s2 -= src[idx + 2];
        s3 -= src[idx + 3];
      }
    }
  }
}

function boxPassV(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
  clampEdge: boolean,
): void {
  const denom = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    for (let k = -r; k <= r; k++) {
      const ky = clampEdge ? clamp(k, 0, h - 1) : k;
      if (ky >= 0 && ky < h) {
        const idx = (ky * w + x) * 4;
        s0 += src[idx];
        s1 += src[idx + 1];
        s2 += src[idx + 2];
        s3 += src[idx + 3];
      }
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + x) * 4;
      dst[o] = s0 / denom;
      dst[o + 1] = s1 / denom;
      dst[o + 2] = s2 / denom;
      dst[o + 3] = s3 / denom;
      const addY = clampEdge ? clamp(y + r + 1, 0, h - 1) : y + r + 1;
      const remY = clampEdge ? clamp(y - r, 0, h - 1) : y - r;
      if (addY >= 0 && addY < h) {
        const idx = (addY * w + x) * 4;
        s0 += src[idx];
        s1 += src[idx + 1];
        s2 += src[idx + 2];
        s3 += src[idx + 3];
      }
      if (remY >= 0 && remY < h) {
        const idx = (remY * w + x) * 4;
        s0 -= src[idx];
        s1 -= src[idx + 1];
        s2 -= src[idx + 2];
        s3 -= src[idx + 3];
      }
    }
  }
}

/** 3-pass separable box blur approximation to Gaussian blur in O(W*H) premultiplied floats. */
export function blurPremultiplied(
  pre: Float32Array,
  w: number,
  h: number,
  sigma: number,
  clampEdge = false,
): Float32Array {
  if (sigma <= 0.4) return pre.slice();
  // Exact box radii matching Gaussian variance `sigma^2` over 3 passes.
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const cur = pre.slice();
  const tmp = new Float32Array(pre.length);
  for (let i = 0; i < n; i++) {
    const r = Math.max(0, ((i < m ? wl : wu) - 1) >> 1);
    if (r === 0) continue;
    boxPassH(cur, tmp, w, h, r, clampEdge);
    boxPassV(tmp, cur, w, h, r, clampEdge);
  }
  return cur;
}

/** Single-channel scalar 3-pass Gaussian blur. */
export function blurScalar(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0.4) return src.slice();
  const r = Math.max(1, Math.round(sigma * 0.72));
  const cur = src.slice();
  const tmp = new Float32Array(src.length);
  const denom = r * 2 + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      const row = y * w;
      for (let k = -r; k <= r; k++) s += cur[row + clamp(k, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = s / denom;
        s += cur[row + clamp(x + r + 1, 0, w - 1)] - cur[row + clamp(x - r, 0, w - 1)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[clamp(k, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        cur[y * w + x] = s / denom;
        s += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
      }
    }
  }
  return cur;
}

/**
 * Exact 2D Euclidean distance transform (`sqrt` distances in pixels) to nearest seed pixel (`mask[i] > 0`).
 * Uses Felzenszwalb-Huttenlocher O(W*H) squared distance transform so radial borders are crisp circles.
 */
export function distanceTransform(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e12;
  const f = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) f[i] = mask[i] ? 0 : INF;

  const dt1d = (src: Float32Array, offset: number, stride: number, len: number, dst: Float32Array) => {
    const v = new Int32Array(len);
    const z = new Float32Array(len + 1);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      const fq = src[offset + q * stride];
      let s = 0;
      while (true) {
        const vk = v[k];
        const fvk = src[offset + vk * stride];
        s = ((fq + q * q) - (fvk + vk * vk)) / (2 * q - 2 * vk);
        if (s > z[k]) break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      const d = q - v[k];
      dst[offset + q * stride] = d * d + src[offset + v[k] * stride];
    }
  };

  const temp = new Float32Array(w * h);
  for (let x = 0; x < w; x++) dt1d(f, x, w, h, temp);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) dt1d(temp, y * w, 1, w, out);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(out[i]);
  return out;
}

/** Monotonic piecewise curve lookup table (`256` entries) from sorted control knots `[0..1, 0..1]`. */
export function buildCurveLut(points: [number, number][]): Uint8Array {
  const sorted = [...points]
    .map(([x, y]): [number, number] => [clamp(x, 0, 1), clamp(y, 0, 1)])
    .sort((a, b) => a[0] - b[0]);
  if (sorted.length < 2) {
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }
  const n = sorted.length;
  const xs = sorted.map((p) => p[0]);
  const ys = sorted.map((p) => p[1]);
  const m = new Float64Array(n);
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = Math.max(1e-5, xs[i + 1] - xs[i]);
    slopes.push((ys[i + 1] - ys[i]) / dx);
  }
  m[0] = slopes[0];
  m[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) * 0.5;
  }
  const lut = new Uint8Array(256);
  let seg = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    if (x <= xs[0]) {
      lut[i] = clampByte(ys[0] * 255);
      continue;
    }
    if (x >= xs[n - 1]) {
      lut[i] = clampByte(ys[n - 1] * 255);
      continue;
    }
    while (seg < n - 2 && x > xs[seg + 1]) seg++;
    const h = Math.max(1e-5, xs[seg + 1] - xs[seg]);
    const t = (x - xs[seg]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const y =
      (2 * t3 - 3 * t2 + 1) * ys[seg] +
      (t3 - 2 * t2 + t) * h * m[seg] +
      (-2 * t3 + 3 * t2) * ys[seg + 1] +
      (t3 - t2) * h * m[seg + 1];
    lut[i] = clampByte(y * 255);
  }
  return lut;
}

/** 256-bin luminance histogram (`maxNormalized` 0..1) for Levels Adjustment UI. */
export function computeHistogram(data: Uint8ClampedArray): {
  rgb: Float32Array;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
} {
  const rgb = new Float32Array(256);
  const r = new Float32Array(256);
  const g = new Float32Array(256);
  const b = new Float32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const rv = data[i];
    const gv = data[i + 1];
    const bv = data[i + 2];
    const lum = Math.min(255, Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv));
    rgb[lum]++;
    r[rv]++;
    g[gv]++;
    b[bv]++;
  }
  for (const arr of [rgb, r, g, b]) {
    let peak = 1;
    for (let i = 1; i < 255; i++) if (arr[i] > peak) peak = arr[i];
    const peakAll = Math.max(peak, arr[0] * 0.4, arr[255] * 0.4, 1);
    for (let i = 0; i < 256; i++) arr[i] = Math.min(1, arr[i] / peakAll);
  }
  return { rgb, r, g, b };
}

/** Blends two straight-RGB colors under a blend mode and mixes with underlying pixel via `opacity` (0..1). */
export function blendChannel(base: number, top: number, mode: FxBlendMode): number {
  const a = base / 255;
  const b = top / 255;
  if (mode === "multiply") return clampByte(a * b * 255);
  if (mode === "screen") return clampByte((1 - (1 - a) * (1 - b)) * 255);
  if (mode === "add") return clampByte((a + b) * 255);
  if (mode === "overlay") return clampByte((a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b)) * 255);
  return top;
}

/** Composites an effect pixel `[tr, tg, tb, ta]` over original `[sr, sg, sb, sa]` with blend mode. */
export function compositeOver(
  out: Uint8ClampedArray,
  i: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
  tr: number,
  tg: number,
  tb: number,
  ta: number,
  mode: FxBlendMode,
): void {
  if (mode === "replace" || sa === 0) {
    out[i] = tr;
    out[i + 1] = tg;
    out[i + 2] = tb;
    out[i + 3] = ta;
    return;
  }
  const fa = (ta / 255);
  const br = mode === "normal" ? tr : blendChannel(sr, tr, mode);
  const bg = mode === "normal" ? tg : blendChannel(sg, tg, mode);
  const bb = mode === "normal" ? tb : blendChannel(sb, tb, mode);
  const oa = Math.min(1, fa + (sa / 255) * (1 - fa));
  if (oa <= 0.001) {
    out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
    return;
  }
  const saN = sa / 255;
  out[i] = clampByte(((br * fa + sr * saN * (1 - fa)) / oa));
  out[i + 1] = clampByte(((bg * fa + sg * saN * (1 - fa)) / oa));
  out[i + 2] = clampByte(((bb * fa + sb * saN * (1 - fa)) / oa));
  out[i + 3] = clampByte(oa * 255);
}

/** 4x4 Bayer ordered dithering threshold matrix normalized to [-0.5, 0.5]. */
export const BAYER4 = [
  -0.46875, 0.03125, -0.34375, 0.15625,
  0.28125, -0.21875, 0.40625, -0.09375,
  -0.28125, 0.21875, -0.40625, 0.09375,
  0.46875, -0.03125, 0.34375, -0.15625,
];

/** Blends `fxResult` over `base` respecting a single-byte opacity mask (`null` returns `fxResult`). */
export function applyMaskBlend(
  base: ImageData,
  fxResult: ImageData,
  mask: Uint8Array | null,
): ImageData {
  if (!mask) return fxResult;
  const out = new Uint8ClampedArray(base.data);
  const src = base.data;
  const res = fxResult.data;
  for (let p = 0; p < mask.length; p++) {
    const m = mask[p] / 255;
    if (m <= 0) continue;
    const i = p * 4;
    if (m >= 0.999) {
      out[i] = res[i];
      out[i + 1] = res[i + 1];
      out[i + 2] = res[i + 2];
      out[i + 3] = res[i + 3];
    } else {
      const a0 = src[i + 3] / 255;
      const a1 = res[i + 3] / 255;
      const oa = a0 * (1 - m) + a1 * m;
      if (oa <= 0.001) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
      } else {
        out[i] = Math.round((src[i] * a0 * (1 - m) + res[i] * a1 * m) / oa);
        out[i + 1] = Math.round((src[i + 1] * a0 * (1 - m) + res[i + 1] * a1 * m) / oa);
        out[i + 2] = Math.round((src[i + 2] * a0 * (1 - m) + res[i + 2] * a1 * m) / oa);
        out[i + 3] = Math.round(oa * 255);
      }
    }
  }
  return new ImageData(out, base.width, base.height);
}
