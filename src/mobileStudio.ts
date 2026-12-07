// Spacious edge-to-edge Mobile Studio controls:
// floating top frosted Undo/Redo & Assist pills, 6-button bottom dock, and 2-column tool switcher.
import type { Assist, AssistMode } from "./assist";
import {
  ERASER_ICON,
  FX_ICON,
  KALEIDOSCOPE_ICON,
  LAYERS_ICON,
  PENCIL_ICON,
  REDO_ICON,
  RULER_ICON,
  SHAPE_ASSIST_ICON,
  SLIDERS_ICON,
  SYMMETRY_ICON,
  UNDO_ICON,
} from "./icons";
import { TOOLS, type ToolPanel } from "./toolPanel";
import type { Tool, ToolSettings } from "./toolSettings";

export interface MobileStudioOptions {
  settings: ToolSettings;
  tools: ToolPanel;
  assist: Assist;
  screenCenter: () => { x: number; y: number };
  isLayerPanelOpen: () => boolean;
  isAssistPanelOpen: () => boolean;
  onToggleLayers: () => void;
  onOpenShapes: () => void;
  onOpenAssistSettings: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenFx: () => void;
  onPanelToggle: () => void;
}

const ASSIST_BUTTONS: { mode: Exclude<AssistMode, "off">; label: string; icon: string }[] = [
  { mode: "symmetry", label: "Symmetry", icon: SYMMETRY_ICON },
  { mode: "ruler", label: "Ruler", icon: RULER_ICON },
  { mode: "kaleidoscope", label: "Kaleidoscope", icon: KALEIDOSCOPE_ICON },
];

function hudButton(label: string, icon: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mobile-hud-btn";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  button.addEventListener("click", () => {
    button.blur();
    onClick();
  });
  return button;
}

export function createMobileStudio(options: MobileStudioOptions) {
  const {
    settings,
    tools,
    assist,
    screenCenter,
    isLayerPanelOpen,
    isAssistPanelOpen,
    onToggleLayers,
    onOpenShapes,
    onOpenAssistSettings,
    onUndo,
    onRedo,
    onOpenFx,
    onPanelToggle,
  } = options;

  let nonEraserTool: Tool = settings.tool === "eraser" ? "brush" : settings.tool;

  // ---- Top floating HUD pills (overlay edges without shrinking canvas width) ----
  const topHud = document.createElement("div");
  topHud.className = "mobile-top-hud";

  const leftPill = document.createElement("div");
  leftPill.className = "mobile-hud-pill";
  const undoBtn = hudButton("Undo", UNDO_ICON, onUndo);
  const redoBtn = hudButton("Redo", REDO_ICON, onRedo);
  leftPill.append(undoBtn, redoBtn);

  const rightPill = document.createElement("div");
  rightPill.className = "mobile-hud-pill";

  const assistSettingsBtn = hudButton("Assist settings", SLIDERS_ICON, onOpenAssistSettings);
  assistSettingsBtn.hidden = true;
  const guideBtns = ASSIST_BUTTONS.map(({ mode, label, icon }) => {
    const btn = hudButton(label, icon, () => assist.setMode(mode, screenCenter));
    return { mode, btn };
  });
  const shapesBtn = hudButton("Shape brush", SHAPE_ASSIST_ICON, onOpenShapes);
  shapesBtn.classList.add("assist-shape-rail");
  rightPill.append(assistSettingsBtn, ...guideBtns.map((g) => g.btn), shapesBtn);

  topHud.append(leftPill, rightPill);

  // ---- Floating 2-column Tool Menu popover above bottom dock ----
  const toolPopover = document.createElement("div");
  toolPopover.className = "mobile-tool-popover";
  toolPopover.hidden = true;
  toolPopover.setAttribute("role", "dialog");
  toolPopover.setAttribute("aria-label", "Tools");

  const toolMenuGrid = document.createElement("div");
  toolMenuGrid.className = "mobile-tool-grid";

  const menuToolBtns = TOOLS.map(({ tool, label, icon }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mobile-tool-choice";
    btn.innerHTML = `${icon}<span>${label}</span>`;
    btn.addEventListener("click", () => {
      toolPopover.hidden = true;
      tools.selectTool(tool);
      sync();
    });
    toolMenuGrid.append(btn);
    return { tool, btn };
  });

  const fxMenuBtn = document.createElement("button");
  fxMenuBtn.type = "button";
  fxMenuBtn.className = "mobile-tool-choice is-fx";
  fxMenuBtn.innerHTML = `${FX_ICON}<span>Effects (FX)</span>`;
  fxMenuBtn.addEventListener("click", () => {
    toolPopover.hidden = true;
    onOpenFx();
  });
  toolMenuGrid.append(fxMenuBtn);
  toolPopover.append(toolMenuGrid);

  // ---- Spacious 6-button bottom action dock ----
  const bottomDock = document.createElement("div");
  bottomDock.className = "mobile-bottom-dock";

  const toolSwitchBtn = document.createElement("button");
  toolSwitchBtn.type = "button";
  toolSwitchBtn.className = "mobile-dock-btn mobile-dock-tool";
  toolSwitchBtn.title = "Switch tool";
  toolSwitchBtn.setAttribute("aria-label", "Switch tool");
  const toolSwitchIcon = document.createElement("span");
  toolSwitchIcon.className = "mobile-dock-icon";
  const toolSwitchText = document.createElement("small");
  toolSwitchBtn.append(toolSwitchIcon, toolSwitchText);
  toolSwitchBtn.addEventListener("click", () => {
    const open = toolPopover.hidden;
    if (open) {
      tools.setDrawerOpen(false);
    }
    toolPopover.hidden = !open;
    sync();
  });

  const quickEraseBtn = document.createElement("button");
  quickEraseBtn.type = "button";
  quickEraseBtn.className = "mobile-dock-btn";
  quickEraseBtn.title = "Toggle Brush / Eraser";
  quickEraseBtn.setAttribute("aria-label", "Toggle Brush or Eraser");
  quickEraseBtn.innerHTML = `${ERASER_ICON}<small>Eraser</small>`;
  quickEraseBtn.addEventListener("click", () => {
    toolPopover.hidden = true;
    if (settings.tool === "eraser") {
      tools.selectTool(nonEraserTool === "eraser" ? "brush" : nonEraserTool);
    } else {
      nonEraserTool = settings.tool;
      tools.selectTool("eraser");
    }
    sync();
  });

  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "mobile-dock-btn";
  settingsBtn.title = "Tool & brush settings";
  settingsBtn.setAttribute("aria-label", "Tool settings");
  settingsBtn.innerHTML = `${SLIDERS_ICON}<small>Settings</small>`;
  settingsBtn.addEventListener("click", () => {
    toolPopover.hidden = true;
    tools.togglePanel();
    onPanelToggle();
    sync();
  });

  const fxBtn = document.createElement("button");
  fxBtn.type = "button";
  fxBtn.className = "mobile-dock-btn";
  fxBtn.title = "Effects (FX)";
  fxBtn.setAttribute("aria-label", "Effects");
  fxBtn.innerHTML = `${FX_ICON}<small>FX</small>`;
  fxBtn.addEventListener("click", () => {
    toolPopover.hidden = true;
    onOpenFx();
  });

  const swatchBtn = document.createElement("button");
  swatchBtn.type = "button";
  swatchBtn.className = "mobile-dock-btn mobile-dock-color";
  swatchBtn.title = "Pick colour";
  swatchBtn.setAttribute("aria-label", "Current colour");
  const swatchBox = document.createElement("i");
  swatchBox.className = "mobile-dock-swatch";
  const swatchLabel = document.createElement("small");
  swatchLabel.textContent = "Color";
  swatchBtn.append(swatchBox, swatchLabel);
  swatchBtn.addEventListener("click", () => {
    toolPopover.hidden = true;
    tools.scrollToColour();
    onPanelToggle();
    sync();
  });

  const layersBtn = document.createElement("button");
  layersBtn.type = "button";
  layersBtn.className = "mobile-dock-btn";
  layersBtn.title = "Layers";
  layersBtn.setAttribute("aria-label", "Layers");
  layersBtn.innerHTML = `${LAYERS_ICON}<small>Layers</small>`;
  layersBtn.addEventListener("click", () => {
    toolPopover.hidden = true;
    onToggleLayers();
    sync();
  });

  bottomDock.append(toolSwitchBtn, quickEraseBtn, settingsBtn, fxBtn, swatchBtn, layersBtn);

  const sync = (canUndo?: boolean, canRedo?: boolean) => {
    if (settings.tool !== "eraser") nonEraserTool = settings.tool;
    const activeToolMeta = TOOLS.find((t) => t.tool === settings.tool);
    toolSwitchIcon.innerHTML = activeToolMeta?.icon ?? PENCIL_ICON;
    toolSwitchText.textContent = activeToolMeta?.label ?? "Tools";
    toolSwitchBtn.setAttribute("aria-pressed", String(!toolPopover.hidden));

    quickEraseBtn.setAttribute("aria-pressed", String(settings.tool === "eraser"));
    settingsBtn.setAttribute("aria-pressed", String(!tools.panel.hidden));
    layersBtn.setAttribute("aria-pressed", String(isLayerPanelOpen()));
    swatchBox.style.background = settings.colour;

    for (const item of menuToolBtns) {
      item.btn.setAttribute("aria-pressed", String(item.tool === settings.tool));
    }

    const mode = assist.mode();
    const shapeArmed = settings.shape.kind !== "default";
    for (const g of guideBtns) {
      g.btn.setAttribute("aria-pressed", String(g.mode === mode));
    }
    const assistOpen = isAssistPanelOpen();
    assistSettingsBtn.hidden = mode === "off" && !shapeArmed;
    assistSettingsBtn.setAttribute("aria-pressed", String(assistOpen));
    shapesBtn.dataset.armed = String(shapeArmed);
    shapesBtn.setAttribute("aria-pressed", String(shapeArmed));

    if (canUndo !== undefined) undoBtn.disabled = !canUndo;
    if (canRedo !== undefined) redoBtn.disabled = !canRedo;
  };

  sync(false, false);

  return {
    topHud,
    bottomDock,
    toolPopover,
    closeMenus: () => {
      if (!toolPopover.hidden) {
        toolPopover.hidden = true;
        sync();
      }
    },
    sync,
  };
}
