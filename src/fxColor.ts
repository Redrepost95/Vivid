// Color adjustment, line extraction, edge detection, LUT curve, levels, and gradient map FX.
import {
  BAYER4,
  blurPremultiplied,
  buildCurveLut,
  clamp,
  clampByte,
  hslToRgb,
  parseHexColor,
  rgbToHsl,
  scaledPx,
  toPremultiplied,
  type FxContext,
} from "./fxShared";

export type FxParams = Record<string, unknown>;

const num = (p: FxParams, k: string, fallback: number): number =>
  typeof p[k] === "number" && Number.isFinite(p[k] as number) ? (p[k] as number) : fallback;
const str = (p: FxParams, k: string, fallback: string): string =>
  typeof p[k] === "string" ? (p[k] as string) : fallback;
const bool = (p: FxParams, k: string, fallback: boolean): boolean =>
  typeof p[k] === "boolean" ? (p[k] as boolean) : fallback;

/** Sobel gradient magnitude on blurred premultiplied or grayscale buffer. */
function sobelMagnitude(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  smoothRadius: number,
  strength: number,
): { edge: Float32Array; lum: Float32Array } {
  const pre = toPremultiplied(src);
  const smoothed = smoothRadius > 0.3 ? blurPremultiplied(pre, w, h, smoothRadius, true) : pre;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = smoothed[i * 4 + 3] / 255;
    if (a <= 0.001) lum[i] = 255;
    else {
      const inv = 1 / a;
      const r = smoothed[i * 4] * inv;
      const g = smoothed[i * 4 + 1] * inv;
      const b = smoothed[i * 4 + 2] * inv;
      // Blend over white for stroke/edge readability on transparent drawings.
      const wr = r * a + 255 * (1 - a);
      const wg = g * a + 255 * (1 - a);
      const wb = b * a + 255 * (1 - a);
      lum[i] = 0.2126 * wr + 0.7152 * wg + 0.0722 * wb;
    }
  }
  const edge = new Float32Array(w * h);
  const scale = strength / 100;
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const a00 = lum[ym * w + xm];
      const a01 = lum[ym * w + x];
      const a02 = lum[ym * w + xp];
      const a10 = lum[y * w + xm];
      const a12 = lum[y * w + xp];
      const a20 = lum[yp * w + xm];
      const a21 = lum[yp * w + x];
      const a22 = lum[yp * w + xp];
      const gx = -a00 + a02 - 2 * a10 + 2 * a12 - a20 + a22;
      const gy = -a00 - 2 * a01 - a02 + a20 + 2 * a21 + a22;
      edge[y * w + x] = Math.min(255, Math.hypot(gx, gy) * 0.45 * scale);
    }
  }
  return { edge, lum };
}

function dilateMax(buf: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return buf;
  const hPass = new Float32Array(buf.length);
  const out = new Float32Array(buf.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = 0;
      for (let k = -r; k <= r; k++) {
        const v = buf[y * w + clamp(x + k, 0, w - 1)];
        if (v > best) best = v;
      }
      hPass[y * w + x] = best;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = 0;
      for (let k = -r; k <= r; k++) {
        const v = hPass[clamp(y + k, 0, h - 1) * w + x];
        if (v > best) best = v;
      }
      out[y * w + x] = best;
    }
  }
  return out;
}

export function applyColorFx(
  id: string,
  src: Uint8ClampedArray,
  out: Uint8ClampedArray,
  params: FxParams,
  ctx: FxContext,
): boolean {
  const { width, height, pixelScale } = ctx;

  switch (id) {
    case "brightness-contrast": {
      const bright = num(params, "brightness", 0);
      const contrast = num(params, "contrast", 0);
      const mode = str(params, "mode", "linear");
      const lut = new Uint8Array(256);
      const cFactor =
        contrast >= 0
          ? 255 / Math.max(1, 255 - contrast * 2.3)
          : (100 + contrast * 0.9) / 100;
      const bShift = (bright / 100) * 180;
      for (let i = 0; i < 256; i++) {
        let v = i + bShift;
        if (mode === "scurve") {
          const t = clamp(v / 255, 0, 1);
          const s = t * t * (3 - 2 * t);
          const k = contrast / 100;
          v = (t * (1 - Math.abs(k)) + (k >= 0 ? s * k : (2 * t - s) * Math.abs(k))) * 255;
        } else {
          v = (v - 127.5) * cFactor + 127.5;
        }
        lut[i] = clampByte(v);
      }
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        out[i] = lut[src[i]];
        out[i + 1] = lut[src[i + 1]];
        out[i + 2] = lut[src[i + 2]];
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "tone-curve": {
      const curves = (params.curves ?? {}) as Record<string, [number, number][]>;
      const fallback: [number, number][] = [
        [0, 0],
        [1, 1],
      ];
      const lutRgb = buildCurveLut(curves.rgb ?? fallback);
      const lutR = buildCurveLut(curves.r ?? fallback);
      const lutG = buildCurveLut(curves.g ?? fallback);
      const lutB = buildCurveLut(curves.b ?? fallback);
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        out[i] = lutRgb[lutR[src[i]]];
        out[i + 1] = lutRgb[lutG[src[i + 1]]];
        out[i + 2] = lutRgb[lutB[src[i + 2]]];
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "hue-saturation-lightness": {
      const hue = num(params, "hue", 0);
      const sat = num(params, "saturation", 0);
      const light = num(params, "lightness", 0);
      const colorize = bool(params, "colorize", false);
      const range = str(params, "range", "all");
      const rangeCenters: Record<string, number> = {
        reds: 0,
        yellows: 60,
        greens: 120,
        cyans: 180,
        blues: 240,
        magentas: 300,
      };
      const targetCenter = rangeCenters[range] ?? -1;

      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const [h, s, l] = rgbToHsl(src[i], src[i + 1], src[i + 2]);
        let weight = 1;
        if (!colorize && targetCenter >= 0) {
          const diff = Math.abs(((h - targetCenter + 540) % 360) - 180);
          weight = diff < 25 ? 1 : diff < 55 ? 1 - (diff - 25) / 30 : 0;
          if (s < 0.04) weight = 0;
        }
        let nh = colorize ? (hue + 360) % 360 : (h + hue * weight + 360) % 360;
        let ns = colorize
          ? clamp((sat + 100) / 200, 0, 1)
          : sat >= 0
            ? clamp(s + (1 - s) * (sat / 100) * weight, 0, 1)
            : clamp(s * (1 + (sat / 100) * weight), 0, 1);
        let nl = l;
        const dl = (light / 100) * weight;
        if (dl >= 0) nl = clamp(l + (1 - l) * dl, 0, 1);
        else nl = clamp(l * (1 + dl), 0, 1);
        const [r, g, b] = hslToRgb(nh, ns, nl);
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "color-balance": {
      const balance = (params.balance ?? {}) as Record<string, [number, number, number]>;
      const sh = balance.shadows ?? [0, 0, 0];
      const mi = balance.midtones ?? [0, 0, 0];
      const hi = balance.highlights ?? [0, 0, 0];
      const preserveLum = bool(params, "preserveLum", true);

      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const wS = clamp(1 - lum * 2.2, 0, 1);
        const wH = clamp((lum - 0.55) * 2.2, 0, 1);
        const wM = Math.max(0, 1 - Math.abs(lum - 0.5) * 2);

        const dr = ((sh[0] * wS + mi[0] * wM + hi[0] * wH) / 100) * 110;
        const dg = ((sh[1] * wS + mi[1] * wM + hi[1] * wH) / 100) * 110;
        const db = ((sh[2] * wS + mi[2] * wM + hi[2] * wH) / 100) * 110;

        let nr = clamp(r + dr, 0, 255);
        let ng = clamp(g + dg, 0, 255);
        let nb = clamp(b + db, 0, 255);
        if (preserveLum) {
          const oldL = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const newL = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
          if (newL > 0.5) {
            const k = oldL / newL;
            nr = clamp(nr * k, 0, 255);
            ng = clamp(ng * k, 0, 255);
            nb = clamp(nb * k, 0, 255);
          }
        }
        out[i] = clampByte(nr);
        out[i + 1] = clampByte(ng);
        out[i + 2] = clampByte(nb);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "extract-line-drawing": {
      const blackPct = num(params, "black", 25);
      const whitePct = num(params, "white", 75);
      const midPct = num(params, "middle", 50);
      const lineMode = str(params, "lineMode", "black");
      const [lr, lg, lb] = parseHexColor(str(params, "lineColor", "#111111"));
      const bgMode = str(params, "bgMode", "transparent");

      const blackLevel = (blackPct / 100) * 255;
      const whiteLevel = Math.max(blackLevel + 1, (whitePct / 100) * 255);
      const gamma = Math.pow(3, (50 - midPct) / 50);

      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        if (a === 0) {
          out[i] = out[i + 1] = out[i + 2] = bgMode === "white" ? 255 : 0;
          out[i + 3] = bgMode === "white" ? 255 : 0;
          continue;
        }
        const lum = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
        const norm = clamp((lum - blackLevel) / (whiteLevel - blackLevel), 0, 1);
        const inkStrength = clamp(1 - Math.pow(norm, gamma), 0, 1) * (a / 255);
        const fr = lineMode === "black" ? 0 : lineMode === "custom" ? lr : src[i];
        const fg = lineMode === "black" ? 0 : lineMode === "custom" ? lg : src[i + 1];
        const fb = lineMode === "black" ? 0 : lineMode === "custom" ? lb : src[i + 2];
        if (bgMode === "transparent") {
          out[i] = fr;
          out[i + 1] = fg;
          out[i + 2] = fb;
          out[i + 3] = clampByte(inkStrength * 255);
        } else {
          out[i] = clampByte(fr * inkStrength + 255 * (1 - inkStrength));
          out[i + 1] = clampByte(fg * inkStrength + 255 * (1 - inkStrength));
          out[i + 2] = clampByte(fb * inkStrength + 255 * (1 - inkStrength));
          out[i + 3] = 255;
        }
      }
      return true;
    }

    case "find-edges-handwriting": {
      const smooth = scaledPx(num(params, "smoothness", 1.2), pixelScale, 0);
      const lineWidth = scaledPx(num(params, "lineWidth", 2), pixelScale, 1);
      const threshold = (num(params, "threshold", 30) / 100) * 255;
      const [ir, ig, ib] = parseHexColor(str(params, "inkColor", "#111111"));
      const [pr, pg, pb] = parseHexColor(str(params, "paperColor", "#ffffff"));
      const transparentBg = bool(params, "transparentBg", false);

      const { edge } = sobelMagnitude(src, width, height, smooth, 140);
      const thickened = dilateMax(edge, width, height, Math.floor((lineWidth - 1) * 0.5));
      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const mag = thickened[p];
        const ink = clamp((mag - threshold * 0.65) / Math.max(12, 255 - threshold * 0.65), 0, 1);
        const crisp = Math.min(1, ink * 1.6);
        if (transparentBg) {
          out[i] = ir;
          out[i + 1] = ig;
          out[i + 2] = ib;
          out[i + 3] = clampByte(crisp * 255);
        } else {
          out[i] = clampByte(ir * crisp + pr * (1 - crisp));
          out[i + 1] = clampByte(ig * crisp + pg * (1 - crisp));
          out[i + 2] = clampByte(ib * crisp + pb * (1 - crisp));
          out[i + 3] = 255;
        }
      }
      return true;
    }

    case "find-edges": {
      const strength = num(params, "strength", 160);
      const threshold = (num(params, "threshold", 10) / 100) * 255;
      const colorMode = str(params, "colorMode", "mono");
      const invert = bool(params, "invert", true);
      const transparentBg = bool(params, "transparentBg", false);

      const { edge } = sobelMagnitude(src, width, height, 0.5 * pixelScale, strength);
      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const raw = Math.max(0, edge[p] - threshold);
        const val = clamp((raw * 255) / Math.max(1, 255 - threshold), 0, 255);
        const intensity = val / 255;
        if (transparentBg) {
          out[i] = colorMode === "color" ? src[i] : invert ? 0 : 255;
          out[i + 1] = colorMode === "color" ? src[i + 1] : invert ? 0 : 255;
          out[i + 2] = colorMode === "color" ? src[i + 2] : invert ? 0 : 255;
          out[i + 3] = clampByte(val);
        } else if (colorMode === "color") {
          const factor = invert ? 1 - intensity : intensity;
          out[i] = clampByte(invert ? 255 - (255 - src[i]) * intensity : src[i] * factor);
          out[i + 1] = clampByte(invert ? 255 - (255 - src[i + 1]) * intensity : src[i + 1] * factor);
          out[i + 2] = clampByte(invert ? 255 - (255 - src[i + 2]) * intensity : src[i + 2] * factor);
          out[i + 3] = src[i + 3] || 255;
        } else {
          const c = clampByte(invert ? 255 - val : val);
          out[i] = out[i + 1] = out[i + 2] = c;
          out[i + 3] = 255;
        }
      }
      return true;
    }

    case "change-drawing-color": {
      const [tr, tg, tb] = parseHexColor(str(params, "color", "#3a86ff"));
      const amount = num(params, "strength", 100) / 100;
      const keepShading = bool(params, "keepShading", false);
      const [, , targetL] = rgbToHsl(tr, tg, tb);
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        let nr = tr;
        let ng = tg;
        let nb = tb;
        if (keepShading) {
          const lum = (0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]) / 255;
          const [th, ts] = rgbToHsl(tr, tg, tb);
          [nr, ng, nb] = hslToRgb(th, ts, clamp(lum * (0.65 + targetL * 0.7), 0, 1));
        }
        out[i] = clampByte(src[i] * (1 - amount) + nr * amount);
        out[i + 1] = clampByte(src[i + 1] * (1 - amount) + ng * amount);
        out[i + 2] = clampByte(src[i + 2] * (1 - amount) + nb * amount);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "mono-color": {
      const [tr, tg, tb] = parseHexColor(str(params, "color", "#c07840"));
      const amount = num(params, "strength", 100) / 100;
      const contrast = num(params, "contrast", 0);
      const cFactor = (100 + contrast) / 100;
      const [th, ts] = rgbToHsl(tr, tg, tb);
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        let lum = (0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]) / 255;
        lum = clamp((lum - 0.5) * cFactor + 0.5, 0, 1);
        const [mr, mg, mb] = hslToRgb(th, Math.max(0.15, ts), lum);
        out[i] = clampByte(src[i] * (1 - amount) + mr * amount);
        out[i + 1] = clampByte(src[i + 1] * (1 - amount) + mg * amount);
        out[i + 2] = clampByte(src[i + 2] * (1 - amount) + mb * amount);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "grayscale": {
      const method = str(params, "method", "rec709");
      const amount = num(params, "strength", 100) / 100;
      const contrast = (100 + num(params, "contrast", 0)) / 100;
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        let gray = 0;
        if (method === "average") gray = (r + g + b) / 3;
        else if (method === "lightness") gray = (Math.max(r, g, b) + Math.min(r, g, b)) * 0.5;
        else if (method === "red") gray = r;
        else if (method === "green") gray = g;
        else if (method === "blue") gray = b;
        else gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        gray = clamp((gray - 127.5) * contrast + 127.5, 0, 255);
        out[i] = clampByte(r * (1 - amount) + gray * amount);
        out[i + 1] = clampByte(g * (1 - amount) + gray * amount);
        out[i + 2] = clampByte(b * (1 - amount) + gray * amount);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "black-white": {
      const threshold = num(params, "threshold", 128);
      const softness = num(params, "softness", 4);
      const dither = bool(params, "dither", false);
      const [dr, dg, db] = parseHexColor(str(params, "darkColor", "#000000"));
      const [lr, lg, lb] = parseHexColor(str(params, "lightColor", "#ffffff"));
      const transparentLight = bool(params, "transparentLight", false);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const a = src[i + 3];
          if (a === 0) continue;
          let lum = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
          if (dither) lum += BAYER4[((y & 3) << 2) | (x & 3)] * 160;
          const t =
            softness <= 0
              ? lum >= threshold
                ? 1
                : 0
              : clamp((lum - (threshold - softness)) / Math.max(1, softness * 2), 0, 1);
          if (transparentLight) {
            out[i] = dr;
            out[i + 1] = dg;
            out[i + 2] = db;
            out[i + 3] = clampByte(a * (1 - t));
          } else {
            out[i] = clampByte(dr * (1 - t) + lr * t);
            out[i + 1] = clampByte(dg * (1 - t) + lg * t);
            out[i + 2] = clampByte(db * (1 - t) + lb * t);
            out[i + 3] = a;
          }
        }
      }
      return true;
    }

    case "posterize": {
      const levels = Math.max(2, Math.round(num(params, "levels", 5)));
      const mode = str(params, "colorMode", "rgb");
      const dither = num(params, "dither", 0) / 100;
      const amount = num(params, "strength", 100) / 100;
      const step = 255 / (levels - 1);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (src[i + 3] === 0) continue;
          const bayer = dither > 0 ? BAYER4[((y & 3) << 2) | (x & 3)] * step * dither : 0;
          const r = src[i];
          const g = src[i + 1];
          const b = src[i + 2];
          let qr = r;
          let qg = g;
          let qb = b;
          if (mode === "luminance") {
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const qLum = Math.round(clamp(lum + bayer, 0, 255) / step) * step;
            const k = lum > 1 ? qLum / lum : 0;
            qr = clampByte(r * k);
            qg = clampByte(g * k);
            qb = clampByte(b * k);
          } else {
            qr = Math.round(clamp(r + bayer, 0, 255) / step) * step;
            qg = Math.round(clamp(g + bayer, 0, 255) / step) * step;
            qb = Math.round(clamp(b + bayer, 0, 255) / step) * step;
          }
          out[i] = clampByte(r * (1 - amount) + qr * amount);
          out[i + 1] = clampByte(g * (1 - amount) + qg * amount);
          out[i + 2] = clampByte(b * (1 - amount) + qb * amount);
          out[i + 3] = src[i + 3];
        }
      }
      return true;
    }

    case "invert-color": {
      const mode = str(params, "mode", "rgb");
      const amount = num(params, "strength", 100) / 100;
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        let ir = 255 - r;
        let ig = 255 - g;
        let ib = 255 - b;
        if (mode === "luminance") {
          const [h, s, l] = rgbToHsl(r, g, b);
          [ir, ig, ib] = hslToRgb(h, s, 1 - l);
        } else if (mode === "hue") {
          const [h, s, l] = rgbToHsl(r, g, b);
          [ir, ig, ib] = hslToRgb((h + 180) % 360, s, l);
        } else if (mode === "red") {
          ig = g;
          ib = b;
        } else if (mode === "green") {
          ir = r;
          ib = b;
        } else if (mode === "blue") {
          ir = r;
          ig = g;
        }
        out[i] = clampByte(r * (1 - amount) + ir * amount);
        out[i + 1] = clampByte(g * (1 - amount) + ig * amount);
        out[i + 2] = clampByte(b * (1 - amount) + ib * amount);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "gradation-map": {
      const [c0r, c0g, c0b] = parseHexColor(str(params, "shadowColor", "#181038"));
      const [c1r, c1g, c1b] = parseHexColor(str(params, "midColor", "#e04868"));
      const [c2r, c2g, c2b] = parseHexColor(str(params, "highColor", "#ffe885"));
      const midpoint = clamp(num(params, "midpoint", 50) / 100, 0.05, 0.95);
      const reverse = bool(params, "reverse", false);
      const amount = num(params, "strength", 100) / 100;

      const sR = reverse ? c2r : c0r;
      const sG = reverse ? c2g : c0g;
      const sB = reverse ? c2b : c0b;
      const hR = reverse ? c0r : c2r;
      const hG = reverse ? c0g : c2g;
      const hB = reverse ? c0b : c2b;

      const lutR = new Uint8Array(256);
      const lutG = new Uint8Array(256);
      const lutB = new Uint8Array(256);
      for (let i = 0; i < 256; i++) {
        const t = i / 255;
        if (t <= midpoint) {
          const k = t / midpoint;
          lutR[i] = clampByte(sR + (c1r - sR) * k);
          lutG[i] = clampByte(sG + (c1g - sG) * k);
          lutB[i] = clampByte(sB + (c1b - sB) * k);
        } else {
          const k = (t - midpoint) / (1 - midpoint);
          lutR[i] = clampByte(c1r + (hR - c1r) * k);
          lutG[i] = clampByte(c1g + (hG - c1g) * k);
          lutB[i] = clampByte(c1b + (hB - c1b) * k);
        }
      }

      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const lum = Math.min(255, Math.round(0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]));
        out[i] = clampByte(src[i] * (1 - amount) + lutR[lum] * amount);
        out[i + 1] = clampByte(src[i + 1] * (1 - amount) + lutG[lum] * amount);
        out[i + 2] = clampByte(src[i + 2] * (1 - amount) + lutB[lum] * amount);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "levels": {
      type LevelSpec = { inBlack: number; gamma: number; inWhite: number; outBlack: number; outWhite: number };
      const all = (params.levels ?? {}) as Record<string, LevelSpec>;
      const lutOf = (spec?: LevelSpec) => {
        const lut = new Uint8Array(256);
        const ib = spec?.inBlack ?? 0;
        const iw = Math.max(ib + 1, spec?.inWhite ?? 255);
        const gamma = clamp(spec?.gamma ?? 1, 0.1, 5);
        const ob = spec?.outBlack ?? 0;
        const ow = spec?.outWhite ?? 255;
        for (let i = 0; i < 256; i++) {
          const n = clamp((i - ib) / (iw - ib), 0, 1);
          const corr = Math.pow(n, 1 / gamma);
          lut[i] = clampByte(ob + corr * (ow - ob));
        }
        return lut;
      };
      const lRgb = lutOf(all.rgb);
      const lR = lutOf(all.r);
      const lG = lutOf(all.g);
      const lB = lutOf(all.b);
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        out[i] = lRgb[lR[src[i]]];
        out[i + 1] = lRgb[lG[src[i + 1]]];
        out[i + 2] = lRgb[lB[src[i + 2]]];
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    case "replace-color": {
      const [tr, tg, tb] = parseHexColor(str(params, "targetColor", "#ff3b30"));
      const tol = (num(params, "tolerance", 30) / 100) * 260;
      const soft = Math.max(1, (num(params, "softness", 20) / 100) * 140);
      const mode = str(params, "replaceMode", "solid");
      const [nr, ng, nb] = parseHexColor(str(params, "newColor", "#3a86ff"));
      const hShift = num(params, "hueShift", 120);
      const sShift = num(params, "satShift", 0);
      const lShift = num(params, "lightShift", 0);

      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        const dist = Math.hypot(r - tr, g - tg, b - tb);
        if (dist > tol + soft) {
          out[i] = r;
          out[i + 1] = g;
          out[i + 2] = b;
          out[i + 3] = src[i + 3];
          continue;
        }
        const weight = dist <= tol ? 1 : clamp(1 - (dist - tol) / soft, 0, 1);
        let rr = nr;
        let gg = ng;
        let bb = nb;
        if (mode === "hsl") {
          const [h, s, l] = rgbToHsl(r, g, b);
          const [th, ts, tl] = rgbToHsl(tr, tg, tb);
          void th;
          void ts;
          void tl;
          const ns = sShift >= 0 ? s + (1 - s) * (sShift / 100) : s * (1 + sShift / 100);
          const nl = lShift >= 0 ? l + (1 - l) * (lShift / 100) : l * (1 + lShift / 100);
          [rr, gg, bb] = hslToRgb((h + hShift + 360) % 360, clamp(ns, 0, 1), clamp(nl, 0, 1));
        }
        out[i] = clampByte(r * (1 - weight) + rr * weight);
        out[i + 1] = clampByte(g * (1 - weight) + gg * weight);
        out[i + 2] = clampByte(b * (1 - weight) + bb * weight);
        out[i + 3] = src[i + 3];
      }
      return true;
    }

    default:
      return false;
  }
}
