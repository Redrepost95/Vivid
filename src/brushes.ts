// Every brush, in the order the library lists them. brushEngine.ts does the painting, so
// a new brush is usually just another entry in one of the lists gathered here.
import { airbrushes, inks, markers, pencils, pens, watercolors } from "./brushesBasic";
import { decorations, sparkles } from "./brushesDecor";
import { effects, patterned, ruled, speckled } from "./brushesEffects";
import { bristles, edgeWatercolors, flourishes, paints, pastels } from "./brushesPaint";
import type { Brush, BrushGroup } from "./brushTypes";

export type { Brush, BrushGroup } from "./brushTypes";

export const BRUSH_GROUPS: { id: BrushGroup; label: string }[] = [
  { id: "pens", label: "Pens" },
  { id: "ink", label: "Ink" },
  { id: "pencils", label: "Pencils" },
  { id: "markers", label: "Markers" },
  { id: "airbrush", label: "Airbrush" },
  { id: "watercolor", label: "Watercolor" },
  { id: "paint", label: "Paint" },
  { id: "bristle", label: "Bristle" },
  { id: "pastel", label: "Pastel" },
  { id: "effects", label: "Effects" },
  { id: "lines", label: "Lines" },
  { id: "patterns", label: "Patterns" },
  { id: "sparkle", label: "Sparkle" },
  { id: "chains", label: "Chains" },
  { id: "shapes", label: "Shapes" },
  { id: "flowers", label: "Flowers" },
  { id: "nature", label: "Nature" },
];

const everything: Brush[] = [
  ...pens,
  ...inks,
  ...flourishes,
  ...pencils,
  ...markers,
  ...airbrushes,
  ...watercolors,
  ...edgeWatercolors,
  ...paints,
  ...bristles,
  ...pastels,
  ...effects,
  ...ruled,
  ...patterned,
  ...speckled,
  ...sparkles,
  ...decorations,
];

/** Sorted by group, so that stepping through brushes goes group by group. */
export const BRUSHES: Brush[] = BRUSH_GROUPS.flatMap(({ id }) =>
  everything.filter((entry) => entry.group === id),
);

const byId = new Map(BRUSHES.map((entry) => [entry.id, entry]));

export const findBrush = (id: string): Brush | undefined => byId.get(id);

/** The brush with this id, or the plain pen if there is no such brush. */
export const brushById = (id: string): Brush => byId.get(id) ?? byId.get("digital-pen")!;

/** What the eraser paints with: a plain round pen. */
export const ERASER_BRUSH: Brush = brushById("digital-pen");
