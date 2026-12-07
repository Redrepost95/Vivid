// Studio Assist controls: right-rail mode toggles and docked ruler/kaleidoscope settings UI.
import {
  MAX_KALEIDOSCOPE_LINES,
  MIN_KALEIDOSCOPE_LINES,
  type Assist,
  type AssistMode,
} from "./assist";
import { CLOSE_ICON, KALEIDOSCOPE_ICON, RULER_ICON, SHAPE_ASSIST_ICON, SLIDERS_ICON, SYMMETRY_ICON } from "./icons";
import { SHAPE_LIST, type ShapeFillMode, type ShapeSettings } from "./shapeBrush";

const MODES: { mode: Exclude<AssistMode, "off">; label: string; icon: string }[] = [
  { mode: "symmetry", label: "Symmetry ruler", icon: SYMMETRY_ICON },
  { mode: "ruler", label: "Straight ruler", icon: RULER_ICON },
  { mode: "kaleidoscope", label: "Kaleidoscope", icon: KALEIDOSCOPE_ICON },
];

const TITLES: Record<Exclude<AssistMode, "off">, string> = {
  symmetry: "Assist · Symmetry",
  ruler: "Assist · Ruler",
  kaleidoscope: "Assist · Kaleidoscope",
};

export interface AssistPanelOptions {
  assist: Assist;
  shape: ShapeSettings;
  onShapeChange: () => void;
  /** Returns canvas coordinates of the visible screen center when opening or resetting. */
  screenCenter: () => { x: number; y: number };
  onVisibilityChange?: () => void;
}

function sliderWithBox(
  label: string,
  unit: string,
  min: number,
  max: number,
  step: number,
  onInput: (value: number) => void,
  onCommit: (value: number) => void,
) {
  const wrapper = document.createElement("div");
  wrapper.className = "setting assist-setting";

  const title = document.createElement("span");
  title.textContent = label;

  const boxWrap = document.createElement("span");
  boxWrap.className = "assist-box-wrap";

  const box = document.createElement("input");
  box.type = "text";
  box.inputMode = "decimal";
  box.className = "view-box assist-box";
  box.autocomplete = "off";
  box.setAttribute("aria-label", label);
  box.addEventListener("focus", () => box.select());
  box.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      box.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      box.blur();
    }
  });
  box.addEventListener("change", () => {
    const parsed = Number.parseFloat(box.value);
    box.blur();
    onCommit(parsed);
  });

  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = String(min);
  slider.max = String(max);
  slider.step = String(step);
  slider.setAttribute("aria-label", `${label} slider`);
  slider.addEventListener("input", () => onInput(slider.valueAsNumber));

  boxWrap.append(box);
  if (unit) {
    const suffix = document.createElement("span");
    suffix.className = "assist-unit";
    suffix.textContent = unit;
    boxWrap.append(suffix);
  }
  wrapper.append(title, boxWrap, slider);
  return { wrapper, slider, box };
}

function flatButton(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.title = title;
  button.addEventListener("click", () => {
    button.blur();
    onClick();
  });
  return button;
}

export function createAssistControls({
  assist,
  shape,
  onShapeChange,
  screenCenter,
  onVisibilityChange,
}: AssistPanelOptions) {
  let panelOpen = false;
  let panelTab: "guide" | "shapes" = "guide";
  let lastMode = assist.mode();

  const settingsButton = document.createElement("button");
  settingsButton.type = "button";
  settingsButton.className = "tool";
  settingsButton.title = "Assist settings";
  settingsButton.setAttribute("aria-label", "Assist settings");
  settingsButton.setAttribute("aria-expanded", "false");
  settingsButton.innerHTML = SLIDERS_ICON;
  settingsButton.hidden = true;
  settingsButton.addEventListener("click", () => {
    settingsButton.blur();
    panelOpen = !panelOpen;
    refresh();
  });

  const railButtons = MODES.map(({ mode, label, icon }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = icon;
    button.addEventListener("click", () => {
      button.blur();
      const turningOn = assist.mode() !== mode;
      if (turningOn) panelTab = "guide";
      assist.setMode(mode, screenCenter);
    });
    return { mode, button };
  });

  const shapeButton = document.createElement("button");
  shapeButton.type = "button";
  shapeButton.className = "tool assist-shape-rail";
  shapeButton.title = "Shape Brush (Assist)";
  shapeButton.setAttribute("aria-label", "Shapes");
  shapeButton.setAttribute("aria-pressed", "false");
  shapeButton.innerHTML = SHAPE_ASSIST_ICON;
  shapeButton.addEventListener("click", () => {
    shapeButton.blur();
    if (!panel.hidden && panelTab === "shapes") {
      panelOpen = false;
    } else {
      panelTab = "shapes";
      panelOpen = true;
    }
    refresh();
  });

  const panel = document.createElement("aside");
  panel.className = "assist-panel";
  panel.hidden = true;

  const header = document.createElement("div");
  header.className = "assist-header drawer-header";
  const heading = document.createElement("h2");
  const close = document.createElement("button");
  close.type = "button";
  close.className = "drawer-close";
  close.title = "Hide Assist settings";
  close.setAttribute("aria-label", "Hide Assist settings");
  close.innerHTML = CLOSE_ICON;
  close.addEventListener("click", () => {
    panelOpen = false;
    refresh();
  });
  header.append(heading, close);

  const body = document.createElement("div");
  body.className = "assist-body";

  const rotation = sliderWithBox(
    "Rotation",
    "°",
    -180,
    180,
    1,
    (value) => assist.setAngle(value),
    (value) => (Number.isFinite(value) ? assist.setAngle(value) : refresh()),
  );

  const rotateSteps = document.createElement("div");
  rotateSteps.className = "segmented assist-angles";
  rotateSteps.append(
    flatButton("−45°", "Rotate -45 degrees", () => assist.rotateBy(-45)),
    flatButton("0°", "Reset ruler angle to 0°", () => assist.setAngle(0)),
    flatButton("+45°", "Rotate +45 degrees", () => assist.rotateBy(45)),
  );

  const lineControl = sliderWithBox(
    "Lines",
    "",
    MIN_KALEIDOSCOPE_LINES,
    MAX_KALEIDOSCOPE_LINES,
    1,
    (value) => assist.setLines(value),
    (value) => (Number.isFinite(value) ? assist.setLines(value) : refresh()),
  );

  const center = flatButton("Center pivot", "Move pivot to the center of the screen", () =>
    assist.centerPivot(screenCenter()),
  );
  center.className = "assist-action";

  const hint = document.createElement("p");
  hint.className = "setting-hint assist-hint";

  const guideGroup = document.createElement("div");
  guideGroup.className = "assist-group";
  guideGroup.append(rotation.wrapper, rotateSteps, lineControl.wrapper, center, hint);

  // ---- Shapes Assist controls ----
  const shapesGroup = document.createElement("div");
  shapesGroup.className = "assist-group assist-shapes-group";

  const shapeGrid = document.createElement("div");
  shapeGrid.className = "assist-shapes-grid";
  const shapeChoices = SHAPE_LIST.map(({ kind, label, icon }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "assist-shape-btn";
    btn.title = label;
    btn.dataset.shapeKind = kind;
    btn.innerHTML = `${icon}<span>${label}</span>`;
    btn.addEventListener("click", () => {
      shape.kind = kind;
      onShapeChange();
      refresh();
    });
    shapeGrid.append(btn);
    return { kind, btn };
  });

  const fillBar = document.createElement("div");
  fillBar.className = "segmented assist-angles assist-shape-modes";
  const fillButtons = (
    [
      { mode: "fill", label: "Fill" },
      { mode: "outline", label: "Outline" },
      { mode: "both", label: "Both" },
    ] as const satisfies readonly { mode: ShapeFillMode; label: string }[]
  ).map(({ mode, label }) => {
    const btn = flatButton(label, `${label} shape`, () => {
      shape.fillMode = mode;
      onShapeChange();
      refresh();
    });
    fillBar.append(btn);
    return { mode, btn };
  });

  const anchorBar = document.createElement("div");
  anchorBar.className = "segmented assist-angles assist-shape-anchors";
  const cornerBtn = flatButton("Corner drag", "Drag corner to opposite corner", () => {
    shape.fromCenter = false;
    onShapeChange();
    refresh();
  });
  const centerBtn = flatButton("From center", "Scale outward from press center", () => {
    shape.fromCenter = true;
    onShapeChange();
    refresh();
  });
  anchorBar.append(cornerBtn, centerBtn);

  const lineWControl = sliderWithBox(
    "Stroke",
    "px",
    1,
    80,
    1,
    (v) => {
      if (!Number.isFinite(v)) return;
      shape.lineWidth = Math.max(1, Math.min(80, Math.round(v)));
      onShapeChange();
    },
    (v) => {
      if (Number.isFinite(v)) shape.lineWidth = Math.max(1, Math.min(80, Math.round(v)));
      onShapeChange();
      refresh();
    },
  );

  const outlineColorRow = document.createElement("label");
  outlineColorRow.className = "assist-color-row";
  const outlineLabel = document.createElement("span");
  outlineLabel.textContent = "Outline";
  const outlineInput = document.createElement("input");
  outlineInput.type = "color";
  outlineInput.setAttribute("aria-label", "Shape outline color");
  outlineInput.addEventListener("input", () => {
    shape.outlineColor = outlineInput.value;
    onShapeChange();
  });
  outlineColorRow.append(outlineLabel, outlineInput);

  const cornerControl = sliderWithBox(
    "Corner",
    "%",
    0,
    50,
    1,
    (v) => {
      if (!Number.isFinite(v)) return;
      shape.cornerRadius = Math.max(0, Math.min(50, Math.round(v)));
      onShapeChange();
    },
    (v) => {
      if (Number.isFinite(v)) shape.cornerRadius = Math.max(0, Math.min(50, Math.round(v)));
      onShapeChange();
      refresh();
    },
  );

  const sidesControl = sliderWithBox(
    "Sides",
    "",
    3,
    12,
    1,
    (v) => {
      if (!Number.isFinite(v)) return;
      shape.sides = Math.max(3, Math.min(12, Math.round(v)));
      onShapeChange();
    },
    (v) => {
      if (Number.isFinite(v)) shape.sides = Math.max(3, Math.min(12, Math.round(v)));
      onShapeChange();
      refresh();
    },
  );

  const starPtsControl = sliderWithBox(
    "Points",
    "",
    4,
    12,
    1,
    (v) => {
      if (!Number.isFinite(v)) return;
      shape.starPoints = Math.max(4, Math.min(12, Math.round(v)));
      onShapeChange();
    },
    (v) => {
      if (Number.isFinite(v)) shape.starPoints = Math.max(4, Math.min(12, Math.round(v)));
      onShapeChange();
      refresh();
    },
  );

  const starInnerControl = sliderWithBox(
    "Inner",
    "%",
    15,
    85,
    1,
    (v) => {
      if (!Number.isFinite(v)) return;
      shape.starInner = Math.max(15, Math.min(85, Math.round(v)));
      onShapeChange();
    },
    (v) => {
      if (Number.isFinite(v)) shape.starInner = Math.max(15, Math.min(85, Math.round(v)));
      onShapeChange();
      refresh();
    },
  );

  const shapeHint = document.createElement("p");
  shapeHint.className = "setting-hint assist-hint";

  shapesGroup.append(
    shapeGrid,
    fillBar,
    anchorBar,
    lineWControl.wrapper,
    outlineColorRow,
    cornerControl.wrapper,
    sidesControl.wrapper,
    starPtsControl.wrapper,
    starInnerControl.wrapper,
    shapeHint,
  );

  body.append(guideGroup, shapesGroup);
  panel.append(header, body);

  const refresh = () => {
    const active = assist.mode();
    const shapeArmed = shape.kind !== "default";
    if (active !== "off" && active !== lastMode) {
      panelTab = "guide";
      panelOpen = true;
    } else if (active === "off" && panelTab === "guide" && lastMode !== "off") {
      if (shapeArmed) panelTab = "shapes";
      else panelOpen = false;
    }
    lastMode = active;

    for (const { mode, button } of railButtons) {
      button.setAttribute("aria-pressed", String(mode === active));
    }
    const anyAssist = active !== "off" || shapeArmed || panelTab === "shapes";
    const visible = anyAssist && panelOpen && (panelTab === "shapes" || active !== "off");

    shapeButton.setAttribute("aria-pressed", String((visible && panelTab === "shapes") || shapeArmed));
    shapeButton.dataset.armed = String(shapeArmed);
    shapeButton.title = shapeArmed
      ? `Shapes: ${SHAPE_LIST.find((s) => s.kind === shape.kind)?.label ?? shape.kind}`
      : "Shape Brush (Assist)";

    settingsButton.hidden = active === "off" && !shapeArmed;
    settingsButton.setAttribute("aria-pressed", String(visible));
    settingsButton.setAttribute("aria-expanded", String(visible));

    const wasHidden = panel.hidden;
    panel.hidden = !visible;
    guideGroup.hidden = panelTab !== "guide" || active === "off";
    shapesGroup.hidden = panelTab !== "shapes";

    if (panelTab === "guide" && active !== "off") {
      heading.textContent = TITLES[active];
      rotation.slider.value = String(assist.angle());
      if (document.activeElement !== rotation.box) {
        rotation.box.value = String(assist.angle());
      }
      lineControl.wrapper.hidden = active !== "kaleidoscope";
      if (active === "kaleidoscope") {
        lineControl.slider.value = String(assist.lines());
        if (document.activeElement !== lineControl.box) {
          lineControl.box.value = String(assist.lines());
        }
      }
      hint.textContent =
        active === "ruler"
          ? "Drag the center handle to position the ruler. Strokes lock onto its line."
          : active === "kaleidoscope"
            ? "Drag the center handle to move the kaleidoscope pivot."
            : "Drag the center handle to move the mirror line.";
    } else if (panelTab === "shapes") {
      heading.textContent = "Assist · Shapes";
      for (const entry of shapeChoices) {
        entry.btn.setAttribute("aria-pressed", String(entry.kind === shape.kind));
      }
      fillBar.hidden = !shapeArmed || shape.kind === "line";
      for (const entry of fillButtons) {
        entry.btn.setAttribute("aria-pressed", String(entry.mode === shape.fillMode));
      }
      anchorBar.hidden = !shapeArmed;
      cornerBtn.setAttribute("aria-pressed", String(!shape.fromCenter));
      centerBtn.setAttribute("aria-pressed", String(shape.fromCenter));

      const needsStroke = shapeArmed && (shape.fillMode !== "fill" || shape.kind === "line");
      lineWControl.wrapper.hidden = !needsStroke;
      lineWControl.slider.value = String(shape.lineWidth);
      if (document.activeElement !== lineWControl.box) lineWControl.box.value = String(shape.lineWidth);

      outlineColorRow.hidden = !shapeArmed || shape.fillMode !== "both" || shape.kind === "line";
      outlineInput.value = shape.outlineColor;

      cornerControl.wrapper.hidden = shape.kind !== "rounded-rect";
      cornerControl.slider.value = String(shape.cornerRadius);
      if (document.activeElement !== cornerControl.box) cornerControl.box.value = String(shape.cornerRadius);

      sidesControl.wrapper.hidden = shape.kind !== "polygon";
      sidesControl.slider.value = String(shape.sides);
      if (document.activeElement !== sidesControl.box) sidesControl.box.value = String(shape.sides);

      starPtsControl.wrapper.hidden = shape.kind !== "star";
      starPtsControl.slider.value = String(shape.starPoints);
      if (document.activeElement !== starPtsControl.box) starPtsControl.box.value = String(shape.starPoints);

      starInnerControl.wrapper.hidden = shape.kind !== "star";
      starInnerControl.slider.value = String(shape.starInner);
      if (document.activeElement !== starInnerControl.box) starInnerControl.box.value = String(shape.starInner);

      shapeHint.textContent = shapeArmed
        ? "Drag with Brush or Eraser to scale the shape. Let go to commit to the layer (Shift snaps)."
        : "Pick a shape to turn Brush/Eraser into a drag-to-scale shape. Pick Brush (Default) to sketch freely again.";
    }
    if (wasHidden !== panel.hidden) onVisibilityChange?.();
  };

  assist.onChange(refresh);
  refresh();

  return {
    railButtons: [settingsButton, ...railButtons.map((entry) => entry.button), shapeButton],
    panel,
    isOpen: () => !panel.hidden,
    openShapes: () => {
      if (!panel.hidden && panelTab === "shapes") panelOpen = false;
      else {
        panelTab = "shapes";
        panelOpen = true;
      }
      refresh();
    },
    toggleOpen: () => {
      panelOpen = panel.hidden === true;
      refresh();
    },
    setOpen: (open: boolean) => {
      if (panelOpen === open) return;
      panelOpen = open;
      refresh();
    },
    refresh,
  };
}
