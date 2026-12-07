// Decorative brushes: sparkles, showers, chains, knits, shapes, flowers and plants.
// Almost all of them stamp a picture from stamps.ts along the stroke.
import {
  brush,
  stamp,
  type Brush,
  type BrushGroup,
  type Dabs,
  type Extra,
  type Tip,
} from "./brushTypes";

const make = (
  group: BrushGroup,
  id: string,
  name: string,
  size: number,
  tip: Tip,
  dabs: Partial<Dabs> = {},
  extra: Extra = {},
) => brush(group, id, name, size, { dabs: { tip, spacing: 1.25, flow: 1, ...dabs }, ...extra });

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// ---- Sparkle ----

/** Marks flung about the path in differing sizes. */
const flung = (
  id: string,
  name: string,
  size: number,
  picture: string,
  dabs: Partial<Dabs> = {},
  extra: Extra = {},
) =>
  make(
    "sparkle",
    id,
    name,
    size,
    stamp(picture),
    { spacing: 0.22, fleck: 0.4, vary: 0.65, scatter: 0.5, ...dabs },
    extra,
  );

const add: Extra = { blend: "lighter" };

const sequin = (id: string, name: string, picture: string) =>
  flung(id, name, 50, picture, { spacing: 0.12, fleck: 0.24, scatter: 0.85, turn: "random" }, add);

export const sparkles: Brush[] = [
  flung("glitter-pen", "Glitter Pen", 30, "burst", {
    fleck: 1,
    vary: 0.5,
    scatter: 0.15,
    turn: "random",
  }),
  sequin("sequin", "Sequin Pen - Add", "round"),
  sequin("sequin-hexagon", "Sequin Pen (Hexagon) - Add", "hexagon"),
  sequin("sequin-star", "Sequin Pen (Star) - Add", "star"),
  sequin("sequin-heart", "Sequin Pen (Heart) - Add", "heart"),
  flung("sparkler", "Sparkler - Add", 120, "burst", { turn: "random" }, add),
  flung("glitter-dot", "Glitter Dot - Add", 100, "soft-dot", { fleck: 0.3, spacing: 0.25 }, add),
  flung("glitter-heart", "Glitter Heart - Add", 100, "glow-heart", { spacing: 0.3 }, add),
  ...[1, 2, 3, 4, 5, 6].map((n) =>
    flung(`glitter-${n}`, `Glitter ${n} - Add`, 100, `sparkle-${n}`, {}, add),
  ),
  flung("flower-shower", "Flower Shower", 120, "cherry", { turn: "random", fleck: 0.3 }),
  flung("leaf-shower", "Leaf Shower", 120, "leaf", {
    turn: "random",
    fleck: 0.45,
    spacing: 0.08,
    shade: 0.35,
  }),
  flung("leaves-1", "Leaves 1", 100, "leaf", {
    turn: "random",
    fleck: 0.35,
    scatter: 0.25,
    spacing: 0.1,
    shade: 0.4,
  }),
  flung("leaves-2", "Leaves 2", 100, "diamond", {
    turn: "random",
    fleck: 0.4,
    scatter: 0.3,
    spacing: 0.14,
    shade: 0.4,
  }),
  flung("fur-1", "Fur 1", 80, "fur", {
    turn: "random",
    fleck: 0.9,
    vary: 0.4,
    scatter: 0.12,
    spacing: 0.12,
    flow: 0.65,
    shade: 0.4,
  }),
  flung("fur-2", "Fur 2", 90, "fur", {
    turn: "random",
    fleck: 1,
    vary: 0.3,
    scatter: 0.08,
    spacing: 0.08,
  }),
];

// ---- Chains, knits, braids and lace ----

/** Links that take turns lying flat and standing on edge. */
const chain = (id: string, name: string, picture: string, spacing: number, extra: Extra = {}) =>
  make(
    "chains",
    id,
    name,
    32,
    stamp(picture),
    { turn: "follow", spacing, alternate: stamp("link-side") },
    extra,
  );

const CHAIN_SPACING = [0.55, 0.5, 0.48, 0.4, 0.45, 0.3, 0.42, 0.55];

const chains: Brush[] = [
  chain("chain-1", "Chain 1", "link-1", 0.68),
  ...[2, 3, 4, 5, 6, 7, 8].flatMap((n) => [
    chain(`chain-${n}`, `Chain ${n} (Color) - Chain`, `link-${n}`, CHAIN_SPACING[n - 1]),
    // The outlined kind is a solid chain with a pale core.
    chain(
      `chain-${n}-outline`,
      `Chain ${n} (Outline, Color) - Chain`,
      `link-${n}`,
      CHAIN_SPACING[n - 1],
      { shadow: { offset: 0.06 } },
    ),
  ]),
];

const woven = (
  id: string,
  name: string,
  size: number,
  picture: string,
  dabs: Partial<Dabs> = {},
  extra: Extra = {},
) =>
  make(
    "chains",
    id,
    name,
    size,
    stamp(picture),
    { turn: "follow", spacing: 0.3, ...dabs },
    extra,
  );

const weaves: Brush[] = [
  make("chains", "lace", "Lace", 60, stamp("lace"), { turn: "follow", spacing: 0.86 }),
  woven("knitting", "Knitting", 40, "knit", { spacing: 0.22 }),
  woven("knitting-change", "Knitting (Color Change)", 40, "knit", { spacing: 0.22, hue: 18 }),
  woven("knitting-gradation", "Knitting (Gradation)", 40, "knit", { spacing: 0.22, shade: 0.8 }),
  woven("braid-white", "Braid (White)", 36, "braid", { spacing: 0.5 }),
  woven("braid-pale", "Braid (Pale)", 36, "braid", { spacing: 0.5 }, {
    inner: { width: 0.9, alpha: 0.3, tone: 0.5 },
  }),
  woven("braid-light", "Braid (Light)", 36, "braid", { spacing: 0.34, shade: 0.5 }),
  woven("strand-braid", "Four Strand Braid - Behind Pattern", 40, "strand", { spacing: 0.34 }, {
    blend: "destination-over",
  }),
  woven(
    "strand-braid-outline",
    "Four Strand Braid (Outline) - Behind Pattern",
    40,
    "strand",
    { tip: stamp("strand", true), spacing: 0.34 },
    { blend: "destination-over" },
  ),
];

// ---- Shapes and pictures repeated along the path ----

type Picture = [name: string, picture: string, dabs?: Partial<Dabs>];

const stamps = (group: BrushGroup, size: number, list: Picture[]) =>
  list.map(([name, picture, dabs]) => make(group, slug(name), name, size, stamp(picture), dabs));

/** The same pictures filled in and as outlines. */
const paired = (group: BrushGroup, size: number, list: Picture[]) =>
  list.flatMap(([name, picture, dabs]) => [
    make(group, slug(name), name, size, stamp(picture), dabs),
    make(group, `${slug(name)}-outline`, `${name} (Outline)`, size, stamp(picture, true), dabs),
  ]);

const shapes: Brush[] = [
  ...stamps("shapes", 100, [
    ["Splash", "splash"],
    ["Circle (Edge)", "circle-edge"],
    ["Flare", "flare"],
    ["Light 4", "light-4"],
    ["Light 6", "light-6"],
    ["Light 8", "light-8"],
    ["Heart", "heart"],
    ["Star", "star"],
    ["Star (Round)", "star-round"],
    ["Triangle", "triangle"],
    ["Triangle (Noise)", "shard", { turn: "random", vary: 0.4 }],
    ["Pentagon", "pentagon"],
    ["Hexagon", "hexagon"],
    ["Blur Circle (In)", "blur-circle-in"],
    ["Blur Circle (Out)", "blur-circle-out"],
    ["Blur Pentagon (In)", "blur-pentagon-in"],
    ["Blur Pentagon (Out)", "blur-pentagon-out"],
    ["Square", "diamond"],
  ]),
  ...paired("shapes", 100, [
    ["Waterwheel", "waterwheel"],
    ["Gear Wheel1", "gear-1"],
    ["Gear Wheel2", "gear-2"],
    ["Pinwheel", "pinwheel"],
    ["Light Diamond", "light-diamond"],
    ["Queen Crown", "queen-crown"],
    ["King Crown", "king-crown"],
    ["Drop", "drop"],
  ]),
  ...stamps("shapes", 100, [
    ["Doublet Note", "double-note"],
    ["Snow1", "snow-1"],
    ["Snow2", "snow-2"],
    ["Pentagram1", "pentagram-1", { fleck: 0.12, spacing: 0.14 }],
    ["Pentagram2", "pentagram-2"],
    ["Pentagram3", "pentagram-3"],
    ["Hexagram1", "hexagram-1"],
    ["Hexagram2", "hexagram-2"],
    ["Hexagram3", "hexagram-3"],
    ["Diamond (Real Top)", "gem-top"],
    ["Diamond (Real Side)", "gem-side"],
    ["Diamond (Icon)", "gem-icon"],
    ["Spider Net", "web"],
    ["Beads (Normal)", "bead", { spacing: 0.95 }],
  ]),
  brush("shapes", "beads-thickness", "Beads (Thickness)", 80, {
    dabs: { tip: stamp("bead"), spacing: 0.85, flow: 1 },
    start: { length: 5, width: 0.35 },
    end: { length: 5, width: 0.35 },
  }),
];

// ---- Flowers, leaves and creatures ----

const flowers: Brush[] = [
  ...paired("flowers", 80, [
    ["Petal", "petal"],
    ["Cherry Blossom", "cherry"],
    ["Chrysanthemum", "chrysanthemum"],
    ["Ume Blossom", "ume"],
    ["Balloon Flower", "balloon-flower"],
    ["Morning Glory", "morning-glory"],
    ["Peony", "peony"],
    ["Rose", "rose"],
    ["Leaf", "leaf"],
  ]),
  make("flowers", "leaf-color", "Leaf (Color)", 80, stamp("leaf-bunch"), {
    turn: "random",
    vary: 0.5,
    scatter: 0.3,
    shade: 0.6,
    spacing: 0.9,
  }),
  ...paired("flowers", 80, [
    ["Ginkgo", "ginkgo"],
    ["Maple", "maple"],
    ["Wood Sorrel", "sorrel"],
    ["Clover", "clover"],
  ]),
  ...stamps("flowers", 90, [
    ["Feather", "feather"],
    ["Swallowtail", "swallowtail"],
  ]),
  ...paired("flowers", 80, [["Dragonfly", "dragonfly"]]),
  // A single track follows the way you draw; the plural leaves a wandering trail.
  ...paired("flowers", 60, [
    ["Cat Footprint", "paw", { turn: "follow", angle: 90, spacing: 1.3 }],
    [
      "Cat Footprints",
      "paw",
      { turn: "follow", angle: 90, spacing: 0.85, fleck: 0.55, zigzag: 0.42 },
    ],
  ]),
];

// ---- Grass and trees ----

const grass = (name: string, picture: string) => [
  make("nature", slug(`grass ${name}`), `Grass (${name})`, 120, stamp(picture), {
    spacing: 0.42,
    vary: 0.2,
  }),
  // The "Color" kind is thicker and of many shades.
  make("nature", slug(`grass ${name} color`), `Grass (${name}, Color)`, 120, stamp(picture), {
    spacing: 0.24,
    vary: 0.45,
    scatter: 0.12,
    shade: 0.7,
  }),
];

const nature: Brush[] = [
  ...grass("Fern", "fern"),
  ...grass("Green foxtail", "foxtail"),
  ...grass("Sedge", "sedge"),
  ...grass("Nutsedge", "nutsedge"),
  ...grass("Goosegrass", "goosegrass"),
  ...grass("Kentucky Bluegrass", "bluegrass"),
  ...grass("Luzula", "luzula"),
  ...stamps("nature", 200, [
    ["Tree 1", "tree-1", { spacing: 0.6, vary: 0.25 }],
    ["Tree 2", "tree-2", { spacing: 0.55, vary: 0.2 }],
    ["Trunk 1", "trunk-1", { spacing: 0.6, vary: 0.25 }],
  ]),
];

export const decorations: Brush[] = [...chains, ...weaves, ...shapes, ...flowers, ...nature];
