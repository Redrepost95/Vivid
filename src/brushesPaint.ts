// Paints, hair and dry media: edged watercolors, gouache, acrylic, oil, bristle
// brushes, pastels and the expressive inks.
import {
  brush,
  bristled,
  cloud,
  ends,
  family,
  grain,
  hairs,
  soft,
  type Brush,
  type Dabs,
  type Extra,
  type Grain,
  type Inner,
  type Tip,
} from "./brushTypes";

// ---- More watercolor ----

const wash = (id: string, name: string, size: number, dabs: Dabs, extra: Extra = {}) =>
  brush("watercolor", id, name, size, { dabs, ...extra });

const edged = (width: number, alpha: number): Inner => ({ width, alpha, tone: 0 });

export const edgeWatercolors: Brush[] = [
  wash(
    "water-grunge",
    "Water Grunge",
    60,
    { tip: cloud(34, 0.26), spacing: 0.1, flow: 0.7, turn: "random", scatter: 0.08, vary: 0.35 },
    { grain: grain(0.04, 0.8, 2), ...ends(3, 0.5, 5, 0.4) },
  ),
  wash(
    "watercolor-edge",
    "Watercolor (Edge)",
    30,
    { tip: cloud(30, 0.3), spacing: 0.12, flow: 0.8, turn: "random", scatter: 0.06 },
    { inner: edged(0.66, 0.78) },
  ),
  wash(
    "watercolor-edge-2",
    "Watercolor (Edge 2)",
    36,
    { tip: cloud(60, 0.22), spacing: 0.08, flow: 0.7, turn: "random" },
    { inner: edged(0.6, 0.65) },
  ),
  wash(
    "watercolor-edge-3",
    "Watercolor (Edge 3)",
    18,
    { tip: cloud(30, 0.3), spacing: 0.12, flow: 0.6, turn: "random" },
    { inner: edged(0.62, 0.6), ...ends(3, 0.3, 4, 0.2) },
  ),
  brush("watercolor", "hard-edge", "Hard (Edge)", 50, { soft: 0.03, inner: edged(0.78, 0.82) }),
  wash("bleed-watercolor", "Bleed Watercolor", 20, {
    tip: cloud(26, 0.3),
    spacing: 0.14,
    flow: 0.85,
    turn: "random",
    scatter: 0.12,
  }),
  wash(
    "bleed-watercolor-dark",
    "Bleed Watercolor (Dark) - Multiply",
    20,
    { tip: cloud(26, 0.3), spacing: 0.14, flow: 0.95, turn: "random", scatter: 0.12 },
    { blend: "multiply" },
  ),
];

// ---- Paint: gouache, acrylic and oil ----

const wetness = (pickup: number, recover = 0.1) => ({ mix: { pickup, recover } });

/** A hairy oil-paint brush. */
const oil = (id: string, name: string, size: number, tip: Tip, dabs: Partial<Dabs>, extra: Extra) =>
  bristled("paint", id, name, size, tip, dabs, extra);

export const paints: Brush[] = [
  ...family(
    "paint",
    "gouache",
    "Gouache",
    50,
    { tip: cloud(95, 0.15), spacing: 0.06, flow: 0.3, turn: "random" },
    { grain: grain(0.05, 0.7) },
  ),
  ...family(
    "paint",
    "acrylic",
    "Acrylic",
    50,
    { tip: hairs(70, "middle"), spacing: 0.05, flow: 0.3, turn: "follow" },
    { grain: grain(0.22, 0.4, 2) },
  ),
  oil("oil-rough", "Oil (Rough)", 40, hairs(22, "clumps", 1.4), { flow: 0.7 }, ends(4, 0.2, 6, 0.3)),
  oil("oil-hair", "Oil (Hair)", 36, hairs(30, "side"), { flow: 0.75 }, ends(5, 0.2, 6, 0.25)),
  oil("oil-soft", "Oil (Soft)", 44, hairs(34), { flow: 0.16, ...wetness(0.3) }, { fadeIn: 3 }),
  oil(
    "impressionism-1",
    "Impressionism 1",
    36,
    hairs(60, "middle"),
    { flow: 0.2, ...wetness(0.45, 0.06) },
    { fadeIn: 3 },
  ),
  oil(
    "impressionism-2",
    "Impressionism 2",
    36,
    hairs(28, "clumps"),
    { flow: 0.35, ...wetness(0.4, 0.06) },
    { fadeIn: 2 },
  ),
  oil(
    "oriental",
    "Oriental (Shan Shui)",
    40,
    hairs(90, "middle", 1.3),
    { flow: 0.35, ...wetness(0.15) },
    ends(5, 0.15, 7, 0.1),
  ),
  brush("paint", "canvas-flat", "Canvas Brush - Flat", 48, {
    strength: 0.5,
    grain: grain(0.3, 0.25, 3),
    dabs: { tip: { shape: "block", ratio: 0.3 }, spacing: 0.06, flow: 0.25, turn: "follow" },
  }),
];

// ---- Bristle ----

/** Round brushes keep their hairs gathered in the middle; flat ones spread them evenly. */
const SHAPES: [string, string, Tip, number, Extra][] = [
  ["round-point", "Round Brush (Point)", hairs(45, "middle", 1.2), 0.3, ends(6, 0.08, 8, 0.05)],
  ["round-normal", "Round Brush (Normal)", hairs(26, "middle", 0.6), 0.14, ends(3, 0.4, 5, 0.3)],
  ["round-angle", "Round Brush (Angle)", hairs(40, "side", 0.7), 0.18, ends(3, 0.4, 5, 0.3)],
  ["round-fan", "Round Brush (Fan)", hairs(34, undefined, 0.6), 0.16, ends(3, 0.5, 5, 0.4)],
  ["round-real", "Round Brush (Real)", hairs(110, "middle"), 0.2, { fadeIn: 2 }],
  [
    "round-rough",
    "Round Brush (Rough)",
    hairs(70, "middle"),
    0.22,
    { fadeIn: 2, grain: grain(0.2, 0.4, 2) },
  ],
  [
    "round-particle",
    "Round Brush (Particle)",
    hairs(80, "middle", 0.8),
    0.16,
    { fadeIn: 2, grain: grain(0.35, 0.3) },
  ],
  ["flat-point", "Flat Brush (Point)", hairs(40, "side", 1.1), 0.35, ends(8, 0.06, 10, 0.04)],
  ["flat-normal", "Flat Brush (Normal)", hairs(30, undefined, 0.6), 0.2, ends(4, 0.2, 6, 0.15)],
  ["flat-curve", "Flat Brush (Curve)", hairs(34, "curve", 0.6), 0.17, ends(4, 0.25, 6, 0.2)],
  ["flat-angle", "Flat Brush (Angle)", hairs(24, "side", 0.6), 0.22, ends(5, 0.15, 7, 0.1)],
  ["flat-fan", "Flat Brush (Fan)", hairs(70, undefined, 0.9), 0.28, ends(5, 0.15, 7, 0.1)],
  ["flat-real", "Flat Brush (Real)", hairs(90, undefined, 1.1), 0.24, { fadeIn: 1.5 }],
  ["flat-line", "Flat Brush (Line)", hairs(16, undefined, 0.8), 0.6, { fadeIn: 1 }],
];

const BLURRING: [Tip, number, number][] = [
  [hairs(50, "middle"), 0.1, 0.45],
  [hairs(60, "middle"), 0.18, 0.4],
  [hairs(80, "middle", 1.3), 0.32, 0.3],
  [hairs(45, "clumps", 1.4), 0.28, 0.35],
  [hairs(30, undefined, 0.8), 0.22, 0.45],
];

const hair = (id: string, name: string, size: number, tip: Tip, flow: number, extra: Extra) =>
  bristled("bristle", id, name, size, tip, { flow }, extra);

export const bristles: Brush[] = [
  hair("hair-light", "Hair (Light)", 30, hairs(14, undefined, 0.7), 0.3, ends(4, 0.2, 6, 0.15)),
  hair("hair-dark", "Hair (Dark)", 30, hairs(22, undefined, 0.8), 0.4, ends(4, 0.2, 6, 0.15)),
  brush("bristle", "hair-gloss-1", "Hair Gloss 1", 5, {
    inner: { width: 0.4, alpha: 1, tone: 0.55 },
    ...ends(7, 0.1, 9, 0.05),
  }),
  hair("hair-gloss-2", "Hair Gloss 2", 36, hairs(40, "clumps", 1.2), 0.6, ends(5, 0.15, 7, 0.1)),
  ...BLURRING.map(([tip, flow, pickup], i) =>
    bristled(
      "bristle",
      `blurring-brush-${i + 1}`,
      `Blurring Brush ${i + 1}`,
      40,
      tip,
      { flow, ...wetness(pickup, 0.07) },
      { soft: 0.02, fadeIn: i === 4 ? 3 : 1 },
    ),
  ),
  ...SHAPES.map(([id, name, tip, flow, extra]) => hair(id, name, 50, tip, flow, extra)),
];

// ---- Expressive inks ----

export const flourishes: Brush[] = [
  brush("ink", "frizzily-pen", "Frizzily Pen", 12, {
    dabs: { tip: cloud(60, 0.2), spacing: 0.07, flow: 1, turn: "random" },
    ...ends(1.5, 1.6, 1.5, 1.6),
  }),
  brush("ink", "scribble-brush", "Scribble Brush", 28, ends(10, 1.6, 12, 0.15)),
  bristled("ink", "scribble-pen", "Scribble Pen", 22, hairs(40, "middle", 1.8), { flow: 0.9 }, {
    ...ends(8, 1.4, 10, 0.15),
  }),
  bristled(
    "ink",
    "japanese-calligraphy-blurring",
    "Japanese Calligraphy (Blurring)",
    40,
    hairs(34, "side", 1.7),
    { flow: 0.8 },
    ends(8, 1.5, 14, 0.2),
  ),
  brush("ink", "japanese-calligraphy", "Japanese Calligraphy", 36, {
    nib: -70,
    ...ends(6, 1.4, 12, 0.2),
  }),
];

// ---- Pastels, charcoal and chalk ----

const dry = (
  id: string,
  name: string,
  size: number,
  tip: Tip,
  spacing: number,
  flow: number,
  texture: Grain,
  extra: Extra = {},
  dabs: Partial<Dabs> = {},
) =>
  brush("pastel", id, name, size, {
    grain: texture,
    dabs: { tip, spacing, flow, turn: "random", ...dabs },
    ...extra,
  });

const along: Partial<Dabs> = { turn: "follow" };

export const pastels: Brush[] = [
  dry("charcoal", "Charcoal", 30, cloud(40, 0.17), 0.12, 0.7, grain(0.35, 0.2, 2), {}, {
    scatter: 0.08,
  }),
  brush("pastel", "matte-pastel", "Matte Pastel", 7, {
    grain: grain(0.18, 0.4),
    ...ends(4, 0.25, 6, 0.2),
  }),
  dry("soft-pastel", "Soft Pastel", 40, soft(0.2), 0.06, 0.12, grain(0.15, 0.35)),
  dry(
    "hard-pastel",
    "Hard Pastel",
    36,
    hairs(16, "clumps", 2),
    0.04,
    0.25,
    grain(0.2, 0.4, 2),
    {},
    along,
  ),
  dry(
    "expressive-pastel",
    "Expressive Pastel",
    44,
    cloud(14, 0.36),
    0.18,
    0.25,
    grain(0.4, 0.2, 2),
    { strength: 0.7 },
    { scatter: 0.15 },
  ),
  dry("crayon", "Crayon", 24, cloud(55, 0.13), 0.1, 0.65, grain(0.3, 0.3, 2)),
  dry("chalk", "Chalk", 36, hairs(42), 0.04, 0.16, grain(0.15, 0.4, 2), {}, along),
  dry("crayon-mod", "Crayon Mod", 24, soft(0.3), 0.08, 0.3, grain(0.45, 0.2)),
  dry("soft-pastel-mod", "Soft Pastel Mod", 36, soft(0.5), 0.07, 0.25, grain(0.12, 0.5)),
  dry(
    "hard-pastel-mod",
    "Hard Pastel Mod",
    16,
    cloud(30, 0.22),
    0.1,
    0.5,
    grain(0.35, 0.25),
    ends(3, 0.3, 5, 0.3),
  ),
  dry("oil-pastel", "Oil Pastel", 40, soft(0.4), 0.07, 0.15, grain(0.3, 0.3), { strength: 0.85 }),
  dry("pan-pastel", "Pan Pastel", 48, { shape: "gauss" }, 0.07, 0.1, grain(0.2, 0.5), {
    strength: 0.6,
  }),
  dry("charcoal-mod", "Charcoal Mod", 30, cloud(24, 0.26), 0.12, 0.3, grain(0.45, 0.15, 2), {}, {
    scatter: 0.2,
  }),
];
