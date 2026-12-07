// Blur, sharpen, mosaic, frosted glass, noise, chromatic aberration, glitch, bloom, halftone & retro FX.
import {
  BAYER4,
  blurPremultiplied,
  clamp,
  clampByte,
  fromPremultiplied,
  parseHexColor,
  samplePremul,
  scaledPx,
  seededRng,
  toPremultiplied,
  valueNoise2D,
  type FxContext,
} from "./fxShared";
import type { FxParams } from "./fxColor";

const num = (p: FxParams, k: string, fallback: number): number =>
  typeof p[k] === "number" && Number.isFinite(p[k] as number) ? (p[k] as number) : fallback;
const str = (p: FxParams, k: string, fallback: string): string =>
  typeof p[k] === "string" ? (p[k] as string) : fallback;
const bool = (p: FxParams, k: string, fallback: boolean): boolean =>
  typeof p[k] === "boolean" ? (p[k] as boolean) : fallback;

const GAMEBOY_PALETTE: [number, number, number][] = [
  [15, 56, 15],
  [48, 98, 48],
  [139, 172, 15],
  [155, 188, 15],
];

const PICO8_PALETTE: [number, number, number][] = [
  [0, 0, 0],
  [29, 43, 83],
  [126, 37, 83],
  [0, 135, 81],
  [171, 82, 54],
  [95, 87, 79],
  [194, 195, 199],
  [255, 241, 232],
  [255, 0, 77],
  [255, 163, 0],
  [255, 236, 39],
  [0, 228, 54],
  [41, 173, 255],
  [131, 118, 156],
  [255, 119, 168],
  [255, 204, 170],
];

const SEPIA_PALETTE: [number, number, number][] = [
  [36, 22, 14],
  [96, 62, 40],
  [168, 120, 82],
  [224, 190, 148],
  [248, 236, 214],
];

function nearestPalette(
  r: number,
  g: number,
  b: number,
  palette: [number, number, number][],
): [number, number, number] {
  let best = palette[0];
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const [pr, pg, pb] = palette[i];
    const d = (r - pr) * (r - pr) + (g - pg) * (g - pg) + (b - pb) * (b - pb);
    if (d < bestD) {
      bestD = d;
      best = palette[i];
    }
  }
  return best;
}

export function applyBlurAndNoiseFx(
  id: string,
  src: Uint8ClampedArray,
  out: Uint8ClampedArray,
  params: FxParams,
  ctx: FxContext,
): boolean {
  const { width, height, pixelScale } = ctx;

  switch (id) {
    case "gaussian-blur": {
      const radius = scaledPx(num(params, "radius", 12), pixelScale, 0);
      const clampEdge = str(params, "edgeMode", "transparent") === "clamp";
      const res = blurPremultiplied(toPremultiplied(src), width, height, radius, clampEdge);
      fromPremultiplied(res, out);
      return true;
    }

    case "zooming-blur": {
      const strength = scaledPx(num(params, "strength", 24), pixelScale, 0.5);
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const clearRadius = num(params, "clearRadius", 8) / 100;
      const samples = Math.max(6, Math.round(num(params, "samples", 16)));
      const pre = toPremultiplied(src);
      const diag = Math.hypot(width, height) * 0.5 || 1;
      const res = new Float32Array(pre.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.hypot(dx, dy);
          const norm = dist / diag;
          const factor = clamp((norm - clearRadius) / Math.max(0.05, 1 - clearRadius), 0, 1);
          const span = strength * factor * 1.4;
          if (span < 0.2 || dist < 0.001) {
            const o = (y * width + x) * 4;
            res[o] = pre[o];
            res[o + 1] = pre[o + 1];
            res[o + 2] = pre[o + 2];
            res[o + 3] = pre[o + 3];
            continue;
          }
          const ux = dx / dist;
          const uy = dy / dist;
          let s0 = 0;
          let s1 = 0;
          let s2 = 0;
          let s3 = 0;
          for (let s = 0; s < samples; s++) {
            const t = (s / (samples - 1) - 0.5) * span;
            const [r, g, b, a] = samplePremul(pre, width, height, x - ux * t, y - uy * t, false);
            s0 += r;
            s1 += g;
            s2 += b;
            s3 += a;
          }
          const o = (y * width + x) * 4;
          res[o] = s0 / samples;
          res[o + 1] = s1 / samples;
          res[o + 2] = s2 / samples;
          res[o + 3] = s3 / samples;
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "moving-blur": {
      const distance = scaledPx(num(params, "distance", 24), pixelScale, 0.5);
      const rad = (num(params, "angle", 0) * Math.PI) / 180;
      const centered = str(params, "direction", "both") === "both";
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const samples = Math.max(7, Math.min(35, Math.round(distance * 0.9) | 1));
      const pre = toPremultiplied(src);
      const res = new Float32Array(pre.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let s0 = 0;
          let s1 = 0;
          let s2 = 0;
          let s3 = 0;
          for (let s = 0; s < samples; s++) {
            const t = centered ? (s / (samples - 1) - 0.5) * distance : (s / (samples - 1)) * distance;
            const [r, g, b, a] = samplePremul(pre, width, height, x - ux * t, y - uy * t, false);
            s0 += r;
            s1 += g;
            s2 += b;
            s3 += a;
          }
          const o = (y * width + x) * 4;
          res[o] = s0 / samples;
          res[o + 1] = s1 / samples;
          res[o + 2] = s2 / samples;
          res[o + 3] = s3 / samples;
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "spin-blur": {
      const maxAngle = (num(params, "angle", 18) * Math.PI) / 180;
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const clearRadius = (num(params, "clearRadius", 0) / 100) * (Math.hypot(width, height) * 0.5);
      const samples = 17;
      const pre = toPremultiplied(src);
      const res = new Float32Array(pre.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const radius = Math.hypot(dx, dy);
          if (radius <= clearRadius || radius < 0.5) {
            const o = (y * width + x) * 4;
            res[o] = pre[o];
            res[o + 1] = pre[o + 1];
            res[o + 2] = pre[o + 2];
            res[o + 3] = pre[o + 3];
            continue;
          }
          const baseTheta = Math.atan2(dy, dx);
          const sweep = maxAngle * clamp((radius - clearRadius) / Math.max(1, radius), 0, 1);
          let s0 = 0;
          let s1 = 0;
          let s2 = 0;
          let s3 = 0;
          for (let s = 0; s < samples; s++) {
            const th = baseTheta + (s / (samples - 1) - 0.5) * sweep;
            const [r, g, b, a] = samplePremul(
              pre,
              width,
              height,
              cx + Math.cos(th) * radius,
              cy + Math.sin(th) * radius,
              false,
            );
            s0 += r;
            s1 += g;
            s2 += b;
            s3 += a;
          }
          const o = (y * width + x) * 4;
          res[o] = s0 / samples;
          res[o + 1] = s1 / samples;
          res[o + 2] = s2 / samples;
          res[o + 3] = s3 / samples;
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "lens-blur": {
      const radius = scaledPx(num(params, "radius", 14), pixelScale, 1);
      const brightnessBoost = num(params, "brightness", 45) / 100;
      const threshold = num(params, "threshold", 170);
      const shape = str(params, "shape", "hexagon");
      const pre = toPremultiplied(src);

      // Build bokeh disc/hexagon offsets scaled so gather stays fast across full-res canvases.
      const offsets: [number, number][] = [];
      const rings = Math.max(2, Math.min(5, Math.ceil(radius / 3)));
      offsets.push([0, 0]);
      for (let ring = 1; ring <= rings; ring++) {
        const rr = (ring / rings) * radius;
        const pts = Math.max(6, ring * 6);
        for (let k = 0; k < pts; k++) {
          const theta = (k / pts) * Math.PI * 2;
          let poly = 1;
          if (shape === "hexagon") {
            const sector = (theta % (Math.PI / 3)) - Math.PI / 6;
            poly = Math.cos(Math.PI / 6) / Math.cos(sector);
          } else if (shape === "diamond") {
            const sector = (theta % (Math.PI / 2)) - Math.PI / 4;
            poly = Math.cos(Math.PI / 4) / Math.cos(sector);
          }
          offsets.push([Math.cos(theta) * rr * poly, Math.sin(theta) * rr * poly]);
        }
      }

      const res = new Float32Array(pre.length);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let wSum = 0;
          let s0 = 0;
          let s1 = 0;
          let s2 = 0;
          let s3 = 0;
          for (let k = 0; k < offsets.length; k++) {
            const sx = clamp(Math.round(x + offsets[k][0]), 0, width - 1);
            const sy = clamp(Math.round(y + offsets[k][1]), 0, height - 1);
            const idx = (sy * width + sx) * 4;
            const a = pre[idx + 3];
            const inv = a > 1 ? 255 / a : 0;
            const lum = 0.2126 * pre[idx] * inv + 0.7152 * pre[idx + 1] * inv + 0.0722 * pre[idx + 2] * inv;
            const spec = lum > threshold ? 1 + ((lum - threshold) / (255 - threshold + 1)) * 6 * brightnessBoost : 1;
            const wt = (a > 0 ? 1 : 0.2) * spec;
            s0 += pre[idx] * wt;
            s1 += pre[idx + 1] * wt;
            s2 += pre[idx + 2] * wt;
            s3 += a * wt;
            wSum += wt;
          }
          const o = (y * width + x) * 4;
          const d = wSum || 1;
          res[o] = s0 / d;
          res[o + 1] = s1 / d;
          res[o + 2] = s2 / d;
          res[o + 3] = s3 / d;
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "unsharp-mask": {
      const amount = num(params, "amount", 120) / 100;
      const radius = scaledPx(num(params, "radius", 3), pixelScale, 0.5);
      const threshold = num(params, "threshold", 4);
      const pre = toPremultiplied(src);
      const blurred = blurPremultiplied(pre, width, height, radius, true);
      const res = new Float32Array(pre.length);
      for (let i = 0; i < pre.length; i += 4) {
        const a = pre[i + 3];
        if (a <= 0.1) continue;
        res[i + 3] = a;
        const aNorm = a / 255;
        for (let c = 0; c < 3; c++) {
          const orig = pre[i + c] / aNorm;
          const bAlpha = blurred[i + 3] / 255;
          const bl = bAlpha > 0.001 ? blurred[i + c] / bAlpha : orig;
          const diff = orig - bl;
          const sharpened = Math.abs(diff) >= threshold ? orig + diff * amount : orig;
          res[i + c] = clamp(sharpened, 0, 255) * aNorm;
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "mosaic": {
      const block = Math.max(2, Math.round(scaledPx(num(params, "blockSize", 16), pixelScale, 2)));
      const shape = str(params, "shape", "square");
      const grout = scaledPx(num(params, "grout", 0), pixelScale, 0);
      const [gr, gg, gb] = parseHexColor(str(params, "groutColor", "#202020"));

      for (let by = 0; by < height; by += block) {
        for (let bx = 0; bx < width; bx += block) {
          const rowShift = shape === "brick" && Math.floor(by / block) % 2 === 1 ? Math.floor(block / 2) : 0;
          const sx0 = clamp(bx - rowShift, 0, width - 1);
          const xEnd = Math.min(width, bx + block);
          const yEnd = Math.min(height, by + block);

          if (shape === "triangle") {
            // Average Upper-Left triangle and Lower-Right triangle independently.
            const avgTri = (upper: boolean): [number, number, number, number] => {
              let sr = 0;
              let sg = 0;
              let sb = 0;
              let sa = 0;
              let n = 0;
              for (let y = by; y < yEnd; y++) {
                for (let x = bx; x < xEnd; x++) {
                  const isUpper = (x - bx) * (yEnd - by) < (y - by) * (xEnd - bx);
                  if (isUpper !== upper) continue;
                  const i = (y * width + x) * 4;
                  const a = src[i + 3] / 255;
                  sr += src[i] * a;
                  sg += src[i + 1] * a;
                  sb += src[i + 2] * a;
                  sa += src[i + 3];
                  n++;
                }
              }
              if (!n || sa <= 0.1) return [0, 0, 0, 0];
              const inv = 255 / sa;
              return [clampByte(sr * inv), clampByte(sg * inv), clampByte(sb * inv), clampByte(sa / n)];
            };
            const uCol = avgTri(true);
            const lCol = avgTri(false);
            for (let y = by; y < yEnd; y++) {
              for (let x = bx; x < xEnd; x++) {
                const i = (y * width + x) * 4;
                const diag = Math.abs((x - bx) - (y - by)) < grout;
                if (diag) {
                  out[i] = gr;
                  out[i + 1] = gg;
                  out[i + 2] = gb;
                  out[i + 3] = 255;
                } else {
                  const col = (x - bx) < (y - by) ? uCol : lCol;
                  out[i] = col[0];
                  out[i + 1] = col[1];
                  out[i + 2] = col[2];
                  out[i + 3] = col[3];
                }
              }
            }
            continue;
          }

          let sr = 0;
          let sg = 0;
          let sb = 0;
          let sa = 0;
          let n = 0;
          const xSampleEnd = Math.min(width, sx0 + block);
          for (let y = by; y < yEnd; y++) {
            for (let x = sx0; x < xSampleEnd; x++) {
              const i = (y * width + x) * 4;
              const a = src[i + 3] / 255;
              sr += src[i] * a;
              sg += src[i + 1] * a;
              sb += src[i + 2] * a;
              sa += src[i + 3];
              n++;
            }
          }
          const avgA = n ? clampByte(sa / n) : 0;
          const inv = sa > 0.1 ? 255 / sa : 0;
          const avgR = clampByte(sr * inv);
          const avgG = clampByte(sg * inv);
          const avgB = clampByte(sb * inv);
          for (let y = by; y < yEnd; y++) {
            for (let x = bx; x < xEnd; x++) {
              const i = (y * width + x) * 4;
              const isGrout =
                grout > 0 &&
                (x - bx < grout || y - by < grout || xEnd - 1 - x < grout * 0.5 || yEnd - 1 - y < grout * 0.5);
              if (isGrout && avgA > 0) {
                out[i] = gr;
                out[i + 1] = gg;
                out[i + 2] = gb;
                out[i + 3] = avgA;
              } else {
                out[i] = avgR;
                out[i + 1] = avgG;
                out[i + 2] = avgB;
                out[i + 3] = avgA;
              }
            }
          }
        }
      }
      return true;
    }

    case "frosted-glass-normal":
    case "frosted-glass-zooming":
    case "frosted-glass-moving": {
      const radius = scaledPx(num(params, "scatter", 14), pixelScale, 0.5);
      const smoothness = scaledPx(num(params, "smoothness", 1), pixelScale, 0);
      const seed = num(params, "seed", 101);
      const rng = seededRng(seed);
      const pre = toPremultiplied(src);
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const angle = (num(params, "angle", 0) * Math.PI) / 180;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const diag = Math.hypot(width, height) * 0.5 || 1;
      const res = new Float32Array(pre.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let sx = x;
          let sy = y;
          if (id === "frosted-glass-normal") {
            const th = rng() * Math.PI * 2;
            const d = Math.sqrt(rng()) * radius;
            sx = x + Math.cos(th) * d;
            sy = y + Math.sin(th) * d;
          } else if (id === "frosted-glass-zooming") {
            const dx = x - cx;
            const dy = y - cy;
            const dist = Math.hypot(dx, dy) || 1;
            const d = (rng() * 2 - 1) * radius * (0.25 + (dist / diag));
            sx = x + (dx / dist) * d + (rng() - 0.5) * radius * 0.25;
            sy = y + (dy / dist) * d + (rng() - 0.5) * radius * 0.25;
          } else {
            const d = (rng() * 2 - 1) * radius;
            sx = x + ux * d + (rng() - 0.5) * radius * 0.2;
            sy = y + uy * d + (rng() - 0.5) * radius * 0.2;
          }
          const [r, g, b, a] = samplePremul(pre, width, height, sx, sy, true);
          const o = (y * width + x) * 4;
          res[o] = r;
          res[o + 1] = g;
          res[o + 2] = b;
          res[o + 3] = a;
        }
      }
      const finalPre = smoothness > 0.35 ? blurPremultiplied(res, width, height, smoothness, true) : res;
      fromPremultiplied(finalPre, out);
      return true;
    }

    case "noise": {
      const mode = str(params, "colorMode", "rgb");
      const dist = str(params, "distribution", "gaussian");
      const amount = num(params, "amount", 28);
      const grain = Math.max(1, Math.round(scaledPx(num(params, "grainSize", 1), pixelScale, 1)));
      const preserveAlpha = bool(params, "preserveAlpha", true);
      const rng = seededRng(num(params, "seed", 1));
      const amp = (amount / 100) * 180;

      const sampleNoise = () => {
        if (dist === "gaussian") {
          // Box-Muller / Irwin-Hall fast centered distribution in [-1, 1].
          return ((rng() + rng() + rng() - 1.5) / 1.5) * amp;
        }
        return (rng() * 2 - 1) * amp;
      };

      const cols = Math.ceil(width / grain);
      const rows = Math.ceil(height / grain);
      const grid = new Float32Array(cols * rows * 4);
      for (let gIdx = 0; gIdx < cols * rows; gIdx++) {
        const o = gIdx * 4;
        if (mode === "rgb") {
          grid[o] = sampleNoise();
          grid[o + 1] = sampleNoise();
          grid[o + 2] = sampleNoise();
          grid[o + 3] = sampleNoise();
        } else {
          const n = sampleNoise();
          grid[o] = n;
          grid[o + 1] = n;
          grid[o + 2] = n;
          grid[o + 3] = n;
        }
      }

      for (let y = 0; y < height; y++) {
        const gy = Math.floor(y / grain);
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const a = src[i + 3];
          if (preserveAlpha && a === 0) continue;
          const gIdx = (gy * cols + Math.floor(x / grain)) * 4;
          if (mode === "luminance") {
            const lum = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
            const weight = 0.4 + 0.6 * (1 - Math.abs(lum / 127.5 - 1));
            const n = grid[gIdx] * weight;
            out[i] = clampByte(src[i] + n);
            out[i + 1] = clampByte(src[i + 1] + n);
            out[i + 2] = clampByte(src[i + 2] + n);
          } else {
            out[i] = clampByte(src[i] + grid[gIdx]);
            out[i + 1] = clampByte(src[i + 1] + grid[gIdx + 1]);
            out[i + 2] = clampByte(src[i + 2] + grid[gIdx + 2]);
          }
          out[i + 3] = preserveAlpha ? a : clampByte(a + grid[gIdx + 3] * 0.5);
        }
      }
      return true;
    }

    case "chromatic-aberration": {
      const mode = str(params, "mode", "radial");
      const dist = scaledPx(num(params, "distance", 10), pixelScale, 0);
      const angle = (num(params, "angle", 0) * Math.PI) / 180;
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const pre = toPremultiplied(src);
      const diag = Math.hypot(width, height) * 0.5 || 1;
      const res = new Float32Array(pre.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let dx = Math.cos(angle) * dist;
          let dy = Math.sin(angle) * dist;
          if (mode === "radial") {
            const rx = x - cx;
            const ry = y - cy;
            const rLen = Math.hypot(rx, ry) || 1;
            const scale = (rLen / diag) * dist;
            dx = (rx / rLen) * scale;
            dy = (ry / rLen) * scale;
          }
          const [rr, , , ra] = samplePremul(pre, width, height, x - dx, y - dy, true);
          const [, gg, , ga] = samplePremul(pre, width, height, x, y, true);
          const [, , bb, ba] = samplePremul(pre, width, height, x + dx, y + dy, true);
          const o = (y * width + x) * 4;
          res[o] = rr;
          res[o + 1] = gg;
          res[o + 2] = bb;
          res[o + 3] = Math.max(ra, ga, ba);
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "glitch": {
      const style = str(params, "style", "blocks");
      const intensity = num(params, "intensity", 45) / 100;
      const sliceSize = Math.max(2, Math.round(scaledPx(num(params, "sliceSize", 20), pixelScale, 2)));
      const rgbSplit = scaledPx(num(params, "rgbSplit", 12), pixelScale, 0);
      const scanlines = num(params, "scanlines", 25) / 100;
      const rng = seededRng(num(params, "seed", 88));

      const sliceShift: number[] = [];
      const sliceRgb: number[] = [];
      for (let row = 0; row < height; row++) {
        const blockIdx = Math.floor(row / sliceSize);
        if (sliceShift[blockIdx] === undefined) {
          const hit = rng() < 0.25 + intensity * 0.45;
          sliceShift[blockIdx] = hit ? (rng() * 2 - 1) * intensity * width * 0.14 : 0;
          sliceRgb[blockIdx] = (rng() * 2 - 1) * rgbSplit * (0.4 + intensity);
        }
      }

      const pre = toPremultiplied(src);
      const res = new Float32Array(pre.length);
      for (let y = 0; y < height; y++) {
        const bi = Math.floor(y / sliceSize);
        let shift = sliceShift[bi];
        if (style === "vhs") {
          shift += Math.sin(y * 0.12 + intensity * 5) * intensity * 12 * pixelScale;
          if (y > height * 0.86) shift += Math.sin(y * 0.5) * intensity * 24 * pixelScale;
        } else if (style === "tear") {
          shift *= 1.35;
        }
        const split = style === "vhs" ? rgbSplit * 0.8 : sliceRgb[bi];
        const scan = scanlines > 0 && y % 2 === 1 ? 1 - scanlines * 0.55 : 1;
        for (let x = 0; x < width; x++) {
          const sx = ((x + shift) % width + width) % width;
          const [rr, , , ra] = samplePremul(pre, width, height, (sx - split + width) % width, y, true);
          const [, gg, , ga] = samplePremul(pre, width, height, sx, y, true);
          const [, , bb, ba] = samplePremul(pre, width, height, (sx + split) % width, y, true);
          const o = (y * width + x) * 4;
          res[o] = rr * scan;
          res[o + 1] = gg * scan;
          res[o + 2] = bb * scan;
          res[o + 3] = Math.max(ra, ga, ba);
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "vignette": {
      const strength = num(params, "strength", 55) / 100;
      const radius = num(params, "radius", 55) / 100;
      const softness = Math.max(0.04, num(params, "softness", 45) / 100);
      const [vr, vg, vb] = parseHexColor(str(params, "color", "#000000"));
      const shape = str(params, "shape", "oval");
      const rx = shape === "circle" ? Math.min(width, height) * 0.5 : width * 0.5;
      const ry = shape === "circle" ? Math.min(width, height) * 0.5 : height * 0.5;
      const cx = width * 0.5;
      const cy = height * 0.5;

      for (let y = 0; y < height; y++) {
        const dy = (y - cy) / (ry || 1);
        for (let x = 0; x < width; x++) {
          const dx = (x - cx) / (rx || 1);
          const d = Math.hypot(dx, dy);
          const t = clamp((d - radius) / softness, 0, 1);
          const v = t * t * (3 - 2 * t) * strength;
          const i = (y * width + x) * 4;
          const a = src[i + 3];
          if (a === 0) {
            out[i] = vr;
            out[i + 1] = vg;
            out[i + 2] = vb;
            out[i + 3] = clampByte(v * 255);
          } else {
            out[i] = clampByte(src[i] * (1 - v) + vr * v);
            out[i + 1] = clampByte(src[i + 1] * (1 - v) + vg * v);
            out[i + 2] = clampByte(src[i + 2] * (1 - v) + vb * v);
            out[i + 3] = a;
          }
        }
      }
      return true;
    }

    case "anime-bloom": {
      const thresh = (num(params, "threshold", 55) / 100) * 255;
      const radius = scaledPx(num(params, "radius", 18), pixelScale, 1);
      const intensity = num(params, "intensity", 80) / 100;
      const warmth = num(params, "warmth", 15) / 100;
      const bright = new Float32Array(src.length);
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3] / 255;
        if (a <= 0.01) continue;
        const lum = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
        const factor = lum > thresh ? ((lum - thresh) / Math.max(1, 255 - thresh)) * a : 0;
        bright[i] = src[i] * factor * (1 + warmth * 0.25);
        bright[i + 1] = src[i + 1] * factor * (1 + warmth * 0.06);
        bright[i + 2] = src[i + 2] * factor * (1 - warmth * 0.25);
        bright[i + 3] = 255 * factor;
      }
      const halo = blurPremultiplied(bright, width, height, radius, true);
      for (let i = 0; i < src.length; i += 4) {
        const sa = src[i + 3] / 255;
        const ha = clamp((halo[i + 3] / 255) * intensity, 0, 1);
        const oa = Math.max(sa, ha);
        if (oa <= 0.001) continue;
        const r = clamp((1 - (1 - (src[i] / 255) * sa) * (1 - clamp((halo[i] / 255) * intensity, 0, 1))) * 255, 0, 255);
        const g = clamp((1 - (1 - (src[i + 1] / 255) * sa) * (1 - clamp((halo[i + 1] / 255) * intensity, 0, 1))) * 255, 0, 255);
        const b = clamp((1 - (1 - (src[i + 2] / 255) * sa) * (1 - clamp((halo[i + 2] / 255) * intensity, 0, 1))) * 255, 0, 255);
        out[i] = clampByte(r / oa);
        out[i + 1] = clampByte(g / oa);
        out[i + 2] = clampByte(b / oa);
        out[i + 3] = clampByte(oa * 255);
      }
      return true;
    }

    case "halftone-dot": {
      const dotSize = Math.max(3, scaledPx(num(params, "dotSize", 10), pixelScale, 3));
      const angleRad = (num(params, "angle", 45) * Math.PI) / 180;
      const mode = str(params, "mode", "mono");
      const [dr, dg, db] = parseHexColor(str(params, "dotColor", "#111111"));
      const [pr, pg, pb] = parseHexColor(str(params, "paperColor", "#ffffff"));
      const transparentPaper = bool(params, "transparentPaper", false);

      const dotMask = (x: number, y: number, ang: number, density: number): number => {
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const u = (x * c + y * s) / dotSize;
        const v = (-x * s + y * c) / dotSize;
        const fx = u - Math.round(u);
        const fy = v - Math.round(v);
        const d = Math.hypot(fx, fy);
        const rad = Math.sqrt(clamp(density, 0, 1) * 0.52);
        return clamp((rad - d) * dotSize * 0.9 + 0.5, 0, 1);
      };

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const a = src[i + 3];
          if (mode === "cmyk") {
            const cVal = a ? 1 - src[i] / 255 : 0;
            const mVal = a ? 1 - src[i + 1] / 255 : 0;
            const yVal = a ? 1 - src[i + 2] / 255 : 0;
            const dc = dotMask(x, y, (15 * Math.PI) / 180, cVal * 0.95);
            const dm = dotMask(x, y, (75 * Math.PI) / 180, mVal * 0.95);
            const dy = dotMask(x, y, (0 * Math.PI) / 180, yVal * 0.95);
            if (transparentPaper) {
              const inkA = clamp(Math.max(dc, dm, dy) * (a / 255), 0, 1);
              out[i] = clampByte((1 - dc) * 255);
              out[i + 1] = clampByte((1 - dm) * 255);
              out[i + 2] = clampByte((1 - dy) * 255);
              out[i + 3] = clampByte(inkA * 255);
            } else {
              out[i] = clampByte((1 - dc) * pr);
              out[i + 1] = clampByte((1 - dm) * pg);
              out[i + 2] = clampByte((1 - dy) * pb);
              out[i + 3] = 255;
            }
          } else {
            const lum = a ? (0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]) / 255 : 1;
            const density = (1 - lum) * (a / 255);
            const dot = dotMask(x, y, angleRad, density);
            if (transparentPaper) {
              out[i] = dr;
              out[i + 1] = dg;
              out[i + 2] = db;
              out[i + 3] = clampByte(dot * 255);
            } else {
              out[i] = clampByte(dr * dot + pr * (1 - dot));
              out[i + 1] = clampByte(dg * dot + pg * (1 - dot));
              out[i + 2] = clampByte(db * dot + pb * (1 - dot));
              out[i + 3] = 255;
            }
          }
        }
      }
      return true;
    }

    case "channel-shift": {
      const rx = scaledPx(num(params, "redX", 12), pixelScale, -120);
      const ry = scaledPx(num(params, "redY", -4), pixelScale, -120);
      const bx = scaledPx(num(params, "blueX", -12), pixelScale, -120);
      const by = scaledPx(num(params, "blueY", 4), pixelScale, -120);
      const wrap = bool(params, "wrap", true);
      const pre = toPremultiplied(src);
      const res = new Float32Array(pre.length);
      const coords = (x: number, y: number): [number, number] =>
        wrap
          ? [((x % width) + width) % width, ((y % height) + height) % height]
          : [x, y];

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const [rxp, ryp] = coords(x - rx, y - ry);
          const [bxp, byp] = coords(x - bx, y - by);
          const [rr, , , ra] = samplePremul(pre, width, height, rxp, ryp, !wrap);
          const [, gg, , ga] = samplePremul(pre, width, height, x, y, true);
          const [, , bb, ba] = samplePremul(pre, width, height, bxp, byp, !wrap);
          const o = (y * width + x) * 4;
          res[o] = rr;
          res[o + 1] = gg;
          res[o + 2] = bb;
          res[o + 3] = Math.max(ra, ga, ba);
        }
      }
      fromPremultiplied(res, out);
      return true;
    }

    case "pixelate-palette": {
      const px = Math.max(2, Math.round(scaledPx(num(params, "pixelSize", 8), pixelScale, 2)));
      const paletteName = str(params, "palette", "pico8");
      const dither = num(params, "dither", 35) / 100;
      const palette =
        paletteName === "gameboy"
          ? GAMEBOY_PALETTE
          : paletteName === "sepia"
            ? SEPIA_PALETTE
            : paletteName === "pico8"
              ? PICO8_PALETTE
              : null;

      for (let by = 0; by < height; by += px) {
        const yEnd = Math.min(height, by + px);
        for (let bx = 0; bx < width; bx += px) {
          const xEnd = Math.min(width, bx + px);
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let sa = 0;
          let n = 0;
          for (let y = by; y < yEnd; y++) {
            for (let x = bx; x < xEnd; x++) {
              const i = (y * width + x) * 4;
              const a = src[i + 3] / 255;
              sr += src[i] * a;
              sg += src[i + 1] * a;
              sb += src[i + 2] * a;
              sa += src[i + 3];
              n++;
            }
          }
          const avgA = n ? clampByte(sa / n) : 0;
          const inv = sa > 0.1 ? 255 / sa : 0;
          let r = sr * inv;
          let g = sg * inv;
          let b = sb * inv;
          if (palette && avgA > 0) {
            const bayer = BAYER4[((Math.floor(by / px) & 3) << 2) | (Math.floor(bx / px) & 3)] * 95 * dither;
            [r, g, b] = nearestPalette(clamp(r + bayer, 0, 255), clamp(g + bayer, 0, 255), clamp(b + bayer, 0, 255), palette);
          }
          const rc = clampByte(r);
          const gc = clampByte(g);
          const bc = clampByte(b);
          for (let y = by; y < yEnd; y++) {
            for (let x = bx; x < xEnd; x++) {
              const i = (y * width + x) * 4;
              out[i] = rc;
              out[i + 1] = gc;
              out[i + 2] = bc;
              out[i + 3] = avgA;
            }
          }
        }
      }
      return true;
    }

    default:
      void valueNoise2D;
      return false;
  }
}
