// Effects (FX) picker popup & live preview + adjustment studio modal.
import {
  cloneFxParams,
  findFx,
  FX_CATALOG,
  FX_CATEGORIES,
  recentFxIds,
  recordRecentFx,
  renderFxImageData,
  type FxCategoryId,
  type FxDefinition,
  type FxParams,
} from "./fxCatalog";
import { applyMaskBlend, clamp, computeHistogram, hexFromRgb } from "./fxShared";
import {
  createColorBalanceWidget,
  createFxFieldControl,
  createGradationWidget,
  createLevelsWidget,
  createToneCurveWidget,
  type HistogramSet,
} from "./fxWidgets";
import { ARROW_LEFT_ICON, CLOSE_ICON } from "./icons";

export type FxTarget = "layer" | "canvas";

export interface FxApplyRequest {
  fx: FxDefinition;
  params: FxParams;
  target: FxTarget;
}

export interface FxFlowOptions {
  /** Full-res active layer canvas (and whether active layer is a locked Reference trace layer). */
  getLayerSource: () => { canvas: HTMLCanvasElement; isReference: boolean };
  /** Full-res composited visible canvas + background. */
  getCanvasSource: () => HTMLCanvasElement;
  /** Optional active Lasso selection mask at full canvas dimensions. */
  selectionMask: Uint8Array | null;
  onApply: (request: FxApplyRequest) => void;
}

const PREVIEW_MAX = 420;
const THUMB_SIZE = 72;

function downscaleCanvas(source: HTMLCanvasElement, maxSide: number): {
  canvas: HTMLCanvasElement;
  imageData: ImageData;
  scale: number;
} {
  const { width, height } = source;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  return { canvas, imageData: ctx.getImageData(0, 0, w, h), scale: w / width };
}

function downscaleMask(mask: Uint8Array | null, srcW: number, srcH: number, dstW: number, dstH: number): Uint8Array | null {
  if (!mask) return null;
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y / dstH) * srcH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x / dstW) * srcW));
      out[y * dstW + x] = mask[sy * srcW + sx];
    }
  }
  return out;
}

/** Fallback sample graphic for browser card thumbnails when active layer is completely blank. */
function makeThumbSample(w: number, h: number): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#4cc9f0");
  grad.addColorStop(0.55, "#f72585");
  grad.addColorStop(1, "#ffd166");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.52, Math.min(w, h) * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#141414";
  ctx.lineWidth = Math.max(2, w * 0.05);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(w * 0.38, h * 0.42, Math.min(w, h) * 0.1, 0, Math.PI * 2);
  ctx.fill();
  return ctx.getImageData(0, 0, w, h);
}

function hasAnyVisiblePixel(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return true;
  return false;
}

/** Opens the categorized FX Picker popup; choosing any FX transitions straight into the Preview popup. */
export function openFxFlow(options: FxFlowOptions): void {
  const { getLayerSource } = options;

  let activeCategory: FxCategoryId = "all";
  let query = "";
  let thumbQueueId = 0;

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-wide fx-browser-modal";
  dialog.setAttribute("aria-label", "Effects (FX)");

  const header = document.createElement("header");
  header.className = "fx-browser-header";
  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = `Effects (FX) · All ${FX_CATALOG.length}`;

  const search = document.createElement("input");
  search.type = "search";
  search.className = "fx-search";
  search.placeholder = "Search effects (blur, glow, noise, qr...)";
  search.setAttribute("aria-label", "Search effects");

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "drawer-close fx-close-btn";
  closeBtn.title = "Close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.innerHTML = CLOSE_ICON;
  closeBtn.addEventListener("click", () => dialog.close());
  header.append(heading, search, closeBtn);

  const tabs = document.createElement("div");
  tabs.className = "fx-tabs";
  const tabButtons = FX_CATEGORIES.map(({ id, label }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fx-tab";
    btn.textContent = id === "all" ? `${label} (${FX_CATALOG.length})` : label;
    btn.addEventListener("click", () => {
      activeCategory = id;
      renderGrid();
    });
    tabs.append(btn);
    return { id, btn };
  });

  const gridWrap = document.createElement("div");
  gridWrap.className = "fx-grid-wrap";
  const grid = document.createElement("div");
  grid.className = "fx-grid";
  gridWrap.append(grid);

  // Build base thumbnail sample from active layer (or fallback shape when layer is blank).
  const layerCanvas = getLayerSource().canvas;
  const thumbRatio = layerCanvas.width / (layerCanvas.height || 1);
  const thumbW = thumbRatio >= 1 ? THUMB_SIZE : Math.max(36, Math.round(THUMB_SIZE * thumbRatio));
  const thumbH = thumbRatio >= 1 ? Math.max(36, Math.round(THUMB_SIZE / thumbRatio)) : THUMB_SIZE;
  const rawThumb = downscaleCanvas(layerCanvas, THUMB_SIZE);
  const layerBlank = !hasAnyVisiblePixel(rawThumb.imageData.data);
  const sampleBase = makeThumbSample(thumbW, thumbH);

  const thumbCache = new Map<string, ImageData>();
  const pendingThumbs: { fx: FxDefinition; canvas: HTMLCanvasElement }[] = [];

  const pumpThumbs = (runId: number) => {
    if (runId !== thumbQueueId || !dialog.open || pendingThumbs.length === 0) return;
    const budgetEnd = performance.now() + 14;
    while (pendingThumbs.length > 0 && performance.now() < budgetEnd) {
      const item = pendingThumbs.shift()!;
      const ctx = item.canvas.getContext("2d");
      if (!ctx || !item.canvas.isConnected) continue;
      let img = thumbCache.get(item.fx.id);
      if (!img) {
        const useBlankSource = layerBlank && item.fx.category === "draw";
        const base = useBlankSource ? rawThumb.imageData : layerBlank ? sampleBase : rawThumb.imageData;
        const scale = base.width / Math.max(1, layerCanvas.width);
        img = renderFxImageData(item.fx.id, base, cloneFxParams(item.fx.defaults), scale);
        thumbCache.set(item.fx.id, img);
      }
      item.canvas.width = img.width;
      item.canvas.height = img.height;
      ctx.putImageData(img, 0, 0);
    }
    if (pendingThumbs.length > 0) window.requestAnimationFrame(() => pumpThumbs(runId));
  };

  function renderGrid(): void {
    const recent = recentFxIds();
    for (const tab of tabButtons) {
      tab.btn.setAttribute("aria-pressed", String(tab.id === activeCategory));
      if (tab.id === "recent") tab.btn.hidden = recent.length === 0;
    }

    const q = query.trim().toLowerCase();
    let items: FxDefinition[] =
      activeCategory === "recent"
        ? recent.map((id) => findFx(id)!).filter(Boolean)
        : activeCategory === "all"
          ? FX_CATALOG
          : FX_CATALOG.filter((fx) => fx.category === activeCategory);

    if (q) {
      items = FX_CATALOG.filter(
        (fx) =>
          fx.name.toLowerCase().includes(q) ||
          fx.summary.toLowerCase().includes(q) ||
          fx.category.toLowerCase().includes(q),
      );
    }

    thumbQueueId++;
    pendingThumbs.length = 0;

    if (items.length === 0) {
      const empty = document.createElement("p");
      empty.className = "fx-empty";
      empty.textContent = `No effects matched "${query}".`;
      grid.replaceChildren(empty);
      return;
    }

    const cards = items.map((fx) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "fx-card";
      card.title = fx.summary;
      card.dataset.fxId = fx.id;

      const thumbSlot = document.createElement("div");
      thumbSlot.className = "fx-card-thumb bg-light";
      const thumbCanvas = document.createElement("canvas");
      thumbCanvas.width = thumbW;
      thumbCanvas.height = thumbH;
      const cached = thumbCache.get(fx.id);
      if (cached) {
        thumbCanvas.width = cached.width;
        thumbCanvas.height = cached.height;
        thumbCanvas.getContext("2d")!.putImageData(cached, 0, 0);
      } else {
        pendingThumbs.push({ fx, canvas: thumbCanvas });
      }
      thumbSlot.append(thumbCanvas);

      const label = document.createElement("span");
      label.className = "fx-card-name";
      label.textContent = fx.name;

      card.append(thumbSlot, label);
      card.addEventListener("click", () => {
        dialog.close();
        openFxPreviewModal(fx, options);
      });
      return card;
    });

    grid.replaceChildren(...cards);
    const runId = thumbQueueId;
    window.requestAnimationFrame(() => pumpThumbs(runId));
  }

  search.addEventListener("input", () => {
    query = search.value;
    renderGrid();
  });

  dialog.addEventListener("close", () => {
    thumbQueueId++;
    dialog.remove();
  });

  dialog.append(header, tabs, gridWrap);
  document.body.append(dialog);
  dialog.showModal();
  renderGrid();
}

/** Interactive preview & adjustment dialog with Confirm, Cancel, Current layer / Entire canvas picker, and rich settings. */
function openFxPreviewModal(fx: FxDefinition, options: FxFlowOptions): void {
  const { getLayerSource, getCanvasSource, selectionMask, onApply } = options;

  let target: FxTarget = "layer";
  let params = cloneFxParams(fx.defaults);
  let showOriginal = false;
  let darkChecker = false;
  let pickingColorKey: string | null = null;
  let activePickBtn: HTMLButtonElement | null = null;
  let queuedRender = 0;

  const layerInfo = getLayerSource();
  const canvasSource = getCanvasSource();
  const layerScaled = downscaleCanvas(layerInfo.canvas, PREVIEW_MAX);
  const canvasScaled = downscaleCanvas(canvasSource, PREVIEW_MAX);
  const scaledMask = downscaleMask(
    selectionMask,
    layerInfo.canvas.width,
    layerInfo.canvas.height,
    layerScaled.imageData.width,
    layerScaled.imageData.height,
  );
  const layerHist: HistogramSet = computeHistogram(layerScaled.imageData.data);
  const canvasHist: HistogramSet = computeHistogram(canvasScaled.imageData.data);

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-wide fx-preview-modal";
  dialog.setAttribute("aria-label", fx.name);

  const form = document.createElement("form");
  form.noValidate = true;

  // Header
  const header = document.createElement("header");
  header.className = "fx-preview-header";

  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "icon-button fx-back-btn";
  backBtn.title = "Back to all effects";
  backBtn.setAttribute("aria-label", "Back to all effects");
  backBtn.innerHTML = `${ARROW_LEFT_ICON}<span>All FX</span>`;
  backBtn.addEventListener("click", () => {
    dialog.close();
    openFxFlow(options);
  });

  const title = document.createElement("h2");
  title.className = "modal-title fx-preview-title";
  title.textContent = fx.name;

  const headerTools = document.createElement("div");
  headerTools.className = "fx-header-actions";

  const compareBtn = document.createElement("button");
  compareBtn.type = "button";
  compareBtn.className = "button fx-mini-btn";
  compareBtn.textContent = "Original";
  compareBtn.title = "Toggle before/after preview";
  compareBtn.setAttribute("aria-pressed", "false");
  compareBtn.addEventListener("click", () => {
    showOriginal = !showOriginal;
    compareBtn.setAttribute("aria-pressed", String(showOriginal));
    renderPreviewNow();
  });

  const checkerBtn = document.createElement("button");
  checkerBtn.type = "button";
  checkerBtn.className = "button fx-mini-btn";
  checkerBtn.textContent = "Checker";
  checkerBtn.title = "Toggle light/dark transparency checker";
  checkerBtn.setAttribute("aria-pressed", "false");
  checkerBtn.addEventListener("click", () => {
    darkChecker = !darkChecker;
    checkerBtn.setAttribute("aria-pressed", String(darkChecker));
    previewCanvas.className = `fx-preview-canvas ${darkChecker ? "bg-dark" : "bg-light"}`;
  });

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "button fx-mini-btn";
  resetBtn.textContent = "Reset";
  resetBtn.title = "Reset settings to default";
  resetBtn.addEventListener("click", () => {
    params = cloneFxParams(fx.defaults);
    buildControls();
    schedulePreview();
  });

  headerTools.append(compareBtn, checkerBtn, resetBtn);
  header.append(backBtn, title, headerTools);

  // Split / Stacked body (Preview + Target + Settings)
  const workspace = document.createElement("div");
  workspace.className = "fx-workspace";

  // Left/Top: Preview Stage + Target Picker
  const stagePane = document.createElement("div");
  stagePane.className = "fx-stage-pane";

  const previewFrame = document.createElement("div");
  previewFrame.className = "fx-preview-stage";
  const previewBox = document.createElement("div");
  previewBox.className = "fx-preview-box";
  const previewCanvas = document.createElement("canvas");
  previewCanvas.className = "fx-preview-canvas bg-light";
  previewCanvas.width = layerScaled.imageData.width;
  previewCanvas.height = layerScaled.imageData.height;
  const pCtx = previewCanvas.getContext("2d")!;

  const crosshair = document.createElement("div");
  crosshair.className = "fx-crosshair";
  crosshair.hidden = true;
  previewBox.append(previewCanvas, crosshair);
  previewFrame.append(previewBox);

  const previewHint = document.createElement("p");
  previewHint.className = "fx-preview-note";

  // Target Picker: Current layer vs Entire canvas
  const targetRow = document.createElement("div");
  targetRow.className = "fx-target-row";
  const targetLabel = document.createElement("span");
  targetLabel.className = "fx-field-label";
  targetLabel.textContent = "Apply to";
  const targetBar = document.createElement("div");
  targetBar.className = "segmented fx-target-segmented";
  const targetButtons = (
    [
      { id: "layer", label: "Current layer" },
      { id: "canvas", label: "Entire canvas" },
    ] as const
  ).map((opt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = opt.label;
    btn.dataset.target = opt.id;
    btn.addEventListener("click", () => {
      target = opt.id;
      syncTargetUi();
      schedulePreview();
    });
    targetBar.append(btn);
    return { id: opt.id, btn };
  });
  targetRow.append(targetLabel, targetBar);

  const targetWarning = document.createElement("p");
  targetWarning.className = "fx-warning";
  targetWarning.hidden = true;

  stagePane.append(previewFrame, targetRow, targetWarning, previewHint);

  // Right/Bottom: Dynamic Settings Controls
  const controlsPane = document.createElement("div");
  controlsPane.className = "fx-controls";

  // Footer
  const footer = document.createElement("footer");
  footer.className = "modal-footer fx-footer";
  const confirmBtn = document.createElement("button");
  confirmBtn.type = "submit";
  confirmBtn.className = "button install-cta";
  confirmBtn.textContent = "Confirm";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "button";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => dialog.close());
  footer.append(confirmBtn, cancelBtn);

  let fieldRefreshers: (() => void)[] = [];

  const updateCrosshair = () => {
    const hasPoint = Boolean(fx.hasCenter?.(params)) && !showOriginal && !pickingColorKey;
    crosshair.hidden = !hasPoint;
    if (hasPoint) {
      const cx = clamp(Number(params.cx ?? 50), 0, 100);
      const cy = clamp(Number(params.cy ?? 50), 0, 100);
      crosshair.style.left = `${cx}%`;
      crosshair.style.top = `${cy}%`;
    }
    previewCanvas.style.cursor = pickingColorKey
      ? "crosshair"
      : hasPoint
        ? "move"
        : "";
    if (pickingColorKey) {
      previewHint.textContent = "Tap anywhere on the preview image to sample that color.";
    } else if (hasPoint) {
      previewHint.textContent = selectionMask
        ? "Drag preview to move effect center · Active Lasso selection applied."
        : "Drag on the preview image to move the effect center.";
    } else {
      previewHint.textContent = selectionMask
        ? "Active Lasso selection: changes only apply inside the selected region."
        : fx.summary;
    }
  };

  function syncTargetUi(): void {
    for (const item of targetButtons) {
      item.btn.setAttribute("aria-pressed", String(item.id === target));
    }
    const blockedRef = target === "layer" && layerInfo.isReference;
    targetWarning.hidden = !blockedRef;
    if (blockedRef) {
      targetWarning.textContent =
        "Current layer is a Reference trace layer. Switch to Entire canvas or pick another layer.";
    }
    confirmBtn.disabled = blockedRef;
    updateCrosshair();
  }

  function renderPreviewNow(): void {
    const activeSet = target === "canvas" ? canvasScaled : layerScaled;
    previewCanvas.width = activeSet.imageData.width;
    previewCanvas.height = activeSet.imageData.height;

    if (showOriginal) {
      pCtx.putImageData(activeSet.imageData, 0, 0);
    } else {
      const fxImg = renderFxImageData(fx.id, activeSet.imageData, params, activeSet.scale);
      pCtx.putImageData(applyMaskBlend(activeSet.imageData, fxImg, scaledMask), 0, 0);
    }
    updateCrosshair();
  }

  function schedulePreview(): void {
    for (const refresh of fieldRefreshers) refresh();
    updateCrosshair();
    window.clearTimeout(queuedRender);
    queuedRender = window.setTimeout(() => {
      queuedRender = 0;
      renderPreviewNow();
    }, 16);
  }

  function buildControls(): void {
    controlsPane.replaceChildren();
    fieldRefreshers = [];
    pickingColorKey = null;
    activePickBtn = null;

    const hist = target === "canvas" ? canvasHist : layerHist;

    for (const field of fx.fields) {
      if (field.kind === "tone-curve") {
        const w = createToneCurveWidget(params, hist, schedulePreview);
        controlsPane.append(w.element);
        fieldRefreshers.push(w.refresh);
      } else if (field.kind === "levels") {
        const w = createLevelsWidget(params, hist, schedulePreview);
        controlsPane.append(w.element);
        fieldRefreshers.push(w.refresh);
      } else if (field.kind === "color-balance") {
        const w = createColorBalanceWidget(params, schedulePreview);
        controlsPane.append(w.element);
        fieldRefreshers.push(w.refresh);
      } else if (field.kind === "gradation-preview") {
        const w = createGradationWidget(params, schedulePreview, () => {
          for (const r of fieldRefreshers) r();
        });
        controlsPane.append(w.element);
        fieldRefreshers.push(w.refresh);
      } else {
        const ctrl = createFxFieldControl(field, params, schedulePreview, (key, btn) => {
          const same = pickingColorKey === key;
          if (activePickBtn) activePickBtn.setAttribute("aria-pressed", "false");
          pickingColorKey = same ? null : key;
          activePickBtn = same ? null : btn;
          btn.setAttribute("aria-pressed", String(!same));
          updateCrosshair();
        });
        controlsPane.append(ctrl.element);
        fieldRefreshers.push(ctrl.refresh);
      }
    }
  }

  // Interactive preview canvas pointer handling (eyedropper sample OR center crosshair drag).
  const applyPointerOnPreview = (e: PointerEvent) => {
    const rect = previewCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);

    if (pickingColorKey) {
      const src = target === "canvas" ? canvasScaled.imageData : layerScaled.imageData;
      const sx = Math.min(src.width - 1, Math.floor(nx * src.width));
      const sy = Math.min(src.height - 1, Math.floor(ny * src.height));
      const idx = (sy * src.width + sx) * 4;
      if (src.data[idx + 3] > 0) {
        params[pickingColorKey] = hexFromRgb(src.data[idx], src.data[idx + 1], src.data[idx + 2]);
      }
      if (activePickBtn) activePickBtn.setAttribute("aria-pressed", "false");
      pickingColorKey = null;
      activePickBtn = null;
      schedulePreview();
      return;
    }

    if (fx.hasCenter?.(params)) {
      params.cx = Math.round(nx * 100);
      params.cy = Math.round(ny * 100);
      schedulePreview();
    }
  };

  previewCanvas.addEventListener("pointerdown", (e) => {
    if (pickingColorKey) {
      e.preventDefault();
      applyPointerOnPreview(e);
      return;
    }
    if (!fx.hasCenter?.(params)) return;
    e.preventDefault();
    previewCanvas.setPointerCapture(e.pointerId);
    applyPointerOnPreview(e);
  });

  previewCanvas.addEventListener("pointermove", (e) => {
    if (!previewCanvas.hasPointerCapture(e.pointerId)) return;
    applyPointerOnPreview(e);
  });

  // Prevent pressing Enter inside text/number controls from unexpectedly closing dialog.
  controlsPane.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).matches('input[type="text"]')) {
      e.preventDefault();
      (e.target as HTMLElement).blur();
    }
  });

  let applying = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (applying || (target === "layer" && layerInfo.isReference)) return;
    applying = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    confirmBtn.textContent = "Applying...";
    window.requestAnimationFrame(() => {
      try {
        recordRecentFx(fx.id);
        onApply({ fx, params, target });
        dialog.close();
      } catch (err) {
        console.error(err);
        applying = false;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        confirmBtn.textContent = "Confirm";
      }
    });
  });

  dialog.addEventListener("close", () => {
    window.clearTimeout(queuedRender);
    dialog.remove();
  });

  workspace.append(stagePane, controlsPane);
  form.append(header, workspace, footer);
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();

  buildControls();
  syncTargetUi();
  renderPreviewNow();
}
