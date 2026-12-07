// The selected area of the drawing, kept as a full-size mask. While there is one,
// tools only change what is inside it.
import type { Rect } from "./brushEngine";
import type { Point } from "./warpRender";

export type SelectionMode = "add" | "subtract" | "set";

/** The mask's opacity per pixel, or null when nothing is selected. */
export type SelectionState = Uint8Array | null;

export type Selection = ReturnType<typeof createSelection>;

export function createSelection(width: number, height: number) {
  let alpha: SelectionState = null;
  let version = 0;
  let outline: string | null = null;
  let buffers: CanvasRenderingContext2D[] = [];

  const createContext = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", { willReadFrequently: true })!;
  };
  let mask: CanvasRenderingContext2D | null = null;
  const maskContext = () => (mask ??= createContext());
  /** Two spare canvases, made only if a tool is used with a selection. */
  const spare = (n: number) => (buffers[n] ??= createContext());

  /**
   * Runs drawing that may only touch `area`. Without the clip, operations such as
   * "destination-in" rework the whole canvas, however small the picture drawn.
   */
  const within = (context: CanvasRenderingContext2D, area: Rect, draw: () => void) => {
    context.save();
    context.beginPath();
    context.rect(area.x, area.y, area.width, area.height);
    context.clip();
    draw();
    context.restore();
  };

  const read = (): SelectionState => {
    const { data } = maskContext().getImageData(0, 0, width, height);
    const result = new Uint8Array(width * height);
    let any = false;
    for (let i = 0; i < result.length; i++) {
      result[i] = data[i * 4 + 3];
      any ||= result[i] > 0;
    }
    return any ? result : null;
  };

  const changed = (next: SelectionState) => {
    alpha = next;
    outline = null;
    version++;
  };

  const restore = (state: SelectionState) => {
    const context = maskContext();
    context.clearRect(0, 0, width, height);
    if (state) {
      const image = context.createImageData(width, height);
      for (let i = 0; i < state.length; i++) image.data[i * 4 + 3] = state[i];
      context.putImageData(image, 0, 0);
    }
    changed(state);
  };

  return {
    active: () => alpha !== null,
    version: () => version,
    state: () => alpha,
    restore,
    /** Selects every pixel in the canvas. Returns whether the selection changed. */
    selectAll: (): boolean => {
      if (alpha && alpha.every((v) => v === 255)) return false;
      restore(new Uint8Array(width * height).fill(255));
      return true;
    },

    /** Whether the pixel under a point is selected. Everything is, with no selection. */
    includes: ({ x, y }: Point) => {
      if (!alpha) return true;
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      return alpha[Math.floor(y) * width + Math.floor(x)] > 0;
    },

    /** Combines a drawn loop with the selection. Returns whether anything changed. */
    apply: (loop: Point[], mode: SelectionMode): boolean => {
      // There is nothing to take away from.
      if (mode === "subtract" && !alpha) return false;
      const context = maskContext();
      if (mode === "set") context.clearRect(0, 0, width, height);
      context.globalCompositeOperation = mode === "subtract" ? "destination-out" : "source-over";
      context.beginPath();
      loop.forEach(({ x, y }, i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
      context.closePath();
      context.fillStyle = "#000";
      context.fill();
      context.globalCompositeOperation = "source-over";
      changed(read());
      return true;
    },

    /** Puts `target` back to how it was in `before` wherever it isn't selected. */
    limit: (target: CanvasRenderingContext2D, before: CanvasRenderingContext2D, area: Rect) => {
      if (!alpha) return;
      const { x, y, width: w, height: h } = area;
      const copy = (
        into: CanvasRenderingContext2D,
        from: CanvasRenderingContext2D,
        operation: GlobalCompositeOperation,
      ) => {
        within(into, area, () => {
          into.globalCompositeOperation = operation;
          into.drawImage(from.canvas, x, y, w, h, x, y, w, h);
        });
      };
      const inside = spare(0);
      const outside = spare(1);
      inside.clearRect(x, y, w, h);
      copy(inside, target, "source-over");
      copy(inside, maskContext(), "destination-in");
      outside.clearRect(x, y, w, h);
      copy(outside, before, "source-over");
      copy(outside, maskContext(), "destination-out");
      target.clearRect(x, y, w, h);
      copy(target, inside, "source-over");
      copy(target, outside, "lighter"); // the two shares add back up to a whole
    },

    /** The part of `source` inside the selection, ready to draw. */
    cut: (source: HTMLCanvasElement, area: Rect): HTMLCanvasElement => {
      const { x, y, width: w, height: h } = area;
      const into = spare(0);
      into.clearRect(x, y, w, h);
      into.drawImage(source, x, y, w, h, x, y, w, h);
      within(into, area, () => {
        into.globalCompositeOperation = "destination-in";
        into.drawImage(maskContext().canvas, x, y, w, h, x, y, w, h);
      });
      return into.canvas;
    },

    /** The edge of the selection as an SVG path in canvas pixels. */
    outline: (): string => (outline ??= alpha ? traceOutline(alpha, width, height) : ""),
  };
}

/** Which edges of a 2×2 block the outline crosses, by which corners are selected. */
const CROSSINGS: [number, number][][] = (() => {
  const [top, right, bottom, left] = [0, 1, 2, 3];
  // Indexed by top-left 8, top-right 4, bottom-right 2, bottom-left 1.
  return [
    [],
    [[left, bottom]],
    [[bottom, right]],
    [[left, right]],
    [[right, top]],
    [[left, top], [right, bottom]],
    [[bottom, top]],
    [[left, top]],
    [[top, left]],
    [[top, bottom]],
    [[top, right], [bottom, left]],
    [[top, right]],
    [[right, left]],
    [[right, bottom]],
    [[bottom, left]],
    [],
  ];
})();

/** How far, in canvas pixels, the drawn outline may stray from the true edge. */
const OUTLINE_TOLERANCE = 0.8;

/** Drops points that barely change the shape of a line (Ramer-Douglas-Peucker). */
function simplify(points: Point[], tolerance: number): Point[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const spans: [number, number][] = [[0, points.length - 1]];
  while (spans.length) {
    const [from, to] = spans.pop()!;
    const a = points[from];
    const dx = points[to].x - a.x;
    const dy = points[to].y - a.y;
    const length = Math.hypot(dx, dy);
    let farthest = -1;
    let distance = tolerance;
    for (let i = from + 1; i < to; i++) {
      const p = points[i];
      const away = length
        ? Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / length
        : Math.hypot(p.x - a.x, p.y - a.y);
      if (away > distance) {
        distance = away;
        farthest = i;
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1;
      spans.push([from, farthest], [farthest, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Follows the boundary between selected and unselected pixels ("marching squares"). */
function traceOutline(alpha: Uint8Array, width: number, height: number): string {
  const on = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && alpha[y * width + x] >= 128 ? 1 : 0;
  // Points are numbered on a half-pixel lattice.
  const across = width * 2 + 3;
  const id = (x2: number, y2: number) => (y2 + 1) * across + x2 + 1;
  const next = new Map<number, number>();

  for (let y = -1; y < height; y++) {
    for (let x = -1; x < width; x++) {
      const block = on(x, y) * 8 + on(x + 1, y) * 4 + on(x + 1, y + 1) * 2 + on(x, y + 1);
      if (block === 0 || block === 15) continue;
      const cx = x * 2 + 1;
      const cy = y * 2 + 1;
      const edges = [id(cx + 1, cy), id(cx + 2, cy + 1), id(cx + 1, cy + 2), id(cx, cy + 1)];
      for (const [from, to] of CROSSINGS[block]) next.set(edges[from], edges[to]);
    }
  }

  const point = (key: number) => ({
    x: ((key % across) - 1) / 2,
    y: (Math.floor(key / across) - 1) / 2,
  });
  let path = "";
  for (const start of next.keys()) {
    if (!next.has(start)) continue;
    const loop: Point[] = [];
    for (let key: number | undefined = start; key !== undefined && next.has(key); ) {
      const following: number = next.get(key)!;
      next.delete(key);
      const here = point(key);
      const a = loop[loop.length - 2];
      const b = loop[loop.length - 1];
      // Points along a straight run add nothing.
      if (a && (b.x - a.x) * (here.y - b.y) === (b.y - a.y) * (here.x - b.x)) loop.pop();
      loop.push(here);
      key = following;
    }
    if (loop.length > 2) {
      path += `M${simplify(loop, OUTLINE_TOLERANCE).map((p) => `${p.x} ${p.y}`).join("L")}Z`;
    }
  }
  return path;
}
