// Alpha-contour, 3D relief, bevel, drop shadow, extrude, glass, watercolor & background FX.
import {
  blurPremultiplied,
  blurScalar,
  clamp,
  clampByte,
  distanceTransform,
  fbm2D,
  fromPremultiplied,
  hash2D,
  hslToRgb,
  parseHexColor,
  rgbToHsl,
  samplePremul,
  scaledPx,
  toPremultiplied,
  type FxContext,
} from "./fxShared";
import type { FxParams } from "./fxColor";

const num = (p: FxParams, k: string, fallback: number): number =>
  typeof p[k] === "number" && Number.isFinite(p[k] as number) ? (p[k] as number) : fallback;
const str = (p: FxParams, k: string, fallback: string): string =>
  typeof p[k] === "string" ? (p[k] as string) : fallback;
const bool = (p: FxParams, k: string, fallback: boolean): boolean =>
  typeof p[k] === "boolean" ? (p[k] as boolean) : fallback;

function alphaMasks(src: Uint8ClampedArray, w: number, h: number) {
  const inside = new Uint8Array(w * h);
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const on = src[i * 4 + 3] >= 128 ? 1 : 0;
    inside[i] = on;
    outside[i] = on ^ 1;
  }
  return {
    distOut: distanceTransform(inside, w, h),
    distIn: distanceTransform(outside, w, h),
  };
}

/** Shared helper for emboss and relief directional bump lighting. */
function computeBumpLighting(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  heightRadius: number,
  smoothness: number,
  angleDeg: number,
): Float32Array {
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = src[i * 4 + 3] / 255;
    const raw = 0.2126 * src[i * 4] + 0.7152 * src[i * 4 + 1] + 0.0722 * src[i * 4 + 2];
    lum[i] = raw * a;
  }
  const smoothed = smoothness > 0.35 ? blurScalar(lum, w, h, smoothness) : lum;
  const rad = (angleDeg * Math.PI) / 180;
  const step = Math.max(1, Math.round(heightRadius));
  const dx = Math.cos(rad) * step;
  const dy = Math.sin(rad) * step;
  const bump = new Float32Array(w * h);

  const sampleLum = (x: number, y: number) =>
    smoothed[clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      bump[y * w + x] = (sampleLum(x - dx, y - dy) - sampleLum(x + dx, y + dy)) / 255;
    }
  }
  return bump;
}

/** Shared beveled heightfield shading from signed distance inside/outside alpha. */
function applyBevel(
  src: Uint8ClampedArray,
  out: Uint8ClampedArray,
  w: number,
  h: number,
  heightPx: number,
  softness: number,
  angleDeg: number,
  hiOpacity: number,
  shOpacity: number,
  hiColor: [number, number, number],
  shColor: [number, number, number],
  isOuter: boolean,
): void {
  const { distOut, distIn } = alphaMasks(src, w, h);
  const raw = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (isOuter) {
      raw[i] = distOut[i] > 0 && distOut[i] <= heightPx ? 1 - distOut[i] / heightPx : 0;
    } else {
      raw[i] = distIn[i] > 0 ? Math.min(1, distIn[i] / heightPx) : 0;
    }
  }
  const heightField = softness > 0.4 ? blurScalar(raw, w, h, softness) : raw;
  const rad = (angleDeg * Math.PI) / 180;
  const lx = Math.cos(rad);
  const ly = Math.sin(rad);

  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      const gx = heightField[y * w + Math.min(w - 1, x + 1)] - heightField[y * w + Math.max(0, x - 1)];
      const gy = heightField[yp * w + x] - heightField[ym * w + x];
      const light = -(gx * lx + gy * ly) * 2.2;
      const a = src[i + 3];

      if (isOuter) {
        const rimAlpha = clamp(heightField[p] * (a === 0 ? 1 : 0.3), 0, 1);
        if (a > 0) {
          out[i] = src[i];
          out[i + 1] = src[i + 1];
          out[i + 2] = src[i + 2];
          out[i + 3] = a;
        } else if (distOut[p] > 0 && distOut[p] <= heightPx + 1) {
          const isHi = light >= 0;
          const strength = clamp(Math.abs(light), 0, 1) * (isHi ? hiOpacity : shOpacity);
          const edge = clamp(1 - (distOut[p] - heightPx + 1), 0, 1);
          const col = isHi ? hiColor : shColor;
          out[i] = col[0];
          out[i + 1] = col[1];
          out[i + 2] = col[2];
          out[i + 3] = clampByte(Math.max(strength, rimAlpha * 0.4) * edge * 255);
        }
      } else {
        if (a === 0) continue;
        let r = src[i];
        let g = src[i + 1];
        let b = src[i + 2];
        if (light > 0) {
          const k = clamp(light, 0, 1) * hiOpacity;
          r = r * (1 - k) + hiColor[0] * k;
          g = g * (1 - k) + hiColor[1] * k;
          b = b * (1 - k) + hiColor[2] * k;
        } else if (light < 0) {
          const k = clamp(-light, 0, 1) * shOpacity;
          r = r * (1 - k) + shColor[0] * k;
          g = g * (1 - k) + shColor[1] * k;
          b = b * (1 - k) + shColor[2] * k;
        }
        out[i] = clampByte(r);
        out[i + 1] = clampByte(g);
        out[i + 2] = clampByte(b);
        out[i + 3] = a;
      }
    }
  }
}

function applyExtrude(
  src: Uint8ClampedArray,
  out: Uint8ClampedArray,
  w: number,
  h: number,
  params: FxParams,
  ctx: FxContext,
  perspective: boolean,
): void {
  const depthPct = num(params, "depth", perspective ? 35 : 28);
  const steps = Math.max(2, Math.round(scaledPx(depthPct, ctx.pixelScale, 2)));
  const angleRad = (num(params, "angle", 135) * Math.PI) / 180;
  const vx = (num(params, "cx", 50) / 100) * w;
  const vy = (num(params, "cy", 50) / 100) * h;
  const solidMode = str(params, "sideMode", "shaded") === "solid";
  const outward = str(params, "direction", "outward") !== "inward";
  const [sr, sg, sb] = parseHexColor(str(params, "sideColor", "#26324d"));
  const darken = num(params, "darken", 55) / 100;

  const ux = Math.cos(angleRad);
  const uy = Math.sin(angleRad);
  const pre = toPremultiplied(src);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const origA = src[i + 3];
      if (origA >= 254) {
        out[i] = src[i];
        out[i + 1] = src[i + 1];
        out[i + 2] = src[i + 2];
        out[i + 3] = 255;
        continue;
      }

      let bestR = 0;
      let bestG = 0;
      let bestB = 0;
      let bestA = 0;
      const maxRay = perspective ? Math.max(10, Math.round(depthPct * 0.7)) : steps;
      const scaleDepth = depthPct / 100;

      for (let s = 1; s <= maxRay; s++) {
        const t = s / maxRay;
        let sx: number;
        let sy: number;
        if (perspective) {
          // Outward projects radially larger walls from center; inward converges back toward vanishing point.
          const factor = outward ? 1 + t * scaleDepth * 1.1 : Math.max(0.15, 1 - t * scaleDepth * 0.72);
          const invFactor = 1 / factor;
          sx = vx + (x - vx) * invFactor;
          sy = vy + (y - vy) * invFactor;
        } else {
          sx = x - ux * s;
          sy = y - uy * s;
        }
        const [pr, pg, pb, pa] = samplePremul(pre, w, h, sx, sy, false);
        if (pa > 12) {
          const shade = 1 - t * darken * 0.85;
          const a = pa / 255;
          const cr = solidMode ? sr * (1 - t * darken * 0.5) : (pr / a) * shade;
          const cg = solidMode ? sg * (1 - t * darken * 0.5) : (pg / a) * shade;
          const cb = solidMode ? sb * (1 - t * darken * 0.5) : (pb / a) * shade;
          bestR = cr;
          bestG = cg;
          bestB = cb;
          bestA = pa;
          if (pa >= 245) break;
        }
      }

      if (origA > 0) {
        const fa = origA / 255;
        const ba = bestA / 255;
        const oa = fa + ba * (1 - fa);
        out[i] = clampByte((src[i] * fa + bestR * ba * (1 - fa)) / (oa || 1));
        out[i + 1] = clampByte((src[i + 1] * fa + bestG * ba * (1 - fa)) / (oa || 1));
        out[i + 2] = clampByte((src[i + 2] * fa + bestB * ba * (1 - fa)) / (oa || 1));
        out[i + 3] = clampByte(oa * 255);
      } else if (bestA > 0) {
        out[i] = clampByte(bestR);
        out[i + 1] = clampByte(bestG);
        out[i + 2] = clampByte(bestB);
        out[i + 3] = clampByte(bestA);
      }
    }
  }
}

export function applyStylizeFx(
  id: string,
  src: Uint8ClampedArray,
  out: Uint8ClampedArray,
  params: FxParams,
  ctx: FxContext,
): boolean {
  const { width, height, pixelScale } = ctx;

  switch (id) {
    case "stained-glass": {
      const cellSize = Math.max(6, scaledPx(num(params, "cellSize", 24), pixelScale, 6));
      const borderW = scaledPx(num(params, "borderWidth", 2), pixelScale, 0);
      const [br, bg, bb] = parseHexColor(str(params, "borderColor", "#1a1a1a"));
      const jitter = num(params, "jitter", 75) / 100;
      const lighting = num(params, "lighting", 30) / 100;
      const seed = num(params, "seed", 404);
      const cols = Math.ceil(width / cellSize) + 2;
      const rows = Math.ceil(height / cellSize) + 2;

      const seedX = new Float32Array(cols * rows);
      const seedY = new Float32Array(cols * rows);
      const cellR = new Float32Array(cols * rows);
      const cellG = new Float32Array(cols * rows);
      const cellB = new Float32Array(cols * rows);
      const cellA = new Float32Array(cols * rows);

      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const ci = gy * cols + gx;
          const jx = (hash2D(gx, gy, seed) - 0.5) * jitter;
          const jy = (hash2D(gx + 97, gy + 31, seed + 13) - 0.5) * jitter;
          const sx = (gx - 0.5 + jx) * cellSize;
          const sy = (gy - 0.5 + jy) * cellSize;
          seedX[ci] = sx;
          seedY[ci] = sy;
          const px = clamp(Math.round(sx), 0, width - 1);
          const py = clamp(Math.round(sy), 0, height - 1);
          const si = (py * width + px) * 4;
          cellR[ci] = src[si];
          cellG[ci] = src[si + 1];
          cellB[ci] = src[si + 2];
          cellA[ci] = src[si + 3];
        }
      }

      for (let y = 0; y < height; y++) {
        const gy = Math.floor(y / cellSize) + 1;
        for (let x = 0; x < width; x++) {
          const gx = Math.floor(x / cellSize) + 1;
          let d1 = Infinity;
          let d2 = Infinity;
          let bestCell = 0;
          for (let oy = -1; oy <= 1; oy++) {
            const cy = gy + oy;
            if (cy < 0 || cy >= rows) continue;
            for (let ox = -1; ox <= 1; ox++) {
              const cx = gx + ox;
              if (cx < 0 || cx >= cols) continue;
              const ci = cy * cols + cx;
              const dx = x - seedX[ci];
              const dy = y - seedY[ci];
              const d = dx * dx + dy * dy;
              if (d < d1) {
                d2 = d1;
                d1 = d;
                bestCell = ci;
              } else if (d < d2) {
                d2 = d;
              }
            }
          }
          const i = (y * width + x) * 4;
          const a = cellA[bestCell];
          if (a === 0 && src[i + 3] === 0) continue;
          const edgeDist = (Math.sqrt(d2) - Math.sqrt(d1)) * 0.5;
          const borderAlpha = borderW > 0 ? clamp(1 - (edgeDist - borderW * 0.65), 0, 1) : 0;
          const glow = 1 + lighting * (0.28 - (Math.sqrt(d1) / cellSize) * 0.45);
          const r = clamp(cellR[bestCell] * glow, 0, 255);
          const g = clamp(cellG[bestCell] * glow, 0, 255);
          const b = clamp(cellB[bestCell] * glow, 0, 255);
          out[i] = clampByte(r * (1 - borderAlpha) + br * borderAlpha);
          out[i + 1] = clampByte(g * (1 - borderAlpha) + bg * borderAlpha);
          out[i + 2] = clampByte(b * (1 - borderAlpha) + bb * borderAlpha);
          out[i + 3] = clampByte(Math.max(a, borderAlpha * Math.max(a, src[i + 3])));
        }
      }
      return true;
    }

    case "stroke-both":
    case "stroke-outer": {
      const strokeW = scaledPx(num(params, "width", 10), pixelScale, 1);
      const gap = id === "stroke-outer" ? scaledPx(num(params, "gap", 0), pixelScale, 0) : 0;
      const [sr, sg, sb] = parseHexColor(str(params, "color", id === "stroke-outer" ? "#ffffff" : "#000000"));
      const opacity = num(params, "opacity", 100) / 100;
      const soft = Math.max(0.6, scaledPx(num(params, "softness", 1), pixelScale, 0.6));
      const keepInterior = id === "stroke-both" ? bool(params, "keepInterior", true) : true;
      const { distOut, distIn } = alphaMasks(src, width, height);

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const a = src[i + 3] / 255;
        let strokeCov = 0;
        if (id === "stroke-outer") {
          if (distOut[p] > gap && distOut[p] <= gap + strokeW + soft) {
            const innerRamp = gap > 0 ? clamp((distOut[p] - gap) / soft, 0, 1) : 1;
            const outerRamp = clamp(1 - (distOut[p] - (gap + strokeW)) / soft, 0, 1);
            strokeCov = innerRamp * outerRamp * opacity;
          }
        } else {
          const half = strokeW * 0.5;
          const d = distOut[p] > 0 ? distOut[p] : distIn[p];
          if (d <= half + soft) {
            strokeCov = clamp(1 - (d - half) / soft, 0, 1) * opacity;
          }
        }
        if (strokeCov <= 0.001 && a <= 0.001) continue;
        if (id === "stroke-both") {
          const over = keepInterior ? Math.max(0, 1 - strokeCov) * a : 0;
          const totalA = clamp(strokeCov + over, 0, 1);
          const sa = strokeCov;
          if (totalA <= 0.001) continue;
          out[i] = clampByte((sr * sa + src[i] * over) / totalA);
          out[i + 1] = clampByte((sg * sa + src[i + 1] * over) / totalA);
          out[i + 2] = clampByte((sb * sa + src[i + 2] * over) / totalA);
          out[i + 3] = clampByte(totalA * 255);
        } else {
          const totalA = clamp(a + strokeCov * (1 - a), 0, 1);
          if (totalA <= 0.001) continue;
          out[i] = clampByte((src[i] * a + sr * strokeCov * (1 - a)) / totalA);
          out[i + 1] = clampByte((src[i + 1] * a + sg * strokeCov * (1 - a)) / totalA);
          out[i + 2] = clampByte((src[i + 2] * a + sb * strokeCov * (1 - a)) / totalA);
          out[i + 3] = clampByte(totalA * 255);
        }
      }
      return true;
    }

    case "wet-edge": {
      const edgeW = Math.max(1, scaledPx(num(params, "width", 8), pixelScale, 1));
      const darkness = num(params, "darkness", 55) / 100;
      const burn = num(params, "burn", 50) / 100;
      const feather = scaledPx(num(params, "feather", 2), pixelScale, 0);
      const { distIn } = alphaMasks(src, width, height);
      const pre = toPremultiplied(src);
      const softened = feather > 0.35 ? blurPremultiplied(pre, width, height, feather, false) : pre;
      const base = new Uint8ClampedArray(src.length);
      fromPremultiplied(softened, base);

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const a = base[i + 3];
        if (a === 0) continue;
        const d = distIn[p];
        const rim = Math.exp(-Math.pow(Math.max(0, d - 1) / edgeW, 1.5)) * (d > 0 ? 1 : 0);
        const shade = 1 - rim * darkness * 0.72;
        const [h, s, l] = rgbToHsl(base[i], base[i + 1], base[i + 2]);
        const [nr, ng, nb] = hslToRgb(
          h,
          clamp(s + rim * burn * 0.35, 0, 1),
          clamp(l * shade, 0, 1),
        );
        out[i] = nr;
        out[i + 1] = ng;
        out[i + 2] = nb;
        out[i + 3] = clampByte(a * (1 + rim * 0.25));
      }
      return true;
    }

    case "glow-inner": {
      const radius = Math.max(1, scaledPx(num(params, "radius", 16), pixelScale, 1));
      const strength = num(params, "strength", 80) / 100;
      const [gr, gg, gb] = parseHexColor(str(params, "color", "#fff099"));
      const fromCenter = str(params, "source", "edges") === "center";
      const blend = str(params, "blend", "screen");
      const { distIn } = alphaMasks(src, width, height);

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const a = src[i + 3];
        if (a === 0) continue;
        const rawT = clamp(1 - distIn[p] / radius, 0, 1);
        const factor = Math.pow(fromCenter ? 1 - rawT : rawT, 1.4) * strength;
        let r = src[i];
        let g = src[i + 1];
        let b = src[i + 2];
        if (blend === "screen") {
          r = r + (255 - r) * (gr / 255) * factor;
          g = g + (255 - g) * (gg / 255) * factor;
          b = b + (255 - b) * (gb / 255) * factor;
        } else if (blend === "add") {
          r = r + gr * factor;
          g = g + gg * factor;
          b = b + gb * factor;
        } else {
          const k = clamp(factor, 0, 1);
          r = r * (1 - k) + gr * k;
          g = g * (1 - k) + gg * k;
          b = b * (1 - k) + gb * k;
        }
        out[i] = clampByte(r);
        out[i + 1] = clampByte(g);
        out[i + 2] = clampByte(b);
        out[i + 3] = a;
      }
      return true;
    }

    case "glow-outer": {
      const radius = Math.max(1, scaledPx(num(params, "radius", 20), pixelScale, 1));
      const strength = num(params, "strength", 100) / 100;
      const spread = num(params, "spread", 20) / 100;
      const [gr, gg, gb] = parseHexColor(str(params, "color", "#66d9ff"));
      const { distOut } = alphaMasks(src, width, height);
      const maxDist = radius * 1.4;

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const sa = src[i + 3] / 255;
        let ga = 0;
        if (distOut[p] <= maxDist) {
          const innerPlateau = radius * spread * 0.7;
          const d = Math.max(0, distOut[p] - innerPlateau);
          const span = Math.max(1, maxDist - innerPlateau);
          ga = clamp(Math.pow(1 - d / span, 2.1) * strength, 0, 1);
        }
        if (sa <= 0.001 && ga <= 0.001) continue;
        const oa = clamp(sa + ga * (1 - sa), 0, 1);
        out[i] = clampByte((src[i] * sa + gr * ga * (1 - sa)) / (oa || 1));
        out[i + 1] = clampByte((src[i + 1] * sa + gg * ga * (1 - sa)) / (oa || 1));
        out[i + 2] = clampByte((src[i + 2] * sa + gb * ga * (1 - sa)) / (oa || 1));
        out[i + 3] = clampByte(oa * 255);
      }
      return true;
    }

    case "bevel-inner":
    case "bevel-outer": {
      applyBevel(
        src,
        out,
        width,
        height,
        Math.max(1, scaledPx(num(params, "height", 12), pixelScale, 1)),
        scaledPx(num(params, "softness", 2), pixelScale, 0),
        num(params, "angle", -45),
        num(params, "hiOpacity", 80) / 100,
        num(params, "shOpacity", 70) / 100,
        parseHexColor(str(params, "hiColor", "#ffffff")),
        parseHexColor(str(params, "shColor", "#000000")),
        id === "bevel-outer",
      );
      return true;
    }

    case "emboss": {
      const hRadius = scaledPx(num(params, "height", 3), pixelScale, 1);
      const amount = num(params, "amount", 150) / 100;
      const angle = num(params, "angle", -45);
      const surface = str(params, "surface", "gray");
      const bump = computeBumpLighting(src, width, height, hRadius, 0.4, angle);

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const a = src[i + 3];
        if (a === 0) continue;
        const b = bump[p] * amount * 160;
        if (surface === "preserve") {
          out[i] = clampByte(src[i] + b);
          out[i + 1] = clampByte(src[i + 1] + b);
          out[i + 2] = clampByte(src[i + 2] + b);
        } else {
          const v = clampByte(128 + b);
          out[i] = out[i + 1] = out[i + 2] = v;
        }
        out[i + 3] = a;
      }
      return true;
    }

    case "relief": {
      const hRadius = scaledPx(num(params, "height", 3), pixelScale, 1);
      const amount = num(params, "amount", 160) / 100;
      const angle = num(params, "angle", -45);
      const smooth = scaledPx(num(params, "smoothness", 1), pixelScale, 0);
      const bump = computeBumpLighting(src, width, height, hRadius, smooth, angle);

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const a = src[i + 3];
        if (a === 0) continue;
        const delta = bump[p] * amount * 135;
        out[i] = clampByte(src[i] + delta);
        out[i + 1] = clampByte(src[i + 1] + delta);
        out[i + 2] = clampByte(src[i + 2] + delta);
        out[i + 3] = a;
      }
      return true;
    }

    case "relief-hq": {
      const depth = Math.max(2, scaledPx(num(params, "depth", 14), pixelScale, 2));
      const angleRad = (num(params, "angle", -45) * Math.PI) / 180;
      const smooth = Math.max(1, scaledPx(num(params, "smoothness", 4), pixelScale, 1));
      const gloss = num(params, "gloss", 80) / 100;
      const hiOp = num(params, "hiOpacity", 85) / 100;
      const shOp = num(params, "shOpacity", 60) / 100;

      const { distIn } = alphaMasks(src, width, height);
      const dome = new Float32Array(width * height);
      for (let p = 0; p < width * height; p++) {
        const t = clamp(distIn[p] / depth, 0, 1);
        dome[p] = src[p * 4 + 3] > 0 ? Math.sin(t * Math.PI * 0.5) : 0;
      }
      const hf = blurScalar(dome, width, height, smooth);
      const lx = Math.cos(angleRad);
      const ly = Math.sin(angleRad);
      const lz = 0.65;

      for (let y = 0; y < height; y++) {
        const ym = Math.max(0, y - 1);
        const yp = Math.min(height - 1, y + 1);
        for (let x = 0; x < width; x++) {
          const p = y * width + x;
          const i = p * 4;
          const a = src[i + 3];
          if (a === 0) continue;
          const gx = (hf[y * width + Math.min(width - 1, x + 1)] - hf[y * width + Math.max(0, x - 1)]) * 2.5;
          const gy = (hf[yp * width + x] - hf[ym * width + x]) * 2.5;
          const nz = 1 / Math.hypot(gx, gy, 1);
          const nx = -gx * nz;
          const ny = -gy * nz;
          const diff = nx * lx + ny * ly + nz * lz;
          const specular = Math.pow(clamp(diff, 0, 1), 16) * gloss * hiOp;
          const sideLight = -(gx * lx + gy * ly);

          let r = src[i];
          let g = src[i + 1];
          let b = src[i + 2];
          if (sideLight > 0) {
            const k = clamp(sideLight, 0, 1) * hiOp * 0.65;
            r = r + (255 - r) * k;
            g = g + (255 - g) * k;
            b = b + (255 - b) * k;
          } else {
            const k = clamp(-sideLight, 0, 1) * shOp * 0.7;
            r *= 1 - k;
            g *= 1 - k;
            b *= 1 - k;
          }
          r += 255 * specular;
          g += 255 * specular;
          b += 255 * specular;
          out[i] = clampByte(r);
          out[i + 1] = clampByte(g);
          out[i + 2] = clampByte(b);
          out[i + 3] = a;
        }
      }
      return true;
    }

    case "waterdrop-rounded": {
      const depth = Math.max(2, scaledPx(num(params, "depth", 14), pixelScale, 2));
      const angleRad = (num(params, "angle", -50) * Math.PI) / 180;
      const gloss = num(params, "gloss", 90) / 100;
      const clarity = num(params, "clarity", 70) / 100;
      const shadowOp = num(params, "shadow", 45) / 100;
      const tintBlend = num(params, "tint", 25) / 100;

      const { distIn, distOut } = alphaMasks(src, width, height);
      const dome = new Float32Array(width * height);
      for (let p = 0; p < width * height; p++) {
        if (src[p * 4 + 3] === 0) continue;
        const u = clamp(1 - distIn[p] / depth, 0, 1);
        dome[p] = Math.sqrt(Math.max(0, 1 - u * u));
      }
      const hf = blurScalar(dome, width, height, Math.max(1, depth * 0.25));
      const lx = Math.cos(angleRad);
      const ly = Math.sin(angleRad);
      const dropDx = -lx * Math.max(2, depth * 0.3);
      const dropDy = -ly * Math.max(2, depth * 0.3);

      for (let y = 0; y < height; y++) {
        const ym = Math.max(0, y - 1);
        const yp = Math.min(height - 1, y + 1);
        for (let x = 0; x < width; x++) {
          const p = y * width + x;
          const i = p * 4;
          const a = src[i + 3];
          if (a > 0) {
            const gx = (hf[y * width + Math.min(width - 1, x + 1)] - hf[y * width + Math.max(0, x - 1)]) * 3.0;
            const gy = (hf[yp * width + x] - hf[ym * width + x]) * 3.0;
            const rim = clamp(1 - distIn[p] / Math.max(2, depth * 0.45), 0, 1);
            const lit = clamp(-(gx * lx + gy * ly), -1, 1);
            const spec = Math.pow(clamp(lit * 0.9 + 0.25, 0, 1), 10) * gloss;
            const caustic = Math.pow(clamp(-lit, 0, 1), 2) * 0.35;
            const baseR = src[i] * tintBlend + 225 * (1 - tintBlend);
            const baseG = src[i + 1] * tintBlend + 240 * (1 - tintBlend);
            const baseB = src[i + 2] * tintBlend + 255 * (1 - tintBlend);

            const r = baseR * (1 - rim * 0.35 + caustic) + 255 * spec;
            const g = baseG * (1 - rim * 0.3 + caustic) + 255 * spec;
            const b = baseB * (1 - rim * 0.22 + caustic) + 255 * spec;
            const innerAlpha = clamp((1 - clarity * 0.68) + rim * 0.55 + spec * 0.85, 0.16, 1) * (a / 255);
            out[i] = clampByte(r);
            out[i + 1] = clampByte(g);
            out[i + 2] = clampByte(b);
            out[i + 3] = clampByte(innerAlpha * 255);
          } else if (distOut[p] <= depth * 0.85) {
            // Soft offset cast shadow beneath droplet.
            const sx = clamp(Math.round(x - dropDx), 0, width - 1);
            const sy = clamp(Math.round(y - dropDy), 0, height - 1);
            const srcUnder = src[(sy * width + sx) * 4 + 3] / 255;
            if (srcUnder > 0) {
              const falloff = clamp(1 - distOut[p] / (depth * 0.85), 0, 1);
              out[i] = 12;
              out[i + 1] = 20;
              out[i + 2] = 32;
              out[i + 3] = clampByte(srcUnder * falloff * shadowOp * 255);
            }
          }
        }
      }
      return true;
    }

    case "satin": {
      const dist = scaledPx(num(params, "distance", 14), pixelScale, 1);
      const rad = (num(params, "angle", 25) * Math.PI) / 180;
      const blurSize = scaledPx(num(params, "blurSize", 12), pixelScale, 0);
      const [sr, sg, sb] = parseHexColor(str(params, "color", "#1d1b26"));
      const opacity = num(params, "opacity", 65) / 100;
      const invert = bool(params, "invert", false);

      const dx = Math.cos(rad) * dist;
      const dy = Math.sin(rad) * dist;
      const alphaPre = new Float32Array(width * height);
      for (let i = 0; i < width * height; i++) alphaPre[i] = src[i * 4 + 3] / 255;
      const softA = blurSize > 0.4 ? blurScalar(alphaPre, width, height, blurSize * 0.5) : alphaPre;
      const sampleA = (x: number, y: number) =>
        x < 0 || y < 0 || x >= width || y >= height ? 0 : softA[Math.round(y) * width + Math.round(x)];

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const a = src[i + 3];
          if (a === 0) continue;
          const a1 = sampleA(x - dx, y - dy);
          const a2 = sampleA(x + dx, y + dy);
          let satin = Math.abs(a1 - a2);
          if (invert) satin = 1 - satin;
          const k = clamp(satin, 0, 1) * opacity;
          out[i] = clampByte(src[i] * (1 - k) + sr * k);
          out[i + 1] = clampByte(src[i + 1] * (1 - k) + sg * k);
          out[i + 2] = clampByte(src[i + 2] * (1 - k) + sb * k);
          out[i + 3] = a;
        }
      }
      return true;
    }

    case "drop-shadow": {
      const radius = scaledPx(num(params, "radius", 14), pixelScale, 0);
      const distance = scaledPx(num(params, "distance", 18), pixelScale, 0);
      const rad = (num(params, "angle", 45) * Math.PI) / 180;
      const [sr, sg, sb] = parseHexColor(str(params, "color", "#000000"));
      const opacity = num(params, "opacity", 60) / 100;
      const keepOriginal = bool(params, "keepOriginal", true);
      const ox = Math.cos(rad) * distance;
      const oy = Math.sin(rad) * distance;

      const alphaMask = new Float32Array(width * height);
      for (let i = 0; i < width * height; i++) alphaMask[i] = src[i * 4 + 3] / 255;
      const blurredMask = radius > 0.4 ? blurScalar(alphaMask, width, height, radius * 0.55) : alphaMask;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const sx = Math.round(x - ox);
          const sy = Math.round(y - oy);
          const shA =
            sx >= 0 && sy >= 0 && sx < width && sy < height
              ? clamp(blurredMask[sy * width + sx] * opacity, 0, 1)
              : 0;
          const i = (y * width + x) * 4;
          const origA = keepOriginal ? src[i + 3] / 255 : 0;
          const oa = clamp(origA + shA * (1 - origA), 0, 1);
          if (oa <= 0.001) continue;
          out[i] = clampByte((src[i] * origA + sr * shA * (1 - origA)) / oa);
          out[i + 1] = clampByte((src[i + 1] * origA + sg * shA * (1 - origA)) / oa);
          out[i + 2] = clampByte((src[i + 2] * origA + sb * shA * (1 - origA)) / oa);
          out[i + 3] = clampByte(oa * 255);
        }
      }
      return true;
    }

    case "extrude-parallel":
      applyExtrude(src, out, width, height, params, ctx, false);
      return true;

    case "extrude-perspective":
      applyExtrude(src, out, width, height, params, ctx, true);
      return true;

    case "watercolor": {
      const brush = Math.max(1, scaledPx(num(params, "brushSize", 4), pixelScale, 1));
      const edgeDark = num(params, "edgeDarkness", 45) / 100;
      const grain = num(params, "paperGrain", 30) / 100;
      const richness = num(params, "richness", 20);
      const seed = num(params, "seed", 55);

      const pre = toPremultiplied(src);
      const wash = blurPremultiplied(pre, width, height, brush * 0.85, true);
      const sharp = blurPremultiplied(pre, width, height, brush * 0.3, true);
      const washBytes = new Uint8ClampedArray(src.length);
      fromPremultiplied(wash, washBytes);
      const sharpBytes = new Uint8ClampedArray(src.length);
      fromPremultiplied(sharp, sharpBytes);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const a = src[i + 3];
          if (a === 0) continue;
          const lumW = 0.2126 * washBytes[i] + 0.7152 * washBytes[i + 1] + 0.0722 * washBytes[i + 2];
          const lumS = 0.2126 * sharpBytes[i] + 0.7152 * sharpBytes[i + 1] + 0.0722 * sharpBytes[i + 2];
          const edgeDiff = clamp(Math.abs(lumW - lumS) / 42, 0, 1) * edgeDark;
          const paper = (fbm2D((x * 0.14) / pixelScale, (y * 0.14) / pixelScale, 3, seed) - 0.5) * grain * 48;
          let r = washBytes[i] * (1 - edgeDiff * 0.45) + paper;
          let g = washBytes[i + 1] * (1 - edgeDiff * 0.45) + paper;
          let b = washBytes[i + 2] * (1 - edgeDiff * 0.45) + paper;
          if (richness !== 0) {
            const [h, s, l] = rgbToHsl(r, g, b);
            const ns = richness >= 0 ? s + (1 - s) * (richness / 100) : s * (1 + richness / 100);
            [r, g, b] = hslToRgb(h, clamp(ns, 0, 1), l);
          }
          out[i] = clampByte(r);
          out[i + 1] = clampByte(g);
          out[i + 2] = clampByte(b);
          out[i + 3] = a;
        }
      }
      return true;
    }

    case "background-removal": {
      const sampleMode = str(params, "sampleMode", "auto");
      const [customR, customG, customB] = parseHexColor(str(params, "targetColor", "#ffffff"));
      const tol = (num(params, "tolerance", 24) / 100) * 260;
      const feather = scaledPx(num(params, "feather", 2), pixelScale, 0);
      const contiguous = bool(params, "contiguous", true);
      const defringe = bool(params, "defringe", true);

      let bgR = customR;
      let bgG = customG;
      let bgB = customB;
      if (sampleMode === "white") {
        bgR = bgG = bgB = 255;
      } else if (sampleMode === "black") {
        bgR = bgG = bgB = 0;
      } else if (sampleMode === "auto") {
        // Sample opaque border pixels around the perimeter to identify dominant backdrop color.
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let x = 0; x < width; x++) {
          for (const y of [0, height - 1]) {
            const i = (y * width + x) * 4;
            if (src[i + 3] > 20) {
              sr += src[i];
              sg += src[i + 1];
              sb += src[i + 2];
              count++;
            }
          }
        }
        for (let y = 1; y < height - 1; y++) {
          for (const x of [0, width - 1]) {
            const i = (y * width + x) * 4;
            if (src[i + 3] > 20) {
              sr += src[i];
              sg += src[i + 1];
              sb += src[i + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          bgR = sr / count;
          bgG = sg / count;
          bgB = sb / count;
        } else {
          bgR = bgG = bgB = 255;
        }
      }

      const softBand = Math.max(12, feather * 14);
      const colorDist = (i: number) =>
        Math.hypot(src[i] - bgR, src[i + 1] - bgG, src[i + 2] - bgB);

      const removed = new Float32Array(width * height); // 0 = keep foreground, 1 = fully removed
      if (contiguous) {
        const visited = new Uint8Array(width * height);
        const queue = new Int32Array(width * height);
        let head = 0;
        let tail = 0;
        const tryPush = (p: number) => {
          if (visited[p]) return;
          visited[p] = 1;
          const i = p * 4;
          const a = src[i + 3];
          if (a <= 15 || colorDist(i) <= tol + softBand) {
            queue[tail++] = p;
          }
        };
        for (let x = 0; x < width; x++) {
          tryPush(x);
          if (height > 1) tryPush((height - 1) * width + x);
        }
        for (let y = 1; y < height - 1; y++) {
          tryPush(y * width);
          if (width > 1) tryPush(y * width + width - 1);
        }
        while (head < tail) {
          const p = queue[head++];
          const i = p * 4;
          const d = src[i + 3] <= 15 ? 0 : colorDist(i);
          removed[p] = d <= tol ? 1 : clamp(1 - (d - tol) / softBand, 0, 1);
          if (d > tol) continue; // border feather doesn't flood deeper into foreground
          const x = p % width;
          const y = (p - x) / width;
          if (x > 0) tryPush(p - 1);
          if (x + 1 < width) tryPush(p + 1);
          if (y > 0) tryPush(p - width);
          if (y + 1 < height) tryPush(p + width);
        }
      } else {
        for (let p = 0; p < width * height; p++) {
          const i = p * 4;
          const d = src[i + 3] <= 15 ? 0 : colorDist(i);
          removed[p] = d <= tol ? 1 : clamp(1 - (d - tol) / softBand, 0, 1);
        }
      }

      const matte = new Float32Array(width * height);
      for (let p = 0; p < width * height; p++) matte[p] = 1 - removed[p];
      const smoothedMatte = feather > 0.35 ? blurScalar(matte, width, height, feather * 0.45) : matte;

      for (let p = 0; p < width * height; p++) {
        const i = p * 4;
        const a = src[i + 3];
        if (a === 0) continue;
        const keep = clamp(contiguous && removed[p] === 0 ? Math.min(1, smoothedMatte[p] * 1.1) : smoothedMatte[p], 0, 1);
        const na = clampByte(a * keep);
        if (na === 0) {
          out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
          continue;
        }
        let r = src[i];
        let g = src[i + 1];
        let b = src[i + 2];
        if (defringe && keep < 0.92 && keep > 0.05) {
          // Reverse backdrop color contamination at semi-transparent rim.
          r = clamp((r - bgR * (1 - keep)) / keep, 0, 255);
          g = clamp((g - bgG * (1 - keep)) / keep, 0, 255);
          b = clamp((b - bgB * (1 - keep)) / keep, 0, 255);
        }
        out[i] = clampByte(r);
        out[i + 1] = clampByte(g);
        out[i + 2] = clampByte(b);
        out[i + 3] = na;
      }
      return true;
    }

    case "anime-background": {
      const theme = str(params, "theme", "daylight");
      const simplify = scaledPx(num(params, "simplify", 4), pixelScale, 0.5);
      const vibrance = num(params, "vibrance", 55) / 100;
      const bloom = num(params, "bloom", 45) / 100;
      const edgeInk = num(params, "edgeInk", 25) / 100;
      const warmth = num(params, "warmth", 10) / 100;

      const pre = toPremultiplied(src);
      const flatPre = blurPremultiplied(pre, width, height, simplify, true);
      const flatBytes = new Uint8ClampedArray(src.length);
      fromPremultiplied(flatPre, flatBytes);

      const lum = new Float32Array(width * height);
      const hiBuf = new Float32Array(src.length);
      for (let i = 0; i < width * height; i++) {
        const p = i * 4;
        const l = 0.2126 * flatBytes[p] + 0.7152 * flatBytes[p + 1] + 0.0722 * flatBytes[p + 2];
        lum[i] = l;
        const glow = l > 155 ? (l - 155) / 100 : 0;
        hiBuf[p] = flatBytes[p] * glow;
        hiBuf[p + 1] = flatBytes[p + 1] * glow;
        hiBuf[p + 2] = flatBytes[p + 2] * glow;
        hiBuf[p + 3] = glow * 255;
      }
      const bloomBuf = bloom > 0.02 ? blurPremultiplied(hiBuf, width, height, scaledPx(10, pixelScale, 1), true) : hiBuf;

      for (let y = 0; y < height; y++) {
        const yp = Math.min(height - 1, y + 1);
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          const i = idx * 4;
          const a = src[i + 3];
          if (a === 0) continue;
          const xp = Math.min(width - 1, x + 1);
          const edge = Math.abs(lum[idx] - lum[y * width + xp]) + Math.abs(lum[idx] - lum[yp * width + x]);
          const ink = clamp((edge - 24) / 70, 0, 1) * edgeInk;

          let r = flatBytes[i];
          let g = flatBytes[i + 1];
          let b = flatBytes[i + 2];
          const [h, s, l] = rgbToHsl(r, g, b);
          let nh = h;
          let ns = clamp(s + (1 - s) * vibrance * 0.65, 0, 1);
          let nl = clamp(l * 1.04 + (l > 0.65 ? 0.04 : -0.02), 0, 1);

          if (theme === "sunset") {
            nh = h + ((h > 160 && h < 260 ? -28 : 8));
            r = hslToRgb(nh, ns, nl)[0] + 22;
            g = hslToRgb(nh, ns, nl)[1] + 6;
            b = hslToRgb(nh, ns, nl)[2] - 18;
          } else if (theme === "night") {
            nh = h > 30 && h < 190 ? h + 20 : h;
            nl = clamp(l * 0.78 + (l > 0.8 ? 0.16 : 0), 0, 1);
            [r, g, b] = hslToRgb(nh, clamp(ns * 1.15, 0, 1), nl);
            b += 18;
          } else if (theme === "spring") {
            nl = clamp(l * 0.92 + 0.08, 0, 1);
            [r, g, b] = hslToRgb(nh, clamp(ns * 0.9, 0, 1), nl);
          } else {
            // Daylight sky: cooler cyan-blues, richer greens, lifted sunlight.
            if (h > 180 && h < 250) ns = clamp(ns + 0.12, 0, 1);
            [r, g, b] = hslToRgb(nh, ns, nl);
          }

          r += warmth * 35 + (bloomBuf[i] / 255) * 180 * bloom;
          g += warmth * 10 + (bloomBuf[i + 1] / 255) * 165 * bloom;
          b += -warmth * 30 + (bloomBuf[i + 2] / 255) * 145 * bloom;

          r *= 1 - ink * 0.7;
          g *= 1 - ink * 0.7;
          b *= 1 - ink * 0.6;
          out[i] = clampByte(r);
          out[i + 1] = clampByte(g);
          out[i + 2] = clampByte(b);
          out[i + 3] = a;
        }
      }
      return true;
    }

    default:
      return false;
  }
}
