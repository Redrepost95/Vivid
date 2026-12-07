// Full catalog of 61 Effects (FX), categories, rich UI schemas, defaults, and pixel execution dispatcher.
import { applyBlurAndNoiseFx } from "./fxBlur";
import { applyColorFx, type FxParams } from "./fxColor";
import { applyGenerateFx } from "./fxGenerate";
import type { FxContext } from "./fxShared";
import { applyStylizeFx } from "./fxStylize";

export type { FxParams };

export type FxCategoryId = "all" | "recent" | "color" | "blur" | "style" | "draw" | "noise";

export const FX_CATEGORIES: { id: FxCategoryId; label: string }[] = [
  { id: "all", label: "All" },
  { id: "recent", label: "Recent" },
  { id: "color", label: "Adjust Color" },
  { id: "blur", label: "Blur & Sharpen" },
  { id: "style", label: "Style & Glass" },
  { id: "draw", label: "Draw & Generate" },
  { id: "noise", label: "Noise & Glitch" },
];

export type FxField =
  | {
      kind: "range";
      key: string;
      label: string;
      min: number;
      max: number;
      step?: number;
      unit?: string;
      visibleWhen?: (params: FxParams) => boolean;
    }
  | {
      kind: "segmented";
      key: string;
      label: string;
      options: { value: string; label: string }[];
      visibleWhen?: (params: FxParams) => boolean;
    }
  | {
      kind: "select";
      key: string;
      label: string;
      options: { value: string; label: string }[];
      visibleWhen?: (params: FxParams) => boolean;
    }
  | {
      kind: "color";
      key: string;
      label: string;
      pickFromPreview?: boolean;
      visibleWhen?: (params: FxParams) => boolean;
    }
  | {
      kind: "checkbox";
      key: string;
      label: string;
      visibleWhen?: (params: FxParams) => boolean;
    }
  | {
      kind: "text";
      key: string;
      label: string;
      placeholder?: string;
      visibleWhen?: (params: FxParams) => boolean;
    }
  | {
      kind: "seed";
      key: string;
      label: string;
      visibleWhen?: (params: FxParams) => boolean;
    }
  | { kind: "tone-curve" }
  | { kind: "color-balance" }
  | { kind: "levels" }
  | { kind: "gradation-preview" };

export interface FxDefinition {
  id: string;
  name: string;
  category: Exclude<FxCategoryId, "all" | "recent">;
  summary: string;
  /** Default parameter object (cloned when opening FX). */
  defaults: FxParams;
  fields: FxField[];
  /** Whether clicking/dragging on the preview canvas updates `(cx, cy)` percentage point. */
  hasCenter?: (params: FxParams) => boolean;
  /** Whether this filter clears opaque pixels to transparent alpha under its settings. */
  createsTransparency?: (params: FxParams) => boolean;
}

const CENTER_FIELDS: FxField[] = [
  { kind: "range", key: "cx", label: "Center X", min: 0, max: 100, unit: "%" },
  { kind: "range", key: "cy", label: "Center Y", min: 0, max: 100, unit: "%" },
];

const BLEND_OPTIONS = [
  { value: "replace", label: "Replace" },
  { value: "overlay", label: "Overlay" },
  { value: "multiply", label: "Multiply" },
  { value: "screen", label: "Screen" },
];

export const GRADATION_PRESETS: Record<string, { label: string; shadow: string; mid: string; high: string }> = {
  sunset: { label: "Sunset Gold", shadow: "#181038", mid: "#e04868", high: "#ffe885" },
  cyber: { label: "Cyber Neon", shadow: "#0b0724", mid: "#9d4edd", high: "#4cc9f0" },
  sepia: { label: "Sepia Vintage", shadow: "#2a190e", mid: "#9c6b45", high: "#f4e1c1" },
  thermal: { label: "Thermal Heat", shadow: "#10126b", mid: "#e63946", high: "#fff6a8" },
  icefire: { label: "Ice & Fire", shadow: "#023e8a", mid: "#90e0ef", high: "#ff7b00" },
  noir: { label: "Blue Noir", shadow: "#090d16", mid: "#3b5278", high: "#e2ecff" },
};

export const TONE_CURVE_PRESETS: Record<string, { label: string; points: [number, number][] }> = {
  linear: { label: "Linear (Reset)", points: [[0, 0], [1, 1]] },
  scurve: { label: "Contrast S-Curve", points: [[0, 0], [0.25, 0.16], [0.5, 0.5], [0.75, 0.84], [1, 1]] },
  matte: { label: "Soft Matte Lift", points: [[0, 0.12], [0.35, 0.34], [0.75, 0.78], [1, 0.94]] },
  punch: { label: "High Punch", points: [[0, 0], [0.22, 0.08], [0.78, 0.92], [1, 1]] },
  brighten: { label: "Brighten Mids", points: [[0, 0], [0.45, 0.62], [1, 1]] },
  darken: { label: "Deepen Shadows", points: [[0, 0], [0.55, 0.36], [1, 1]] },
  invert: { label: "Invert", points: [[0, 1], [1, 0]] },
};

export const FX_CATALOG: FxDefinition[] = [
  // ---- Adjust Color (16) ----
  {
    id: "brightness-contrast",
    name: "Brightness & Contrast",
    category: "color",
    summary: "Adjust overall exposure brightness and contrast punch.",
    defaults: { brightness: 16, contrast: 24, mode: "linear" },
    fields: [
      { kind: "range", key: "brightness", label: "Brightness", min: -100, max: 100, unit: "%" },
      { kind: "range", key: "contrast", label: "Contrast", min: -100, max: 100, unit: "%" },
      {
        kind: "segmented",
        key: "mode",
        label: "Curve Mode",
        options: [
          { value: "linear", label: "Linear" },
          { value: "scurve", label: "S-Curve" },
        ],
      },
    ],
  },
  {
    id: "tone-curve",
    name: "Tone Curve",
    category: "color",
    summary: "Interactive spline curve per RGB, Red, Green, and Blue channel.",
    defaults: {
      channel: "rgb",
      preset: "scurve",
      curves: {
        rgb: [[0, 0], [0.25, 0.16], [0.5, 0.5], [0.75, 0.84], [1, 1]],
        r: [[0, 0], [1, 1]],
        g: [[0, 0], [1, 1]],
        b: [[0, 0], [1, 1]],
      },
    },
    fields: [{ kind: "tone-curve" }],
  },
  {
    id: "hue-saturation-lightness",
    name: "Hue Saturation Lightness",
    category: "color",
    summary: "Shift hue angle, boost or mute saturation, or tint monochrome.",
    defaults: { hue: 24, saturation: 20, lightness: 0, colorize: false, range: "all" },
    fields: [
      { kind: "range", key: "hue", label: "Hue", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "saturation", label: "Saturation", min: -100, max: 100, unit: "%" },
      { kind: "range", key: "lightness", label: "Lightness", min: -100, max: 100, unit: "%" },
      {
        kind: "select",
        key: "range",
        label: "Color Range",
        visibleWhen: (p) => !p.colorize,
        options: [
          { value: "all", label: "All Colors" },
          { value: "reds", label: "Reds" },
          { value: "yellows", label: "Yellows" },
          { value: "greens", label: "Greens" },
          { value: "cyans", label: "Cyans" },
          { value: "blues", label: "Blues" },
          { value: "magentas", label: "Magentas" },
        ],
      },
      { kind: "checkbox", key: "colorize", label: "Colorize (monochrome tint)" },
    ],
  },
  {
    id: "color-balance",
    name: "Color Balance",
    category: "color",
    summary: "Rebalance Cyan/Red, Magenta/Green, Yellow/Blue across tones.",
    defaults: {
      tone: "midtones",
      preserveLum: true,
      balance: {
        shadows: [0, 0, 0],
        midtones: [15, 0, -15],
        highlights: [0, 0, 0],
      },
    },
    fields: [{ kind: "color-balance" }],
  },
  {
    id: "extract-line-drawing",
    name: "Extract Line Drawing",
    category: "color",
    summary: "Lift paper sketches and inked lines onto clean transparency.",
    defaults: { black: 25, white: 75, middle: 50, lineMode: "black", lineColor: "#111111", bgMode: "transparent" },
    createsTransparency: (p) => p.bgMode === "transparent",
    fields: [
      { kind: "range", key: "black", label: "Black Threshold", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "white", label: "White Threshold", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "middle", label: "Midtone Curve", min: 5, max: 95, unit: "%" },
      {
        kind: "segmented",
        key: "lineMode",
        label: "Line Color",
        options: [
          { value: "black", label: "Pure Black" },
          { value: "original", label: "Original" },
          { value: "custom", label: "Custom" },
        ],
      },
      { kind: "color", key: "lineColor", label: "Ink Color", visibleWhen: (p) => p.lineMode === "custom" },
      {
        kind: "segmented",
        key: "bgMode",
        label: "Background",
        options: [
          { value: "transparent", label: "Transparent" },
          { value: "white", label: "White" },
        ],
      },
    ],
  },
  {
    id: "find-edges-handwriting",
    name: "Find Edges (Handwriting)",
    category: "color",
    summary: "Convert art or photos into bold ink-style contour lines.",
    defaults: { smoothness: 1, lineWidth: 2, threshold: 30, inkColor: "#111111", paperColor: "#ffffff", transparentBg: false },
    createsTransparency: (p) => Boolean(p.transparentBg),
    fields: [
      { kind: "range", key: "smoothness", label: "Smoothness", min: 0, max: 8, step: 0.5, unit: " px" },
      { kind: "range", key: "lineWidth", label: "Line Width", min: 1, max: 8, unit: " px" },
      { kind: "range", key: "threshold", label: "Threshold", min: 1, max: 95, unit: "%" },
      { kind: "color", key: "inkColor", label: "Ink Color" },
      { kind: "color", key: "paperColor", label: "Paper Color", visibleWhen: (p) => !p.transparentBg },
      { kind: "checkbox", key: "transparentBg", label: "Transparent background" },
    ],
  },
  {
    id: "find-edges",
    name: "Find Edges",
    category: "color",
    summary: "Highlight crisp luminance boundaries via Sobel edge detection.",
    defaults: { strength: 160, threshold: 10, colorMode: "mono", invert: true, transparentBg: false },
    createsTransparency: (p) => Boolean(p.transparentBg),
    fields: [
      { kind: "range", key: "strength", label: "Edge Strength", min: 20, max: 400, unit: "%" },
      { kind: "range", key: "threshold", label: "Threshold", min: 0, max: 80, unit: "%" },
      {
        kind: "segmented",
        key: "colorMode",
        label: "Color Mode",
        options: [
          { value: "mono", label: "Monochrome" },
          { value: "color", label: "Colored" },
        ],
      },
      { kind: "checkbox", key: "invert", label: "Dark ink on light paper" },
      { kind: "checkbox", key: "transparentBg", label: "Transparent background" },
    ],
  },
  {
    id: "change-drawing-color",
    name: "Change Drawing Color",
    category: "color",
    summary: "Recolor opaque paint strokes cleanly to any chosen hue.",
    defaults: { color: "#3a86ff", strength: 100, keepShading: false },
    fields: [
      { kind: "color", key: "color", label: "Drawing Color" },
      { kind: "range", key: "strength", label: "Strength", min: 0, max: 100, unit: "%" },
      { kind: "checkbox", key: "keepShading", label: "Preserve value shading" },
    ],
  },
  {
    id: "mono-color",
    name: "Mono Color",
    category: "color",
    summary: "Tint the artwork into a rich single-hue tonal wash.",
    defaults: { color: "#c07840", strength: 100, contrast: 0 },
    fields: [
      { kind: "color", key: "color", label: "Tint Color" },
      { kind: "range", key: "strength", label: "Strength", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "contrast", label: "Contrast", min: -50, max: 50, unit: "%" },
    ],
  },
  {
    id: "grayscale",
    name: "Grayscale",
    category: "color",
    summary: "Desaturate with selectable color channel or perceptual luminance.",
    defaults: { method: "rec709", strength: 100, contrast: 0 },
    fields: [
      {
        kind: "select",
        key: "method",
        label: "Weighting",
        options: [
          { value: "rec709", label: "Perceptual (Rec.709)" },
          { value: "average", label: "Average RGB" },
          { value: "lightness", label: "Lightness" },
          { value: "red", label: "Red Channel" },
          { value: "green", label: "Green Channel" },
          { value: "blue", label: "Blue Channel" },
        ],
      },
      { kind: "range", key: "strength", label: "Strength", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "contrast", label: "Contrast", min: -50, max: 50, unit: "%" },
    ],
  },
  {
    id: "black-white",
    name: "Black & White",
    category: "color",
    summary: "High-contrast two-tone ink threshold with optional halftone dither.",
    defaults: { threshold: 128, softness: 4, dither: false, darkColor: "#000000", lightColor: "#ffffff", transparentLight: false },
    createsTransparency: (p) => Boolean(p.transparentLight),
    fields: [
      { kind: "range", key: "threshold", label: "Threshold", min: 0, max: 255 },
      { kind: "range", key: "softness", label: "Edge Softness", min: 0, max: 64 },
      { kind: "color", key: "darkColor", label: "Dark Color" },
      { kind: "color", key: "lightColor", label: "Light Color", visibleWhen: (p) => !p.transparentLight },
      { kind: "checkbox", key: "dither", label: "Ordered halftone dither" },
      { kind: "checkbox", key: "transparentLight", label: "Make light areas transparent" },
    ],
  },
  {
    id: "posterize",
    name: "Posterize",
    category: "color",
    summary: "Quantize tonal gradations into bold comic/cel-shaded color bands.",
    defaults: { levels: 5, colorMode: "rgb", dither: 0, strength: 100 },
    fields: [
      { kind: "range", key: "levels", label: "Levels", min: 2, max: 24 },
      {
        kind: "segmented",
        key: "colorMode",
        label: "Mode",
        options: [
          { value: "rgb", label: "RGB Channels" },
          { value: "luminance", label: "Luminance" },
        ],
      },
      { kind: "range", key: "dither", label: "Dithering", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "strength", label: "Strength", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    id: "invert-color",
    name: "Invert Color",
    category: "color",
    summary: "Flip colors, brightness, or individual RGB channels to negative.",
    defaults: { mode: "rgb", strength: 100 },
    fields: [
      {
        kind: "select",
        key: "mode",
        label: "Invert Mode",
        options: [
          { value: "rgb", label: "All RGB" },
          { value: "luminance", label: "Brightness Only (Keep Hue)" },
          { value: "hue", label: "Hue Flip (180°)" },
          { value: "red", label: "Red Channel" },
          { value: "green", label: "Green Channel" },
          { value: "blue", label: "Blue Channel" },
        ],
      },
      { kind: "range", key: "strength", label: "Strength", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    id: "gradation-map",
    name: "Gradation Map",
    category: "color",
    summary: "Remap shadow, midtone, and highlight luminance onto a custom gradient.",
    defaults: {
      preset: "sunset",
      shadowColor: "#181038",
      midColor: "#e04868",
      highColor: "#ffe885",
      midpoint: 50,
      reverse: false,
      strength: 100,
    },
    fields: [
      { kind: "gradation-preview" },
      { kind: "color", key: "shadowColor", label: "Shadows Color" },
      { kind: "color", key: "midColor", label: "Midtones Color" },
      { kind: "color", key: "highColor", label: "Highlights Color" },
      { kind: "range", key: "midpoint", label: "Midpoint", min: 10, max: 90, unit: "%" },
      { kind: "range", key: "strength", label: "Strength", min: 0, max: 100, unit: "%" },
      { kind: "checkbox", key: "reverse", label: "Reverse gradient" },
    ],
  },
  {
    id: "levels",
    name: "Levels Adjustment",
    category: "color",
    summary: "Clip blacks/whites and adjust midtone gamma with live histogram.",
    defaults: {
      channel: "rgb",
      levels: {
        rgb: { inBlack: 12, gamma: 1.0, inWhite: 242, outBlack: 0, outWhite: 255 },
        r: { inBlack: 0, gamma: 1.0, inWhite: 255, outBlack: 0, outWhite: 255 },
        g: { inBlack: 0, gamma: 1.0, inWhite: 255, outBlack: 0, outWhite: 255 },
        b: { inBlack: 0, gamma: 1.0, inWhite: 255, outBlack: 0, outWhite: 255 },
      },
    },
    fields: [{ kind: "levels" }],
  },
  {
    id: "replace-color",
    name: "Replace Color",
    category: "color",
    summary: "Pick any color on your art and swap or shift it within tolerance.",
    defaults: {
      targetColor: "#ff3b30",
      tolerance: 30,
      softness: 20,
      replaceMode: "solid",
      newColor: "#3a86ff",
      hueShift: 120,
      satShift: 0,
      lightShift: 0,
    },
    fields: [
      { kind: "color", key: "targetColor", label: "Target Color", pickFromPreview: true },
      { kind: "range", key: "tolerance", label: "Tolerance", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "softness", label: "Softness", min: 0, max: 100, unit: "%" },
      {
        kind: "segmented",
        key: "replaceMode",
        label: "Method",
        options: [
          { value: "solid", label: "Solid Color" },
          { value: "hsl", label: "Hue / Sat Shift" },
        ],
      },
      { kind: "color", key: "newColor", label: "New Color", visibleWhen: (p) => p.replaceMode === "solid" },
      { kind: "range", key: "hueShift", label: "Hue Shift", min: -180, max: 180, unit: "°", visibleWhen: (p) => p.replaceMode === "hsl" },
      { kind: "range", key: "satShift", label: "Saturation", min: -100, max: 100, unit: "%", visibleWhen: (p) => p.replaceMode === "hsl" },
      { kind: "range", key: "lightShift", label: "Lightness", min: -100, max: 100, unit: "%", visibleWhen: (p) => p.replaceMode === "hsl" },
    ],
  },

  // ---- Blur & Sharpen (6) ----
  {
    id: "gaussian-blur",
    name: "Gaussian Blur",
    category: "blur",
    summary: "Smooth soft blur with transparent or clamped border handling.",
    defaults: { radius: 12, edgeMode: "transparent" },
    fields: [
      { kind: "range", key: "radius", label: "Radius", min: 1, max: 100, unit: " px" },
      {
        kind: "segmented",
        key: "edgeMode",
        label: "Borders",
        options: [
          { value: "transparent", label: "Transparent" },
          { value: "clamp", label: "Repeat Edge" },
        ],
      },
    ],
  },
  {
    id: "zooming-blur",
    name: "Zooming Blur",
    category: "blur",
    summary: "Dynamic radial speed zoom converging on a draggable focal point.",
    defaults: { strength: 24, cx: 50, cy: 50, clearRadius: 8, samples: 16 },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "strength", label: "Strength", min: 1, max: 80, unit: " px" },
      { kind: "range", key: "clearRadius", label: "Clear Center", min: 0, max: 60, unit: "%" },
      ...CENTER_FIELDS,
      { kind: "range", key: "samples", label: "Quality Samples", min: 6, max: 32 },
    ],
  },
  {
    id: "moving-blur",
    name: "Moving Blur",
    category: "blur",
    summary: "Directional motion streak along any angle.",
    defaults: { distance: 24, angle: 0, direction: "both" },
    fields: [
      { kind: "range", key: "distance", label: "Distance", min: 1, max: 80, unit: " px" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      {
        kind: "segmented",
        key: "direction",
        label: "Direction",
        options: [
          { value: "both", label: "Centered" },
          { value: "one", label: "One Way" },
        ],
      },
    ],
  },
  {
    id: "spin-blur",
    name: "Spin Blur",
    category: "blur",
    summary: "Circular rotational motion blur around a draggable center point.",
    defaults: { angle: 18, cx: 50, cy: 50, clearRadius: 0 },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "angle", label: "Angle Strength", min: 1, max: 90, unit: "°" },
      { kind: "range", key: "clearRadius", label: "Clear Center", min: 0, max: 50, unit: "%" },
      ...CENTER_FIELDS,
    ],
  },
  {
    id: "lens-blur",
    name: "Lens Blur",
    category: "blur",
    summary: "Camera bokeh blur with hexagonal/circular iris highlight bloom.",
    defaults: { radius: 14, brightness: 45, threshold: 170, shape: "hexagon" },
    fields: [
      { kind: "range", key: "radius", label: "Radius", min: 1, max: 40, unit: " px" },
      { kind: "range", key: "brightness", label: "Specular Bloom", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "threshold", label: "Bloom Threshold", min: 0, max: 255 },
      {
        kind: "segmented",
        key: "shape",
        label: "Iris Shape",
        options: [
          { value: "hexagon", label: "Hexagon" },
          { value: "circle", label: "Circle" },
          { value: "diamond", label: "Diamond" },
        ],
      },
    ],
  },
  {
    id: "unsharp-mask",
    name: "Unsharp Mask",
    category: "blur",
    summary: "Crisply accentuate detail and line edges without ringing.",
    defaults: { amount: 120, radius: 3, threshold: 4 },
    fields: [
      { kind: "range", key: "amount", label: "Amount", min: 10, max: 300, unit: "%" },
      { kind: "range", key: "radius", label: "Radius", min: 1, max: 20, step: 0.5, unit: " px" },
      { kind: "range", key: "threshold", label: "Threshold", min: 0, max: 64 },
    ],
  },

  // ---- Style & Glass (23) ----
  {
    id: "mosaic",
    name: "Mosaic",
    category: "style",
    summary: "Block pixelation with Square, Brick, or Triangle tiles and optional grout.",
    defaults: { blockSize: 16, shape: "square", grout: 0, groutColor: "#202020" },
    fields: [
      { kind: "range", key: "blockSize", label: "Block Size", min: 2, max: 100, unit: " px" },
      {
        kind: "segmented",
        key: "shape",
        label: "Tile Shape",
        options: [
          { value: "square", label: "Square" },
          { value: "brick", label: "Brick" },
          { value: "triangle", label: "Triangle" },
        ],
      },
      { kind: "range", key: "grout", label: "Grout Line", min: 0, max: 4, unit: " px" },
      { kind: "color", key: "groutColor", label: "Grout Color", visibleWhen: (p) => Number(p.grout) > 0 },
    ],
  },
  {
    id: "frosted-glass-normal",
    name: "Frosted Glass (Normal)",
    category: "style",
    summary: "Pebbled etched-glass scatter refraction.",
    defaults: { scatter: 12, smoothness: 1, seed: 101 },
    fields: [
      { kind: "range", key: "scatter", label: "Scatter", min: 1, max: 50, unit: " px" },
      { kind: "range", key: "smoothness", label: "Smoothness", min: 0, max: 8, step: 0.5, unit: " px" },
      { kind: "seed", key: "seed", label: "Seed" },
    ],
  },
  {
    id: "frosted-glass-zooming",
    name: "Frosted Glass (Zooming)",
    category: "style",
    summary: "Radial crystalline glass burst radiating from a focal point.",
    defaults: { scatter: 16, cx: 50, cy: 50, smoothness: 0.5, seed: 202 },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "scatter", label: "Scatter", min: 1, max: 60, unit: " px" },
      ...CENTER_FIELDS,
      { kind: "seed", key: "seed", label: "Seed" },
    ],
  },
  {
    id: "frosted-glass-moving",
    name: "Frosted Glass (Moving)",
    category: "style",
    summary: "Directional wind-streaked glass scatter along an angle.",
    defaults: { scatter: 16, angle: 0, smoothness: 0.5, seed: 303 },
    fields: [
      { kind: "range", key: "scatter", label: "Scatter", min: 1, max: 60, unit: " px" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      { kind: "seed", key: "seed", label: "Seed" },
    ],
  },
  {
    id: "stained-glass",
    name: "Stained Glass",
    category: "style",
    summary: "Voronoi mosaic glass panes with adjustable lead borders & shading.",
    defaults: { cellSize: 24, borderWidth: 2, borderColor: "#1a1a1a", jitter: 75, lighting: 30, seed: 404 },
    fields: [
      { kind: "range", key: "cellSize", label: "Cell Size", min: 8, max: 100, unit: " px" },
      { kind: "range", key: "borderWidth", label: "Border Width", min: 0, max: 12, step: 0.5, unit: " px" },
      { kind: "color", key: "borderColor", label: "Border Color", visibleWhen: (p) => Number(p.borderWidth) > 0 },
      { kind: "range", key: "jitter", label: "Irregularity", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "lighting", label: "Cell Lighting", min: 0, max: 100, unit: "%" },
      { kind: "seed", key: "seed", label: "Seed" },
    ],
  },
  {
    id: "stroke-both",
    name: "Stroke (Both)",
    category: "style",
    summary: "Outline spanning both outside and inside opaque layer borders.",
    defaults: { width: 8, color: "#000000", opacity: 100, softness: 1, keepInterior: true },
    fields: [
      { kind: "range", key: "width", label: "Stroke Width", min: 1, max: 60, unit: " px" },
      { kind: "color", key: "color", label: "Stroke Color" },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "softness", label: "Softness", min: 0, max: 8, step: 0.5, unit: " px" },
      { kind: "checkbox", key: "keepInterior", label: "Keep fill inside stroke" },
    ],
  },
  {
    id: "stroke-outer",
    name: "Stroke (Outer)",
    category: "style",
    summary: "Clean sticker-style outline outside opaque artwork.",
    defaults: { width: 10, gap: 0, color: "#ffffff", opacity: 100, softness: 1 },
    fields: [
      { kind: "range", key: "width", label: "Outer Width", min: 1, max: 60, unit: " px" },
      { kind: "range", key: "gap", label: "Gap Offset", min: 0, max: 20, unit: " px" },
      { kind: "color", key: "color", label: "Stroke Color" },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "softness", label: "Softness", min: 0, max: 8, step: 0.5, unit: " px" },
    ],
  },
  {
    id: "wet-edge",
    name: "Wet Edge",
    category: "style",
    summary: "Pool darker watercolor pigment along layer alpha borders.",
    defaults: { width: 8, darkness: 55, burn: 50, feather: 2 },
    fields: [
      { kind: "range", key: "width", label: "Edge Width", min: 1, max: 30, unit: " px" },
      { kind: "range", key: "darkness", label: "Edge Darkness", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "burn", label: "Pigment Richness", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "feather", label: "Edge Feather", min: 0, max: 10, step: 0.5, unit: " px" },
    ],
  },
  {
    id: "glow-inner",
    name: "Glow (Inner)",
    category: "style",
    summary: "Radiant inner rim or core glow inside opaque shapes.",
    defaults: { radius: 16, strength: 80, color: "#fff099", source: "edges", blend: "screen" },
    fields: [
      { kind: "range", key: "radius", label: "Radius", min: 1, max: 60, unit: " px" },
      { kind: "range", key: "strength", label: "Strength", min: 1, max: 100, unit: "%" },
      { kind: "color", key: "color", label: "Glow Color" },
      {
        kind: "segmented",
        key: "source",
        label: "Source",
        options: [
          { value: "edges", label: "Edges" },
          { value: "center", label: "Center" },
        ],
      },
      {
        kind: "segmented",
        key: "blend",
        label: "Blend Mode",
        options: [
          { value: "screen", label: "Screen" },
          { value: "add", label: "Add" },
          { value: "normal", label: "Normal" },
        ],
      },
    ],
  },
  {
    id: "glow-outer",
    name: "Glow (Outer)",
    category: "style",
    summary: "Luminous neon aura radiating around opaque strokes.",
    defaults: { radius: 20, strength: 100, spread: 20, color: "#66d9ff" },
    fields: [
      { kind: "range", key: "radius", label: "Radius", min: 1, max: 80, unit: " px" },
      { kind: "range", key: "strength", label: "Intensity", min: 1, max: 200, unit: "%" },
      { kind: "range", key: "spread", label: "Spread", min: 0, max: 100, unit: "%" },
      { kind: "color", key: "color", label: "Glow Color" },
    ],
  },
  {
    id: "bevel-inner",
    name: "Bevel (Inner)",
    category: "style",
    summary: "Carve 3D raised bevel edges inside shapes and lettering.",
    defaults: { height: 12, angle: -45, hiOpacity: 75, shOpacity: 65, hiColor: "#ffffff", shColor: "#000000", softness: 2 },
    fields: [
      { kind: "range", key: "height", label: "Height", min: 1, max: 40, unit: " px" },
      { kind: "range", key: "angle", label: "Light Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "softness", label: "Softness", min: 0, max: 10, step: 0.5, unit: " px" },
      { kind: "range", key: "hiOpacity", label: "Highlight", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "shOpacity", label: "Shadow", min: 0, max: 100, unit: "%" },
      { kind: "color", key: "hiColor", label: "Highlight Color" },
      { kind: "color", key: "shColor", label: "Shadow Color" },
    ],
  },
  {
    id: "bevel-outer",
    name: "Bevel (Outer)",
    category: "style",
    summary: "Embossed 3D collar bevel rising just outside layer edges.",
    defaults: { height: 12, angle: -45, hiOpacity: 80, shOpacity: 70, hiColor: "#ffffff", shColor: "#000000", softness: 2 },
    fields: [
      { kind: "range", key: "height", label: "Height", min: 1, max: 40, unit: " px" },
      { kind: "range", key: "angle", label: "Light Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "softness", label: "Softness", min: 0, max: 10, step: 0.5, unit: " px" },
      { kind: "range", key: "hiOpacity", label: "Highlight", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "shOpacity", label: "Shadow", min: 0, max: 100, unit: "%" },
      { kind: "color", key: "hiColor", label: "Highlight Color" },
      { kind: "color", key: "shColor", label: "Shadow Color" },
    ],
  },
  {
    id: "emboss",
    name: "Emboss",
    category: "style",
    summary: "Classic stamped bas-relief texture highlight & shadow.",
    defaults: { height: 3, amount: 150, angle: -45, surface: "gray" },
    fields: [
      { kind: "range", key: "height", label: "Height", min: 1, max: 10, unit: " px" },
      { kind: "range", key: "amount", label: "Amount", min: 20, max: 400, unit: "%" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      {
        kind: "segmented",
        key: "surface",
        label: "Surface",
        options: [
          { value: "gray", label: "Neutral Gray" },
          { value: "preserve", label: "Keep Color" },
        ],
      },
    ],
  },
  {
    id: "relief",
    name: "Relief",
    category: "style",
    summary: "Directional 3D surface shading preserving original colors.",
    defaults: { height: 3, amount: 160, angle: -45, smoothness: 1 },
    fields: [
      { kind: "range", key: "height", label: "Height", min: 1, max: 12, unit: " px" },
      { kind: "range", key: "amount", label: "Amount", min: 20, max: 400, unit: "%" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "smoothness", label: "Smoothness", min: 0, max: 6, step: 0.5, unit: " px" },
    ],
  },
  {
    id: "relief-hq",
    name: "Relief HQ",
    category: "style",
    summary: "Smooth inflatable 3D puffy gloss shading across opaque shapes.",
    defaults: { depth: 14, angle: -45, smoothness: 4, gloss: 80, hiOpacity: 85, shOpacity: 60 },
    fields: [
      { kind: "range", key: "depth", label: "Depth", min: 2, max: 40, unit: " px" },
      { kind: "range", key: "angle", label: "Light Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "smoothness", label: "Smoothness", min: 1, max: 12, step: 0.5, unit: " px" },
      { kind: "range", key: "gloss", label: "Specular Gloss", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "hiOpacity", label: "Highlight", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "shOpacity", label: "Shadow", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    id: "waterdrop-rounded",
    name: "Waterdrop (Rounded)",
    category: "style",
    summary: "Turn painted strokes into crystal-clear glossy 3D water droplets.",
    defaults: { depth: 14, angle: -50, gloss: 90, clarity: 70, shadow: 45, tint: 25 },
    fields: [
      { kind: "range", key: "depth", label: "Droplet Dome", min: 2, max: 36, unit: " px" },
      { kind: "range", key: "angle", label: "Light Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "gloss", label: "Specular Gloss", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "clarity", label: "Transparency", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "shadow", label: "Cast Shadow", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "tint", label: "Color Tint", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    id: "satin",
    name: "Satin",
    category: "style",
    summary: "Silky internal specular contour shading inside shapes.",
    defaults: { distance: 14, angle: 25, blurSize: 12, color: "#1d1b26", opacity: 65, invert: false },
    fields: [
      { kind: "range", key: "distance", label: "Distance", min: 1, max: 60, unit: " px" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "blurSize", label: "Contour Blur", min: 0, max: 40, unit: " px" },
      { kind: "color", key: "color", label: "Satin Color" },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
      { kind: "checkbox", key: "invert", label: "Invert contour" },
    ],
  },
  {
    id: "drop-shadow",
    name: "Drop Shadow",
    category: "style",
    summary: "Soft offset shadow behind opaque artwork or text.",
    defaults: { radius: 14, distance: 18, angle: 45, color: "#000000", opacity: 60, keepOriginal: true },
    fields: [
      { kind: "range", key: "radius", label: "Blur Radius", min: 0, max: 60, unit: " px" },
      { kind: "range", key: "distance", label: "Distance", min: 0, max: 100, unit: " px" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      { kind: "color", key: "color", label: "Shadow Color" },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
      { kind: "checkbox", key: "keepOriginal", label: "Keep original artwork" },
    ],
  },
  {
    id: "extrude-parallel",
    name: "Extrude (Parallel)",
    category: "style",
    summary: "Project shapes into orthographic 3D extruded blocks along an angle.",
    defaults: { depth: 28, angle: 135, sideMode: "shaded", sideColor: "#26324d", darken: 55 },
    fields: [
      { kind: "range", key: "depth", label: "Extrude Depth", min: 2, max: 120, unit: " px" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      {
        kind: "segmented",
        key: "sideMode",
        label: "Side Wall",
        options: [
          { value: "shaded", label: "Shade Layer" },
          { value: "solid", label: "Custom Color" },
        ],
      },
      { kind: "color", key: "sideColor", label: "Side Color", visibleWhen: (p) => p.sideMode === "solid" },
      { kind: "range", key: "darken", label: "Depth Shading", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    id: "extrude-perspective",
    name: "Extrude (Perspective)",
    category: "style",
    summary: "Project 3D depth walls outward in 3D or converging toward a vanishing point.",
    defaults: { direction: "outward", depth: 35, cx: 50, cy: 50, sideMode: "shaded", sideColor: "#26324d", darken: 60 },
    hasCenter: () => true,
    fields: [
      {
        kind: "segmented",
        key: "direction",
        label: "Projection",
        options: [
          { value: "outward", label: "3D Pop Out" },
          { value: "inward", label: "Toward Point" },
        ],
      },
      { kind: "range", key: "depth", label: "Perspective Depth", min: 5, max: 95, unit: "%" },
      ...CENTER_FIELDS,
      {
        kind: "segmented",
        key: "sideMode",
        label: "Side Wall",
        options: [
          { value: "shaded", label: "Shade Layer" },
          { value: "solid", label: "Custom Color" },
        ],
      },
      { kind: "color", key: "sideColor", label: "Side Color", visibleWhen: (p) => p.sideMode === "solid" },
      { kind: "range", key: "darken", label: "Depth Shading", min: 0, max: 100, unit: "%" },
    ],
  },
  {
    id: "watercolor",
    name: "Watercolor",
    category: "style",
    summary: "Organic watercolor pigment blooms, wet edges, and paper texture.",
    defaults: { brushSize: 4, edgeDarkness: 45, paperGrain: 30, richness: 20, seed: 55 },
    fields: [
      { kind: "range", key: "brushSize", label: "Softening", min: 1, max: 16, unit: " px" },
      { kind: "range", key: "edgeDarkness", label: "Edge Pigment", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "paperGrain", label: "Paper Grain", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "richness", label: "Color Richness", min: -50, max: 100, unit: "%" },
      { kind: "seed", key: "seed", label: "Seed" },
    ],
  },
  {
    id: "background-removal",
    name: "Background Removal",
    category: "style",
    summary: "Knock out solid or border backdrops cleanly to transparent alpha.",
    defaults: { sampleMode: "auto", targetColor: "#ffffff", tolerance: 24, feather: 2, contiguous: true, defringe: true },
    createsTransparency: () => true,
    fields: [
      {
        kind: "segmented",
        key: "sampleMode",
        label: "Backdrop",
        options: [
          { value: "auto", label: "Auto Border" },
          { value: "white", label: "White" },
          { value: "black", label: "Black" },
          { value: "custom", label: "Custom" },
        ],
      },
      {
        kind: "color",
        key: "targetColor",
        label: "Target Color",
        pickFromPreview: true,
        visibleWhen: (p) => p.sampleMode === "custom",
      },
      { kind: "range", key: "tolerance", label: "Tolerance", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "feather", label: "Edge Feather", min: 0, max: 20, unit: " px" },
      { kind: "checkbox", key: "contiguous", label: "Contiguous from edges only" },
      { kind: "checkbox", key: "defringe", label: "Decontaminate edge fringe" },
    ],
  },
  {
    id: "anime-background",
    name: "Anime Background",
    category: "style",
    summary: "Stylize scenes into painted anime backgrounds with glow & color grading.",
    defaults: { theme: "daylight", simplify: 4, vibrance: 55, bloom: 45, edgeInk: 25, warmth: 10 },
    fields: [
      {
        kind: "select",
        key: "theme",
        label: "Mood Theme",
        options: [
          { value: "daylight", label: "Daylight Sky" },
          { value: "sunset", label: "Golden Sunset" },
          { value: "night", label: "Night Neon" },
          { value: "spring", label: "Pastel Spring" },
        ],
      },
      { kind: "range", key: "simplify", label: "Paint Simplify", min: 1, max: 10, step: 0.5 },
      { kind: "range", key: "vibrance", label: "Vibrance", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "bloom", label: "Sun Bloom", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "edgeInk", label: "Edge Definition", min: 0, max: 100, unit: "%" },
      { kind: "range", key: "warmth", label: "Warmth", min: -100, max: 100, unit: "%" },
    ],
  },

  // ---- Draw & Generate (8) ----
  {
    id: "god-rays",
    name: "God Rays",
    category: "draw",
    summary: "Volumetric crepuscular light shafts streaming from bright areas.",
    defaults: { length: 55, intensity: 90, threshold: 45, cx: 50, cy: 25, rayColor: "#fff3cf", blendMode: "screen" },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "length", label: "Ray Length", min: 10, max: 100, unit: "%" },
      { kind: "range", key: "intensity", label: "Intensity", min: 10, max: 200, unit: "%" },
      { kind: "range", key: "threshold", label: "Light Threshold", min: 0, max: 95, unit: "%" },
      ...CENTER_FIELDS,
      { kind: "color", key: "rayColor", label: "Ray Color" },
      {
        kind: "segmented",
        key: "blendMode",
        label: "Blend Mode",
        options: [
          { value: "screen", label: "Screen" },
          { value: "add", label: "Add" },
          { value: "only", label: "Rays Only" },
        ],
      },
    ],
  },
  {
    id: "parallel-gradation",
    name: "Parallel Gradation",
    category: "draw",
    summary: "Smooth multi-color linear gradient fill or overlay.",
    defaults: { angle: 0, color1: "#7c6cff", color2: "#ff7eb3", useMid: false, midColor: "#ffe169", scale: 100, offset: 0, repeat: "none", blendMode: "replace", opacity: 100 },
    fields: [
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      { kind: "color", key: "color1", label: "Color 1" },
      { kind: "color", key: "color2", label: "Color 2" },
      { kind: "checkbox", key: "useMid", label: "Enable midpoint color" },
      { kind: "color", key: "midColor", label: "Mid Color", visibleWhen: (p) => Boolean(p.useMid) },
      { kind: "range", key: "scale", label: "Wavelength", min: 20, max: 300, unit: "%" },
      { kind: "range", key: "offset", label: "Offset", min: -100, max: 100, unit: "%" },
      {
        kind: "segmented",
        key: "repeat",
        label: "Repeat",
        options: [
          { value: "none", label: "Once" },
          { value: "mirror", label: "Mirror" },
          { value: "sawtooth", label: "Cycle" },
        ],
      },
      { kind: "segmented", key: "blendMode", label: "Blend", options: BLEND_OPTIONS },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
    ],
  },
  {
    id: "concentric-gradation",
    name: "Concentric Gradation",
    category: "draw",
    summary: "Radial circular gradient centered on a draggable origin.",
    defaults: { cx: 50, cy: 50, color1: "#ff85c0", color2: "#3a86ff", radius: 75, repeat: "none", blendMode: "replace", opacity: 100 },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "radius", label: "Radius", min: 10, max: 200, unit: "%" },
      ...CENTER_FIELDS,
      { kind: "color", key: "color1", label: "Inner Color" },
      { kind: "color", key: "color2", label: "Outer Color" },
      {
        kind: "segmented",
        key: "repeat",
        label: "Repeat",
        options: [
          { value: "none", label: "Once" },
          { value: "mirror", label: "Mirror" },
          { value: "ring", label: "Ring" },
        ],
      },
      { kind: "segmented", key: "blendMode", label: "Blend", options: BLEND_OPTIONS },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
    ],
  },
  {
    id: "radial-line-gradation",
    name: "Radial Line Gradation",
    category: "draw",
    summary: "Repeating starburst ray gradient fanning around a center point.",
    defaults: { rays: 16, rotation: 0, cx: 50, cy: 50, color1: "#ff6bcb", color2: "#4cc9f0", softness: 50, blendMode: "replace", opacity: 100 },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "rays", label: "Rays", min: 4, max: 72 },
      { kind: "range", key: "rotation", label: "Rotation", min: 0, max: 360, unit: "°" },
      ...CENTER_FIELDS,
      { kind: "color", key: "color1", label: "Color 1" },
      { kind: "color", key: "color2", label: "Color 2" },
      { kind: "range", key: "softness", label: "Edge Softness", min: 0, max: 100, unit: "%" },
      { kind: "segmented", key: "blendMode", label: "Blend", options: BLEND_OPTIONS },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
    ],
  },
  {
    id: "radial-line",
    name: "Radial Line",
    category: "draw",
    summary: "Manga impact focus lines tapering toward any focal point.",
    defaults: { count: 72, innerRadius: 32, length: 75, thickness: 5, cx: 50, cy: 50, color: "#111111", seed: 11, composite: true },
    hasCenter: () => true,
    fields: [
      { kind: "range", key: "count", label: "Line Count", min: 12, max: 180 },
      { kind: "range", key: "innerRadius", label: "Inner Clearing", min: 5, max: 85, unit: "%" },
      { kind: "range", key: "length", label: "Line Length", min: 10, max: 100, unit: "%" },
      { kind: "range", key: "thickness", label: "Thickness", min: 1, max: 20, unit: " px" },
      ...CENTER_FIELDS,
      { kind: "color", key: "color", label: "Line Color" },
      { kind: "seed", key: "seed", label: "Seed" },
      { kind: "checkbox", key: "composite", label: "Composite over existing artwork" },
    ],
  },
  {
    id: "speed-line",
    name: "Speed Line",
    category: "draw",
    summary: "Directional manga action lines along any motion angle.",
    defaults: { count: 64, angle: 0, length: 65, thickness: 5, edgeFocus: 35, color: "#111111", seed: 22, composite: true },
    fields: [
      { kind: "range", key: "count", label: "Line Count", min: 12, max: 180 },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°" },
      { kind: "range", key: "length", label: "Length", min: 10, max: 100, unit: "%" },
      { kind: "range", key: "thickness", label: "Thickness", min: 1, max: 20, unit: " px" },
      { kind: "range", key: "edgeFocus", label: "Center Clear Margin", min: 0, max: 90, unit: "%" },
      { kind: "color", key: "color", label: "Line Color" },
      { kind: "seed", key: "seed", label: "Seed" },
      { kind: "checkbox", key: "composite", label: "Composite over existing artwork" },
    ],
  },
  {
    id: "clouds",
    name: "Clouds",
    category: "draw",
    summary: "Procedural multi-octave sky clouds & misty noise generator.",
    defaults: { scale: 70, detail: 4, contrast: 20, skyColor: "#2c6fbb", cloudColor: "#ffffff", seed: 77, blendMode: "replace", opacity: 100 },
    fields: [
      { kind: "range", key: "scale", label: "Cloud Scale", min: 10, max: 200 },
      { kind: "range", key: "detail", label: "Detail Octaves", min: 1, max: 6 },
      { kind: "range", key: "contrast", label: "Contrast", min: -50, max: 100, unit: "%" },
      { kind: "color", key: "skyColor", label: "Sky Color" },
      { kind: "color", key: "cloudColor", label: "Cloud Color" },
      { kind: "seed", key: "seed", label: "Seed" },
      { kind: "segmented", key: "blendMode", label: "Blend", options: BLEND_OPTIONS },
      { kind: "range", key: "opacity", label: "Opacity", min: 1, max: 100, unit: "%" },
    ],
  },
  {
    id: "qr-code",
    name: "QR Code",
    category: "draw",
    summary: "Generate a real scannable QR code with custom text, size, and colors.",
    defaults: {
      text: "https://vivid.redrepost84.workers.dev",
      size: 512,
      ecLevel: "M",
      color: "#000000",
      bgMode: "white",
      bgColor: "#ffffff",
      cx: 50,
      cy: 50,
      composite: true,
    },
    hasCenter: () => true,
    fields: [
      { kind: "text", key: "text", label: "Text / URL", placeholder: "Enter text or URL..." },
      { kind: "range", key: "size", label: "Size", min: 64, max: 1024, unit: " px" },
      { kind: "color", key: "color", label: "Color" },
      {
        kind: "segmented",
        key: "bgMode",
        label: "Background",
        options: [
          { value: "white", label: "White" },
          { value: "transparent", label: "Transparent" },
          { value: "custom", label: "Custom" },
        ],
      },
      { kind: "color", key: "bgColor", label: "Background Color", visibleWhen: (p) => p.bgMode === "custom" },
      {
        kind: "segmented",
        key: "ecLevel",
        label: "Error Correction",
        options: [
          { value: "L", label: "L (7%)" },
          { value: "M", label: "M (15%)" },
          { value: "Q", label: "Q (25%)" },
          { value: "H", label: "H (30%)" },
        ],
      },
      ...CENTER_FIELDS,
      { kind: "checkbox", key: "composite", label: "Composite over existing artwork" },
    ],
  },

  // ---- Noise & Glitch (8) ----
  {
    id: "noise",
    name: "Noise",
    category: "noise",
    summary: "Film grain and textured noise: choose RGB color, Grayscale, or Luminance.",
    defaults: { colorMode: "rgb", distribution: "gaussian", amount: 28, grainSize: 1, preserveAlpha: true, seed: 1 },
    fields: [
      {
        kind: "segmented",
        key: "colorMode",
        label: "Color Mode",
        options: [
          { value: "rgb", label: "RGB Color" },
          { value: "grayscale", label: "Grayscale" },
          { value: "luminance", label: "Luminance Grain" },
        ],
      },
      {
        kind: "segmented",
        key: "distribution",
        label: "Distribution",
        options: [
          { value: "gaussian", label: "Gaussian" },
          { value: "uniform", label: "Uniform" },
        ],
      },
      { kind: "range", key: "amount", label: "Amount", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "grainSize", label: "Grain Size", min: 1, max: 8, unit: " px" },
      { kind: "seed", key: "seed", label: "Seed" },
      { kind: "checkbox", key: "preserveAlpha", label: "Preserve transparency" },
    ],
  },
  {
    id: "chromatic-aberration",
    name: "Chromatic Aberration",
    category: "noise",
    summary: "Radial lens fringe or linear RGB channel dispersion.",
    defaults: { mode: "radial", distance: 10, angle: 0, cx: 50, cy: 50 },
    hasCenter: (p) => p.mode !== "linear",
    fields: [
      {
        kind: "segmented",
        key: "mode",
        label: "Lens Mode",
        options: [
          { value: "radial", label: "Radial Lens" },
          { value: "linear", label: "Linear Shift" },
        ],
      },
      { kind: "range", key: "distance", label: "Shift Distance", min: 0, max: 50, unit: " px" },
      { kind: "range", key: "angle", label: "Angle", min: -180, max: 180, unit: "°", visibleWhen: (p) => p.mode === "linear" },
      { kind: "range", key: "cx", label: "Center X", min: 0, max: 100, unit: "%", visibleWhen: (p) => p.mode !== "linear" },
      { kind: "range", key: "cy", label: "Center Y", min: 0, max: 100, unit: "%", visibleWhen: (p) => p.mode !== "linear" },
    ],
  },
  {
    id: "glitch",
    name: "Glitch",
    category: "noise",
    summary: "Digital slice displacement, VHS tracking wave, RGB split & scanlines.",
    defaults: { style: "blocks", intensity: 45, sliceSize: 20, rgbSplit: 12, scanlines: 25, seed: 88 },
    fields: [
      {
        kind: "segmented",
        key: "style",
        label: "Glitch Style",
        options: [
          { value: "blocks", label: "Digital Blocks" },
          { value: "vhs", label: "VHS Tape" },
          { value: "tear", label: "Channel Tear" },
        ],
      },
      { kind: "range", key: "intensity", label: "Intensity", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "sliceSize", label: "Slice Height", min: 4, max: 80, unit: " px" },
      { kind: "range", key: "rgbSplit", label: "RGB Split", min: 0, max: 40, unit: " px" },
      { kind: "range", key: "scanlines", label: "Scanlines", min: 0, max: 100, unit: "%" },
      { kind: "seed", key: "seed", label: "Seed" },
    ],
  },
  {
    id: "vignette",
    name: "Vignette",
    category: "noise",
    summary: "Softly darken or tint borders to frame the composition.",
    defaults: { strength: 55, radius: 55, softness: 45, color: "#000000", shape: "oval" },
    fields: [
      { kind: "range", key: "strength", label: "Strength", min: 1, max: 100, unit: "%" },
      { kind: "range", key: "radius", label: "Inner Radius", min: 10, max: 100, unit: "%" },
      { kind: "range", key: "softness", label: "Feather", min: 5, max: 100, unit: "%" },
      { kind: "color", key: "color", label: "Edge Color" },
      {
        kind: "segmented",
        key: "shape",
        label: "Shape",
        options: [
          { value: "oval", label: "Canvas Oval" },
          { value: "circle", label: "Circle" },
        ],
      },
    ],
  },
  {
    id: "anime-bloom",
    name: "Anime Bloom",
    category: "noise",
    summary: "Soft luminous highlight halation glow used in anime compositing.",
    defaults: { threshold: 55, radius: 18, intensity: 80, warmth: 15 },
    fields: [
      { kind: "range", key: "threshold", label: "Highlight Threshold", min: 0, max: 95, unit: "%" },
      { kind: "range", key: "radius", label: "Glow Radius", min: 2, max: 60, unit: " px" },
      { kind: "range", key: "intensity", label: "Intensity", min: 10, max: 200, unit: "%" },
      { kind: "range", key: "warmth", label: "Warmth", min: -50, max: 50, unit: "%" },
    ],
  },
  {
    id: "halftone-dot",
    name: "Halftone Dot",
    category: "noise",
    summary: "Manga & comic print screen halftone in Mono or CMYK angles.",
    defaults: { dotSize: 10, angle: 45, mode: "mono", dotColor: "#111111", paperColor: "#ffffff", transparentPaper: false },
    createsTransparency: (p) => Boolean(p.transparentPaper),
    fields: [
      { kind: "range", key: "dotSize", label: "Dot Pitch", min: 4, max: 32, unit: " px" },
      { kind: "range", key: "angle", label: "Screen Angle", min: 0, max: 90, unit: "°", visibleWhen: (p) => p.mode === "mono" },
      {
        kind: "segmented",
        key: "mode",
        label: "Mode",
        options: [
          { value: "mono", label: "Monochrome" },
          { value: "cmyk", label: "CMYK Screen" },
        ],
      },
      { kind: "color", key: "dotColor", label: "Ink Color", visibleWhen: (p) => p.mode === "mono" },
      { kind: "color", key: "paperColor", label: "Paper Color", visibleWhen: (p) => !p.transparentPaper },
      { kind: "checkbox", key: "transparentPaper", label: "Transparent background" },
    ],
  },
  {
    id: "channel-shift",
    name: "Channel Shift",
    category: "noise",
    summary: "Independently offset Red and Blue channels in X/Y pixels.",
    defaults: { redX: 12, redY: -4, blueX: -12, blueY: 4, wrap: true },
    fields: [
      { kind: "range", key: "redX", label: "Red X", min: -60, max: 60, unit: " px" },
      { kind: "range", key: "redY", label: "Red Y", min: -60, max: 60, unit: " px" },
      { kind: "range", key: "blueX", label: "Blue X", min: -60, max: 60, unit: " px" },
      { kind: "range", key: "blueY", label: "Blue Y", min: -60, max: 60, unit: " px" },
      { kind: "checkbox", key: "wrap", label: "Wrap edges" },
    ],
  },
  {
    id: "pixelate-palette",
    name: "Retro 8-Bit Palette",
    category: "noise",
    summary: "Pixelate artwork onto classic Game Boy, PICO-8, or Sepia palettes.",
    defaults: { pixelSize: 8, palette: "pico8", dither: 35 },
    fields: [
      { kind: "range", key: "pixelSize", label: "Pixel Size", min: 2, max: 48, unit: " px" },
      {
        kind: "select",
        key: "palette",
        label: "Color Palette",
        options: [
          { value: "pico8", label: "PICO-8 (16 Colors)" },
          { value: "gameboy", label: "Game Boy (4 Greens)" },
          { value: "sepia", label: "Sepia Ink (5 Tones)" },
          { value: "full", label: "Full Color" },
        ],
      },
      { kind: "range", key: "dither", label: "Dither", min: 0, max: 100, unit: "%" },
    ],
  },
];

export function findFx(id: string): FxDefinition | undefined {
  return FX_CATALOG.find((fx) => fx.id === id);
}

export function cloneFxParams(params: FxParams): FxParams {
  return JSON.parse(JSON.stringify(params)) as FxParams;
}

/** Runs `id` over `src` ImageData and returns a newly allocated result ImageData. */
export function renderFxImageData(
  id: string,
  source: ImageData,
  params: FxParams,
  pixelScale = 1,
): ImageData {
  const { width, height, data } = source;
  const out = new Uint8ClampedArray(width * height * 4);
  const ctx: FxContext = { width, height, pixelScale };

  const handled =
    applyColorFx(id, data, out, params, ctx) ||
    applyBlurAndNoiseFx(id, data, out, params, ctx) ||
    applyStylizeFx(id, data, out, params, ctx) ||
    applyGenerateFx(id, data, out, params, ctx);

  if (!handled) out.set(data);
  return new ImageData(out, width, height);
}

const RECENT_KEY = "vivid.fx.recent";
const MAX_RECENT = 12;

export function recentFxIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string" && Boolean(findFx(v))) : [];
  } catch {
    return [];
  }
}

export function recordRecentFx(id: string): void {
  const next = [id, ...recentFxIds().filter((existing) => existing !== id)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}
