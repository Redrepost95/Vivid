// What a brush is made of, and short ways of writing one down.

export type BrushGroup =
  | "pens"
  | "ink"
  | "pencils"
  | "markers"
  | "airbrush"
  | "watercolor"
  | "paint"
  | "bristle"
  | "pastel"
  | "effects"
  | "lines"
  | "patterns"
  | "sparkle"
  | "chains"
  | "shapes"
  | "flowers"
  | "nature";

/** What dab brushes stamp along the path. */
export type Tip =
  /** Solid out to `core` (0 to 1) of the radius, then fading to nothing. */
  | { shape: "soft"; core: number }
  | { shape: "gauss" }
  /** Scattered specks. `dot` is a speck's width as a share of the tip's. */
  | { shape: "spray"; dots: number; dot: number }
  /** Overlapping soft puffs. */
  | { shape: "cloud"; puffs: number; puff: number }
  /** A row of hairs across the direction of travel, and how they are set out. */
  | { shape: "bristle"; hairs: number; thick?: number; set?: "middle" | "side" | "curve" | "clumps" }
  /** Evenly spaced parallel lines. */
  | { shape: "rails"; count: number; thick: number; uneven?: boolean }
  /** A rectangle; `ratio` is its length along the stroke compared with across it. */
  | { shape: "block"; ratio: number }
  /** A picture from stamps.ts, filled or only its outline. */
  | { shape: "stamp"; name: string; outline?: boolean };

/** How the width differs at one end of a stroke. */
export interface Taper {
  /** Over how long, in brush widths. */
  length: number;
  /** The width at the very end, as a share of the full width. Over 1 swells. */
  width: number;
}

/** Texture that stays put on the paper. */
export interface Grain {
  /** Share of specks left blank, 0 to 1. */
  holes: number;
  /** The faintest a painted speck can be, 0 to 1. */
  floor: number;
  /** A speck's size in canvas pixels. */
  cell: number;
}

/** A regular fill that stays put on the paper. */
export interface Pattern {
  kind:
    | "stripes-v"
    | "stripes-h"
    | "diagonal"
    | "dots"
    | "cross"
    | "houndstooth"
    | "checker"
    | "mesh-lines"
    | "mesh-dots";
  /** The size of one repeat in pixels, or else as a share of the brush size. */
  cell?: number;
  share?: number;
  /** How much of it is filled, 0 to 1. */
  level?: number;
}

/** Wet paint taking on the colours it passes over. Both are 0 to 1, per dab. */
export interface Mix {
  pickup: number;
  /** How fast the brush returns to its own colour. */
  recover: number;
}

export interface Dabs {
  tip: Tip;
  /** Distance between dabs, in brush widths. */
  spacing: number;
  /** Opacity of one dab. */
  flow: number;
  /** Random offset, in brush widths. */
  scatter?: number;
  /** Whether the tip faces the way the stroke goes, or any way at all. */
  turn?: "follow" | "random";
  mix?: Mix;
  /** A dab's size compared with the brush's, 1 unless set. */
  fleck?: number;
  /** How much dabs differ in size and strength, 0 to 1. */
  vary?: number;
  /** A second tip that takes every other turn. */
  alternate?: Tip;
  /** Extra rotation, in degrees. */
  angle?: number;
  /** Steps from one side of the path to the other, in brush widths. */
  zigzag?: number;
  /** Dabs line up on a grid the size of the brush, like pixel art. */
  snap?: boolean;
  /** Degrees the colour's hue moves for each brush width travelled. */
  hue?: number;
  /** How much dabs differ in lightness, 0 to 1. */
  shade?: number;
}

/** A second, narrower stroke inside the first. */
export interface Inner {
  /** As a share of the brush's width. */
  width: number;
  /** How solid the middle is; 0 leaves it hollow. */
  alpha: number;
  /** How far the middle's colour is taken towards white. */
  tone: number;
  /** Breaks the surrounding line into stitches. */
  dashed?: boolean;
}

export interface Brush {
  id: string;
  name: string;
  group: BrushGroup;
  /** The size it starts at, in canvas pixels. */
  size: number;
  /** How much a stroke covers at 100% opacity. */
  strength: number;
  /** Blurred edges, as a share of the size. */
  soft?: number;
  grain?: Grain;
  pattern?: Pattern;
  start?: Taper;
  end?: Taper;
  /** A flat nib held at this angle, in degrees. */
  nib?: number;
  /** Set for brushes that stamp a tip along the path instead of drawing a line. */
  dabs?: Dabs;
  /** The paint comes in gradually over this many brush widths. */
  fadeIn?: number;
  inner?: Inner;
  /** A glow around the stroke, as a share of the size. */
  glow?: number;
  /** A drop shadow, offset by a share of the size. */
  shadow?: { offset: number; hatched?: boolean };
  /** How the stroke lands on the layer, if not simply on top. */
  blend?: "lighter" | "multiply" | "destination-over" | "color" | "soft-light";
  /** Hollow strokes that join onto each other. */
  connect?: boolean;
}

export type Extra = Partial<Omit<Brush, "id" | "name" | "group" | "size">>;

export const brush = (
  group: BrushGroup,
  id: string,
  name: string,
  size: number,
  extra: Extra = {},
): Brush => ({ id, name, group, size, strength: 1, ...extra });

export const ends = (inLength: number, inWidth: number, outLength: number, outWidth: number) => ({
  start: { length: inLength, width: inWidth },
  end: { length: outLength, width: outWidth },
});

export const grain = (holes: number, floor: number, cell = 1): Grain => ({ holes, floor, cell });

export const cloud = (puffs: number, puff: number): Tip => ({ shape: "cloud", puffs, puff });

export const soft = (core: number): Tip => ({ shape: "soft", core });

export const stamp = (name: string, outline = false): Tip =>
  outline ? { shape: "stamp", name, outline } : { shape: "stamp", name };

export const hairs = (
  count: number,
  set?: "middle" | "side" | "curve" | "clumps",
  thick = 1,
): Tip => ({ shape: "bristle", hairs: count, set, thick });

/** A dab brush whose tip trails its hairs along the stroke. */
export const bristled = (
  group: BrushGroup,
  id: string,
  name: string,
  size: number,
  tip: Tip,
  dabs: Partial<Dabs> = {},
  extra: Extra = {},
) =>
  brush(group, id, name, size, {
    dabs: { tip, spacing: 0.035, flow: 0.25, turn: "follow", ...dabs },
    ...extra,
  });

/** How each family of paints comes: mixing more or less with what is there. */
const WETNESS = [
  { id: "mix", name: "Mix", pickup: 0.35, recover: 0.08, flow: 1, strength: 1 },
  { id: "mix-2", name: "Mix 2", pickup: 0.6, recover: 0.05, flow: 1.2, strength: 1 },
  { id: "water", name: "Water", pickup: 0.75, recover: 0.03, flow: 0.5, strength: 0.75 },
  { id: "opaque", name: "Opaque", pickup: 0.15, recover: 0.2, flow: 1.4, strength: 1 },
  { id: "opaque-2", name: "Opaque 2", pickup: 0, recover: 1, flow: 2, strength: 1 },
];

export const family = (
  group: BrushGroup,
  id: string,
  name: string,
  size: number,
  base: Dabs,
  extra: Extra = {},
) =>
  WETNESS.map((wet) =>
    brush(group, `${id}-${wet.id}`, `${name} (${wet.name})`, size, {
      strength: wet.strength,
      dabs: {
        ...base,
        flow: Math.min(1, base.flow * wet.flow),
        mix: wet.pickup ? { pickup: wet.pickup, recover: wet.recover } : undefined,
      },
      ...extra,
    }),
  );
