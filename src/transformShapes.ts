// The geometry behind the three transform modes, and the grid each one produces.
import type { Frame, Grid, Point } from "./warpRender";

export type TransformMode = "scale" | "perspective" | "mesh";

/** Move, resize (keeping proportions) and rotate about the middle. */
export interface Placement {
  x: number;
  y: number;
  /** 1 is the original size. */
  scale: number;
  /** Degrees clockwise. */
  angle: number;
}

/** How finely curved shapes are cut into flat pieces. */
const PERSPECTIVE_PIECES = 32;
const MESH_PIECES = 12;

export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const times = (a: Point, n: number): Point => ({ x: a.x * n, y: a.y * n });
const mix = (a: Point, b: Point, t: number): Point => add(a, times(subtract(b, a), t));

export function rotatePoint({ x, y }: Point, degrees: number): Point {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

export const centreOf = ({ x, y, width, height }: Frame): Point => ({
  x: x + width / 2,
  y: y + height / 2,
});

/** Top left, top right, bottom right, bottom left. */
export const frameCorners = ({ x, y, width, height }: Frame): Point[] => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];

export function placedCorners(frame: Frame, placement: Placement): Point[] {
  const centre = centreOf(frame);
  const moved = add(centre, { x: placement.x, y: placement.y });
  return frameCorners(frame).map((corner) =>
    add(moved, rotatePoint(times(subtract(corner, centre), placement.scale), placement.angle)),
  );
}

const grid = (columns: number, rows: number, at: (u: number, v: number) => Point): Grid => {
  const points: Point[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) points.push(at(i / columns, j / rows));
  }
  return { columns, rows, points };
};

/** A grid for four corners, seen in perspective. */
export function quadGrid([tl, tr, br, bl]: Point[]): Grid {
  const flat = (u: number, v: number) => mix(mix(tl, tr, u), mix(bl, br, u), v);

  // A parallelogram needs no perspective, so two triangles draw it exactly.
  const sx = tl.x - tr.x + br.x - bl.x;
  const sy = tl.y - tr.y + br.y - bl.y;
  if (Math.abs(sx) < 1e-6 && Math.abs(sy) < 1e-6) return grid(1, 1, flat);

  // Folded or dented shapes have no true perspective; they are stretched instead.
  const turns = [tl, tr, br, bl].map((p, i, all) => {
    const a = subtract(all[(i + 1) % 4], p);
    const b = subtract(all[(i + 2) % 4], all[(i + 1) % 4]);
    return Math.sign(a.x * b.y - a.y * b.x);
  });
  if (!turns.every((turn) => turn === turns[0])) {
    return grid(PERSPECTIVE_PIECES, PERSPECTIVE_PIECES, flat);
  }

  // The projective map from the unit square onto the four corners.
  const dx1 = tr.x - br.x;
  const dx2 = bl.x - br.x;
  const dy1 = tr.y - br.y;
  const dy2 = bl.y - br.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return grid(PERSPECTIVE_PIECES, PERSPECTIVE_PIECES, (u, v) => {
    const w = g * u + h * v + 1;
    return {
      x: ((tr.x - tl.x + g * tr.x) * u + (bl.x - tl.x + h * bl.x) * v + tl.x) / w,
      y: ((tr.y - tl.y + g * tr.y) * u + (bl.y - tl.y + h * bl.y) * v + tl.y) / w,
    };
  });
}

/** The mesh's control points, spread evenly over the frame. */
export function evenMesh(frame: Frame, divisionX: number, divisionY: number): Point[][] {
  return Array.from({ length: divisionY + 1 }, (_, j) =>
    Array.from({ length: divisionX + 1 }, (_, i) => ({
      x: frame.x + (frame.width * i) / divisionX,
      y: frame.y + (frame.height * j) / divisionY,
    })),
  );
}

/** A smooth curve through p1 and p2, guided by the points either side. */
function curve(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const at = (a: number, b: number, c: number, d: number) =>
    0.5 *
    (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
  return { x: at(p0.x, p1.x, p2.x, p3.x), y: at(p0.y, p1.y, p2.y, p3.y) };
}

/** `smoothness` 0 keeps each cell straight-edged; 1 curves through the points. */
export function meshGrid(mesh: Point[][], smoothness: number): Grid {
  const rows = mesh.length - 1;
  const columns = mesh[0].length - 1;

  // Four neighbours along a line, continuing straight past either end.
  const four = (line: Point[], i: number): [Point, Point, Point, Point] => [
    line[i - 1] ?? subtract(times(line[i], 2), line[i + 1]),
    line[i],
    line[i + 1],
    line[i + 2] ?? subtract(times(line[i + 1], 2), line[i]),
  ];

  return grid(columns * MESH_PIECES, rows * MESH_PIECES, (u, v) => {
    const i = Math.min(columns - 1, Math.floor(u * columns));
    const j = Math.min(rows - 1, Math.floor(v * rows));
    const s = u * columns - i;
    const t = v * rows - j;

    const straight = mix(
      mix(mesh[j][i], mesh[j][i + 1], s),
      mix(mesh[j + 1][i], mesh[j + 1][i + 1], s),
      t,
    );
    const along = mesh.map((line) => curve(...four(line, i), s));
    const curved = curve(...four(along, j), t);
    return mix(straight, curved, smoothness);
  });
}

/** Whether a point is inside a closed outline. */
export function inside(point: Point, outline: Point[]): boolean {
  let within = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i];
    const b = outline[j];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      within = !within;
    }
  }
  return within;
}
