// Layer blend modes, Canvas2D / CSS / PSD mappings, Alpha Lock enforcement, and clipping-group compositor.
import type { Rect } from "./brushEngine";

export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "add"
  | "overlay"
  | "soft-light"
  | "hard-light"
  | "color-dodge"
  | "color-burn"
  | "darken"
  | "lighten"
  | "difference"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity";

export const BLEND_MODES: { mode: BlendMode; label: string; tip: string }[] = [
  { mode: "normal", label: "Normal", tip: "Standard opaque/translucent paint" },
  { mode: "multiply", label: "Multiply", tip: "Darkens underlying colors — ideal for shadows & shading" },
  { mode: "screen", label: "Screen", tip: "Softly brightens — ideal for light beams & glow" },
  { mode: "add", label: "Add", tip: "Intense additive brightness — neon, fire, and magic sparks" },
  { mode: "overlay", label: "Overlay", tip: "Boosts contrast — deepens darks and lifts lights" },
  { mode: "soft-light", label: "Soft Light", tip: "Gentle diffused lighting & warm/cool color tinting" },
  { mode: "hard-light", label: "Hard Light", tip: "Strong spotlight contrast matching painted colors" },
  { mode: "color-dodge", label: "Color Dodge", tip: "Vivid luminous highlight burn" },
  { mode: "color-burn", label: "Color Burn", tip: "Deep saturated shadow burn" },
  { mode: "darken", label: "Darken", tip: "Keeps only the darker color between layers" },
  { mode: "lighten", label: "Lighten", tip: "Keeps only the lighter color between layers" },
  { mode: "difference", label: "Difference", tip: "Subtracts overlapping color values" },
  { mode: "hue", label: "Hue", tip: "Applies painted hue while keeping base brightness & saturation" },
  { mode: "saturation", label: "Saturation", tip: "Changes color intensity without changing brightness" },
  { mode: "color", label: "Color", tip: "Tints grayscale art while preserving shading detail" },
  { mode: "luminosity", label: "Luminosity", tip: "Changes brightness/shading while keeping underlying colors" },
];

export function blendTip(mode: BlendMode = "normal"): string {
  return BLEND_MODES.find((b) => b.mode === mode)?.tip ?? "Layer blend mode";
}

export function canvasComposite(mode: BlendMode = "normal"): GlobalCompositeOperation {
  if (mode === "normal") return "source-over";
  if (mode === "add") return "lighter";
  return mode;
}

export function cssMixBlend(mode: BlendMode = "normal"): string {
  if (mode === "add") return "plus-lighter";
  return mode;
}

const PSD_BLEND_KEYS: Record<BlendMode, string> = {
  normal: "norm",
  multiply: "mul ",
  screen: "scrn",
  add: "lddg",
  overlay: "over",
  "soft-light": "sLit",
  "hard-light": "hLit",
  "color-dodge": "div ",
  "color-burn": "idiv",
  darken: "dark",
  lighten: "lite",
  difference: "diff",
  hue: "hue ",
  saturation: "sat ",
  color: "colr",
  luminosity: "lum ",
};

export function psdBlendKey(mode: BlendMode = "normal"): string {
  return PSD_BLEND_KEYS[mode] ?? "norm";
}

/**
 * Enforces Alpha Lock on `target` inside `area` using `before` alpha:
 * pixels that were empty remain transparent; painted pixels preserve exact original alpha edges.
 */
export function enforceAlphaLock(
  target: CanvasRenderingContext2D,
  before: ImageData,
  area: Rect,
): void {
  const { x, y, width, height } = area;
  if (width <= 0 || height <= 0) return;
  const cur = target.getImageData(x, y, width, height);
  const cd = cur.data;
  const bd = before.data;
  const len = Math.min(cd.length, bd.length);
  for (let i = 0; i < len; i += 4) {
    const a = bd[i + 3];
    if (a === 0) {
      cd[i] = cd[i + 1] = cd[i + 2] = cd[i + 3] = 0;
    } else {
      cd[i + 3] = a;
    }
  }
  target.putImageData(cur, x, y);
}

/**
 * Enforces Alpha Lock on `target` inside `area` using the pre-stroke snapshot canvas `before`.
 */
export function lockAlphaFromCanvas(
  target: CanvasRenderingContext2D,
  before: HTMLCanvasElement,
  area: Rect,
): void {
  const { x, y, width, height } = area;
  if (width <= 0 || height <= 0) return;
  const ctx = before.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  enforceAlphaLock(target, ctx.getImageData(x, y, width, height), area);
}

export interface CompositableLayer {
  visible: boolean;
  opacity: number;
  blend?: BlendMode;
  clipped?: boolean;
  source: HTMLCanvasElement | ImageBitmap | null;
}

function makeScratch(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! };
}

/**
 * Draws ordered layers (`layers` bottom-first) onto `target`, accurately resolving
 * per-layer Blend Modes and Photoshop/ibisPaint-style Clipping Mask chains (`clipped`).
 */
export function drawLayersComposite(
  target: CanvasRenderingContext2D,
  layers: CompositableLayer[],
  width: number,
  height: number,
  sourceRect?: Rect,
): void {
  let groupBuf: ReturnType<typeof makeScratch> | null = null;
  let maskBuf: ReturnType<typeof makeScratch> | null = null;

  const paintPiece = (ctx: CanvasRenderingContext2D, source: HTMLCanvasElement | ImageBitmap) => {
    if (sourceRect) {
      ctx.drawImage(
        source,
        sourceRect.x,
        sourceRect.y,
        sourceRect.width,
        sourceRect.height,
        0,
        0,
        width,
        height,
      );
    } else {
      ctx.drawImage(source, 0, 0, width, height);
    }
  };

  for (let i = 0; i < layers.length; i++) {
    const base = layers[i];
    if (base.clipped && i > 0) continue; // Handled when traversing its unclipped base layer below.

    // Skip base + all consecutive clipped layers attached to it if base itself is hidden.
    if (!base.visible || !base.source) continue;

    // Gather consecutive layers above `base` that are clipped onto it.
    const clippedChain: CompositableLayer[] = [];
    let j = i + 1;
    while (j < layers.length && layers[j].clipped) {
      if (layers[j].visible && layers[j].source) clippedChain.push(layers[j]);
      j++;
    }

    if (clippedChain.length === 0) {
      target.save();
      target.globalAlpha = base.opacity / 100;
      target.globalCompositeOperation = canvasComposite(base.blend);
      paintPiece(target, base.source);
      target.restore();
      continue;
    }

    groupBuf ??= makeScratch(width, height);
    maskBuf ??= makeScratch(width, height);
    const gc = groupBuf.context;
    const mc = maskBuf.context;

    mc.globalCompositeOperation = "copy";
    mc.globalAlpha = base.opacity / 100;
    paintPiece(mc, base.source);

    gc.globalCompositeOperation = "copy";
    gc.globalAlpha = 1;
    gc.drawImage(maskBuf.canvas, 0, 0);

    for (const clip of clippedChain) {
      if (!clip.source) continue;
      gc.globalAlpha = clip.opacity / 100;
      gc.globalCompositeOperation = canvasComposite(clip.blend);
      paintPiece(gc, clip.source);
    }

    // Confine all blended clipped paint strictly inside the base layer's alpha silhouette.
    gc.globalAlpha = 1;
    gc.globalCompositeOperation = "destination-in";
    gc.drawImage(maskBuf.canvas, 0, 0);
    gc.globalCompositeOperation = "source-over";

    target.save();
    target.globalAlpha = 1;
    target.globalCompositeOperation = canvasComposite(base.blend);
    target.drawImage(groupBuf.canvas, 0, 0, width, height);
    target.restore();
  }
}
