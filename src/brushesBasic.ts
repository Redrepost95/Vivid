// The everyday brushes: pens, inks, pencils, markers, airbrushes and watercolors.
import {
  brush,
  cloud,
  ends,
  family,
  grain,
  hairs,
  soft,
  type Brush,
  type Dabs,
  type Extra,
  type Tip,
} from "./brushTypes";

/** Torn, uneven edges, as ink soaking into paper. */
const ragged: Dabs = { tip: cloud(45, 0.24), spacing: 0.12, flow: 0.9, turn: "random" };

// ---- Pens ----

/** The dipping nibs come as a soft, bleeding one and a hard, smooth one. */
const NIBS: [string, string, ReturnType<typeof ends>][] = [
  ["mapping", "Mapping", ends(5, 0.25, 7, 0.1)],
  ["turnip", "Turnip", ends(3, 0.5, 4, 0.35)],
  ["school", "School", ends(2, 0.7, 3, 0.5)],
  ["dip", "Dip", ends(7, 0.15, 9, 0.05)],
  ["japanese", "Japanese", ends(4, 0.4, 6, 0.2)],
  ["falcon", "Falcon", ends(9, 0.1, 12, 0.03)],
];

export const pens: Brush[] = [
  brush("pens", "digital-pen", "Digital Pen", 15),
  brush("pens", "dip-pen-soft", "Dip Pen (Soft)", 3, { soft: 0.14, ...ends(6, 0.15, 8, 0.1) }),
  brush("pens", "dip-pen-hard", "Dip Pen (Hard)", 12, ends(4, 0.2, 6, 0.1)),
  brush("pens", "dip-pen-bleed", "Dip Pen (Bleed)", 8, { dabs: ragged, ...ends(4, 0.3, 5, 0.2) }),
  brush("pens", "felt-soft", "Felt Tip Pen (Soft)", 10, { soft: 0.12 }),
  brush("pens", "felt-hard", "Felt Tip Pen (Hard)", 5),
  brush("pens", "pen-fade", "Pen (Fade)", 20, {
    fadeIn: 8,
    dabs: { tip: soft(0.3), spacing: 0.06, flow: 0.35 },
  }),
  ...NIBS.flatMap(([id, name, taper]) => [
    brush("pens", `soft-${id}`, `Soft ${name} Pen (Bleed)`, 3, {
      soft: 0.14,
      grain: grain(0.05, 0.75),
      ...taper,
    }),
    brush("pens", `hard-${id}`, `Hard ${name} Pen (Smooth)`, 3, taper),
  ]),
  brush("pens", "genius-pen", "Genius Pen", 6, ends(3, 0.5, 10, 0.05)),
  brush("pens", "technical-pen", "Technical Pen", 3),
  brush("pens", "ruling-pen", "Ruling Pen", 3, ends(1, 1.3, 1, 1.3)),
  brush("pens", "drawing-pen", "Drawing Pen", 3, ends(2, 0.7, 2, 0.7)),
  brush("pens", "ballpoint", "Ballpoint Pen", 3, { strength: 0.9, grain: grain(0.08, 0.65) }),
  brush("pens", "ballpoint-water", "Water-based Ballpoint Pen", 3, { soft: 0.16 }),
  brush("pens", "fountain-pen", "Fountain Pen", 3, { nib: -45 }),
];

// ---- Ink ----

export const inks: Brush[] = [
  brush("ink", "love-pen", "Love Pen", 3, ends(2, 1.25, 9, 0.05)),
  brush("ink", "ink-pen", "Ink Pen", 19, ends(2, 1.35, 2, 1.35)),
  brush("ink", "ink-bleed", "Ink Bleed Pen", 6, { dabs: { ...ragged, scatter: 0.08 } }),
  brush("ink", "rough-layout", "Rough Layout Pen (Blurring)", 6, {
    strength: 0.85,
    soft: 0.28,
    grain: grain(0.15, 0.4),
    ...ends(2, 0.6, 12, 0.5),
  }),
  brush("ink", "texture-pen", "Texture Pen", 6, { grain: grain(0.25, 0.35, 2) }),
  brush("ink", "sliced-line", "Sliced Line", 14, {
    dabs: {
      tip: { shape: "spray", dots: 170, dot: 0.08 },
      spacing: 0.08,
      flow: 0.8,
      turn: "random",
    },
    ...ends(3, 0.2, 5, 0.2),
  }),
  brush("ink", "calligraphy-pen", "Calligraphy Pen", 14, { nib: -45 }),
  brush("ink", "fashionable-pen", "Fashionable Pen", 16, ends(2, 1.55, 2, 1.55)),
  brush("ink", "stylish-pen", "Stylish Pen", 18, ends(12, 1.9, 8, 0.1)),
  brush("ink", "stylish-brush", "Stylish Brush", 18, ends(18, 2.1, 14, 0.03)),
];

// ---- Pencils ----

const pencil = (id: string, name: string, size: number, extra: Extra) =>
  brush("pencils", id, name, size, extra);

export const pencils: Brush[] = [
  pencil("pencil-1", "Pencil (#1)", 6, { strength: 0.85, grain: grain(0.3, 0.3) }),
  pencil("pencil-2", "Pencil (#2)", 8, { strength: 0.9, soft: 0.05, grain: grain(0.2, 0.4) }),
  pencil("pencil-graphite", "Pencil (Graphite)", 10, {
    strength: 0.85,
    soft: 0.12,
    grain: grain(0.1, 0.35),
  }),
  pencil("pencil-rough", "Pencil (Rough)", 12, { strength: 0.7, grain: grain(0.55, 0.2, 2) }),
  pencil("pencil-sketch", "Sketch Pencil", 8, {
    strength: 0.55,
    grain: grain(0.4, 0.2),
    ...ends(3, 0.4, 5, 0.3),
  }),
  pencil("pencil-mod-3", "Pencil Mod (#3)", 16, {
    strength: 0.35,
    soft: 0.15,
    grain: grain(0.25, 0.2),
  }),
  pencil("mechanical-1", "Mechanical Pencil (#1)", 3, { strength: 0.75, grain: grain(0.15, 0.5) }),
  pencil("mechanical-2", "Mechanical Pencil (#2)", 3, { strength: 0.55, grain: grain(0.25, 0.4) }),
  pencil("mechanical-3", "Mechanical Pencil (#3)", 3, { strength: 0.35, grain: grain(0.35, 0.3) }),
  pencil("colored-pencil", "Colored Pencil", 10, { strength: 0.8, grain: grain(0.35, 0.35, 2) }),
  pencil("watercolor-pencil", "Watercolor Pencil", 12, {
    strength: 0.7,
    soft: 0.1,
    grain: grain(0.3, 0.3, 2),
  }),
];

// ---- Markers ----

const marker = (id: string, name: string, size: number, extra: Extra) =>
  brush("markers", id, name, size, extra);

const block = (ratio: number): Extra => ({
  strength: 0.8,
  grain: grain(0.2, 0.35, 2),
  dabs: { tip: { shape: "block", ratio }, spacing: 0.06, flow: 0.4, turn: "follow" },
});

export const markers: Brush[] = [
  marker("marker", "Marker", 24, { strength: 0.55 }),
  marker("blurring-marker-1", "Blurring Marker 1", 24, {
    strength: 0.85,
    dabs: { tip: soft(0.1), spacing: 0.06, flow: 0.18, mix: { pickup: 0.4, recover: 0.1 } },
  }),
  marker("blurring-marker-2", "Blurring Marker 2", 24, {
    grain: grain(0.03, 0.75, 2),
    dabs: { tip: soft(0.5), spacing: 0.06, flow: 0.35, mix: { pickup: 0.25, recover: 0.15 } },
  }),
  marker("textured-square", "Textured Marker (Square)", 40, block(1)),
  marker("textured-rectangle", "Textured Marker (Rectangle)", 40, block(0.45)),
  marker("stylish-marker", "Stylish Marker", 28, { nib: -65 }),
  marker("alcohol-round", "Alcohol Marker (Round)", 36, {
    strength: 0.6,
    dabs: { tip: hairs(70), spacing: 0.04, flow: 0.12, turn: "follow" },
  }),
  marker("alcohol-flat", "Alcohol Marker (Flat)", 30, { strength: 0.45, soft: 0.06, nib: -75 }),
];

// ---- Airbrush ----

const spray = (id: string, name: string, size: number, tip: Tip, extra: Partial<Dabs> = {}) =>
  brush("airbrush", id, name, size, {
    strength: 0.9,
    dabs: { tip, spacing: 0.08, flow: 0.08, ...extra },
  });

export const airbrushes: Brush[] = [
  spray("airbrush-normal", "Airbrush (Normal)", 91, { shape: "gauss" }, { flow: 0.1 }),
  spray("airbrush-triangle", "Airbrush (Triangle)", 80, soft(0)),
  spray("airbrush-trapezoid-20", "Airbrush (Trapezoid 20%)", 80, soft(0.2)),
  spray("airbrush-trapezoid-40", "Airbrush (Trapezoid 40%)", 251, soft(0.4)),
  spray("airbrush-trapezoid-60", "Airbrush (Trapezoid 60%)", 17, soft(0.6)),
  spray(
    "airbrush-particle",
    "Airbrush (Particle)",
    60,
    { shape: "spray", dots: 70, dot: 0.035 },
    { spacing: 0.12, flow: 0.5, turn: "random" },
  ),
  spray(
    "airbrush-particle-l",
    "Airbrush (Particle L)",
    60,
    { shape: "spray", dots: 18, dot: 0.1 },
    { spacing: 0.16, flow: 0.6, turn: "random" },
  ),
];

// ---- Watercolor ----

const wash = (id: string, name: string, size: number, dabs: Dabs, extra: Extra = {}) =>
  brush("watercolor", id, name, size, { dabs, ...extra });

export const watercolors: Brush[] = [
  wash(
    "watercolor-real",
    "Watercolor (Real)",
    50,
    { tip: cloud(70, 0.16), spacing: 0.08, flow: 0.12, turn: "random", scatter: 0.05 },
    { strength: 0.85, grain: grain(0.08, 0.6, 2) },
  ),
  wash(
    "watercolor-point",
    "Watercolor (Point)",
    50,
    { tip: cloud(18, 0.3), spacing: 0.12, flow: 0.22, turn: "random", scatter: 0.15 },
    { strength: 0.9 },
  ),
  wash(
    "watercolor-bleed",
    "Watercolor (Bleed)",
    50,
    { tip: cloud(40, 0.24), spacing: 0.08, flow: 0.08, turn: "random", scatter: 0.08 },
    { soft: 0.06 },
  ),
  wash(
    "ink-bloom-flat",
    "Ink Bloom - Flat",
    80,
    { tip: cloud(30, 0.3), spacing: 0.15, flow: 0.14, turn: "random", scatter: 0.2 },
    { strength: 0.75, grain: grain(0.1, 0.5, 3) },
  ),
  ...family("watercolor", "watercolor", "Watercolor", 50, {
    tip: soft(0.45),
    spacing: 0.07,
    flow: 0.22,
  }),
  ...family("watercolor", "flat-watercolor", "Flat Watercolor", 50, {
    tip: hairs(55),
    spacing: 0.04,
    flow: 0.18,
    turn: "follow",
  }),
  ...family(
    "watercolor",
    "fade-watercolor",
    "Fade Watercolor",
    50,
    { tip: { shape: "gauss" }, spacing: 0.07, flow: 0.18 },
    { fadeIn: 5 },
  ),
  ...family("watercolor", "fluffy-watercolor", "Fluffy Watercolor", 50, {
    tip: cloud(110, 0.1),
    spacing: 0.1,
    flow: 0.25,
    turn: "random",
  }),
  ...family("watercolor", "transparent-watercolor", "Transparent Watercolor", 50, {
    tip: soft(0.85),
    spacing: 0.2,
    flow: 0.12,
  }),
  wash("impasto-flat", "Impasto Brush - Flat", 48, {
    tip: hairs(26),
    spacing: 0.04,
    flow: 0.6,
    turn: "follow",
    mix: { pickup: 0.25, recover: 0.1 },
  }),
];
