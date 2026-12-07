// Smudge and blur. Unlike the brushes they rework the paint already on a layer, one
// round dab at a time along the pointer's path.
import type { Rect, StrokePoint } from "./brushEngine";

export type EffectKind = "smudge" | "blur";

export interface Effect {
  add: (point: StrokePoint) => void;
  /** The part of the canvas changed so far, or null if none of it. */
  bounds: () => Rect | null;
  /** The part changed since this was last asked. */
  takeDirty: () => Rect | null;
}

/**
 * Pixels as premultiplied colour, so that see-through pixels, which have no real
 * colour, don't tint their neighbours when mixed.
 */
function premultiply(data: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    out[i] = data[i] * alpha;
    out[i + 1] = data[i + 1] * alpha;
    out[i + 2] = data[i + 2] * alpha;
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** Writes a premultiplied pixel back in the canvas's own form. */
function store(data: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number) {
  const scale = a > 0 ? 255 / a : 0;
  data[i] = r * scale;
  data[i + 1] = g * scale;
  data[i + 2] = b * scale;
  data[i + 3] = a;
}

/** Averages each pixel with those up to `reach` away along one direction. */
function boxPass(
  source: Float32Array,
  lines: number,
  length: number,
  lineStep: number,
  pixelStep: number,
  reach: number,
): Float32Array {
  const out = new Float32Array(source.length);
  for (let line = 0; line < lines; line++) {
    const start = line * lineStep;
    for (let channel = 0; channel < 4; channel++) {
      const at = (n: number) => source[start + n * pixelStep + channel];
      // A running total, so a wide blur costs no more than a narrow one.
      let total = 0;
      let count = 0;
      for (let n = 0; n <= Math.min(reach, length - 1); n++) {
        total += at(n);
        count++;
      }
      for (let n = 0; n < length; n++) {
        out[start + n * pixelStep + channel] = total / count;
        if (n + reach + 1 < length) {
          total += at(n + reach + 1);
          count++;
        }
        if (n - reach >= 0) {
          total -= at(n - reach);
          count--;
        }
      }
    }
  }
  return out;
}

export function createEffect(
  context: CanvasRenderingContext2D,
  /** `strength` is 0 to 1. */
  { kind, size, strength }: { kind: EffectKind; size: number; strength: number },
): Effect {
  const { width: canvasWidth, height: canvasHeight } = context.canvas;
  const side = Math.max(3, Math.round(size));
  const radius = side / 2;

  // How strongly each pixel of a dab is affected: fully in the middle, fading out.
  const mask = new Float32Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const distance = Math.hypot(x + 0.5 - radius, y + 0.5 - radius) / radius;
      mask[y * side + x] = Math.min(1, Math.max(0, (1 - distance) * 2));
    }
  }

  // Smudging needs close dabs to look like one smear; blurring doesn't.
  const spacing = Math.max(1, side * (kind === "smudge" ? 0.05 : 0.15));
  /** The paint being dragged along by the smudge, and which of it is set yet. */
  const carried = new Float32Array(side * side * 4);
  const holding = new Uint8Array(side * side);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let recent: [number, number, number, number] | null = null;

  const dab = (centreX: number, centreY: number) => {
    const left = Math.round(centreX - radius);
    const top = Math.round(centreY - radius);
    const x0 = Math.max(0, left);
    const y0 = Math.max(0, top);
    const width = Math.min(canvasWidth, left + side) - x0;
    const height = Math.min(canvasHeight, top + side) - y0;
    if (width <= 0 || height <= 0) return;

    const image = context.getImageData(x0, y0, width, height);
    const { data } = image;

    // For a blur, the surroundings are needed too.
    let blurred: Float32Array | null = null;
    let sampleX = 0;
    let sampleY = 0;
    let sampleWidth = 0;
    if (kind === "blur") {
      const reach = Math.max(1, Math.round(side * 0.06));
      sampleX = Math.max(0, x0 - reach);
      sampleY = Math.max(0, y0 - reach);
      sampleWidth = Math.min(canvasWidth, x0 + width + reach) - sampleX;
      const sampleHeight = Math.min(canvasHeight, y0 + height + reach) - sampleY;
      const around = context.getImageData(sampleX, sampleY, sampleWidth, sampleHeight);
      const across = boxPass(
        premultiply(around.data),
        sampleHeight,
        sampleWidth,
        sampleWidth * 4,
        4,
        reach,
      );
      blurred = boxPass(across, sampleWidth, sampleHeight, 4, sampleWidth * 4, reach);
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const spot = (y0 - top + y) * side + (x0 - left + x);
        if (mask[spot] === 0) continue;
        const i = (y * width + x) * 4;
        const alpha = data[i + 3];
        const r = (data[i] * alpha) / 255;
        const g = (data[i + 1] * alpha) / 255;
        const b = (data[i + 2] * alpha) / 255;

        let from: Float32Array = carried;
        let at = spot * 4;
        if (blurred) {
          from = blurred;
          at = ((y0 - sampleY + y) * sampleWidth + (x0 - sampleX + x)) * 4;
        } else if (!holding[spot]) {
          // The first touch only picks the paint up.
          carried.set([r, g, b, alpha], at);
          holding[spot] = 1;
          continue;
        }

        const mix = mask[spot] * strength;
        const newR = r + (from[at] - r) * mix;
        const newG = g + (from[at + 1] - g) * mix;
        const newB = b + (from[at + 2] - b) * mix;
        const newAlpha = alpha + (from[at + 3] - alpha) * mix;
        store(data, i, newR, newG, newB, newAlpha);

        if (!blurred) {
          carried[at] = newR;
          carried[at + 1] = newG;
          carried[at + 2] = newB;
          carried[at + 3] = newAlpha;
        }
      }
    }
    context.putImageData(image, x0, y0);

    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x0 + width);
    maxY = Math.max(maxY, y0 + height);
    recent = [
      Math.min(recent?.[0] ?? x0, x0),
      Math.min(recent?.[1] ?? y0, y0),
      Math.max(recent?.[2] ?? x0 + width, x0 + width),
      Math.max(recent?.[3] ?? y0 + height, y0 + height),
    ];
  };

  let last: StrokePoint | null = null;
  let untilNext = 0;

  return {
    add: (point) => {
      const from = last;
      last = point;
      if (!from) {
        dab(point.x, point.y);
        untilNext = spacing;
        return;
      }
      const dx = point.x - from.x;
      const dy = point.y - from.y;
      const distance = Math.hypot(dx, dy);
      if (distance === 0) return;
      let along = untilNext;
      for (; along <= distance; along += spacing) {
        dab(from.x + (dx * along) / distance, from.y + (dy * along) / distance);
      }
      untilNext = along - distance;
    },
    takeDirty: () => {
      if (!recent) return null;
      const [x, y, right, bottom] = recent;
      recent = null;
      return { x, y, width: right - x, height: bottom - y };
    },
    bounds: () =>
      maxX > minX ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null,
  };
}
