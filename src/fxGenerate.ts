// Generative, atmospheric, gradation, manga lines, and QR code FX.
import {
  clamp,
  clampByte,
  compositeOver,
  fbm2D,
  parseHexColor,
  scaledPx,
  seededRng,
  type FxBlendMode,
  type FxContext,
} from "./fxShared";
import type { FxParams } from "./fxColor";
import { generateQrMatrix, type QrEcLevel } from "./qrCode";

const num = (p: FxParams, k: string, fallback: number): number =>
  typeof p[k] === "number" && Number.isFinite(p[k] as number) ? (p[k] as number) : fallback;
const str = (p: FxParams, k: string, fallback: string): string =>
  typeof p[k] === "string" ? (p[k] as string) : fallback;
const bool = (p: FxParams, k: string, fallback: boolean): boolean =>
  typeof p[k] === "boolean" ? (p[k] as boolean) : fallback;

function mixColor(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number,
): [number, number, number] {
  const k = clamp(t, 0, 1);
  return [c1[0] + (c2[0] - c1[0]) * k, c1[1] + (c2[1] - c1[1]) * k, c1[2] + (c2[2] - c1[2]) * k];
}

function repeatT(t: number, mode: string): number {
  if (mode === "mirror") {
    const m = Math.abs(t % 2);
    return m > 1 ? 2 - m : m;
  }
  if (mode === "sawtooth" || mode === "ring") {
    return ((t % 1) + 1) % 1;
  }
  return clamp(t, 0, 1);
}

export function applyGenerateFx(
  id: string,
  src: Uint8ClampedArray,
  out: Uint8ClampedArray,
  params: FxParams,
  ctx: FxContext,
): boolean {
  const { width, height, pixelScale } = ctx;

  switch (id) {
    case "god-rays": {
      const length = num(params, "length", 55) / 100;
      const intensity = num(params, "intensity", 90) / 100;
      const thresh = (num(params, "threshold", 45) / 100) * 255;
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 25) / 100) * height;
      const [tr, tg, tb] = parseHexColor(str(params, "rayColor", "#fff3cf"));
      const blendMode = str(params, "blendMode", "screen");
      const samples = 24;

      // Emitted light map per pixel.
      const emit = new Float32Array(width * height);
      for (let i = 0; i < width * height; i++) {
        const p = i * 4;
        const a = src[p + 3] / 255;
        if (a <= 0.01) continue;
        const lum = 0.2126 * src[p] + 0.7152 * src[p + 1] + 0.0722 * src[p + 2];
        emit[i] = lum > thresh ? ((lum - thresh) / Math.max(1, 255 - thresh)) * a : 0;
      }

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const dx = cx - x;
          const dy = cy - y;
          let acc = 0;
          let weight = 1;
          for (let s = 0; s < samples; s++) {
            const k = (s / samples) * length * 0.65;
            const sx = clamp(Math.round(x + dx * k), 0, width - 1);
            const sy = clamp(Math.round(y + dy * k), 0, height - 1);
            acc += emit[sy * width + sx] * weight;
            weight *= 0.94;
          }
          const ray = clamp((acc / 9) * intensity, 0, 1.5);
          const rr = tr * ray;
          const rg = tg * ray;
          const rb = tb * ray;
          if (blendMode === "only") {
            out[i] = clampByte(tr);
            out[i + 1] = clampByte(tg);
            out[i + 2] = clampByte(tb);
            out[i + 3] = clampByte(ray * 255);
          } else {
            const sa = src[i + 3] / 255;
            const ra = clamp(ray, 0, 1);
            const oa = clamp(Math.max(sa, ra), 0, 1);
            if (oa <= 0.001) continue;
            if (blendMode === "add") {
              out[i] = clampByte(src[i] * sa + rr);
              out[i + 1] = clampByte(src[i + 1] * sa + rg);
              out[i + 2] = clampByte(src[i + 2] * sa + rb);
            } else {
              out[i] = clampByte((1 - (1 - (src[i] * sa) / 255) * (1 - clamp(rr / 255, 0, 1))) * 255);
              out[i + 1] = clampByte((1 - (1 - (src[i + 1] * sa) / 255) * (1 - clamp(rg / 255, 0, 1))) * 255);
              out[i + 2] = clampByte((1 - (1 - (src[i + 2] * sa) / 255) * (1 - clamp(rb / 255, 0, 1))) * 255);
            }
            out[i + 3] = clampByte(oa * 255);
          }
        }
      }
      return true;
    }

    case "parallel-gradation": {
      const rad = (num(params, "angle", 0) * Math.PI) / 180;
      const c1 = parseHexColor(str(params, "color1", "#7c6cff"));
      const c2 = parseHexColor(str(params, "color2", "#ff7eb3"));
      const useMid = bool(params, "useMid", false);
      const cm = parseHexColor(str(params, "midColor", "#ffe169"));
      const scale = Math.max(0.15, num(params, "scale", 100) / 100);
      const offset = num(params, "offset", 0) / 100;
      const repeat = str(params, "repeat", "none");
      const blend = str(params, "blendMode", "replace") as FxBlendMode;
      const opacity = num(params, "opacity", 100) / 100;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const span = Math.max(1, Math.abs(width * ux) + Math.abs(height * uy)) * scale;
      const cx = width * 0.5;
      const cy = height * 0.5;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const proj = (x - cx) * ux + (y - cy) * uy;
          const rawT = proj / span + 0.5 + offset;
          const t = repeatT(rawT, repeat);
          const col = useMid
            ? t < 0.5
              ? mixColor(c1, cm, t * 2)
              : mixColor(cm, c2, (t - 0.5) * 2)
            : mixColor(c1, c2, t);
          const i = (y * width + x) * 4;
          compositeOver(
            out,
            i,
            src[i],
            src[i + 1],
            src[i + 2],
            src[i + 3],
            col[0],
            col[1],
            col[2],
            clampByte(opacity * 255),
            blend,
          );
        }
      }
      return true;
    }

    case "concentric-gradation": {
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const c1 = parseHexColor(str(params, "color1", "#ff85c0"));
      const c2 = parseHexColor(str(params, "color2", "#3a86ff"));
      const radius = Math.max(4, (num(params, "radius", 75) / 100) * (Math.hypot(width, height) * 0.5));
      const repeat = str(params, "repeat", "none");
      const blend = str(params, "blendMode", "replace") as FxBlendMode;
      const opacity = num(params, "opacity", 100) / 100;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const d = Math.hypot(x - cx, y - cy) / radius;
          const t = repeatT(d, repeat);
          const col = mixColor(c1, c2, t);
          const i = (y * width + x) * 4;
          compositeOver(
            out,
            i,
            src[i],
            src[i + 1],
            src[i + 2],
            src[i + 3],
            col[0],
            col[1],
            col[2],
            clampByte(opacity * 255),
            blend,
          );
        }
      }
      return true;
    }

    case "radial-line-gradation": {
      const rays = Math.max(2, Math.round(num(params, "rays", 16)));
      const rot = (num(params, "rotation", 0) * Math.PI) / 180;
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const c1 = parseHexColor(str(params, "color1", "#ff6bcb"));
      const c2 = parseHexColor(str(params, "color2", "#4cc9f0"));
      const soft = num(params, "softness", 50) / 100;
      const blend = str(params, "blendMode", "replace") as FxBlendMode;
      const opacity = num(params, "opacity", 100) / 100;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const theta = Math.atan2(y - cy, x - cx) + rot;
          const phase = (((theta / (Math.PI * 2)) * rays) % 1 + 1) % 1;
          const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2;
          const steep = 1 + (1 - soft) * 14;
          const t = clamp((tri - 0.5) * steep + 0.5, 0, 1);
          const col = mixColor(c1, c2, t);
          const i = (y * width + x) * 4;
          compositeOver(
            out,
            i,
            src[i],
            src[i + 1],
            src[i + 2],
            src[i + 3],
            col[0],
            col[1],
            col[2],
            clampByte(opacity * 255),
            blend,
          );
        }
      }
      return true;
    }

    case "radial-line": {
      const count = Math.max(8, Math.round(num(params, "count", 72)));
      const innerR = num(params, "innerRadius", 32) / 100;
      const length = num(params, "length", 75) / 100;
      const thick = Math.max(0.5, scaledPx(num(params, "thickness", 5), pixelScale, 0.5));
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const color = str(params, "color", "#111111");
      const compositeOnLayer = bool(params, "composite", true);
      const rng = seededRng(num(params, "seed", 11));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const c2d = canvas.getContext("2d")!;
      if (compositeOnLayer) {
        c2d.putImageData(new ImageData(new Uint8ClampedArray(src), width, height), 0, 0);
      }
      const maxR = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy)) * 1.15;
      const baseInner = maxR * innerR * 0.72;
      c2d.fillStyle = color;

      for (let k = 0; k < count; k++) {
        const baseA = (k / count) * Math.PI * 2 + (rng() - 0.5) * ((Math.PI * 2) / count) * 0.65;
        const rStart = baseInner * (0.7 + rng() * 0.55);
        const rEnd = Math.max(rStart + 20 * pixelScale, maxR * (0.65 + length * 0.45));
        const halfBase = thick * (0.45 + rng() * 0.85) * 0.85;
        const tipX = cx + Math.cos(baseA) * rStart;
        const tipY = cy + Math.sin(baseA) * rStart;
        const nx = -Math.sin(baseA);
        const ny = Math.cos(baseA);
        const endX = cx + Math.cos(baseA) * rEnd;
        const endY = cy + Math.sin(baseA) * rEnd;
        c2d.beginPath();
        c2d.moveTo(tipX, tipY);
        c2d.lineTo(endX + nx * halfBase, endY + ny * halfBase);
        c2d.lineTo(endX - nx * halfBase, endY - ny * halfBase);
        c2d.closePath();
        c2d.fill();
      }
      out.set(c2d.getImageData(0, 0, width, height).data);
      return true;
    }

    case "speed-line": {
      const count = Math.max(8, Math.round(num(params, "count", 64)));
      const angle = (num(params, "angle", 0) * Math.PI) / 180;
      const length = num(params, "length", 65) / 100;
      const thick = Math.max(0.5, scaledPx(num(params, "thickness", 5), pixelScale, 0.5));
      const edgeFocus = num(params, "edgeFocus", 35) / 100;
      const color = str(params, "color", "#111111");
      const compositeOnLayer = bool(params, "composite", true);
      const rng = seededRng(num(params, "seed", 22));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const c2d = canvas.getContext("2d")!;
      if (compositeOnLayer) {
        c2d.putImageData(new ImageData(new Uint8ClampedArray(src), width, height), 0, 0);
      }
      const diag = Math.hypot(width, height);
      c2d.save();
      c2d.translate(width * 0.5, height * 0.5);
      c2d.rotate(angle);
      c2d.fillStyle = color;

      for (let k = 0; k < count; k++) {
        // Push distribution toward outer bands based on edgeFocus.
        const u = (k + 0.5) / count;
        let band = u * 2 - 1;
        if (edgeFocus > 0) {
          const sign = band >= 0 ? 1 : -1;
          const mag = Math.pow(Math.abs(band), 1 - edgeFocus * 0.65);
          band = sign * (edgeFocus * 0.35 + mag * (1 - edgeFocus * 0.35));
        }
        const y = band * diag * 0.55 + (rng() - 0.5) * 14 * pixelScale;
        const fromLeft = rng() < 0.5;
        const lineLen = diag * (0.28 + length * 0.68) * (0.55 + rng() * 0.55);
        const halfH = thick * (0.4 + rng() * 0.8);
        const startX = fromLeft ? -diag * 0.6 : diag * 0.6;
        const tipX = fromLeft ? startX + lineLen : startX - lineLen;

        c2d.beginPath();
        c2d.moveTo(tipX, y);
        c2d.lineTo(startX, y - halfH);
        c2d.lineTo(startX, y + halfH);
        c2d.closePath();
        c2d.fill();
      }
      c2d.restore();
      out.set(c2d.getImageData(0, 0, width, height).data);
      return true;
    }

    case "clouds": {
      const scale = Math.max(6, scaledPx(num(params, "scale", 70), pixelScale, 4));
      const detail = clamp(Math.round(num(params, "detail", 4)), 1, 6);
      const contrast = (100 + num(params, "contrast", 20)) / 100;
      const sky = parseHexColor(str(params, "skyColor", "#2c6fbb"));
      const cloud = parseHexColor(str(params, "cloudColor", "#ffffff"));
      const seed = num(params, "seed", 77);
      const blend = str(params, "blendMode", "replace") as FxBlendMode;
      const opacity = num(params, "opacity", 100) / 100;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let n = fbm2D(x / scale, y / scale, detail, seed);
          n = clamp((n - 0.5) * contrast * 1.45 + 0.5, 0, 1);
          const smooth = n * n * (3 - 2 * n);
          const col = mixColor(sky, cloud, smooth);
          const i = (y * width + x) * 4;
          compositeOver(
            out,
            i,
            src[i],
            src[i + 1],
            src[i + 2],
            src[i + 3],
            col[0],
            col[1],
            col[2],
            clampByte(opacity * 255),
            blend,
          );
        }
      }
      return true;
    }

    case "qr-code": {
      const text = str(params, "text", "https://vivid.redrepost84.workers.dev");
      const sizePx = Math.max(24, Math.round(scaledPx(num(params, "size", 512), pixelScale, 24)));
      const ec = (str(params, "ecLevel", "M") as QrEcLevel) || "M";
      const fg = str(params, "color", "#000000");
      const bgMode = str(params, "bgMode", "white");
      const bgCol = str(params, "bgColor", "#ffffff");
      const cx = (num(params, "cx", 50) / 100) * width;
      const cy = (num(params, "cy", 50) / 100) * height;
      const compositeOnLayer = bool(params, "composite", true);

      const qr = generateQrMatrix(text, ec);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const c2d = canvas.getContext("2d")!;
      if (compositeOnLayer) {
        c2d.putImageData(new ImageData(new Uint8ClampedArray(src), width, height), 0, 0);
      }

      const quiet = 2;
      const totalModules = qr.size + quiet * 2;
      const left = Math.round(cx - sizePx * 0.5);
      const top = Math.round(cy - sizePx * 0.5);
      const cell = sizePx / totalModules;

      if (bgMode !== "transparent") {
        c2d.fillStyle = bgMode === "white" ? "#ffffff" : bgCol;
        c2d.fillRect(left, top, sizePx, sizePx);
      }
      c2d.fillStyle = fg;
      for (let r = 0; r < qr.size; r++) {
        for (let c = 0; c < qr.size; c++) {
          if (!qr.modules[r * qr.size + c]) continue;
          const x0 = Math.floor(left + (c + quiet) * cell);
          const y0 = Math.floor(top + (r + quiet) * cell);
          const x1 = Math.ceil(left + (c + quiet + 1) * cell);
          const y1 = Math.ceil(top + (r + quiet + 1) * cell);
          c2d.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        }
      }
      out.set(c2d.getImageData(0, 0, width, height).data);
      return true;
    }

    default:
      return false;
  }
}
