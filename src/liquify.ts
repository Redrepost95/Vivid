// The liquify pen. It never smears pixels directly: it keeps how far away in the
// untouched picture each spot's colour comes from, and redraws from that. So warps
// don't get blurrier each time, and "revert" can undo them by hand.
//
// To stay quick with huge brushes, those distances are only kept every few pixels (a
// warp changes smoothly, so the ones between are worked out while drawing), the picture
// is redrawn once per screen frame however often the pointer reports in, and while a very
// big area is moving only every other pixel is worked out, sharpened on letting go.
import type { Rect, StrokePoint } from "./brushEngine";

export type LiquifyMode = "push" | "shrink" | "enlarge" | "smooth" | "revert";

/** Pixels between the points where the warp is kept. */
const CELL = 2;
/** A redraw of more pixels than this is done roughly while the pointer is down. */
const ROUGH_ABOVE = 120_000;

/** One layer's warp so far. It lasts until something else changes that layer. */
export interface LiquifySession {
  width: number;
  height: number;
  /** The layer's pixels before any warping, also seen as one number per pixel. */
  source: Uint8ClampedArray;
  whole: Uint32Array;
  /** The grid of points, each CELL pixels apart. */
  columns: number;
  rows: number;
  /** Per grid point: where to read from, relative to itself, in pixels. */
  dx: Float32Array;
  dy: Float32Array;
  /** Kept between redraws, so each one needn't make its own. */
  scratch: ImageData | null;
}

export function createLiquifySession(context: CanvasRenderingContext2D): LiquifySession {
  const { width, height } = context.canvas;
  const source = context.getImageData(0, 0, width, height).data;
  // One more point than needed, so every pixel has one on each side of it.
  const columns = Math.floor((width - 1) / CELL) + 2;
  const rows = Math.floor((height - 1) / CELL) + 2;
  return {
    width,
    height,
    source,
    whole: new Uint32Array(source.buffer),
    columns,
    rows,
    dx: new Float32Array(columns * rows),
    dy: new Float32Array(columns * rows),
    scratch: null,
  };
}

/** Between dabs, as a share of the size. Pushing needs small steps to stay smooth. */
const PUSH_SPACING = 0.04;
const SPACING = 0.1;
/** How far one dab shrinks or enlarges, at full strength. */
const SCALE_STEP = 0.06;

/** Each value averaged with its neighbours up to `reach` away, across then down. */
function smoothed(values: Float32Array, width: number, height: number, reach: number) {
  const pass = (from: Float32Array, lines: number, length: number, line: number, step: number) => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      let total = 0;
      let count = 0;
      for (let n = 0; n <= Math.min(reach, length - 1); n++) {
        total += from[l * line + n * step];
        count++;
      }
      for (let n = 0; n < length; n++) {
        out[l * line + n * step] = total / count;
        if (n + reach + 1 < length) {
          total += from[l * line + (n + reach + 1) * step];
          count++;
        }
        if (n - reach >= 0) {
          total -= from[l * line + (n - reach) * step];
          count--;
        }
      }
    }
    return out;
  };
  return pass(pass(values, height, width, width, 1), width, height, 1, width);
}

/** Copies a rectangle out of a grid. */
function crop(values: Float32Array, fullWidth: number, { x, y, width, height }: Rect) {
  const out = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * fullWidth + x;
    out.set(values.subarray(start, start + width), row * width);
  }
  return out;
}

function paste(
  values: Float32Array,
  fullWidth: number,
  { x, y, width, height }: Rect,
  from: Float32Array,
) {
  for (let row = 0; row < height; row++) {
    values.set(from.subarray(row * width, (row + 1) * width), (y + row) * fullWidth + x);
  }
}

/**
 * Redraws an area of the layer from the untouched picture and the warp. With a `step` of
 * 2, one pixel is worked out for each 2 × 2 block.
 */
function render(
  session: LiquifySession,
  context: CanvasRenderingContext2D,
  area: Rect,
  step = 1,
): void {
  const { width, height, source, whole, columns, dx, dy } = session;
  let image = session.scratch;
  if (!image || image.width < area.width || image.height < area.height) {
    image = session.scratch = context.createImageData(
      Math.max(area.width, image?.width ?? 0),
      Math.max(area.height, image?.height ?? 0),
    );
  }
  const out = image.data;
  const outWhole = new Uint32Array(out.buffer);
  const stride = image.width;

  const first = Math.floor(area.x / CELL);
  const count = Math.floor((area.x + area.width - 1) / CELL) - first + 2;
  /** The warp along the row being drawn, between the grid rows above and below. */
  const rowX = new Float32Array(count);
  const rowY = new Float32Array(count);
  const right = width - 1;
  const bottom = height - 1;

  /** Fills out the block whose first pixel has just been worked out. */
  const spread = (o: number, x: number, y: number) => {
    const wider = x + 1 < area.x + area.width;
    const value = outWhole[o];
    if (wider) outWhole[o + 1] = value;
    if (y + 1 < area.y + area.height) {
      outWhole[o + stride] = value;
      if (wider) outWhole[o + stride + 1] = value;
    }
  };

  for (let y = area.y; y < area.y + area.height; y += step) {
    const above = Math.floor(y / CELL);
    const down = y / CELL - above;
    for (let n = 0, g = above * columns + first; n < count; n++, g++) {
      rowX[n] = dx[g] + (dx[g + columns] - dx[g]) * down;
      rowY[n] = dy[g] + (dy[g + columns] - dy[g]) * down;
    }

    let o = (y - area.y) * stride;
    for (let x = area.x; x < area.x + area.width; x += step, o += step) {
      const n = Math.floor(x / CELL) - first;
      const along = (x % CELL) / CELL;
      const moveX = rowX[n] + (rowX[n + 1] - rowX[n]) * along;
      const moveY = rowY[n] + (rowY[n + 1] - rowY[n]) * along;
      if (moveX === 0 && moveY === 0) {
        // Untouched pixels are copied exactly.
        outWhole[o] = whole[y * width + x];
        if (step > 1) spread(o, x, y);
        continue;
      }
      let sx = x + moveX;
      let sy = y + moveY;
      if (sx < 0) sx = 0;
      else if (sx > right) sx = right;
      if (sy < 0) sy = 0;
      else if (sy > bottom) sy = bottom;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const i00 = y0 * width + x0;
      const i10 = x0 < right ? i00 + 1 : i00;
      const i01 = y0 < bottom ? i00 + width : i00;
      const i11 = i01 + (i10 - i00);
      const p = whole[i00];
      // Flat colour and empty space, which is most of a drawing, need no blending.
      if (p === whole[i10] && p === whole[i01] && p === whole[i11]) {
        outWhole[o] = p;
        if (step > 1) spread(o, x, y);
        continue;
      }
      const fx = sx - x0;
      const fy = sy - y0;
      const a = i00 * 4;
      const b = i10 * 4;
      const c = i01 * 4;
      const d = i11 * 4;
      // Blended by how opaque each is, so see-through pixels don't darken edges.
      const wa = source[a + 3] * (1 - fx) * (1 - fy);
      const wb = source[b + 3] * fx * (1 - fy);
      const wc = source[c + 3] * (1 - fx) * fy;
      const wd = source[d + 3] * fx * fy;
      const alpha = wa + wb + wc + wd;
      if (alpha <= 0) {
        outWhole[o] = 0;
        if (step > 1) spread(o, x, y);
        continue;
      }
      const k = o * 4;
      const per = 1 / alpha;
      out[k] = (source[a] * wa + source[b] * wb + source[c] * wc + source[d] * wd) * per;
      out[k + 1] =
        (source[a + 1] * wa + source[b + 1] * wb + source[c + 1] * wc + source[d + 1] * wd) * per;
      out[k + 2] =
        (source[a + 2] * wa + source[b + 2] * wb + source[c + 2] * wc + source[d + 2] * wd) * per;
      out[k + 3] = alpha;
      if (step > 1) spread(o, x, y);
    }
  }
  context.putImageData(image, area.x, area.y, 0, 0, area.width, area.height);
}

/** What a finished stroke changed, and how to put the warp back or redo it. */
export interface WarpChange {
  area: Rect;
  restore: () => void;
  reapply: () => void;
  bytes: number;
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };
const nothing = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

/** A box cut down to a width and height, or null if none of it is inside. */
function within(box: Box, width: number, height: number): Rect | null {
  const x = Math.max(0, Math.floor(box.minX));
  const y = Math.max(0, Math.floor(box.minY));
  const w = Math.min(width, Math.ceil(box.maxX)) - x;
  const h = Math.min(height, Math.ceil(box.maxY)) - y;
  return w > 0 && h > 0 ? { x, y, width: w, height: h } : null;
}

export function createWarp(
  session: LiquifySession,
  context: CanvasRenderingContext2D,
  /** `strength` is 0 to 1. `mask` is the selection: outside it nothing moves. */
  options: { mode: LiquifyMode; size: number; strength: number; mask?: Uint8Array | null },
) {
  const { mode, size, strength, mask } = options;
  const { width, height, columns, rows, dx, dy } = session;
  const radius = Math.max(2, size / 2);
  const startX = dx.slice();
  const startY = dy.slice();

  /** Grid points changed all stroke, and pixels waiting to be redrawn. */
  const total = nothing();
  let recent = nothing();
  let rough = nothing();

  // Working copies of the part of the grid a dab reads from, reused between dabs.
  let oldX = new Float32Array(0);
  let oldY = new Float32Array(0);

  /** Changes the warp inside one circle. (mx, my) is how far the pointer moved. */
  const dab = (centreX: number, centreY: number, mx: number, my: number) => {
    // The grid points the circle covers.
    const area = within(
      {
        minX: (centreX - radius) / CELL,
        minY: (centreY - radius) / CELL,
        maxX: (centreX + radius) / CELL + 1,
        maxY: (centreY + radius) / CELL + 1,
      },
      columns,
      rows,
    );
    if (!area) return;

    // The warp is read from a copy, a little wider than what gets changed.
    const margin = Math.ceil((Math.hypot(mx, my) + radius * SCALE_STEP) / CELL) + 2;
    const around = within(
      {
        minX: area.x - margin,
        minY: area.y - margin,
        maxX: area.x + area.width + margin,
        maxY: area.y + area.height + margin,
      },
      columns,
      rows,
    )!;
    const wide = around.width;
    const high = around.height;
    if (oldX.length < wide * high) {
      oldX = new Float32Array(wide * high);
      oldY = new Float32Array(wide * high);
    }
    for (let row = 0; row < high; row++) {
      const start = (around.y + row) * columns + around.x;
      oldX.set(dx.subarray(start, start + wide), row * wide);
      oldY.set(dy.subarray(start, start + wide), row * wide);
    }

    let evenX: Float32Array | null = null;
    let evenY: Float32Array | null = null;
    if (mode === "smooth") {
      const reach = Math.max(1, Math.round((size * 0.05) / CELL));
      evenX = smoothed(oldX.subarray(0, wide * high), wide, high, reach);
      evenY = smoothed(oldY.subarray(0, wide * high), wide, high, reach);
    }

    const inverse = 1 / (radius * radius);
    for (let row = area.y; row < area.y + area.height; row++) {
      const py = row * CELL;
      const offY = py + 0.5 - centreY;
      for (let column = area.x; column < area.x + area.width; column++) {
        const px = column * CELL;
        const offX = px + 0.5 - centreX;
        const distance = (offX * offX + offY * offY) * inverse;
        if (distance >= 1) continue;
        const i = row * columns + column;
        let falloff = (1 - distance) * (1 - distance);
        if (mask) {
          const allowed = mask[Math.min(height - 1, py) * width + Math.min(width - 1, px)] / 255;
          if (allowed === 0) continue;
          falloff *= allowed;
        }

        if (mode === "revert") {
          const keep = 1 - falloff * strength * 0.3;
          dx[i] *= keep;
          dy[i] *= keep;
          if (Math.abs(dx[i]) < 0.05 && Math.abs(dy[i]) < 0.05) dx[i] = dy[i] = 0;
          continue;
        }
        if (evenX && evenY) {
          const j = (row - around.y) * wide + (column - around.x);
          const amount = falloff * strength * 0.5;
          dx[i] += (evenX[j] - dx[i]) * amount;
          dy[i] += (evenY[j] - dy[i]) * amount;
          continue;
        }

        // Each point takes on what is currently at a nearby spot: (stepX, stepY) away.
        let stepX: number;
        let stepY: number;
        if (mode === "push") {
          stepX = -mx * falloff * strength;
          stepY = -my * falloff * strength;
        } else {
          // Reading from further out shrinks; from nearer the middle enlarges.
          const scale = (mode === "shrink" ? 1 : -1) * SCALE_STEP * strength * falloff;
          stepX = offX * scale;
          stepY = offY * scale;
        }
        // The value between the four copied points around that spot.
        let fromX = column - around.x + stepX / CELL;
        let fromY = row - around.y + stepY / CELL;
        if (fromX < 0) fromX = 0;
        else if (fromX > wide - 1) fromX = wide - 1;
        if (fromY < 0) fromY = 0;
        else if (fromY > high - 1) fromY = high - 1;
        const x0 = fromX | 0;
        const y0 = fromY | 0;
        const fx = fromX - x0;
        const fy = fromY - y0;
        const a = y0 * wide + x0;
        const b = x0 < wide - 1 ? a + 1 : a;
        const c = y0 < high - 1 ? a + wide : a;
        const d = c + (b - a);
        const wa = (1 - fx) * (1 - fy);
        const wb = fx * (1 - fy);
        const wc = (1 - fx) * fy;
        const wd = fx * fy;
        dx[i] = oldX[a] * wa + oldX[b] * wb + oldX[c] * wc + oldX[d] * wd + stepX;
        dy[i] = oldY[a] * wa + oldY[b] * wb + oldY[c] * wc + oldY[d] * wd + stepY;
      }
    }

    total.minX = Math.min(total.minX, area.x);
    total.minY = Math.min(total.minY, area.y);
    total.maxX = Math.max(total.maxX, area.x + area.width);
    total.maxY = Math.max(total.maxY, area.y + area.height);
    // A changed point shows in the pixels up to the points on either side.
    recent.minX = Math.min(recent.minX, (area.x - 1) * CELL);
    recent.minY = Math.min(recent.minY, (area.y - 1) * CELL);
    recent.maxX = Math.max(recent.maxX, (area.x + area.width) * CELL);
    recent.maxY = Math.max(recent.maxY, (area.y + area.height) * CELL);
  };

  /** Drags the paint along to `point`, in steps no longer than the spacing. */
  const push = (point: StrokePoint) => {
    const from = last!;
    last = point;
    const mx = point.x - from.x;
    const my = point.y - from.y;
    const steps = Math.ceil(Math.hypot(mx, my) / spacing);
    for (let n = 1; n <= steps; n++) {
      dab(from.x + (mx * n) / steps, from.y + (my * n) / steps, mx / steps, my / steps);
    }
  };

  /** Redraws what has changed since last time, and says where that was. */
  const draw = (): Rect | null => {
    if (latest && latest !== last && mode === "push") push(latest);
    const area = within(recent, width, height);
    recent = nothing();
    if (!area) return null;
    const step = area.width * area.height > ROUGH_ABOVE ? 2 : 1;
    render(session, context, area, step);
    if (step > 1) {
      rough.minX = Math.min(rough.minX, area.x);
      rough.minY = Math.min(rough.minY, area.y);
      rough.maxX = Math.max(rough.maxX, area.x + area.width);
      rough.maxY = Math.max(rough.maxY, area.y + area.height);
    }
    return area;
  };

  /** Redraws properly whatever was only drawn roughly, and says where that was. */
  const sharpen = (): Rect | null => {
    const area = within(rough, width, height);
    rough = nothing();
    if (area) render(session, context, area);
    return area;
  };

  const spacing = Math.max(1, size * (mode === "push" ? PUSH_SPACING : SPACING));
  /** Where the work has got to, and where the pointer last was. */
  let last: StrokePoint | null = null;
  let latest: StrokePoint | null = null;
  /** Movement not yet turned into a dab. */
  let pending = 0;

  return {
    /** Takes in a pointer position. Nothing shows until `draw`. */
    add: (point: StrokePoint) => {
      const from = latest;
      latest = point;
      if (!from) {
        last = point;
        if (mode !== "push") dab(point.x, point.y, 0, 0);
        return;
      }
      if (mode === "push") {
        // Short movements are gathered until they are worth a dab (or the screen is
        // redrawn), so a mouse reporting very often costs no more than one that doesn't.
        if (Math.hypot(point.x - last!.x, point.y - last!.y) >= spacing / 2) push(point);
        return;
      }
      last = point;
      pending += Math.hypot(point.x - from.x, point.y - from.y);
      for (; pending >= spacing; pending -= spacing) dab(point.x, point.y, 0, 0);
    },
    /** Carries on working while the pointer is held still. Pushing needs movement. */
    repeat: () => {
      if (!last || mode === "push") return;
      dab(last.x, last.y, 0, 0);
    },
    draw,
    sharpen,
    /** Returns null if the warp didn't change at all. Call after the last `draw`. */
    finish: (): WarpChange | null => {
      const grid = within(total, columns, rows);
      if (!grid) return null;
      const beforeX = crop(startX, columns, grid);
      const beforeY = crop(startY, columns, grid);
      const afterX = crop(dx, columns, grid);
      const afterY = crop(dy, columns, grid);
      if (beforeX.every((v, i) => v === afterX[i]) && beforeY.every((v, i) => v === afterY[i])) {
        return null;
      }
      const set = (x: Float32Array, y: Float32Array) => () => {
        paste(dx, columns, grid, x);
        paste(dy, columns, grid, y);
      };
      return {
        area: within(
          {
            minX: (grid.x - 1) * CELL,
            minY: (grid.y - 1) * CELL,
            maxX: (grid.x + grid.width) * CELL,
            maxY: (grid.y + grid.height) * CELL,
          },
          width,
          height,
        )!,
        restore: set(beforeX, beforeY),
        reapply: set(afterX, afterY),
        bytes: grid.width * grid.height * 16,
      };
    },
  };
}
