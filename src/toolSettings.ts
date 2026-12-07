// What the tools are set to. Remembered between sessions.
import { getSettings } from "./appSettings";
import { brushById, findBrush } from "./brushes";
import type { LiquifyMode } from "./liquify";
import type { SelectionMode } from "./selection";
import type { ShapeSettings } from "./shapeBrush";
import type { TextStyle } from "./textRender";
import type { TransformMode } from "./transformShapes";
import type { Interpolation } from "./warpRender";

export type Tool =
  | "brush"
  | "eraser"
  | "smudge"
  | "blur"
  | "liquify"
  | "transform"
  | "text"
  | "lasso"
  | "fill"
  | "picker";

export interface TransformSettings {
  mode: TransformMode;
  interpolation: Interpolation;
  target: "layer" | "canvas";
  /** Frame what is painted, instead of the whole canvas. */
  aroundObject: boolean;
  /** Whether perspective corners move on their own. */
  perspective: boolean;
  divisionX: number;
  divisionY: number;
  /** Percent. */
  smoothness: number;
  /** Copies across and down when repeating. */
  repeatX: number;
  repeatY: number;
}

export interface LiquifySettings extends EffectSettings {
  mode: LiquifyMode;
}

export interface EffectSettings {
  size: number;
  /** Percent. */
  strength: number;
}

export interface StrokeSettings {
  /** Diameter in canvas pixels. */
  size: number;
  /** Percent. */
  opacity: number;
  smoothing: number;
  /** Whether pen pressure changes the size. */
  pressure: boolean;
}

export interface ToolSettings {
  tool: Tool;
  brushId: string;
  /** The size and opacity each other brush was last used at. */
  brushMemory: Record<string, { size: number; opacity: number }>;
  /** The settings of the brush in hand. */
  brush: StrokeSettings;
  eraser: StrokeSettings;
  smudge: EffectSettings;
  blur: EffectSettings;
  liquify: LiquifySettings;
  transform: TransformSettings;
  lassoMode: SelectionMode;
  shape: ShapeSettings;
  /** How the next text box will look. */
  text: TextStyle;
  tolerance: number;
  /** "#rrggbb" */
  colour: string;
  panelHidden: boolean;
  layersHidden: boolean;
  /** Which defaults the saved settings started from. */
  revision: number;
}

export const MAX_BRUSH_SIZE = 300;
/** Liquify works on whole shapes, so it goes bigger. */
export const MAX_LIQUIFY_SIZE = 500;

/** The size of whatever the tool in hand draws a circle with, if it has one. */
export function sizedSettings(settings: ToolSettings): { size: number } | null {
  const { tool } = settings;
  if (tool === "brush" || tool === "eraser" || tool === "smudge" || tool === "blur") {
    return settings[tool];
  }
  return tool === "liquify" ? settings.liquify : null;
}

/** Swaps brushes, keeping each one's own size and opacity when enabled. */
export function switchBrush(settings: ToolSettings, id: string): void {
  if (id === settings.brushId || !findBrush(id)) return;
  if (getSettings().brush.rememberBrushMemory) {
    const { size, opacity } = settings.brush;
    settings.brushMemory[settings.brushId] = { size, opacity };
    Object.assign(
      settings.brush,
      settings.brushMemory[id] ?? { size: brushById(id).size, opacity: 100 },
    );
  }
  settings.brushId = id;
}

/** What the four brushes of earlier versions are called now. */
const OLD_BRUSHES: Record<string, string> = {
  pen: "digital-pen",
  pencil: "pencil-1",
  marker: "marker",
  airbrush: "airbrush-normal",
};

const KEY = "vivid.tools";

const defaults = (): ToolSettings => ({
  tool: "brush",
  brushId: "digital-pen",
  brushMemory: {},
  brush: { size: 24, opacity: 100, smoothing: 0, pressure: true },
  eraser: { size: 48, opacity: 100, smoothing: 0, pressure: true },
  smudge: { size: 48, strength: 70 },
  blur: { size: 48, strength: 60 },
  liquify: { mode: "push", size: 120, strength: 80 },
  transform: {
    mode: "scale",
    interpolation: "bilinear",
    target: "layer",
    aroundObject: true,
    perspective: true,
    divisionX: 3,
    divisionY: 3,
    smoothness: 100,
    repeatX: 3,
    repeatY: 3,
  },
  text: {
    font: "Arial",
    size: 96,
    colour: "#000000",
    strokeColour: "#ffffff",
    strokeWidth: 0,
    align: "left",
    vertical: false,
    padX: 12,
    padY: 8,
    charSpacing: 0,
    lineSpacing: 0,
  },
  tolerance: getSettings().brush.fillDefaultTolerance,
  lassoMode: "add",
  shape: {
    kind: "default",
    fillMode: "fill",
    fromCenter: false,
    lineWidth: 8,
    outlineColor: "#000000",
    cornerRadius: 20,
    sides: 6,
    starPoints: 5,
    starInner: 45,
  },
  colour: "#000000",
  panelHidden: false,
  layersHidden: false,
  revision: 2,
});

export function loadToolSettings(): ToolSettings {
  const base = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<ToolSettings> & {
      brushKind?: string;
    };
    if (!saved.brushId && saved.brushKind) saved.brushId = OLD_BRUSHES[saved.brushKind];
    delete saved.brushKind;
    if (saved.brushId && !findBrush(saved.brushId)) delete saved.brushId;
    // Smoothing used to start at 4, which made the brush trail behind the pointer.
    // Anyone still on that untouched value moves to none.
    if (saved.brush && !saved.revision && saved.brush.smoothing === 4) saved.brush.smoothing = 0;
    return {
      ...base,
      ...saved,
      revision: base.revision,
      transform: { ...base.transform, ...saved.transform },
      text: { ...base.text, ...saved.text },
      brush: { ...base.brush, ...saved.brush },
      eraser: { ...base.eraser, ...saved.eraser },
      smudge: { ...base.smudge, ...saved.smudge },
      blur: { ...base.blur, ...saved.blur },
      liquify: { ...base.liquify, ...saved.liquify },
      shape: { ...base.shape, ...saved.shape, kind: "default" },
    };
  } catch {
    return base;
  }
}

export function saveToolSettings(settings: ToolSettings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
