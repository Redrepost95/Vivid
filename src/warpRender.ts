// Redraws pixels from a rectangle onto a deformed grid. Moving, scaling, perspective
// and mesh warps are all just different grids.

export type Interpolation = "nearest" | "average" | "bilinear" | "bicubic" | "lanczos2" | "lanczos3";

export const INTERPOLATIONS: { value: Interpolation; label: string }[] = [
  { value: "nearest", label: "Nearest Neighbor (Pixel)" },
  { value: "average", label: "Color Average (Pixel)" },
  { value: "bilinear", label: "Bilinear (Normal)" },
  { value: "bicubic", label: "Bicubic (Sharp)" },
  { value: "lanczos2", label: "Lanczos 2 (Sharp)" },
  { value: "lanczos3", label: "Lanczos 3 (Sharp)" },
];

export interface Point {
  x: number;
  y: number;
}

export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where each vertex of an evenly divided frame has moved to, row by row. */
export interface Grid {
  columns: number;
  rows: number;
  /** (columns + 1) × (rows + 1) points. */
  points: Point[];
}

interface Kernel {
  radius: number;
  weight: (distance: number) => number;
}

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const lanczos = (a: number): Kernel => ({
  radius: a,
  weight: (d) => (Math.abs(d) < a ? sinc(d) * sinc(d / a) : 0),
});

const KERNELS: Record<"bilinear" | "bicubic" | "lanczos2" | "lanczos3", Kernel> = {
  bilinear: { radius: 1, weight: (d) => Math.max(0, 1 - Math.abs(d)) },
  // Catmull-Rom.
  bicubic: {
    radius: 2,
    weight: (d) => {
      const x = Math.abs(d);
      if (x < 1) return 1.5 * x * x * x - 2.5 * x * x + 1;
      return x < 2 ? -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2 : 0;
    },
  },
  lanczos2: lanczos(2),
  lanczos3: lanczos(3),
};

/** Writes the source's colour around (sx, sy) to `out` at `o`. (0.5, 0.5) is a pixel centre. */
type Sampler = (sx: number, sy: number, out: Uint8ClampedArray, o: number) => void;

/** How many positions between two pixels the filter weights are worked out for. */
const PHASES = 256;

/**
 * Blends a square of source pixels, in premultiplied colour so that see-through ones
 * don't tint edges. Anything outside the source counts as see-through. The weights are
 * looked up rather than recalculated, which is what makes the sharp filters bearable.
 */
function filtered({ data, width, height }: ImageData, { radius, weight }: Kernel): Sampler {
  const taps = radius * 2;
  const table = new Float64Array(PHASES * taps);
  for (let phase = 0; phase < PHASES; phase++) {
    let total = 0;
    for (let n = 0; n < taps; n++) {
      const value = weight(phase / PHASES - (n - radius + 1));
      table[phase * taps + n] = value;
      total += value;
    }
    for (let n = 0; n < taps; n++) table[phase * taps + n] /= total;
  }

  return (sx, sy, out, o) => {
    const x = sx - 0.5;
    const y = sy - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const across = ((x - x0) * PHASES) | 0;
    const down = ((y - y0) * PHASES) | 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let j = 0; j < taps; j++) {
      const row = y0 - radius + 1 + j;
      const wy = table[down * taps + j];
      if (row < 0 || row >= height || wy === 0) continue;
      for (let i = 0; i < taps; i++) {
        const column = x0 - radius + 1 + i;
        if (column < 0 || column >= width) continue;
        const p = (row * width + column) * 4;
        const alpha = data[p + 3] * table[across * taps + i] * wy;
        r += data[p] * alpha;
        g += data[p + 1] * alpha;
        b += data[p + 2] * alpha;
        a += alpha;
      }
    }
    if (a <= 0.5) return;
    out[o] = r / a;
    out[o + 1] = g / a;
    out[o + 2] = b / a;
    out[o + 3] = a;
  };
}

function nearest({ data, width, height }: ImageData): Sampler {
  return (sx, sy, out, o) => {
    const x = Math.floor(sx);
    const y = Math.floor(sy);
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = (y * width + x) * 4;
    out[o] = data[p];
    out[o + 1] = data[p + 1];
    out[o + 2] = data[p + 2];
    out[o + 3] = data[p + 3];
  };
}

/** Sub-pixel offsets used by "color average". */
const AVERAGE = [0.125, 0.375, 0.625, 0.875];

/** Reads `frame` as if it were tiled endlessly. */
function tiled(sample: Sampler, frame: Frame): Sampler {
  const wrap = (value: number, start: number, size: number) =>
    start + ((((value - start) % size) + size) % size);
  return (sx, sy, out, o) =>
    sample(wrap(sx, frame.x, frame.width), wrap(sy, frame.y, frame.height), out, o);
}

/**
 * Draws `frame` of `source` as deformed by `grid` into `target`, which may be smaller
 * than the source by `scale` for a quicker preview. With `repeat` above one, the grid
 * holds that many copies of the frame across and down.
 */
export function renderWarp(
  source: ImageData,
  frame: Frame,
  grid: Grid,
  target: ImageData,
  scale: number,
  interpolation: Interpolation,
  repeat: Point = { x: 1, y: 1 },
): void {
  const { columns, rows, points } = grid;
  const { data: out, width, height } = target;
  const plain =
    interpolation === "nearest" || interpolation === "average"
      ? nearest(source)
      : filtered(source, KERNELS[interpolation]);
  const sample = repeat.x > 1 || repeat.y > 1 ? tiled(plain, frame) : plain;
  /** The sixteen samples "color average" blends. */
  const spots = new Uint8ClampedArray(64);

  const from = (i: number, j: number): Point => ({
    x: frame.x + (frame.width * repeat.x * i) / columns,
    y: frame.y + (frame.height * repeat.y * j) / rows,
  });
  const to = (i: number, j: number): Point => {
    const p = points[j * (columns + 1) + i];
    return { x: p.x * scale, y: p.y * scale };
  };

  const triangle = (d: Point[], s: Point[]) => {
    const [a, b, c] = d;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-9) return;
    // How the source position changes per step across and down the output.
    const dux = (c.y - a.y) / area;
    const duy = (a.x - c.x) / area;
    const dvx = (a.y - b.y) / area;
    const dvy = (b.x - a.x) / area;
    const ex = s[1].x - s[0].x;
    const ey = s[1].y - s[0].y;
    const fx = s[2].x - s[0].x;
    const fy = s[2].y - s[0].y;

    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - a.x;
        const py = y + 0.5 - a.y;
        const u = px * dux + py * duy;
        const v = px * dvx + py * dvy;
        if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue;

        // Source pixels are in full size; only the output may be scaled down.
        const o = (y * width + x) * 4;
        if (interpolation !== "average") {
          sample(s[0].x + u * ex + v * fx, s[0].y + u * ey + v * fy, out, o);
          continue;
        }
        spots.fill(0);
        let spot = 0;
        for (const oy of AVERAGE) {
          for (const ox of AVERAGE) {
            const su = u + (ox - 0.5) * dux + (oy - 0.5) * duy;
            const sv = v + (ox - 0.5) * dvx + (oy - 0.5) * dvy;
            sample(s[0].x + su * ex + sv * fx, s[0].y + su * ey + sv * fy, spots, spot);
            spot += 4;
          }
        }
        let red = 0;
        let green = 0;
        let blue = 0;
        let opacity = 0;
        for (let n = 0; n < 64; n += 4) {
          red += spots[n] * spots[n + 3];
          green += spots[n + 1] * spots[n + 3];
          blue += spots[n + 2] * spots[n + 3];
          opacity += spots[n + 3];
        }
        if (opacity === 0) continue;
        out[o] = red / opacity;
        out[o + 1] = green / opacity;
        out[o + 2] = blue / opacity;
        out[o + 3] = opacity / 16;
      }
    }
  };

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      triangle([to(i, j), to(i + 1, j), to(i, j + 1)], [from(i, j), from(i + 1, j), from(i, j + 1)]);
      triangle(
        [to(i + 1, j + 1), to(i, j + 1), to(i + 1, j)],
        [from(i + 1, j + 1), from(i, j + 1), from(i + 1, j)],
      );
    }
  }
}
