import type { Rect } from "./brushEngine";

export interface Region {
  area: Rect;
  /** Paints the region onto a canvas of the same size. */
  paint: (target: CanvasRenderingContext2D) => void;
}

/**
 * Finds the connected pixels close to the colour at (x, y). Tolerance is 0 to 100.
 * Returns null if the point is off the canvas.
 */
export function findFillRegion(
  context: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  colour: string,
  tolerance: number,
): Region | null {
  const { width, height } = context.canvas;
  const x0 = Math.floor(startX);
  const y0 = Math.floor(startY);
  if (x0 < 0 || y0 < 0 || x0 >= width || y0 >= height) return null;

  const { data } = context.getImageData(0, 0, width, height);
  const start = (y0 * width + x0) * 4;
  const target = data.slice(start, start + 4);
  const limit = (tolerance / 100) * 255;

  const filled = new Uint8Array(width * height);
  const matches = (index: number) => {
    if (filled[index]) return false;
    const p = index * 4;
    return (
      Math.abs(data[p] - target[0]) <= limit &&
      Math.abs(data[p + 1] - target[1]) <= limit &&
      Math.abs(data[p + 2] - target[2]) <= limit &&
      Math.abs(data[p + 3] - target[3]) <= limit
    );
  };

  let minX = x0;
  let maxX = x0;
  let minY = y0;
  let maxY = y0;
  // Fills a row at a time, queueing one seed for each run in the rows above and below.
  const seeds: number[] = [y0 * width + x0];
  while (seeds.length) {
    const seed = seeds.pop()!;
    if (!matches(seed)) continue;
    const y = Math.floor(seed / width);
    const rowStart = y * width;
    let left = seed - rowStart;
    let right = left;
    while (left > 0 && matches(rowStart + left - 1)) left--;
    while (right < width - 1 && matches(rowStart + right + 1)) right++;
    filled.fill(1, rowStart + left, rowStart + right + 1);

    minX = Math.min(minX, left);
    maxX = Math.max(maxX, right);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);

    for (const next of [y - 1, y + 1]) {
      if (next < 0 || next >= height) continue;
      let inRun = false;
      for (let x = left; x <= right; x++) {
        const open = matches(next * width + x);
        if (open && !inRun) seeds.push(next * width + x);
        inRun = open;
      }
    }
  }

  // Painted one pixel past the region, so no pale fringe is left along smooth lines.
  const left = Math.max(0, minX - 1);
  const top = Math.max(0, minY - 1);
  const area = {
    x: left,
    y: top,
    width: Math.min(width, maxX + 2) - left,
    height: Math.min(height, maxY + 2) - top,
  };
  const inRegion = (x: number, y: number) => {
    const i = y * width + x;
    return (
      filled[i] === 1 ||
      (x > 0 && filled[i - 1] === 1) ||
      (x < width - 1 && filled[i + 1] === 1) ||
      (y > 0 && filled[i - width] === 1) ||
      (y < height - 1 && filled[i + width] === 1)
    );
  };
  const paint = (target: CanvasRenderingContext2D) => {
    const pixels = target.getImageData(area.x, area.y, area.width, area.height);
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));
    for (let y = 0; y < area.height; y++) {
      for (let x = 0; x < area.width; x++) {
        if (!inRegion(area.x + x, area.y + y)) continue;
        pixels.data.set([r, g, b, 255], (y * area.width + x) * 4);
      }
    }
    target.putImageData(pixels, area.x, area.y);
  };
  return { area, paint };
}
