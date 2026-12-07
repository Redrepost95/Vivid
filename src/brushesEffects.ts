// Outlines and lights, patterned and ruled lines, stitches, pixel dots, screentones.
import {
  brush,
  ends,
  grain,
  stamp,
  type Brush,
  type Dabs,
  type Extra,
  type Inner,
  type Pattern,
  type Tip,
} from "./brushTypes";

// ---- Outlines, lights and shadows ----

const effect = (id: string, name: string, size: number, extra: Extra) =>
  brush("effects", id, name, size, extra);

const half: Inner = { width: 0.62, alpha: 0.5, tone: 0 };
const hollow: Inner = { width: 0.62, alpha: 0, tone: 0 };
const lighter = (width: number, tone = 0.75, dashed = false): Inner => ({
  width,
  alpha: 1,
  tone,
  dashed,
});

const WIDTHS = [
  ["thick", "Thick", 0.5],
  ["middle", "Middle", 0.66],
  ["thin", "Thin", 0.82],
] as const;

export const effects: Brush[] = [
  effect("outline", "Outline", 16, { inner: half }),
  effect("outline-fade", "Outline (Fade)", 16, { inner: half, ...ends(6, 0.05, 8, 0.05) }),
  effect("outline-connect", "Only Outline (Connect)", 16, { inner: hollow, connect: true }),
  effect("outline-part", "Only Outline (Part)", 16, { inner: hollow }),
  effect("outline-blurring", "Blurring Outline", 24, {
    inner: half,
    soft: 0.05,
    ...ends(3, 0.6, 8, 0.2),
  }),
  ...WIDTHS.map(([id, name, width]) =>
    effect(`color-outline-${id}`, `Color Outline (${name}) - Lighter Color`, 16, {
      inner: lighter(width),
    }),
  ),
  effect("light", "Light", 12, { glow: 0.6, inner: lighter(0.3, 0.45) }),
  effect("light-pale", "Light (Pale)", 12, { glow: 0.6, inner: lighter(0.45, 0.7) }),
  effect("neon-1", "Neon 1 - Add", 12, { glow: 0.7, inner: lighter(0.4, 0.9), blend: "lighter" }),
  effect("neon-2", "Neon 2 - Add", 10, { glow: 0.25, inner: lighter(0.62, 1), blend: "lighter" }),
  effect("shadow-text", "Shadow Text", 16, { shadow: { offset: 0.3 } }),
  effect("diagonal-shadow", "Diagonal Shadow Pen", 14, {
    shadow: { offset: 0.45, hatched: true },
  }),
  effect("blurring-square", "Blurring Square", 14, {
    soft: 0.04,
    nib: -45,
    inner: { width: 0.5, alpha: 0.55, tone: 0 },
  }),
  effect("tube-pen", "Tube Pen", 14, { soft: 0.07, inner: lighter(0.35, 0.65) }),
  ...WIDTHS.map(([id, name, width]) =>
    effect(`stitch-${id}`, `Stitch (${name}) - Lighter Color`, 24, {
      inner: lighter(1 - (1 - width) * 0.4, id === "thick" ? 0.55 : 0.75, true),
    }),
  ),
  effect("stitch-frame", "Stitch (Frame) - Lighter Color", 24, {
    inner: { width: 0.9, alpha: 0, tone: 0, dashed: true },
  }),
  effect("stitch-line", "Stitch (Line) - Lighter Color", 24, {
    inner: { width: 0.84, alpha: 0, tone: 0, dashed: true },
  }),
  effect("behind-soft", "Soft Behind Pen (Bleed) - Behind Stroke", 3, {
    blend: "destination-over",
    soft: 0.14,
    grain: grain(0.05, 0.75),
    ...ends(5, 0.2, 7, 0.1),
  }),
  effect("behind-hard", "Hard Behind Pen (Smooth) - Behind Stroke", 3, {
    blend: "destination-over",
    ...ends(5, 0.2, 7, 0.1),
  }),
  effect("color-changing-1", "Color Changing 1 - Color", 20, { blend: "color", soft: 0.2 }),
  effect("color-changing-2", "Color Changing 2 - Soft Light", 20, {
    blend: "soft-light",
    soft: 0.2,
  }),
];

// ---- Lines: dotted, ruled, hatched and parallel ----

const lines = (id: string, name: string, size: number, extra: Extra) =>
  brush("lines", id, name, size, extra);

const mark = (name: string, spacing: number, dabs: Partial<Dabs> = {}): Dabs => ({
  tip: stamp(name),
  spacing,
  flow: 1,
  ...dabs,
});

/** Parallel lines trailing along the stroke. */
const rails = (
  id: string,
  name: string,
  size: number,
  count: number,
  thick: number,
  extra: Extra = {},
  uneven = false,
) =>
  lines(id, name, size, {
    dabs: {
      tip: { shape: "rails", count, thick, uneven },
      // Close enough that the dots run into each other.
      spacing: Math.min(0.035, thick * 0.6),
      flow: 1,
      turn: "follow",
    },
    ...extra,
  });

export const ruled: Brush[] = [
  lines("dotted-round", "Dotted Line (Round)", 8, { dabs: mark("round", 2) }),
  lines("dotted-square", "Dotted Line (Square)", 8, {
    dabs: mark("square", 2.2, { turn: "follow" }),
  }),
  lines("dashed", "Dashed Line", 5, { dabs: mark("dash", 4.5, { fleck: 3, turn: "follow" }) }),
  lines("holes-outline", "With Holes (Outline)", 14, { inner: half, dabs: mark("round", 0.55) }),
  lines("holes", "With Holes", 14, { dabs: mark("ring", 0.42) }),
  rails("hatching-circular", "Circular Cross Hatching", 40, 5, 0.04, {
    pattern: { kind: "checker", share: 0.9 },
    ...ends(2, 0.6, 2, 0.6),
  }),
  rails("hatching-mod-1", "Hatching Mod 1", 40, 5, 0.025, ends(2, 0.7, 3, 0.5)),
  rails("hatching-mod-2", "Hatching Mod 2", 60, 11, 0.018, ends(2, 0.7, 3, 0.5), true),
  rails("double-line", "Double Line", 24, 2, 0.1),
  rails("triple-line", "Triple Line", 36, 3, 0.07),
  rails("five-lines", "Five Lines", 56, 5, 0.045),
  rails("multi-line", "Multi Line", 60, 9, 0.04),
  rails("ripple-marks", "Ripple Marks", 60, 5, 0.05, {}, true),
  rails("parallel-thin", "Parallel Lines (Thin)", 24, 14, 0.025, { fadeIn: 6 }),
  rails("parallel-middle", "Parallel Lines (Middle)", 24, 11, 0.05, { fadeIn: 5 }),
  rails("parallel-thick", "Parallel Lines (Thick)", 24, 9, 0.09, { fadeIn: 4 }),
  lines("flash", "Flash", 100, { dabs: mark("needle", 0.06, { turn: "follow", vary: 0.35 }) }),
  lines("wedge", "Wedge", 100, { dabs: mark("wedge", 0.06, { turn: "follow" }) }),
  lines("pile", "Pile", 120, {
    dabs: mark("wedge", 0.045, { turn: "follow", vary: 0.12, angle: 180 }),
  }),
  lines("speed", "Speed", 150, {
    dabs: mark("needle", 0.05, { turn: "follow", vary: 0.7, scatter: 0.12 }),
  }),
  lines("prism-ring", "Prism Ring", 100, {
    dabs: mark("burst-ring", 0.8, { turn: "random", vary: 0.3, scatter: 0.15 }),
  }),
  lines("prism-piece", "Prism Piece", 120, {
    dabs: mark("slant", 0.2, { vary: 0.7, scatter: 0.3 }),
  }),
  lines("prism-flash", "Prism Flash", 100, { dabs: mark("slant", 0.07, { vary: 0.45 }) }),
];

// ---- Patterns ----

const filled = (id: string, name: string, size: number, pattern: Pattern, extra: Extra = {}) =>
  brush("patterns", id, name, size, { pattern, ...extra });

/** A soft spray broken up into a screentone, from faint (1) to heavy (5). */
const mesh = (id: string, name: string, kind: "mesh-lines" | "mesh-dots") =>
  [1, 2, 3, 4, 5].map((n) =>
    filled(`${id}-${n}`, `${name} ${n}`, 80, { kind, cell: 4, level: 0.12 + n * 0.13 }, {
      strength: 0.3 + n * 0.14,
      dabs: { tip: { shape: "gauss" }, spacing: 0.08, flow: 0.16 },
    }),
  );

const vintage: Brush[] = [1, 2, 3, 4, 5].map((n) =>
  brush("patterns", `vintage-mesh-${n}`, `Vintage Tilt Mesh ${n}`, 120, {
    strength: 0.45 + n * 0.11,
    grain: grain(0.55 - n * 0.06, 0.3, 1),
    dabs: { tip: { shape: "gauss" }, spacing: 0.1, flow: 0.18 + n * 0.02 },
  }),
);

const net = (n: number) =>
  brush("patterns", `net-${n}`, `Net${n}`, 100, {
    dabs: mark(`net-${n}`, 0.65, { turn: "follow", vary: 0.1 }),
  });

const moire = (n: number, spacing: number) =>
  brush("patterns", `moire-${n}`, `Moire ${n}`, 120, { dabs: mark(`moire-${n}`, spacing) });

/** Squares or dots that keep to a grid, like pixel art. */
const pixel = (id: string, name: string, size: number, dabs: Dabs) =>
  brush("patterns", id, name, size, { dabs: { ...dabs, snap: true } });

export const patterned: Brush[] = [
  filled("stripes-vertical", "Vertical Stripes", 18, { kind: "stripes-v", share: 0.4 }),
  filled("stripes-horizontal", "Horizontal Stripes", 18, { kind: "stripes-h", share: 0.3, level: 0.65 }),
  filled("dot-pen", "Dot Pen", 18, { kind: "dots", share: 0.25 }),
  filled("orthogonal-cross", "Orthogonal Cross", 18, { kind: "cross", share: 0.4 }),
  filled("houndstooth", "Houndstooth", 32, { kind: "houndstooth", share: 0.4 }),
  pixel("pixel-dot", "Dot", 6, mark("square", 0.4, { fleck: 1.12 })),
  pixel("pixel-grid", "Grid Dot", 8, mark("square", 0.4, { fleck: 0.88 })),
  pixel("pixel-edge", "Edge Dot", 10, mark("boxed", 0.4)),
  pixel("pixel-round", "Round Dot - Opacity", 8, mark("round", 0.4, { fleck: 0.85 })),
  brush("patterns", "dot-row", "Dot Row", 24, {
    dabs: mark("bar", 0.38, { turn: "follow" }),
    ...ends(8, 0.15, 8, 0.15),
  }),
  ...mesh("tilt-mesh", "Tilt Mesh", "mesh-lines"),
  ...mesh("dot-mesh", "Dot Mesh", "mesh-dots"),
  ...vintage,
  net(1),
  net(2),
  net(3),
  net(4),
  moire(1, 0.17),
  moire(2, 0.23),
];

// ---- Specks and spray ----

const specks = (
  id: string,
  name: string,
  tip: Tip,
  dabs: Partial<Dabs> = {},
  extra: Extra = {},
) =>
  brush("sparkle", id, name, 120, {
    dabs: { tip, spacing: 0.14, flow: 0.9, turn: "random", ...dabs },
    ...extra,
  });

const spray = (dots: number, dot: number): Tip => ({ shape: "spray", dots, dot });

export const speckled: Brush[] = [
  specks("pointillism-1", "Pointillism 1", spray(40, 0.024)),
  specks("pointillism-2", "Pointillism 2", spray(9, 0.028), { spacing: 0.2 }),
  specks("pointillism-3", "Pointillism 3", spray(130, 0.022)),
  specks("pointillism-4", "Pointillism 4", spray(45, 0.055)),
  specks("pointillism-5", "Pointillism 5", spray(260, 0.016), { flow: 0.55 }),
  specks("pointillism-6", "Pointillism 6", spray(200, 0.02), {
    spacing: 0.22,
    turn: undefined,
    flow: 0.6,
    vary: 0.6,
  }),
  specks("sputtering-1", "Sputtering 1", stamp("round"), {
    fleck: 0.1,
    vary: 0.8,
    scatter: 0.55,
    spacing: 0.06,
  }),
  specks("sputtering-2", "Sputtering 2", spray(60, 0.03), {
    vary: 0.6,
    scatter: 0.15,
    spacing: 0.1,
  }),
];
