// Full-featured Settings dialog with 9 category tabs in the sidebar, live search across all
// 65+ settings, JSON backup/restore, storage diagnostics, and per-tab/global defaults reset.
import {
  DEFAULT_SETTINGS,
  exportSettingsJson,
  getSettings,
  importSettingsJson,
  resetSettingsTab,
  settingsStorageBytes,
  updateSettings,
  type SettingsTabId,
  type VividSettings,
} from "./appSettings";
import { isDrawing, loadItems, storageBytes } from "./drawings";
import {
  ANIMATION_ICON,
  BELL_ICON,
  CLOSE_ICON,
  DISK_ICON,
  GRID_ICON,
  HISTORY_ICON,
  INFO_ICON,
  PALETTE_ICON,
  PANEL_ICON,
  PENCIL_ICON,
  SETTINGS_ICON,
  SLIDERS_ICON,
  TOUCH_ICON,
} from "./icons";
import { checkForUpdatesNow, getBuildInfo } from "./autoUpdater";
import { openAppInstaller } from "./pwa";
import { showNote } from "./imageExport";
import { formatBytes } from "./info";
import {
  detectPushEnvironment,
  disableOsPushNotifications,
  enableOsPushNotifications,
  syncNotificationPrefsToServer,
  triggerTestOsNotification,
} from "./pushNotifications";

interface TabDef {
  id: SettingsTabId;
  label: string;
  shortLabel: string;
  icon: string;
}

export const SETTINGS_TABS: TabDef[] = [
  { id: "general", label: "General & Gallery", shortLabel: "General", icon: SLIDERS_ICON },
  { id: "appearance", label: "Appearance & Theme", shortLabel: "Theme", icon: PALETTE_ICON },
  { id: "canvas", label: "Canvas & Guides", shortLabel: "Canvas", icon: GRID_ICON },
  { id: "brush", label: "Brush, Tools & Cursor", shortLabel: "Tools", icon: PENCIL_ICON },
  { id: "touch", label: "Touch, Stylus & Gestures", shortLabel: "Gestures", icon: TOUCH_ICON },
  { id: "workspace", label: "Workspace & Panels", shortLabel: "Workspace", icon: PANEL_ICON },
  { id: "animation", label: "Animation & Onion Skin", shortLabel: "Animation", icon: ANIMATION_ICON },
  { id: "performance", label: "History & Performance", shortLabel: "Performance", icon: HISTORY_ICON },
  { id: "notifications", label: "Notifications & Push", shortLabel: "Alerts", icon: BELL_ICON },
  { id: "export", label: "Export, Storage & Reset", shortLabel: "Export", icon: DISK_ICON },
];

interface ControlEntry {
  tab: SettingsTabId;
  group: string;
  title: string;
  keywords: string;
  render: (host: HTMLElement, s: VividSettings) => void;
}

const ACCENT_SWATCHES = ["#2f8cf0", "#06b6d4", "#8b5cf6", "#10b981", "#f43f5e", "#f59e0b"];
const BACKDROP_SWATCHES = ["#181818", "#0c0c0d", "#242220", "#4a4a4a", "#666666"];
const GRID_SWATCHES = ["#3b82f6", "#22c55e", "#ef4444", "#ffffff", "#000000"];

function fieldShell(title: string, desc: string, control: HTMLElement): HTMLElement {
  const row = document.createElement("div");
  row.className = "setting-row";
  const text = document.createElement("div");
  text.className = "setting-copy";
  const heading = document.createElement("div");
  heading.className = "setting-name";
  heading.textContent = title;
  text.append(heading);
  if (desc) {
    const sub = document.createElement("p");
    sub.className = "setting-desc";
    sub.textContent = desc;
    text.append(sub);
  }
  const slot = document.createElement("div");
  slot.className = "setting-control";
  slot.append(control);
  row.append(text, slot);
  return row;
}

function toggleControl(
  checked: boolean,
  label: string,
  onChange: (value: boolean) => void,
): HTMLElement {
  const wrap = document.createElement("label");
  wrap.className = "switch-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.setAttribute("aria-label", label);
  const track = document.createElement("span");
  track.className = "switch-track";
  input.addEventListener("change", () => onChange(input.checked));
  wrap.append(input, track);
  return wrap;
}

function selectControl<T extends string | number>(
  options: [T, string][],
  value: T,
  label: string,
  onChange: (next: T) => void,
): HTMLElement {
  const select = document.createElement("select");
  select.className = "setting-select";
  select.setAttribute("aria-label", label);
  for (const [val, text] of options) {
    const opt = document.createElement("option");
    opt.value = String(val);
    opt.textContent = text;
    if (val === value) opt.selected = true;
    select.append(opt);
  }
  select.addEventListener("change", () => {
    const match = options.find(([v]) => String(v) === select.value);
    if (match) onChange(match[0]);
  });
  return select;
}

function segmentedControl<T extends string>(
  choices: [T, string][],
  value: T,
  label: string,
  onChange: (next: T) => void,
): HTMLElement {
  const group = document.createElement("div");
  group.className = "segmented setting-segmented";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  const btns = choices.map(([val, text]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = text;
    btn.setAttribute("aria-pressed", String(val === value));
    btn.addEventListener("click", () => {
      for (const b of btns) b.btn.setAttribute("aria-pressed", String(b.val === val));
      onChange(val);
    });
    group.append(btn);
    return { val, btn };
  });
  return group;
}

function sliderControl(
  min: number,
  max: number,
  step: number,
  unit: string,
  value: number,
  label: string,
  onChange: (next: number) => void,
  format?: (val: number) => string,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "setting-slider";
  const range = document.createElement("input");
  range.type = "range";
  range.min = String(min);
  range.max = String(max);
  range.step = String(step);
  range.value = String(value);
  range.setAttribute("aria-label", label);
  const out = document.createElement("output");
  const show = (v: number) => (format ? format(v) : `${v}${unit}`);
  out.textContent = show(value);
  range.addEventListener("input", () => {
    const next = range.valueAsNumber;
    out.textContent = show(next);
    onChange(next);
  });
  wrap.append(range, out);
  return wrap;
}

function colorControl(
  swatches: string[],
  value: string,
  label: string,
  onChange: (hex: string) => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "setting-colors";
  const picker = document.createElement("input");
  picker.type = "color";
  picker.value = value;
  picker.className = "setting-color-picker";
  picker.title = "Custom color";
  picker.setAttribute("aria-label", `${label} custom color`);

  const buttons = swatches.map((hex) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "setting-swatch";
    btn.style.background = hex;
    btn.title = hex;
    btn.setAttribute("aria-pressed", String(hex.toLowerCase() === value.toLowerCase()));
    btn.addEventListener("click", () => {
      picker.value = hex;
      for (const b of buttons) b.btn.setAttribute("aria-pressed", String(b.hex === hex));
      onChange(hex);
    });
    wrap.append(btn);
    return { hex, btn };
  });

  picker.addEventListener("input", () => {
    for (const b of buttons) {
      b.btn.setAttribute("aria-pressed", String(b.hex.toLowerCase() === picker.value.toLowerCase()));
    }
    onChange(picker.value);
  });
  wrap.append(picker);
  return wrap;
}

function buildRegistry(onRefresh: () => void): ControlEntry[] {
  const toggle = (
    tab: SettingsTabId,
    group: string,
    title: string,
    desc: string,
    get: (s: VividSettings) => boolean,
    set: (s: VividSettings, v: boolean) => void,
    keywords = "",
  ): ControlEntry => ({
    tab,
    group,
    title,
    keywords,
    render: (host, s) =>
      host.append(
        fieldShell(
          title,
          desc,
          toggleControl(get(s), title, (v) => updateSettings((d) => set(d, v))),
        ),
      ),
  });

  const select = <T extends string | number>(
    tab: SettingsTabId,
    group: string,
    title: string,
    desc: string,
    options: [T, string][],
    get: (s: VividSettings) => T,
    set: (s: VividSettings, v: T) => void,
    keywords = "",
  ): ControlEntry => ({
    tab,
    group,
    title,
    keywords,
    render: (host, s) =>
      host.append(
        fieldShell(
          title,
          desc,
          selectControl(options, get(s), title, (v) => updateSettings((d) => set(d, v))),
        ),
      ),
  });

  const segment = <T extends string>(
    tab: SettingsTabId,
    group: string,
    title: string,
    desc: string,
    choices: [T, string][],
    get: (s: VividSettings) => T,
    set: (s: VividSettings, v: T) => void,
    keywords = "",
  ): ControlEntry => ({
    tab,
    group,
    title,
    keywords,
    render: (host, s) =>
      host.append(
        fieldShell(
          title,
          desc,
          segmentedControl(choices, get(s), title, (v) => updateSettings((d) => set(d, v))),
        ),
      ),
  });

  const slider = (
    tab: SettingsTabId,
    group: string,
    title: string,
    desc: string,
    min: number,
    max: number,
    step: number,
    unit: string,
    get: (s: VividSettings) => number,
    set: (s: VividSettings, v: number) => void,
    keywords = "",
    format?: (v: number) => string,
  ): ControlEntry => ({
    tab,
    group,
    title,
    keywords,
    render: (host, s) =>
      host.append(
        fieldShell(
          title,
          desc,
          sliderControl(
            min,
            max,
            step,
            unit,
            get(s),
            title,
            (v) => updateSettings((d) => set(d, v)),
            format,
          ),
        ),
      ),
  });

  const color = (
    tab: SettingsTabId,
    group: string,
    title: string,
    desc: string,
    swatches: string[],
    get: (s: VividSettings) => string,
    set: (s: VividSettings, v: string) => void,
    keywords = "",
  ): ControlEntry => ({
    tab,
    group,
    title,
    keywords,
    render: (host, s) =>
      host.append(
        fieldShell(
          title,
          desc,
          colorControl(swatches, get(s), title, (v) => updateSettings((d) => set(d, v))),
        ),
      ),
  });

  const entries: ControlEntry[] = [
    // ---- 1. General & Gallery ----
    toggle(
      "general",
      "Navigation",
      "Quick Edit",
      "Simply clicking a drawing or animation opens straight into the canvas editor instead of the inspect preview.",
      (s) => s.general.quickEdit,
      (d, v) => (d.general.quickEdit = v),
      "fast open click direct canvas skip viewer",
    ),
    segment(
      "general",
      "Navigation",
      "Back button from canvas",
      "Choose whether leaving the canvas returns to the Inspect View or goes straight back to the Dashboard.",
      [
        ["inspect", "Inspect view"],
        ["dashboard", "Dashboard"],
      ],
      (s) => s.general.editorBackTarget,
      (d, v) => (d.general.editorBackTarget = v),
      "exit return gallery home",
    ),
    toggle(
      "general",
      "Navigation",
      "Reopen last artwork on launch",
      "Automatically opens the last artwork or folder you were working on when reloading Vivid.",
      (s) => s.general.resumeLastView,
      (d, v) => (d.general.resumeLastView = v),
      "startup resume boot launch",
    ),
    select(
      "general",
      "Gallery & Cards",
      "Sort artworks by",
      "Controls how artworks inside folders and the dashboard are ordered.",
      [
        ["custom", "Custom drag order"],
        ["updated", "Recently edited"],
        ["created", "Newest created"],
        ["name-asc", "Name (A → Z)"],
        ["name-desc", "Name (Z → A)"],
        ["largest", "Largest resolution"],
      ],
      (s) => s.general.gallerySort,
      (d, v) => (d.general.gallerySort = v),
      "order sort dashboard recent",
    ),
    segment(
      "general",
      "Gallery & Cards",
      "Gallery card size",
      "Adjusts tile width and grid density in the gallery.",
      [
        ["compact", "Compact"],
        ["medium", "Medium"],
        ["large", "Large"],
      ],
      (s) => s.general.galleryDensity,
      (d, v) => (d.general.galleryDensity = v),
      "grid zoom thumbnail cards",
    ),
    toggle(
      "general",
      "Gallery & Cards",
      "Show canvas dimensions on cards",
      "Display resolution and animation frame counts under each artwork title.",
      (s) => s.general.showCardSizes,
      (d, v) => (d.general.showCardSizes = v),
      "labels resolution metadata",
    ),
    toggle(
      "general",
      "Gallery & Cards",
      "Show time drawn badges",
      "Show tracked drawing time on cards and inside Inspect view.",
      (s) => s.general.showTimeBadges,
      (d, v) => (d.general.showTimeBadges = v),
      "clock timer duration",
    ),
    toggle(
      "general",
      "Gallery & Cards",
      "Show count in Dashboard header",
      "Append artwork counts like Dashboard (12) in the top bar title.",
      (s) => s.general.showCountInTitle,
      (d, v) => (d.general.showCountInTitle = v),
    ),
    toggle(
      "general",
      "Safety",
      "Confirm before deleting",
      "Always show a confirmation popup before deleting single drawings.",
      (s) => s.general.confirmDelete,
      (d, v) => (d.general.confirmDelete = v),
      "trash warning prompt",
    ),

    // ---- 2. Appearance & Theme ----
    color(
      "appearance",
      "Theme Colors",
      "Accent color",
      "Highlights active tools, sliders, toggles, clipped badges, and selections.",
      ACCENT_SWATCHES,
      (s) => s.appearance.accentColor,
      (d, v) => (d.appearance.accentColor = v),
      "blue highlight primary colour",
    ),
    segment(
      "appearance",
      "Theme Colors",
      "Interface contrast",
      "Switches panel, sidebar, and button tones across the entire app.",
      [
        ["studio", "Studio Grey"],
        ["obsidian", "Obsidian"],
        ["warm", "Warm Charcoal"],
        ["slate", "Cool Slate"],
      ],
      (s) => s.appearance.themeContrast,
      (d, v) => (d.appearance.themeContrast = v),
      "dark mode black palette ui",
    ),
    color(
      "appearance",
      "Theme Colors",
      "Stage backdrop tone",
      "The desk background surrounding the paper. Neutral 50% grey (#666666) helps judge color values accurately.",
      BACKDROP_SWATCHES,
      (s) => s.appearance.stageBackdrop,
      (d, v) => (d.appearance.stageBackdrop = v),
      "desk void canvas ambient",
    ),
    segment(
      "appearance",
      "Chrome & Stage",
      "Paper border style",
      "How the edges of your paper stand out against the stage.",
      [
        ["outline", "1px Crisp"],
        ["shadow", "Drop Shadow"],
        ["none", "Borderless"],
      ],
      (s) => s.appearance.paperEdge,
      (d, v) => (d.appearance.paperEdge = v),
    ),
    toggle(
      "appearance",
      "Chrome & Stage",
      "Show Zoom & Rotation bar",
      "Display the quick Zoom/Rotation slider strip above the canvas.",
      (s) => s.appearance.showViewBar,
      (d, v) => (d.appearance.showViewBar = v),
      "topbar viewbar slider",
    ),
    segment(
      "appearance",
      "Chrome & Stage",
      "Interface spacing",
      "Adjust control padding across panels and toolbars.",
      [
        ["compact", "Compact"],
        ["default", "Default"],
        ["comfortable", "Roomy"],
      ],
      (s) => s.appearance.uiDensity,
      (d, v) => (d.appearance.uiDensity = v),
      "scale size font padding",
    ),
    toggle(
      "appearance",
      "Chrome & Stage",
      "Reduced motion",
      "Turn off panel transitions and smooth animations across dialogs.",
      (s) => s.appearance.reducedMotion,
      (d, v) => (d.appearance.reducedMotion = v),
      "accessibility instant animation",
    ),

    // ---- 3. Canvas & Guides ----
    {
      tab: "canvas",
      group: "New Canvas Defaults",
      title: "Default drawing dimensions",
      keywords: "width height size resolution preset create",
      render: (host, s) => {
        const boxWrap = document.createElement("div");
        boxWrap.className = "setting-pair";
        const mk = (val: number, aria: string, onVal: (n: number) => void) => {
          const inp = document.createElement("input");
          inp.type = "number";
          inp.className = "setting-number";
          inp.min = "64";
          inp.max = "16384";
          inp.value = String(val);
          inp.setAttribute("aria-label", aria);
          inp.addEventListener("change", () => {
            const n = Math.min(16384, Math.max(64, Math.round(Number(inp.value) || 2048)));
            inp.value = String(n);
            onVal(n);
          });
          return inp;
        };
        const sep = document.createElement("span");
        sep.textContent = "×";
        boxWrap.append(
          mk(s.canvas.defaultWidth, "Default canvas width", (n) =>
            updateSettings((d) => (d.canvas.defaultWidth = n)),
          ),
          sep,
          mk(s.canvas.defaultHeight, "Default canvas height", (n) =>
            updateSettings((d) => (d.canvas.defaultHeight = n)),
          ),
        );
        host.append(
          fieldShell(
            "Default drawing dimensions",
            "Starting width and height when opening New Drawing.",
            boxWrap,
          ),
        );
      },
    },
    segment(
      "canvas",
      "New Canvas Defaults",
      "Default paper background",
      "Background assigned to newly created drawings.",
      [
        ["white", "White"],
        ["light", "Transparent (Light)"],
        ["dark", "Transparent (Dark)"],
      ],
      (s) => s.canvas.defaultBackground,
      (d, v) => (d.canvas.defaultBackground = v),
    ),
    toggle(
      "canvas",
      "Grids & Guides",
      "Show canvas grid",
      "Overlay a crisp hairline reference grid on the canvas (also in View menu).",
      (s) => s.canvas.gridEnabled,
      (d, v) => (d.canvas.gridEnabled = v),
      "squares overlay lines",
    ),
    slider(
      "canvas",
      "Grids & Guides",
      "Grid cell size",
      "Spacing between canvas grid lines in pixels.",
      8,
      256,
      8,
      " px",
      (s) => s.canvas.gridSize,
      (d, v) => (d.canvas.gridSize = v),
    ),
    slider(
      "canvas",
      "Grids & Guides",
      "Grid opacity",
      "Transparency of the overlay grid.",
      5,
      80,
      5,
      "%",
      (s) => s.canvas.gridOpacity,
      (d, v) => (d.canvas.gridOpacity = v),
    ),
    color(
      "canvas",
      "Grids & Guides",
      "Grid line color",
      "Tint used for canvas grid lines.",
      GRID_SWATCHES,
      (s) => s.canvas.gridColor,
      (d, v) => (d.canvas.gridColor = v),
    ),
    select(
      "canvas",
      "Grids & Guides",
      "Composition guide",
      "Draw non-printing framing lines over the canvas.",
      [
        ["none", "None"],
        ["thirds", "Rule of Thirds"],
        ["crosshair", "Center Crosshair"],
        ["quadrants", "Quadrants (4×4)"],
        ["golden", "Golden Ratio"],
      ],
      (s) => s.canvas.compositionGuide,
      (d, v) => (d.canvas.compositionGuide = v),
      "rule thirds golden crosshair framing",
    ),
    select(
      "canvas",
      "Grids & Guides",
      "Pixel grid threshold",
      "Automatically show 1px pixel boundaries when zoomed in closely.",
      [
        [0, "Off"],
        [4, "Zoom ≥ 400%"],
        [8, "Zoom ≥ 800%"],
        [16, "Zoom ≥ 1600%"],
      ],
      (s) => s.canvas.pixelGridAt,
      (d, v) => (d.canvas.pixelGridAt = v),
      "pixel art zoom magnify",
    ),
    slider(
      "canvas",
      "Viewport Controls",
      "Zoom sensitivity",
      "How quickly scroll-wheel zooming steps in and out.",
      0.5,
      2.5,
      0.1,
      "×",
      (s) => s.canvas.zoomSensitivity,
      (d, v) => (d.canvas.zoomSensitivity = Number(v.toFixed(1))),
    ),
    segment(
      "canvas",
      "Viewport Controls",
      "Mouse wheel action",
      "Use scroll wheel to zoom directly, or pan vertically (with Ctrl+Wheel to zoom).",
      [
        ["zoom", "Zoom Canvas"],
        ["scroll", "Scroll Vertical (Ctrl = Zoom)"],
      ],
      (s) => s.canvas.wheelBehavior,
      (d, v) => (d.canvas.wheelBehavior = v),
    ),
    select(
      "canvas",
      "Viewport Controls",
      "Rotation snap step",
      "Degrees snapped when rotating with Ctrl held.",
      [
        [5, "5°"],
        [15, "15° (Default)"],
        [30, "30°"],
        [45, "45°"],
      ],
      (s) => s.canvas.rotationSnap,
      (d, v) => (d.canvas.rotationSnap = v),
    ),
    toggle(
      "canvas",
      "Viewport Controls",
      "Clamp pan inside viewport",
      "Prevents panning the paper completely off-screen.",
      (s) => s.canvas.clampPan,
      (d, v) => (d.canvas.clampPan = v),
      "infinite pan bounds",
    ),

    // ---- 4. Brush, Tools & Cursor ----
    select(
      "brush",
      "Cursor & Feel",
      "Brush cursor display",
      "Visual indicator rendered under the mouse or hover cursor.",
      [
        ["ring", "Circle Outline"],
        ["crosshair-ring", "Circle + Crosshair"],
        ["dot", "Center Dot Only"],
        ["hide-while-drawing", "Hide While Drawing"],
        ["off", "Off"],
      ],
      (s) => s.brush.cursorStyle,
      (d, v) => (d.brush.cursorStyle = v),
      "ring reticle crosshair pointer",
    ),
    slider(
      "brush",
      "Cursor & Feel",
      "Global stabilizer boost",
      "Adds extra stroke stabilization smoothing across all brushes for cleaner lineart.",
      0,
      10,
      1,
      "",
      (s) => s.brush.smoothingBoost,
      (d, v) => (d.brush.smoothingBoost = v),
      "smoothing jitter lineart stabilize",
    ),
    segment(
      "brush",
      "Cursor & Feel",
      "Stylus pressure curve",
      "Shapes how hardware stylus force maps to brush pressure.",
      [
        ["soft", "Soft (Light Touch)"],
        ["linear", "Linear"],
        ["firm", "Firm (Heavy)"],
      ],
      (s) => s.brush.pressureCurve,
      (d, v) => (d.brush.pressureCurve = v),
      "pen sensitivity apple pencil tablet wacom",
    ),
    select(
      "brush",
      "Interaction Shortcuts",
      "Right-click on canvas",
      "Action when right-clicking on the stage with a mouse or pen barrel button.",
      [
        ["eyedropper", "Quick Eyedropper"],
        ["menu", "Quick Tools Menu"],
        ["off", "Disabled"],
      ],
      (s) => s.brush.rightClickAction,
      (d, v) => (d.brush.rightClickAction = v),
      "secondary click context menu color picker",
    ),
    segment(
      "brush",
      "Interaction Shortcuts",
      "Eyedropper sample source",
      "Pick color from the whole composited picture or just the active layer.",
      [
        ["merged", "All Visible Layers"],
        ["layer", "Current Layer Only"],
      ],
      (s) => s.brush.eyedropperSource,
      (d, v) => (d.brush.eyedropperSource = v),
      "picker sample color",
    ),
    toggle(
      "brush",
      "Interaction Shortcuts",
      "Show color loupe bubble",
      "Display the live before/after color swatch badge beside your pointer while picking.",
      (s) => s.brush.showPickPreview,
      (d, v) => (d.brush.showPickPreview = v),
    ),
    slider(
      "brush",
      "Tool Behavior",
      "Default bucket fill tolerance",
      "Color similarity range used by the Paint Bucket fill tool.",
      0,
      100,
      1,
      "",
      (s) => s.brush.fillDefaultTolerance,
      (d, v) => (d.brush.fillDefaultTolerance = v),
    ),
    toggle(
      "brush",
      "Tool Behavior",
      "Remember size & opacity per brush",
      "Each brush remembers its own last-used size and opacity separately.",
      (s) => s.brush.rememberBrushMemory,
      (d, v) => (d.brush.rememberBrushMemory = v),
    ),
    toggle(
      "brush",
      "Tool Behavior",
      "Return to brush after 1 shape",
      "Automatically reset Assist Shape back to Default brush after drawing a shape.",
      (s) => s.brush.resetShapeAfterStroke,
      (d, v) => (d.brush.resetShapeAfterStroke = v),
      "assist rectangle ellipse star arrow",
    ),
    toggle(
      "brush",
      "Tool Behavior",
      "Auto-select paintable layer",
      "Switching to a paint tool automatically leaves read-only text or reference layers.",
      (s) => s.brush.autoLeaveLockedLayer,
      (d, v) => (d.brush.autoLeaveLockedLayer = v),
    ),

    // ---- 5. Touch, Stylus & Gestures ----
    toggle(
      "touch",
      "Stylus & Touch",
      "Palm rejection (Stylus-only draw)",
      "Only a stylus/pen draws paint; single-finger touches pan the canvas cleanly while multi-finger gestures still work.",
      (s) => s.touch.palmRejection,
      (d, v) => (d.touch.palmRejection = v),
      "apple pencil s-pen finger pan tablet ipad",
    ),
    toggle(
      "touch",
      "Multi-Touch Gestures",
      "Two-finger tap to Undo",
      "Tap with two fingers simultaneously to undo the last step.",
      (s) => s.touch.twoFingerUndo,
      (d, v) => (d.touch.twoFingerUndo = v),
    ),
    toggle(
      "touch",
      "Multi-Touch Gestures",
      "Three-finger tap to Redo",
      "Tap with three fingers simultaneously to redo.",
      (s) => s.touch.threeFingerRedo,
      (d, v) => (d.touch.threeFingerRedo = v),
    ),
    slider(
      "touch",
      "Multi-Touch Gestures",
      "Gesture tap speed",
      "Maximum hold duration recognized as a quick tap gesture.",
      150,
      450,
      10,
      " ms",
      (s) => s.touch.tapSensitivityMs,
      (d, v) => (d.touch.tapSensitivityMs = v),
    ),
    toggle(
      "touch",
      "Multi-Touch Gestures",
      "Two-finger pinch to zoom",
      "Zoom and pan canvas smoothly with two fingers.",
      (s) => s.touch.pinchZoom,
      (d, v) => (d.touch.pinchZoom = v),
    ),
    toggle(
      "touch",
      "Multi-Touch Gestures",
      "Two-finger twist to rotate",
      "Turn canvas orientation while pinching. Turn off to lock canvas angle during pinch-zoom.",
      (s) => s.touch.twoFingerRotate,
      (d, v) => (d.touch.twoFingerRotate = v),
    ),
    toggle(
      "touch",
      "Touch Hold",
      "Long-press touch for Eyedropper",
      "Press and hold still with one finger on the canvas to sample a color.",
      (s) => s.touch.longPressEyedropper,
      (d, v) => (d.touch.longPressEyedropper = v),
      "hold touch color picker mobile",
    ),
    slider(
      "touch",
      "Touch Hold",
      "Long-press delay",
      "How long to hold still before Eyedropper activates.",
      350,
      950,
      25,
      " ms",
      (s) => s.touch.longPressMs,
      (d, v) => (d.touch.longPressMs = v),
    ),
    toggle(
      "touch",
      "Feedback",
      "Show toast status notes",
      "Briefly show small banner messages like Undone, Saved, or Layer copied.",
      (s) => s.touch.showToasts,
      (d, v) => (d.touch.showToasts = v),
    ),

    // ---- 6. Workspace & Panels ----
    toggle(
      "workspace",
      "Layout & Handedness",
      "Left-handed workspace flip",
      "Swaps the tool sidebar to the right side and Layers / Assist docks to the left.",
      (s) => s.workspace.leftHanded,
      (d, v) => (d.workspace.leftHanded = v),
      "mirror flip sidebar docks tools layers",
    ),
    segment(
      "workspace",
      "Layout & Handedness",
      "Studio UI mode",
      "Switch automatically based on screen size, or force Mobile HUD / Desktop sidebars.",
      [
        ["auto", "Auto"],
        ["mobile", "Mobile HUD"],
        ["desktop", "Desktop"],
      ],
      (s) => s.workspace.layoutMode,
      (d, v) => (d.workspace.layoutMode = v),
      "responsive phone ipad desktop",
    ),
    toggle(
      "workspace",
      "Drawers & Popovers",
      "Auto-close drawers on canvas tap",
      "Dismiss open mobile panels automatically when you begin drawing a stroke.",
      (s) => s.workspace.autoCloseDrawersOnPaint,
      (d, v) => (d.workspace.autoCloseDrawersOnPaint = v),
    ),
    toggle(
      "workspace",
      "Drawers & Popovers",
      "Close Brush Library after picking",
      "Automatically close the brush catalog once you click a brush.",
      (s) => s.workspace.closeLibraryOnPick,
      (d, v) => (d.workspace.closeLibraryOnPick = v),
    ),
    segment(
      "workspace",
      "Layers & Timeline",
      "Layer thumbnail size",
      "Preview thumbnail size in the Layers panel.",
      [
        ["32", "Small"],
        ["40", "Normal"],
        ["52", "Large"],
      ],
      (s) => String(s.workspace.layerThumbSize),
      (d, v) => (d.workspace.layerThumbSize = Number(v)),
    ),
    toggle(
      "workspace",
      "Layers & Timeline",
      "Confirm before deleting a layer",
      "Ask confirmation when deleting a non-empty paint layer.",
      (s) => s.workspace.confirmLayerDelete,
      (d, v) => (d.workspace.confirmLayerDelete = v),
    ),
    toggle(
      "workspace",
      "Layers & Timeline",
      "Show animation timeline dock",
      "Keep the timeline bar visible along the bottom when editing an animation.",
      (s) => s.workspace.showTimeline,
      (d, v) => (d.workspace.showTimeline = v),
    ),
    toggle(
      "workspace",
      "Help & Tooltips",
      "Show hover tooltips",
      "Display descriptive tooltips & keyboard shortcut hints when hovering icons and menus.",
      (s) => s.workspace.hoverTooltips,
      (d, v) => (d.workspace.hoverTooltips = v),
    ),

    // ---- 7. Animation & Onion Skin ----
    slider(
      "animation",
      "Project Defaults",
      "Default animation FPS",
      "Starting frame rate when creating a new animation.",
      1,
      60,
      1,
      " fps",
      (s) => s.animation.defaultFps,
      (d, v) => (d.animation.defaultFps = v),
    ),
    segment(
      "animation",
      "Project Defaults",
      "New frame action",
      "What happens when pressing New Frame (+) on the timeline.",
      [
        ["blank", "Blank (+ Keep BG layers)"],
        ["duplicate", "Duplicate Current Frame"],
      ],
      (s) => s.animation.addFrameMode,
      (d, v) => (d.animation.addFrameMode = v),
    ),
    toggle(
      "animation",
      "Playback",
      "Loop playback by default",
      "Repeat timeline playback seamlessly when reaching the last frame.",
      (s) => s.animation.loopByDefault,
      (d, v) => (d.animation.loopByDefault = v),
    ),
    toggle(
      "animation",
      "Playback",
      "Stop playback on canvas tap",
      "Clicking/tapping the paper during animation playback pauses instead of ignoring input.",
      (s) => s.animation.tapCanvasStopsPlayback,
      (d, v) => (d.animation.tapCanvasStopsPlayback = v),
    ),
    toggle(
      "animation",
      "Onion Skin Defaults",
      "Enable Onion Skin by default",
      "Start animation sessions with previous & next frame ghosting turned on.",
      (s) => s.animation.autoOnionSkin,
      (d, v) => (d.animation.autoOnionSkin = v),
    ),
    slider(
      "animation",
      "Onion Skin Defaults",
      "Previous frames shown",
      "How many earlier frames appear behind the current frame.",
      0,
      5,
      1,
      "",
      (s) => s.animation.onionBefore,
      (d, v) => (d.animation.onionBefore = v),
    ),
    slider(
      "animation",
      "Onion Skin Defaults",
      "Next frames shown",
      "How many upcoming frames appear in front.",
      0,
      5,
      1,
      "",
      (s) => s.animation.onionAfter,
      (d, v) => (d.animation.onionAfter = v),
    ),
    slider(
      "animation",
      "Onion Skin Defaults",
      "Onion skin opacity",
      "Strength of the nearest neighbor frame.",
      5,
      100,
      5,
      "%",
      (s) => s.animation.onionOpacity,
      (d, v) => (d.animation.onionOpacity = v),
    ),
    toggle(
      "animation",
      "Onion Skin Defaults",
      "Tint neighbor frames",
      "Colorize earlier and upcoming frames so you can tell motion direction apart.",
      (s) => s.animation.onionTint,
      (d, v) => (d.animation.onionTint = v),
    ),
    color(
      "animation",
      "Onion Skin Defaults",
      "Earlier frame tint",
      "Color used for previous frames in Onion Skin.",
      ["#e53935", "#f97316", "#ec4899", "#8b5cf6"],
      (s) => s.animation.onionBeforeColor,
      (d, v) => (d.animation.onionBeforeColor = v),
    ),
    color(
      "animation",
      "Onion Skin Defaults",
      "Next frame tint",
      "Color used for upcoming frames in Onion Skin.",
      ["#2e9b4f", "#06b6d4", "#3b82f6", "#eab308"],
      (s) => s.animation.onionAfterColor,
      (d, v) => (d.animation.onionAfterColor = v),
    ),

    // ---- 8. History & Performance ----
    select(
      "performance",
      "Undo History",
      "Maximum undo steps",
      "Higher limits let you step back farther on complex paintings.",
      [
        [30, "30 steps"],
        [60, "60 steps"],
        [100, "100 steps (Default)"],
        [200, "200 steps"],
        [300, "300 steps"],
      ],
      (s) => s.performance.maxUndoSteps,
      (d, v) => (d.performance.maxUndoSteps = v),
    ),
    select(
      "performance",
      "Undo History",
      "Undo memory budget",
      "RAM allocated for pixel history snapshots per canvas.",
      [
        [64, "64 MB (Low RAM)"],
        [128, "128 MB"],
        [256, "256 MB (Default)"],
        [512, "512 MB"],
      ],
      (s) => s.performance.maxUndoMemoryMb,
      (d, v) => (d.performance.maxUndoMemoryMb = v),
    ),
    select(
      "performance",
      "Layers & Saving",
      "Layer cap mode",
      "Choose automatic RAM-safe limits or set a custom maximum layer cap.",
      [
        [0, "Auto (up to 50 by canvas RAM)"],
        [25, "25 layers max"],
        [50, "50 layers max"],
        [80, "80 layers (High memory)"],
      ],
      (s) => s.performance.maxLayersOverride,
      (d, v) => (d.performance.maxLayersOverride = v),
    ),
    segment(
      "performance",
      "Layers & Saving",
      "Autosave delay",
      "How quickly changes flush to storage after you finish a brushstroke.",
      [
        ["500", "Fast (0.5s)"],
        ["1500", "Normal (1.5s)"],
        ["4000", "Saver (4s)"],
      ],
      (s) => String(s.performance.autosaveDelayMs),
      (d, v) => (d.performance.autosaveDelayMs = Number(v)),
    ),
    toggle(
      "performance",
      "Layers & Saving",
      "Auto-save when switching tabs",
      "Immediately flush unsaved work whenever you minimize or leave the tab.",
      (s) => s.performance.saveOnTabHide,
      (d, v) => (d.performance.saveOnTabHide = v),
    ),
    toggle(
      "performance",
      "Timelapse",
      "Record drawing timelapse",
      "Capture edits incrementally for timelapse playback & video export. Disabling speeds up huge 4K files.",
      (s) => s.performance.recordTimelapse,
      (d, v) => (d.performance.recordTimelapse = v),
    ),
    select(
      "performance",
      "Timelapse",
      "Timelapse keyframe interval",
      "How often a full snapshot frame is written for fast timelapse scrubbing.",
      [
        [50, "Every 50 edits (Faster scrub)"],
        [100, "Every 100 edits (Default)"],
        [200, "Every 200 edits (Compact)"],
      ],
      (s) => s.performance.timelapseWholeEvery,
      (d, v) => (d.performance.timelapseWholeEvery = v),
    ),

    // ---- 9. Export, Storage & Reset ----
    segment(
      "export",
      "Export Defaults",
      "Preferred export format",
      "Initial file format selected when opening Export.",
      [
        ["png", "PNG"],
        ["jpeg", "JPEG"],
        ["webp", "WebP"],
        ["psd", "PSD"],
      ],
      (s) => s.export.defaultFormat,
      (d, v) => (d.export.defaultFormat = v),
    ),
    slider(
      "export",
      "Export Defaults",
      "JPEG / WebP quality",
      "Compression quality used for lossy exports.",
      50,
      100,
      1,
      "%",
      (s) => s.export.lossyQuality,
      (d, v) => (d.export.lossyQuality = v),
    ),
    toggle(
      "export",
      "Export Defaults",
      "Enable 2× Super-Resolution by default",
      "Default the ×2 scale option ON in Export dialog when supported.",
      (s) => s.export.defaultDoubleRes,
      (d, v) => (d.export.defaultDoubleRes = v),
    ),
    toggle(
      "export",
      "Export Defaults",
      "Default to 8-bit Grayscale export",
      "Useful for manga, inkers, and value studies.",
      (s) => s.export.defaultGrayscale,
      (d, v) => (d.export.defaultGrayscale = v),
    ),
    toggle(
      "export",
      "Export Defaults",
      "Preserve transparent canvas on PNG",
      "Keep transparent checkerboards see-through when exporting.",
      (s) => s.export.includeTransparentBg,
      (d, v) => (d.export.includeTransparentBg = v),
    ),
    {
      tab: "notifications",
      group: "Device & OS Push Alerts",
      title: "Windows Desktop & Mobile Push Notifications",
      keywords: "notifications push alerts desktop windows ios android lock screen",
      render: (host, s) => {
        const env = detectPushEnvironment();
        const isDesktop = Boolean(window.vividDesktop?.isDesktop);
        const isActive =
          s.notifications.osPushEnabled && (isDesktop || env.permission === "granted");

        const statusDesc = env.requiresIosInstall
          ? "iOS Safari requires installing Vivid first: tap Share → Add to Home Screen, open Vivid from your Home Screen, then turn this on for official iOS push alerts."
          : env.permission === "denied"
            ? "Notifications are blocked in your browser site settings. Unlock notifications in the address bar, then toggle this back on."
            : env.isWindows
              ? "Show native Windows desktop notifications when you're away from the Vivid tab."
              : env.isAndroid
                ? "Receive official Android notifications even when Vivid isn't open."
                : env.isIos
                  ? "Receive official iOS lock-screen push notifications when Vivid isn't open."
                  : "Receive desktop & background push notifications for Vivid alerts.";

        const sw = toggleControl(isActive, "Enable Desktop & Mobile Push Notifications", (val) => {
          if (val) {
            void enableOsPushNotifications().then((res) => {
              showNote(res.message);
              onRefresh();
            });
          } else {
            void disableOsPushNotifications().then(() => {
              showNote("OS push notifications disabled");
              onRefresh();
            });
          }
        });
        host.append(
          fieldShell(
            "Windows Desktop & Mobile Push Notifications",
            statusDesc,
            sw,
          ),
        );

        const statusRow = document.createElement("div");
        statusRow.className = "settings-notif-bar";
        const pill = document.createElement("span");
        pill.className = `settings-notif-pill${isActive ? " is-on" : ""}`;
        pill.textContent = env.requiresIosInstall
          ? "iOS: Add to Home Screen Required"
          : env.permission === "denied"
            ? "Permission Blocked in Browser"
            : isActive
              ? `${env.isWindows ? "Windows" : env.isIos ? "iOS" : env.isAndroid ? "Android" : "Desktop"} Alerts Active`
              : "Off on this device";

        const testBtn = document.createElement("button");
        testBtn.type = "button";
        testBtn.className = "button";
        testBtn.textContent = "Send Test Notification";
        testBtn.addEventListener("click", () => {
          void triggerTestOsNotification();
        });
        statusRow.append(pill, testBtn);
        host.append(statusRow);
      },
    },
    toggle(
      "notifications",
      "Online Catalogue Activity",
      "Likes on your posts",
      "Notify when someone likes one of your published artworks.",
      (s) => s.notifications.notifyLikes,
      (d, v) => {
        d.notifications.notifyLikes = v;
        void syncNotificationPrefsToServer({ notifyLikes: v });
      },
      "notifications likes hearts",
    ),
    toggle(
      "notifications",
      "Online Catalogue Activity",
      "Comments on your posts",
      "Notify when someone comments on your Catalogue artwork.",
      (s) => s.notifications.notifyComments,
      (d, v) => {
        d.notifications.notifyComments = v;
        void syncNotificationPrefsToServer({ notifyComments: v });
      },
      "notifications comments",
    ),
    toggle(
      "notifications",
      "Online Catalogue Activity",
      "Replies to your comments",
      "Notify when another artist replies directly to your comment.",
      (s) => s.notifications.notifyReplies,
      (d, v) => {
        d.notifications.notifyReplies = v;
        void syncNotificationPrefsToServer({ notifyReplies: v });
      },
      "notifications replies threads",
    ),
    toggle(
      "notifications",
      "Online Catalogue Activity",
      "New followers",
      "Notify when someone follows your Vivid artist profile.",
      (s) => s.notifications.notifyFollows,
      (d, v) => {
        d.notifications.notifyFollows = v;
        void syncNotificationPrefsToServer({ notifyFollows: v });
      },
      "notifications follows followers",
    ),
    toggle(
      "notifications",
      "Online Catalogue Activity",
      "Posts from followed artists",
      "Notify whenever an artist you follow publishes new artwork or animations.",
      (s) => s.notifications.notifyFollowingPosts,
      (d, v) => {
        d.notifications.notifyFollowingPosts = v;
        void syncNotificationPrefsToServer({ notifyFollowingPosts: v });
      },
      "notifications following artists new posts",
    ),
    {
      tab: "export",
      group: "Storage, Backup & Reset",
      title: "Storage & Settings Backup",
      keywords: "storage quota backup import json reset clear cache",
      render: (host) => {
        const box = document.createElement("div");
        box.className = "settings-diagnostics";

        const items = loadItems();
        const drawings = items.filter(isDrawing);
        const animCount = drawings.filter((d) => d.animation).length;
        const stats = document.createElement("dl");
        stats.className = "settings-stats";
        const build = getBuildInfo();
        for (const [k, v] of [
          ["Saved Artworks", `${drawings.length} (${animCount} animations)`],
          ["Library Size", formatBytes(storageBytes())],
          ["Preferences Data", formatBytes(settingsStorageBytes())],
          ["App Build", build.isDev ? "Development (Auto-Synced)" : build.buildId],
        ]) {
          const dt = document.createElement("dt");
          dt.textContent = k;
          const dd = document.createElement("dd");
          dd.textContent = v;
          stats.append(dt, dd);
        }

        const actions = document.createElement("div");
        actions.className = "settings-action-row";

        const btnExport = document.createElement("button");
        btnExport.type = "button";
        btnExport.className = "button";
        btnExport.textContent = "Export Settings (.json)";
        btnExport.addEventListener("click", () => {
          const blob = new Blob([exportSettingsJson()], { type: "application/json" });
          const link = document.createElement("a");
          link.href = URL.createObjectURL(blob);
          link.download = "vivid-settings.json";
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
          showNote("Settings exported");
        });

        const btnImport = document.createElement("button");
        btnImport.type = "button";
        btnImport.className = "button";
        btnImport.textContent = "Import Settings (.json)";
        btnImport.addEventListener("click", () => {
          const inp = document.createElement("input");
          inp.type = "file";
          inp.accept = "application/json,.json";
          inp.addEventListener("change", () => {
            const file = inp.files?.[0];
            if (!file) return;
            file
              .text()
              .then((text) => {
                importSettingsJson(text);
                onRefresh();
                showNote("Settings imported");
              })
              .catch(() => showNote("Invalid settings file"));
          });
          inp.click();
        });

        const btnCheckUpdate = document.createElement("button");
        btnCheckUpdate.type = "button";
        btnCheckUpdate.className = "button";
        btnCheckUpdate.textContent = "Check for Updates";
        btnCheckUpdate.addEventListener("click", () => void checkForUpdatesNow(true));

        const btnInstallApp = !window.vividDesktop?.isDesktop
          ? (() => {
              const b = document.createElement("button");
              b.type = "button";
              b.className = "button";
              b.textContent = "Install Vivid Studio…";
              b.addEventListener("click", () => openAppInstaller());
              return b;
            })()
          : null;

        const btnCache = document.createElement("button");
        btnCache.type = "button";
        btnCache.className = "button";
        btnCache.textContent = "Refresh App Cache";
        btnCache.addEventListener("click", () => {
          void (async () => {
            if ("caches" in window) {
              const keys = await caches.keys();
              await Promise.all(keys.map((k) => caches.delete(k)));
            }
            if ("serviceWorker" in navigator) {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.all(regs.map((r) => r.update()));
            }
            showNote("Offline cache refreshed — reloading…");
            window.setTimeout(() => location.reload(), 650);
          })();
        });

        const btnResetAll = document.createElement("button");
        btnResetAll.type = "button";
        btnResetAll.className = "button danger";
        btnResetAll.textContent = "Reset All Settings to Defaults";
        btnResetAll.addEventListener("click", () => {
          resetSettingsTab();
          onRefresh();
          showNote("All settings restored to defaults");
        });

        actions.append(
          btnExport,
          btnImport,
          btnCheckUpdate,
          ...(btnInstallApp ? [btnInstallApp] : []),
          btnCache,
          btnResetAll,
        );
        box.append(stats, actions);
        host.append(box);
      },
    },
  ];

  // Sanity reference to keep DEFAULT_SETTINGS type-checked and ready
  void DEFAULT_SETTINGS;
  return entries;
}

let activeDialog: HTMLDialogElement | null = null;
let selectExternalTab: ((tab: SettingsTabId) => void) | null = null;

export function openSettingsDialog(initialTab: SettingsTabId = "general"): void {
  if (activeDialog?.open) {
    selectExternalTab?.(initialTab);
    return;
  }

  let currentTab: SettingsTabId = initialTab;
  let query = "";

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-settings";
  dialog.setAttribute("aria-label", "Vivid Settings");
  activeDialog = dialog;

  const header = document.createElement("header");
  header.className = "settings-header";

  const titleWrap = document.createElement("div");
  titleWrap.className = "settings-title-wrap";
  titleWrap.innerHTML = SETTINGS_ICON;
  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = "Settings";
  titleWrap.append(heading);

  const searchWrap = document.createElement("div");
  searchWrap.className = "settings-search-wrap";
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "settings-search";
  searchInput.placeholder = "Search settings…";
  searchInput.setAttribute("aria-label", "Search settings");
  searchWrap.append(searchInput);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button settings-close";
  closeBtn.title = "Close Settings";
  closeBtn.setAttribute("aria-label", "Close Settings");
  closeBtn.innerHTML = CLOSE_ICON;
  closeBtn.addEventListener("click", () => dialog.close());

  header.append(titleWrap, searchWrap, closeBtn);

  const shell = document.createElement("div");
  shell.className = "settings-shell";

  const sidebar = document.createElement("nav");
  sidebar.className = "settings-sidebar";
  sidebar.setAttribute("aria-label", "Settings categories");

  const body = document.createElement("div");
  body.className = "settings-body";

  const tabButtons = SETTINGS_TABS.map((tab) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "settings-tab";
    btn.innerHTML = `${tab.icon}<span>${tab.label}</span><small>${tab.shortLabel}</small>`;
    btn.addEventListener("click", () => {
      currentTab = tab.id;
      query = "";
      searchInput.value = "";
      renderContent();
    });
    sidebar.append(btn);
    return { tab, btn };
  });

  const registry = buildRegistry(() => renderContent());

  function renderContent(): void {
    const s = getSettings();
    const q = query.trim().toLowerCase();

    for (const { tab, btn } of tabButtons) {
      btn.setAttribute("aria-selected", String(!q && tab.id === currentTab));
      btn.classList.toggle("is-active", !q && tab.id === currentTab);
    }

    body.replaceChildren();
    body.scrollTop = 0;

    const matching = q
      ? registry.filter((item) => {
          const tabMeta = SETTINGS_TABS.find((t) => t.id === item.tab)!;
          const haystack =
            `${item.title} ${item.group} ${item.keywords} ${tabMeta.label}`.toLowerCase();
          return haystack.includes(q);
        })
      : registry.filter((item) => item.tab === currentTab);

    if (!matching.length) {
      const empty = document.createElement("div");
      empty.className = "settings-empty";
      empty.innerHTML = `${INFO_ICON}<p>No settings match "${query.trim()}".</p>`;
      body.append(empty);
      return;
    }

    let lastGroupKey = "";
    let sectionEl: HTMLElement | null = null;
    for (const item of matching) {
      const tabMeta = SETTINGS_TABS.find((t) => t.id === item.tab)!;
      const groupTitle = q ? `${tabMeta.shortLabel} · ${item.group}` : item.group;
      if (groupTitle !== lastGroupKey || !sectionEl) {
        sectionEl = document.createElement("section");
        sectionEl.className = "settings-group";
        const h3 = document.createElement("h3");
        h3.textContent = groupTitle;
        sectionEl.append(h3);
        body.append(sectionEl);
        lastGroupKey = groupTitle;
      }
      item.render(sectionEl, s);
    }
  }

  selectExternalTab = (tab: SettingsTabId) => {
    currentTab = tab;
    query = "";
    searchInput.value = "";
    renderContent();
  };

  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    renderContent();
  });

  const footer = document.createElement("footer");
  footer.className = "modal-footer settings-footer";

  const resetTabBtn = document.createElement("button");
  resetTabBtn.type = "button";
  resetTabBtn.className = "button";
  resetTabBtn.textContent = "Reset This Tab";
  resetTabBtn.addEventListener("click", () => {
    resetSettingsTab(currentTab);
    renderContent();
    showNote(`Reset ${SETTINGS_TABS.find((t) => t.id === currentTab)?.shortLabel ?? "tab"} settings`);
  });

  const doneBtn = document.createElement("button");
  doneBtn.type = "button";
  doneBtn.className = "button settings-done";
  doneBtn.textContent = "Done";
  doneBtn.addEventListener("click", () => dialog.close());

  footer.append(resetTabBtn, doneBtn);
  shell.append(sidebar, body);
  dialog.append(header, shell, footer);

  dialog.addEventListener("close", () => {
    if (activeDialog === dialog) {
      activeDialog = null;
      selectExternalTab = null;
    }
    dialog.remove();
  });

  document.body.append(dialog);
  renderContent();
  dialog.showModal();
  doneBtn.focus();
}
