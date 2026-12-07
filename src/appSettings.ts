// Persistent studio settings: appearance, gallery, canvas/guides, tools, touch/stylus,
// workspace panels, animation/onion skin, history/performance, and export defaults.

export type ThemeContrast = "studio" | "obsidian" | "warm" | "slate";
export type GallerySort = "custom" | "updated" | "created" | "name-asc" | "name-desc" | "largest";
export type GalleryDensity = "compact" | "medium" | "large";
export type EditorBackTarget = "inspect" | "dashboard";
export type PaperEdgeStyle = "outline" | "shadow" | "none";
export type UiDensity = "compact" | "default" | "comfortable";
export type CompositionGuide = "none" | "thirds" | "crosshair" | "quadrants" | "golden";
export type CursorStyle = "ring" | "crosshair-ring" | "dot" | "hide-while-drawing" | "off";
export type PressureCurve = "linear" | "soft" | "firm";
export type RightClickAction = "eyedropper" | "menu" | "off";
export type LayoutMode = "auto" | "mobile" | "desktop";

export interface VividSettings {
  general: {
    /** Opens drawings/animations directly in the canvas editor on click. */
    quickEdit: boolean;
    /** Where the Back button inside the canvas editor returns. */
    editorBackTarget: EditorBackTarget;
    gallerySort: GallerySort;
    galleryDensity: GalleryDensity;
    showCardSizes: boolean;
    showAnimBadges: boolean;
    showTimeBadges: boolean;
    showCountInTitle: boolean;
    resumeLastView: boolean;
    confirmDelete: boolean;
  };
  appearance: {
    accentColor: string;
    themeContrast: ThemeContrast;
    stageBackdrop: string;
    paperEdge: PaperEdgeStyle;
    showViewBar: boolean;
    uiDensity: UiDensity;
    reducedMotion: boolean;
  };
  canvas: {
    defaultWidth: number;
    defaultHeight: number;
    defaultBackground: "white" | "light" | "dark";
    gridEnabled: boolean;
    gridSize: number;
    gridOpacity: number;
    gridColor: string;
    compositionGuide: CompositionGuide;
    pixelGridAt: number;
    zoomSensitivity: number;
    wheelBehavior: "zoom" | "scroll";
    rotationSnap: number;
    clampPan: boolean;
  };
  brush: {
    cursorStyle: CursorStyle;
    smoothingBoost: number;
    pressureCurve: PressureCurve;
    rightClickAction: RightClickAction;
    eyedropperSource: "merged" | "layer";
    showPickPreview: boolean;
    fillDefaultTolerance: number;
    rememberBrushMemory: boolean;
    resetShapeAfterStroke: boolean;
    autoLeaveLockedLayer: boolean;
  };
  touch: {
    /** Only stylus pen draws; finger touches pan/zoom instead. */
    palmRejection: boolean;
    twoFingerUndo: boolean;
    threeFingerRedo: boolean;
    tapSensitivityMs: number;
    pinchZoom: boolean;
    twoFingerRotate: boolean;
    longPressEyedropper: boolean;
    longPressMs: number;
    showToasts: boolean;
  };
  workspace: {
    leftHanded: boolean;
    layoutMode: LayoutMode;
    autoCloseDrawersOnPaint: boolean;
    closeLibraryOnPick: boolean;
    layerThumbSize: number;
    hoverTooltips: boolean;
    confirmLayerDelete: boolean;
    showTimeline: boolean;
  };
  animation: {
    defaultFps: number;
    autoOnionSkin: boolean;
    onionBefore: number;
    onionAfter: number;
    onionOpacity: number;
    onionTint: boolean;
    onionBeforeColor: string;
    onionAfterColor: string;
    addFrameMode: "blank" | "duplicate";
    loopByDefault: boolean;
    tapCanvasStopsPlayback: boolean;
  };
  performance: {
    maxUndoSteps: number;
    maxUndoMemoryMb: number;
    /** 0 means auto based on canvas RAM; >0 overrides layer cap. */
    maxLayersOverride: number;
    autosaveDelayMs: number;
    saveOnTabHide: boolean;
    recordTimelapse: boolean;
    timelapseWholeEvery: number;
  };
  export: {
    defaultFormat: "png" | "jpeg" | "webp" | "psd";
    lossyQuality: number;
    defaultDoubleRes: boolean;
    defaultGrayscale: boolean;
    includeTransparentBg: boolean;
  };
  notifications: {
    osPushEnabled: boolean;
    notifyLikes: boolean;
    notifyComments: boolean;
    notifyReplies: boolean;
    notifyFollows: boolean;
    notifyFollowingPosts: boolean;
  };
}

export type SettingsTabId = keyof VividSettings;

const STORAGE_KEY = "vivid.settings";
const LAST_ROUTE_KEY = "vivid.lastRoute";

export const DEFAULT_SETTINGS = (): VividSettings => ({
  general: {
    quickEdit: false,
    editorBackTarget: "inspect",
    gallerySort: "custom",
    galleryDensity: "medium",
    showCardSizes: true,
    showAnimBadges: true,
    showTimeBadges: true,
    showCountInTitle: true,
    resumeLastView: false,
    confirmDelete: true,
  },
  appearance: {
    accentColor: "#2f8cf0",
    themeContrast: "studio",
    stageBackdrop: "#181818",
    paperEdge: "outline",
    showViewBar: true,
    uiDensity: "default",
    reducedMotion: false,
  },
  canvas: {
    defaultWidth: 2048,
    defaultHeight: 2048,
    defaultBackground: "white",
    gridEnabled: false,
    gridSize: 64,
    gridOpacity: 22,
    gridColor: "#3b82f6",
    compositionGuide: "none",
    pixelGridAt: 8,
    zoomSensitivity: 1,
    wheelBehavior: "zoom",
    rotationSnap: 15,
    clampPan: true,
  },
  brush: {
    cursorStyle: "ring",
    smoothingBoost: 0,
    pressureCurve: "linear",
    rightClickAction: "eyedropper",
    eyedropperSource: "merged",
    showPickPreview: true,
    fillDefaultTolerance: 10,
    rememberBrushMemory: true,
    resetShapeAfterStroke: false,
    autoLeaveLockedLayer: false,
  },
  touch: {
    palmRejection: false,
    twoFingerUndo: true,
    threeFingerRedo: true,
    tapSensitivityMs: 260,
    pinchZoom: true,
    twoFingerRotate: true,
    longPressEyedropper: false,
    longPressMs: 520,
    showToasts: true,
  },
  workspace: {
    leftHanded: false,
    layoutMode: "auto",
    autoCloseDrawersOnPaint: true,
    closeLibraryOnPick: false,
    layerThumbSize: 40,
    hoverTooltips: true,
    confirmLayerDelete: false,
    showTimeline: true,
  },
  animation: {
    defaultFps: 12,
    autoOnionSkin: true,
    onionBefore: 2,
    onionAfter: 1,
    onionOpacity: 40,
    onionTint: true,
    onionBeforeColor: "#e53935",
    onionAfterColor: "#2e9b4f",
    addFrameMode: "blank",
    loopByDefault: true,
    tapCanvasStopsPlayback: true,
  },
  performance: {
    maxUndoSteps: 100,
    maxUndoMemoryMb: 256,
    maxLayersOverride: 0,
    autosaveDelayMs: 1500,
    saveOnTabHide: true,
    recordTimelapse: true,
    timelapseWholeEvery: 100,
  },
  export: {
    defaultFormat: "png",
    lossyQuality: 92,
    defaultDoubleRes: false,
    defaultGrayscale: false,
    includeTransparentBg: true,
  },
  notifications: {
    osPushEnabled: false,
    notifyLikes: true,
    notifyComments: true,
    notifyReplies: true,
    notifyFollows: true,
    notifyFollowingPosts: true,
  },
});

const THEME_SURFACES: Record<
  ThemeContrast,
  { bg: string; panel: string; border: string; hover: string; active: string; text: string; dim: string }
> = {
  studio: {
    bg: "#1e1e1e",
    panel: "#2b2b2b",
    border: "#141414",
    hover: "#3d3d3d",
    active: "#4a4a4a",
    text: "#d4d4d4",
    dim: "#7d7d7d",
  },
  obsidian: {
    bg: "#0e0f12",
    panel: "#17191e",
    border: "#07080a",
    hover: "#262a33",
    active: "#323744",
    text: "#e6e8ee",
    dim: "#848b9c",
  },
  warm: {
    bg: "#211f1d",
    panel: "#2e2a27",
    border: "#151312",
    hover: "#413b37",
    active: "#4f4742",
    text: "#ddd6cf",
    dim: "#928981",
  },
  slate: {
    bg: "#272c34",
    panel: "#323842",
    border: "#1b1f25",
    hover: "#434b59",
    active: "#525c6e",
    text: "#e2e6ed",
    dim: "#9aa3b2",
  },
};

function mergeSection<T extends object>(base: T, raw: unknown): T {
  if (!raw || typeof raw !== "object") return { ...base };
  const record = raw as Record<string, unknown>;
  const out = { ...base };
  for (const key of Object.keys(base) as (keyof T)[]) {
    const val = record[key as string];
    if (typeof val === typeof base[key]) out[key] = val as T[keyof T];
  }
  return out;
}

export function normalizeSettings(raw: unknown): VividSettings {
  const base = DEFAULT_SETTINGS();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  return {
    general: mergeSection(base.general, obj.general),
    appearance: mergeSection(base.appearance, obj.appearance),
    canvas: mergeSection(base.canvas, obj.canvas),
    brush: mergeSection(base.brush, obj.brush),
    touch: mergeSection(base.touch, obj.touch),
    workspace: mergeSection(base.workspace, obj.workspace),
    animation: mergeSection(base.animation, obj.animation),
    performance: mergeSection(base.performance, obj.performance),
    export: mergeSection(base.export, obj.export),
    notifications: mergeSection(base.notifications, obj.notifications),
  };
}

let cached: VividSettings | null = null;
const listeners = new Set<(settings: VividSettings) => void>();

export function getSettings(): VividSettings {
  if (cached) return cached;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    cached = normalizeSettings(raw);
  } catch {
    cached = DEFAULT_SETTINGS();
  }
  return cached;
}

export function updateSettings(mutator: (draft: VividSettings) => void): VividSettings {
  const next = normalizeSettings(getSettings());
  mutator(next);
  cached = next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  applySettingsToDocument(next);
  for (const listener of listeners) listener(next);
  return next;
}

export function resetSettingsTab(tab?: SettingsTabId): VividSettings {
  return updateSettings((draft) => {
    const fresh = DEFAULT_SETTINGS();
    if (tab) {
      // Safe assignment across union of sections.
      (draft as Record<SettingsTabId, unknown>)[tab] = fresh[tab];
    } else {
      Object.assign(draft, fresh);
    }
  });
}

export function subscribeSettings(listener: (settings: VividSettings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shapes raw stylus/pen pressure (0..1) per user preference. */
export function applyPressureCurve(pressure: number, curve: PressureCurve): number {
  const clamped = Math.min(1, Math.max(0, pressure));
  if (curve === "soft") return Math.pow(clamped, 0.65);
  if (curve === "firm") return Math.pow(clamped, 1.55);
  return clamped;
}

export function syncTooltipPreference(hoverTooltips: boolean): void {
  if (typeof document === "undefined") return;
  if (!hoverTooltips) {
    for (const el of document.querySelectorAll<HTMLElement>("[title]")) {
      if (!el.dataset.savedTitle && el.title) {
        el.dataset.savedTitle = el.title;
        el.removeAttribute("title");
      }
    }
  } else {
    for (const el of document.querySelectorAll<HTMLElement>("[data-saved-title]")) {
      if (!el.title && el.dataset.savedTitle) el.title = el.dataset.savedTitle;
      delete el.dataset.savedTitle;
    }
  }
}

export function applySettingsToDocument(settings: VividSettings = getSettings()): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const surface = THEME_SURFACES[settings.appearance.themeContrast] ?? THEME_SURFACES.studio;
  root.style.setProperty("--accent", settings.appearance.accentColor || "#2f8cf0");
  root.style.setProperty("--bg", surface.bg);
  root.style.setProperty("--panel", surface.panel);
  root.style.setProperty("--border", surface.border);
  root.style.setProperty("--hover", surface.hover);
  root.style.setProperty("--active", surface.active);
  root.style.setProperty("--text", surface.text);
  root.style.setProperty("--text-dim", surface.dim);
  root.style.setProperty("--stage", settings.appearance.stageBackdrop || "#181818");
  root.style.setProperty("--layer-thumb-size", `${settings.workspace.layerThumbSize}px`);

  const { body } = document;
  if (!body) return;
  body.dataset.paperEdge = settings.appearance.paperEdge;
  body.dataset.density = settings.appearance.uiDensity;
  body.dataset.galleryDensity = settings.general.galleryDensity;
  body.dataset.reducedMotion = String(settings.appearance.reducedMotion);
  body.dataset.leftHanded = String(settings.workspace.leftHanded);
  body.dataset.layoutMode = settings.workspace.layoutMode;
  body.dataset.hideViewBar = String(!settings.appearance.showViewBar);
  body.dataset.hideTimeline = String(!settings.workspace.showTimeline);
  body.dataset.hideTooltips = String(!settings.workspace.hoverTooltips);
  syncTooltipPreference(settings.workspace.hoverTooltips);
}

export function exportSettingsJson(): string {
  return JSON.stringify({ vividSettings: 1, settings: getSettings() }, null, 2);
}

export function importSettingsJson(jsonText: string): VividSettings {
  const parsed = JSON.parse(jsonText) as { vividSettings?: number; settings?: unknown } | unknown;
  const raw =
    parsed && typeof parsed === "object" && "settings" in parsed
      ? (parsed as { settings: unknown }).settings
      : parsed;
  const normalized = normalizeSettings(raw);
  return updateSettings((draft) => {
    Object.assign(draft, normalized);
  });
}

export function saveLastRoute(hash: string): void {
  try {
    localStorage.setItem(LAST_ROUTE_KEY, hash);
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export function loadLastRoute(): string {
  try {
    return localStorage.getItem(LAST_ROUTE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function settingsStorageBytes(): number {
  let bytes = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith("vivid.")) continue;
    const v = localStorage.getItem(k) ?? "";
    bytes += k.length + v.length;
  }
  return bytes * 2;
}
