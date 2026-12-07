// The tool rail on the left of the canvas, and the hideable panel of settings beside it.
import { getSettings } from "./appSettings";
import { createBrushLibrary, createBrushSummary } from "./brushList";
import { BRUSHES, findBrush } from "./brushes";
import { createColourPicker } from "./colourPicker";
import {
  BLUR_ICON,
  ERASER_ICON,
  SMUDGE_ICON,
  EYEDROPPER_ICON,
  FILL_ICON,
  FX_ICON,
  LIQUIFY_ICON,
  TRANSFORM_ICON,
  LASSO_ICON,
  TEXT_ICON,
  PANEL_ICON,
  PENCIL_ICON,
  REDO_ICON,
  UNDO_ICON,
} from "./icons";
import { hint } from "./hotkeys";
import { createLiquifyControls } from "./liquifyControls";
import { favouriteBrushes, toggleFavouriteBrush } from "./saved";
import {
  MAX_BRUSH_SIZE,
  MAX_LIQUIFY_SIZE,
  saveToolSettings,
  sizedSettings,
  switchBrush,
  type EffectSettings,
  type StrokeSettings,
  type Tool,
  type ToolSettings,
} from "./toolSettings";

const LASSO_MODES = [
  { mode: "add", label: "Add" },
  { mode: "subtract", label: "Subtract" },
  { mode: "set", label: "Set" },
] as const;

const LIQUIFY_MODES = ["push", "shrink", "enlarge", "smooth", "revert"] as const;

export const TOOLS: { tool: Tool; label: string; key: string; icon: string }[] = [
  { tool: "brush", label: "Brush", key: "B", icon: PENCIL_ICON },
  { tool: "eraser", label: "Eraser", key: "E", icon: ERASER_ICON },
  { tool: "smudge", label: "Smudge", key: "S", icon: SMUDGE_ICON },
  { tool: "blur", label: "Blur", key: "R", icon: BLUR_ICON },
  { tool: "liquify", label: "Liquify pen", key: "L", icon: LIQUIFY_ICON },
  { tool: "lasso", label: "Lasso", key: "Q", icon: LASSO_ICON },
  { tool: "transform", label: "Transform", key: "T", icon: TRANSFORM_ICON },
  { tool: "text", label: "Text", key: "X", icon: TEXT_ICON },
  { tool: "fill", label: "Fill", key: "G", icon: FILL_ICON },
  { tool: "picker", label: "Eyedropper", key: "I", icon: EYEDROPPER_ICON },
];

export interface ToolPanelOptions {
  /** Changed in place by the panel. */
  settings: ToolSettings;
  onChange: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDeselect: () => void;
  onOpenFx: () => void;
  /** The transform and text tools' settings, shown while each is in hand. */
  transformControls: HTMLElement;
  textControls: HTMLElement;
}

export interface ToolPanel {
  rail: HTMLElement;
  panel: HTMLElement;
  /** Every brush, shown over the canvas beside the panel when wanted. */
  library: HTMLElement;
  libraryOpen: () => boolean;
  toggleLibrary: () => void;
  /** Stars or unstars the brush in hand. False if no brush is in hand. */
  favouriteBrush: () => void | false;
  stepBrush: (by: number) => void;
  selectTool: (tool: Tool) => void;
  /** Opens the settings panel if it is hidden. */
  showSettings: () => void;
  changeSize: (delta: number) => void;
  /** Opacity, strength or tolerance, whichever the tool has. */
  changeAmount: (delta: number) => void;
  changeSmoothing: (delta: number) => void;
  togglePressure: () => void;
  /** Picks the nth favorite brush or liquify mode. False if there is no such thing. */
  chooseOption: (index: number) => boolean;
  /** Puts a panel drawer in view or tucks it away. */
  setDrawerOpen: (open: boolean) => void;
  togglePanel: () => void;
  focusColour: () => void;
  scrollToColour: () => void;
  setColour: (hex: string) => void;
  setHistory: (canUndo: boolean, canRedo: boolean) => void;
}

function railButton(label: string, icon: string, key = ""): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool";
  button.title = key ? `${label} (${key})` : label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  if (key.length === 1) {
    const hint = document.createElement("kbd");
    hint.textContent = key;
    button.append(hint);
  }
  return button;
}

function section(title: string): { element: HTMLElement; heading: HTMLElement } {
  const element = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = title;
  element.append(heading);
  return { element, heading };
}

function slider(label: string, min: number, max: number, unit: string, onInput: (n: number) => void) {
  const element = document.createElement("label");
  element.className = "setting";
  const output = document.createElement("output");
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  const set = (value: number) => {
    input.value = String(value);
    output.value = `${value}${unit}`;
  };
  input.addEventListener("input", () => {
    set(input.valueAsNumber);
    onInput(input.valueAsNumber);
  });
  element.append(label, output, input);
  return { element, set };
}

export function createToolPanel(options: ToolPanelOptions): ToolPanel {
  const { settings, onChange, onUndo, onRedo } = options;
  const changed = () => {
    saveToolSettings(settings);
    onChange();
  };
  /** The eraser has its own size and so on, separate from the brush. */
  const stroke = (): StrokeSettings => (settings.tool === "eraser" ? settings.eraser : settings.brush);

  const rail = document.createElement("nav");
  rail.className = "rail";
  rail.setAttribute("aria-label", "Tools");
  const panel = document.createElement("aside");
  panel.className = "tool-panel";

  const toggle = railButton("Show or hide tool settings", PANEL_ICON);
  toggle.title += ` (${hint("toolPanel")}, ${hint("bothPanels")} for both sidebars)`;
  toggle.classList.add("panel-toggle");
  const showPanel = (shown: boolean, persist = true) => {
    if (persist) settings.panelHidden = !shown;
    panel.hidden = !shown;
    toggle.setAttribute("aria-expanded", String(shown));
    placeLibrary();
  };
  toggle.addEventListener("click", () => {
    showPanel(panel.hidden === true);
    changed();
  });

  const toolButtons = TOOLS.map(({ tool, label, key, icon }) => {
    const button = railButton(label, icon, key);
    button.addEventListener("click", () => selectTool(tool));
    return { tool, button };
  });

  const undo = railButton("Undo", UNDO_ICON, "Ctrl+Z");
  undo.addEventListener("click", onUndo);
  const redo = railButton("Redo", REDO_ICON, "Ctrl+Y");
  redo.addEventListener("click", onRedo);

  const fxButton = railButton("Effects (FX)", FX_ICON, hint("effects"));
  fxButton.classList.add("tool-fx");
  fxButton.addEventListener("click", options.onOpenFx);

  // The current colour. Clicking it brings back a hidden panel to change it.
  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "swatch";
  swatch.title = "Current colour";
  swatch.setAttribute("aria-label", "Current colour");
  swatch.addEventListener("click", () => {
    showPanel(true);
    changed();
  });

  const separator = document.createElement("hr");
  rail.append(toggle, ...toolButtons.map(({ button }) => button), fxButton, separator, undo, redo, swatch);

  const pickBrush = (id: string) => {
    switchBrush(settings, id);
    if (getSettings().workspace.closeLibraryOnPick) library.show(false);
    refresh();
    changed();
  };
  const toggleFavourite = (id: string) => {
    toggleFavouriteBrush(id);
    refresh();
  };
  const brushes = section("Brush");
  const summary = createBrushSummary({
    settings,
    onPick: pickBrush,
    onFavourite: toggleFavourite,
    onOpenLibrary: () => toggleLibrary(),
  });
  brushes.element.append(summary.element);
  const library = createBrushLibrary({
    settings,
    onPick: pickBrush,
    onFavourite: toggleFavourite,
    onClose: () => library.show(false),
  });

  /** The library sits just beside the panel or rail (adapts to Left-Handed workspace flip). */
  function placeLibrary(): void {
    const beside = panel.hidden ? rail : panel;
    if (!beside?.isConnected) return;
    if (getSettings().workspace.leftHanded) {
      const distFromRight = document.documentElement.clientWidth - beside.offsetLeft;
      library.element.style.left = "auto";
      library.element.style.right = `${Math.max(0, distFromRight)}px`;
    } else {
      library.element.style.right = "auto";
      library.element.style.left = `${beside.offsetLeft + beside.offsetWidth}px`;
    }
  }

  function toggleLibrary(): void {
    if (library.isOpen()) return library.show(false);
    if (settings.tool !== "brush") selectTool("brush");
    placeLibrary();
    library.show(true);
  }

  const strokeSection = section("Brush settings");
  const size = slider("Size", 1, MAX_BRUSH_SIZE, " px", (n) => {
    stroke().size = n;
    library.refresh();
    changed();
  });
  const opacity = slider("Opacity", 1, 100, " %", (n) => {
    stroke().opacity = n;
    changed();
  });
  const smoothing = slider("Smoothing", 0, 20, "", (n) => {
    stroke().smoothing = n;
    changed();
  });
  const pressure = document.createElement("input");
  pressure.type = "checkbox";
  pressure.addEventListener("change", () => {
    stroke().pressure = pressure.checked;
    changed();
  });
  const pressureRow = document.createElement("label");
  pressureRow.className = "setting-check";
  pressureRow.append(pressure, "Pen pressure changes size");
  strokeSection.element.append(size.element, opacity.element, smoothing.element, pressureRow);

  // Smudge and blur share these controls, each keeping its own values.
  const effectSection = section("Smudge settings");
  const effect = (): EffectSettings => (settings.tool === "blur" ? settings.blur : settings.smudge);
  const effectSize = slider("Size", 1, MAX_BRUSH_SIZE, " px", (n) => {
    effect().size = n;
    changed();
  });
  const strength = slider("Strength", 1, 100, " %", (n) => {
    effect().strength = n;
    changed();
  });
  effectSection.element.append(effectSize.element, strength.element);

  const liquifySection = section("Liquify pen");
  const liquify = createLiquifyControls(settings.liquify, changed);
  liquifySection.element.append(liquify.element);

  const transformSection = section("Transform");
  transformSection.element.append(options.transformControls);

  const textSection = section("Text");
  textSection.element.append(options.textControls);

  const lassoSection = section("Lasso");
  const lassoBar = document.createElement("div");
  lassoBar.className = "segmented";
  const lassoButtons = LASSO_MODES.map(({ mode, label }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      settings.lassoMode = mode;
      refresh();
      changed();
    });
    lassoBar.append(button);
    return { mode, button };
  });
  const deselect = document.createElement("button");
  deselect.type = "button";
  deselect.className = "button";
  deselect.textContent = "Deselect";
  deselect.title = `Deselect (${hint("deselect")})`;
  deselect.addEventListener("click", options.onDeselect);
  const lassoHint = document.createElement("p");
  lassoHint.className = "transform-hint";
  lassoHint.textContent =
    "Draw a loop. Hold Shift to add or Alt to subtract. Tools only change what is selected.";
  const lassoBody = document.createElement("div");
  lassoBody.className = "lasso-controls";
  lassoBody.append(lassoBar, lassoHint, deselect);
  lassoSection.element.append(lassoBody);

  const fill = section("Fill settings");
  const tolerance = slider("Tolerance", 0, 100, "", (n) => {
    settings.tolerance = n;
    changed();
  });
  fill.element.append(tolerance.element);

  const eyedropper = section("Eyedropper");
  const advice = document.createElement("p");
  advice.className = "setting-hint";
  advice.textContent = "Click the canvas to take a colour from it.";
  eyedropper.element.append(advice);

  const picker = createColourPicker(settings.colour, (hex) => {
    settings.colour = hex;
    swatch.style.background = hex;
    changed();
  });

  panel.append(
    brushes.element,
    strokeSection.element,
    effectSection.element,
    liquifySection.element,
    transformSection.element,
    textSection.element,
    lassoSection.element,
    fill.element,
    eyedropper.element,
    picker.element,
  );

  /** Makes every control match the settings. */
  function refresh(): void {
    const { tool } = settings;
    for (const entry of toolButtons) {
      entry.button.setAttribute("aria-pressed", String(entry.tool === tool));
    }
    brushes.element.hidden = tool !== "brush";
    if (tool === "brush") {
      summary.refresh();
      library.refresh();
    } else library.show(false);
    strokeSection.element.hidden = tool !== "brush" && tool !== "eraser";
    strokeSection.heading.textContent = tool === "eraser" ? "Eraser settings" : "Brush settings";
    effectSection.element.hidden = tool !== "smudge" && tool !== "blur";
    effectSection.heading.textContent = tool === "blur" ? "Blur settings" : "Smudge settings";
    effectSize.set(effect().size);
    strength.set(effect().strength);
    liquifySection.element.hidden = tool !== "liquify";
    liquify.refresh();
    transformSection.element.hidden = tool !== "transform";
    textSection.element.hidden = tool !== "text";
    lassoSection.element.hidden = tool !== "lasso";
    for (const entry of lassoButtons) {
      entry.button.setAttribute("aria-pressed", String(entry.mode === settings.lassoMode));
    }
    // Transform uses no colour and text has its own; both need the room.
    picker.element.hidden = tool === "transform" || tool === "text" || tool === "lasso";
    fill.element.hidden = tool !== "fill";
    eyedropper.element.hidden = tool !== "picker";

    size.set(stroke().size);
    opacity.set(stroke().opacity);
    smoothing.set(stroke().smoothing);
    pressure.checked = stroke().pressure;
    tolerance.set(settings.tolerance);
    swatch.style.background = settings.colour;
  }

  function selectTool(tool: Tool): void {
    settings.tool = tool;
    if (tool === "transform") showPanel(true); // Confirm and Cancel live there
    refresh();
    changed();
  }

  showPanel(!settings.panelHidden);
  refresh();

  return {
    rail,
    panel,
    library: library.element,
    libraryOpen: library.isOpen,
    toggleLibrary,
    favouriteBrush: () => {
      if (settings.tool !== "brush") return false;
      toggleFavourite(settings.brushId);
    },
    stepBrush: (by) => {
      if (settings.tool !== "brush") return;
      const index = BRUSHES.findIndex((brush) => brush.id === settings.brushId);
      pickBrush(BRUSHES[(index + by + BRUSHES.length) % BRUSHES.length].id);
    },
    selectTool,
    showSettings: () => {
      showPanel(true);
      changed();
    },
    changeAmount: (delta) => {
      const { tool } = settings;
      const within = (value: number, min: number) => Math.min(100, Math.max(min, value + delta));
      if (tool === "brush" || tool === "eraser") stroke().opacity = within(stroke().opacity, 1);
      else if (tool === "smudge" || tool === "blur") effect().strength = within(effect().strength, 1);
      else if (tool === "liquify") settings.liquify.strength = within(settings.liquify.strength, 1);
      else if (tool === "fill") settings.tolerance = within(settings.tolerance, 0);
      else return;
      refresh();
      changed();
    },
    changeSmoothing: (delta) => {
      if (settings.tool !== "brush" && settings.tool !== "eraser") return;
      stroke().smoothing = Math.min(20, Math.max(0, stroke().smoothing + delta));
      refresh();
      changed();
    },
    togglePressure: () => {
      if (settings.tool !== "brush" && settings.tool !== "eraser") return;
      stroke().pressure = !stroke().pressure;
      refresh();
      changed();
    },
    chooseOption: (index) => {
      const favourite = favouriteBrushes().filter(findBrush)[index];
      if (settings.tool === "brush" && favourite) switchBrush(settings, favourite);
      else if (settings.tool === "lasso" && LASSO_MODES[index]) {
        settings.lassoMode = LASSO_MODES[index].mode;
      }
      else if (settings.tool === "liquify" && LIQUIFY_MODES[index]) {
        settings.liquify.mode = LIQUIFY_MODES[index];
      } else return false;
      refresh();
      changed();
      return true;
    },
    setDrawerOpen: (open: boolean) => showPanel(open, false),
    togglePanel: () => {
      showPanel(panel.hidden === true);
      changed();
    },
    focusColour: () => {
      showPanel(true);
      changed();
      picker.element.querySelector<HTMLInputElement>(".picker-hex")!.select();
    },
    scrollToColour: () => {
      showPanel(true);
      changed();
      picker.element.scrollIntoView({ block: "nearest" });
    },
    changeSize: (delta) => {
      const sized = sizedSettings(settings);
      if (!sized) return;
      const max = settings.tool === "liquify" ? MAX_LIQUIFY_SIZE : MAX_BRUSH_SIZE;
      sized.size = Math.min(max, Math.max(1, sized.size + delta));
      refresh();
      changed();
    },
    setColour: (hex) => {
      settings.colour = hex;
      picker.set(hex);
      refresh();
      changed();
    },
    setHistory: (canUndo, canRedo) => {
      undo.disabled = !canUndo;
      redo.disabled = !canRedo;
    },
  };
}
