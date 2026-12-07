// The canvas screen: tools on the left, layers on the right, view controls on top, and
// the paper, which can be painted on, panned, zoomed and rotated. Animations get a
// timeline along the bottom too.
import { composeFrame, createCanvas, fitted } from "./animationStore";
import { createAnimator, type Animator } from "./animator";
import {
  applyPressureCurve,
  getSettings,
  subscribeSettings,
  updateSettings,
} from "./appSettings";
import { createAssist } from "./assist";
import { createAssistControls } from "./assistPanel";
import type { StrokePoint } from "./brushEngine";
import { createAvatar, currentAccount } from "./catalogueApi";
import { uploadCollabSnapshot } from "./collabApi";
import { createCollabChat } from "./collabChat";
import { openCollabModal } from "./collabModals";
import { createCollabNotes } from "./collabNotes";
import { createCollabOverlay } from "./collabOverlay";
import {
  CollabSession,
  type PeerIdentity,
  type RemotePeerState,
} from "./collabSession";
import { openContextMenu } from "./contextMenu";
import { isDrawing, isTransparent, loadItems, type Drawing } from "./drawings";
import { trackDrawingTime } from "./drawingTime";
import { openExportDialog } from "./exportDialog";
import { type ExportOptions } from "./exportImage";
import { runArtworkExport } from "./exportSaved";
import { renderFxImageData } from "./fxCatalog";
import { openFxFlow } from "./fxDialog";
import { bindEditorKeys } from "./editorKeys";
import { isTyping } from "./hotkeys";
import { showNote } from "./imageExport";
import { createLasso } from "./lasso";
import { copyPicture, pasteInto } from "./layerClipboard";
import { createLayerPanel } from "./layerPanel";
import { createLayerStack, type LayerStack } from "./layerStack";
import { createOnionSkin, loadOnionSettings } from "./onionSkin";
import { createMobileStudio } from "./mobileStudio";
import { createPlayer } from "./player";
import { cssMixBlend } from "./layerBlend";
import type { Layer } from "./layerStack";
import { createPainter } from "./painting";
import type { Screen } from "./screen";
import { createSelection } from "./selection";
import { createTextControls } from "./textControls";
import { createTextTool, type TextTool } from "./textTool";
import { createTimeline, type Timeline } from "./timeline";
import { createToolPanel } from "./toolPanel";
import { createTransform, type Transform } from "./transform";
import { createTransformControls } from "./transformControls";
import { loadToolSettings, saveToolSettings, sizedSettings } from "./toolSettings";
import { createViewBar } from "./viewBar";
import { pickImages } from "./importImage";
import {
  CHAT_ICON,
  COLLAB_ICON,
  EYE_ICON,
  EYE_OFF_ICON,
  FX_ICON,
  LAYERS_ICON,
  LASSO_ICON,
  NOTE_PIN_ICON,
  PENCIL_ICON,
  PLUS_ICON,
  TRANSFORM_ICON,
} from "./icons";

/** Space left around the canvas when it is first fitted to the window. */
const MARGIN = 40;
/** How much of the canvas always stays on screen, so it can't be lost by panning. */
const KEEP_VISIBLE = 40;
/** Zoom change per pixel of wheel movement; one mouse notch is about 100. */
const ZOOM_SPEED = 0.0015;
/** Furthest in, in screen pixels per canvas pixel. */
const MAX_SCALE = 32;
/** Rotation steps in degrees while Ctrl is held. */
const SNAP_ANGLE = 15;
/** The longer side of the picture shown while an animation plays. */
const PLAYBACK_SIZE = 1280;

type Point = { x: number; y: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The same angle, expressed above -180 and up to 180. */
const normalizeAngle = (degrees: number) => 180 - ((((180 - degrees) % 360) + 360) % 360);

function rotate({ x, y }: Point, degrees: number): Point {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

export interface EditorScreen extends Screen {
  /** Opens the export popup. */
  openExport: () => void;
  /** Resets pan, zoom, and rotation so the whole canvas fits the screen. */
  fitView: () => void;
  saveNow: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  cutLayer: () => void;
  copyLayer: () => void;
  pasteLayer: () => void;
  clearLayerOrSelection: () => void;
  newLayer: () => void;
  duplicateLayer: () => void;
  deleteLayer: () => void;
  mergeDown: () => void;
  mergeUp: () => void;
  mirrorLayer: (axis: "horizontal" | "vertical") => void;
  selectAll: () => void;
  deselect: () => void;
  hasSelection: () => boolean;
  selectTool: (tool: import("./toolSettings").Tool) => void;
  openFx: () => void;
  importImageAsLayer: () => void;
  zoomBy: (factor: number) => void;
  actualSize: () => void;
  rotateBy: (degrees: number) => void;
  resetRotation: () => void;
  toggleFlipView: () => void;
  isViewFlipped: () => boolean;
  cycleBackground: () => void;
  toggleOnion: () => void;
  hasAnimation: () => boolean;
  toggleToolsPanel: () => void;
  toggleLibrary: () => void;
  toggleLayersPanel: () => void;
  toggleAssistPanel: () => void;
  toggleFocusMode: () => void;
  resetWorkspace: () => void;
  panelsState: () => {
    tools: boolean;
    library: boolean;
    layers: boolean;
    assist: boolean;
    focus: boolean;
    onion: boolean;
  };
  layerState: () => {
    canAdd: boolean;
    canMergeDown: boolean;
    canMergeUp: boolean;
    canDelete: boolean;
    count: number;
  };
  infoSummary: () => { layers: number; timeMs: number; background: string; activeLayer: string };
  collabBar?: HTMLElement;
}

export interface EditorCollabHooks {
  onCollabUpdated?: () => void;
  onCollabClosed?: () => void;
}

export function createEditor(drawing: Drawing, collabHooks?: EditorCollabHooks): EditorScreen {
  const { width, height } = drawing;
  const settings = loadToolSettings();
  const listeners = new AbortController();
  const { signal } = listeners;

  const element = document.createElement("div");
  element.className = "editor-screen";
  const stage = document.createElement("main");
  stage.className = "editor";

  const paper = document.createElement("div");
  paper.className = "paper";
  paper.setAttribute("aria-label", `Canvas, ${width} by ${height}`);

  // The circle showing the brush size under the pointer.
  const ring = document.createElement("div");
  ring.className = "brush-ring";
  ring.hidden = true;
  let pointer: Point | null = null;

  // Beside the pointer while the right button is held: the colour about to be taken,
  // above the one in use now.
  const preview = document.createElement("div");
  preview.className = "pick-preview";
  preview.hidden = true;
  const upcoming = document.createElement("i");
  const current = document.createElement("i");
  preview.append(upcoming, current);
  let quickPicking = false;

  stage.append(paper, ring, preview);
  const guidesCanvas = document.createElement("canvas");
  guidesCanvas.className = "guides-overlay";
  stage.append(guidesCanvas);

  // `stack` and `transform` are assigned below; nothing calls into them before then.
  let stack: LayerStack;
  let animator: Animator | null = null;
  let timeline: Timeline | null = null;
  let transform: Transform;
  let session: CollabSession | null = null;
  let collabOverlay: ReturnType<typeof createCollabOverlay> | null = null;
  let collabNotes: ReturnType<typeof createCollabNotes> | null = null;
  let collabChat: ReturnType<typeof createCollabChat> | null = null;
  let notePlacing = false;
  let collabDirtySnapshot = false;
  let lastCanvasCursor: Point | null = null;
  let syncCollabBar: () => void = () => {};
  let syncPeerSelections: () => void = () => {};

  const selection = createSelection(width, height);
  const lasso = createLasso({
    selection,
    mode: () => settings.lassoMode,
    onChange: (undo, redo) => stack.remember({ undo, redo, bytes: width * height * 2 }),
    onOutline: (points) => session?.sendLassoOutline(points),
  });
  const assist = createAssist(width, height);
  const painter = createPainter(
    () => stack,
    settings,
    selection,
    assist,
    (layer) => syncClippedDisplay(layer),
    drawing.collab
      ? {
          begin: (meta) =>
            session?.sendStrokeBegin({
              ...meta,
              frameId: animator?.currentId() ?? "",
            }),
          point: (point) => session?.sendStrokePoint(point),
          end: (cancelled) => session?.sendStrokeEnd(Boolean(cancelled)),
        }
      : undefined,
  );
  stack = createLayerStack(
    drawing,
    () => {
      collabDirtySnapshot = true;
      showLayers();
    },
    () => painter.busy() || transform.pending(),
    drawing.animation
      ? {
          changed: () => animator?.changed(),
          flush: (immediate) => animator?.flush(immediate),
        }
      : undefined,
    drawing.collab
      ? {
          frameId: () => animator?.currentId() ?? "",
          currentSeq: () => session?.serverSeq ?? 0,
          preservePeerEdits: (ctx, layerId, frameId, area, afterSeq) => {
            if (!session) return;
            const restored = ctx.getImageData(area.x, area.y, area.width, area.height);
            session.restorePreservingPeerEdits(ctx, layerId, frameId, area, restored, afterSeq);
          },
          recordRemotePatchDelta: (seq, actorId, layerId, frameId, x, y, w, h, before, after) =>
            session?.recordRemotePatchDelta(seq, actorId, layerId, frameId, x, y, w, h, before, after),
          sendRasterPatch: (layer, frameId, area) => {
            collabDirtySnapshot = true;
            void session?.sendRasterPatch(layer.canvas, layer.id, frameId, area);
          },
          sendOp: (kind, payload) => {
            collabDirtySnapshot = true;
            session?.sendOp(kind, payload);
          },
        }
      : undefined,
  );

  const onionSettings = loadOnionSettings();
  const onion = createOnionSkin(width, height, onionSettings, () => animator!);
  const playbackSize = fitted(width, height, PLAYBACK_SIZE);
  /** Laid over the paper while the animation plays. */
  const playback = createCanvas(playbackSize.width, playbackSize.height);
  playback.canvas.className = "playback";
  playback.canvas.hidden = true;
  const player = createPlayer({
    frames: () => animator!.frames(),
    fps: () => animator!.fps(),
    render: async (id) =>
      composeFrame(await animator!.pieces(id), playbackSize.width, playbackSize.height, {
        background: animator!.background(),
      }),
    show: (picture) => {
      playback.context.clearRect(0, 0, playbackSize.width, playbackSize.height);
      playback.context.drawImage(picture, 0, 0);
      playback.canvas.hidden = false;
      paper.classList.add("is-playing");
    },
    onFrame: (index) => timeline?.markCurrent(index),
    onState: (playing) => {
      if (!playing) {
        playback.canvas.hidden = true;
        paper.classList.remove("is-playing");
      }
      tools.rail.inert =
        tools.panel.inert =
        tools.library.inert =
        assistControls.panel.inert =
        layerPanel.panel.inert =
        layerPanel.rail.inert =
        viewBar.element.inert =
        mobileStudio.topHud.inert =
        mobileStudio.bottomDock.inert =
          playing;
      stage.classList.toggle("is-playing", playing);
      timeline?.setPlaying(playing);
    },
    loop: () => timeline!.looping(),
  });
  const togglePlay = () => {
    if (player.playing()) return player.stop();
    if (painter.busy() || transform.pending()) return;
    textTool.commit();
    animator!.flush();
    player.start(animator!.index());
  };
  let syncRightDock = () => {};
  const layerPanel = createLayerPanel(stack, settings, () => syncRightDock());
  const transformControls = createTransformControls(settings, () => transform, drawing);
  transform = createTransform({
    getStack: () => stack,
    selection,
    settings,
    toScreen: (point) => canvasToScreen(point),
    onState: () => showTransform(),
  });
  stage.append(assist.overlay, lasso.overlay, transform.overlay);

  const textControls = createTextControls(settings.text, () => textTool);
  const textTool: TextTool = createTextTool({
    getStack: () => stack,
    settings,
    toScreen: (point) => canvasToScreen(point),
    toPage: (point) => {
      const bounds = stage.getBoundingClientRect();
      return { x: bounds.left + point.x, y: bounds.top + point.y };
    },
    onState: () => {
      textControls.refresh();
      syncPeerSelections();
    },
    showSettings: () => tools.showSettings(),
  });
  stage.append(textTool.overlay, textTool.input);

  /** The reverse of working out where a pointer is on the drawing. */
  function canvasToScreen(point: Point): Point {
    const dx = (point.x - width / 2) * scale * (viewFlipped ? -1 : 1);
    const dy = (point.y - height / 2) * scale;
    const offset = rotate({ x: dx, y: dy }, angle);
    return {
      x: stage.clientWidth / 2 + pan.x + offset.x,
      y: stage.clientHeight / 2 + pan.y + offset.y,
    };
  }

  /** While a transform is unconfirmed, nothing else may change the drawing. */
  function showTransform(): void {
    transformControls.refresh();
    tools.rail.inert = layerPanel.panel.inert = transform.pending();
    // The outline would be in the wrong place while its contents are being moved.
    lasso.setHidden(transform.pending());
  }

  const clipMirrors = new Map<string, HTMLCanvasElement>();
  const getClipMirror = (id: string) => {
    let canvas = clipMirrors.get(id);
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      clipMirrors.set(id, canvas);
    }
    return canvas;
  };
  const renderClipMirror = (layer: Layer, base: Layer) => {
    const mirror = getClipMirror(layer.id);
    const ctx = mirror.getContext("2d")!;
    ctx.globalCompositeOperation = "copy";
    ctx.globalAlpha = 1;
    ctx.drawImage(layer.canvas, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.globalAlpha = base.opacity / 100;
    ctx.drawImage(base.canvas, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  };
  function syncClippedDisplay(changedLayer?: Layer): void {
    const layers = stack.layers();
    let base: Layer | null = null;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer.clipped || i === 0 || layer.reference) {
        base = layer;
        continue;
      }
      if (!base || !base.visible || !layer.visible) continue;
      if (!changedLayer || changedLayer === layer || changedLayer === base) {
        renderClipMirror(layer, base);
      }
    }
  }

  /** Redraws everything that depends on the layers and background. */
  function showLayers(): void {
    const layers = stack.layers();
    const activeIds = new Set(layers.map((layer) => layer.id));
    for (const id of clipMirrors.keys()) {
      if (!activeIds.has(id)) clipMirrors.delete(id);
    }
    syncClippedDisplay();

    let base: Layer | null = null;
    const shown: HTMLCanvasElement[] = layers.map((layer, i) => {
      const isClipped = Boolean(layer.clipped && i > 0 && !layer.reference && base);
      if (!isClipped) base = layer;
      const hidden = !layer.visible || (isClipped && !base!.visible);
      const element = isClipped ? getClipMirror(layer.id) : layer.canvas;
      element.hidden = hidden;
      element.style.opacity = String(layer.opacity / 100);
      element.style.mixBlendMode = cssMixBlend(layer.blend);
      if (isClipped) layer.canvas.style.mixBlendMode = "";
      return element;
    });
    if (drawing.animation) {
      // Above anything being traced, below what is drawn.
      const traced = layers.reduce((n, layer, i) => (layer.reference ? i + 1 : n), 0);
      shown.splice(traced, 0, onion.canvas);
      shown.push(playback.canvas);
    }
    if (session) {
      const curFrame = animator?.currentId() ?? "";
      for (const peer of session.peers()) {
        const live = peer.liveStroke;
        if (!live || (curFrame && live.frameId && live.frameId !== curFrame)) continue;
        const idx = layers.findIndex((l) => l.id === live.layerId);
        const hostEl = idx >= 0 ? shown[idx] : null;
        if (hostEl) {
          const insertPos = shown.indexOf(hostEl);
          live.previewCanvas.style.opacity = String((layers[idx].opacity / 100) * (live.erasing ? 0.55 : 1));
          live.previewCanvas.style.mixBlendMode = cssMixBlend(layers[idx].blend);
          shown.splice(insertPos + 1, 0, live.previewCanvas);
        } else {
          shown.push(live.previewCanvas);
        }
      }
    }
    paper.replaceChildren(...shown);
    const background = stack.background();
    paper.className = "paper";
    paper.style.backgroundColor = "";
    if (isTransparent(background) || background === "white") {
      paper.classList.add(`bg-${background}`);
    } else {
      paper.style.backgroundColor = background;
    }
    paper.classList.toggle("is-magnified", scale >= 4);
    // Paint tools can't be used on a hidden layer, a text one, or a reference trace layer.
    const current = stack.active();
    stage.classList.toggle(
      "is-locked",
      current?.visible === false || Boolean(current?.text) || Boolean(current?.reference),
    );
    textTool.sync();
    layerPanel.refresh();
    updateHistory();
    lasso.show();
    // Follow a change of layer, undo and so on.
    if (settings.tool === "transform") {
      transform.sync();
      transformControls.refresh();
    }
    mobileStudio?.sync();
    syncPeerSelections();
  }

  let scale = 0; // set once the screen has a size
  let fitScale = 0; // the scale it opened at
  let angle = 0;
  let viewFlipped = false;
  /** Offset of the canvas centre from the screen centre. */
  let pan: Point = { x: 0, y: 0 };

  const scaleRange = (): [number, number] => [
    Math.min(fitScale, 1) / 10,
    Math.max(MAX_SCALE, fitScale),
  ];

  /** The canvas position currently at the middle of the stage viewport. */
  function screenCenterOnCanvas(): Point {
    const local = rotate({ x: -pan.x, y: -pan.y }, -angle);
    const px = local.x / (scale || 1) + width / 2;
    const py = local.y / (scale || 1) + height / 2;
    if (px >= 0 && px <= width && py >= 0 && py <= height) return { x: px, y: py };
    return { x: clamp(px, 0, width), y: clamp(py, 0, height) };
  }

  const assistControls = createAssistControls({
    assist,
    shape: settings.shape,
    onShapeChange: () => {
      saveToolSettings(settings);
      stage.dataset.shape = settings.shape.kind;
      updateRing();
      mobileStudio?.sync();
    },
    screenCenter: screenCenterOnCanvas,
    onVisibilityChange: () => {
      syncRightDock();
      mobileStudio?.sync();
    },
  });
  const rightDock = document.createElement("div");
  rightDock.className = "right-dock";
  rightDock.append(assistControls.panel, layerPanel.panel);
  syncRightDock = () => {
    rightDock.hidden = assistControls.panel.hidden === true && layerPanel.panel.hidden === true;
  };
  const divider = document.createElement("hr");
  layerPanel.rail.append(divider, ...assistControls.railButtons);
  syncRightDock();

  /** Updates the guide lines whenever layout, zoom, pan, rotation, or Assist changes. */
  const drawAssist = () => {
    assist.draw((point) => canvasToScreen(point), stage.clientWidth, stage.clientHeight);
  };
  assist.onChange(() => {
    drawAssist();
    updateRing();
  });

  /** Renders crisp 1px screen-space Canvas Grid, Pixel Grid, and Composition Guides. */
  const drawGuides = () => {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (guidesCanvas.width !== Math.round(w * dpr) || guidesCanvas.height !== Math.round(h * dpr)) {
      guidesCanvas.width = Math.round(w * dpr);
      guidesCanvas.height = Math.round(h * dpr);
    }
    const ctx = guidesCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const c = getSettings().canvas;
    const needPixelGrid = c.pixelGridAt > 0 && scale >= c.pixelGridAt;
    if (!c.gridEnabled && !needPixelGrid && c.compositionGuide === "none") return;

    const line = (ax: number, ay: number, bx: number, by: number) => {
      const p1 = canvasToScreen({ x: ax, y: ay });
      const p2 = canvasToScreen({ x: bx, y: by });
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    };

    ctx.save();
    if (needPixelGrid) {
      ctx.beginPath();
      for (let x = 1; x < width; x++) line(x, 0, x, height);
      for (let y = 1; y < height; y++) line(0, y, width, y);
      ctx.strokeStyle = "rgba(128,128,128,0.22)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (c.gridEnabled && c.gridSize * scale >= 4) {
      const step = Math.max(4, c.gridSize);
      ctx.beginPath();
      for (let x = step; x < width; x += step) line(x, 0, x, height);
      for (let y = step; y < height; y += step) line(0, y, width, y);
      ctx.strokeStyle = c.gridColor;
      ctx.globalAlpha = c.gridOpacity / 100;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (c.compositionGuide !== "none") {
      ctx.beginPath();
      if (c.compositionGuide === "thirds") {
        for (const f of [1 / 3, 2 / 3]) {
          line(width * f, 0, width * f, height);
          line(0, height * f, width, height * f);
        }
      } else if (c.compositionGuide === "crosshair") {
        line(width / 2, 0, width / 2, height);
        line(0, height / 2, width, height / 2);
      } else if (c.compositionGuide === "quadrants") {
        for (const f of [0.25, 0.5, 0.75]) {
          line(width * f, 0, width * f, height);
          line(0, height * f, width, height * f);
        }
      } else if (c.compositionGuide === "golden") {
        for (const f of [0.381966, 0.618034]) {
          line(width * f, 0, width * f, height);
          line(0, height * f, width, height * f);
        }
      }
      ctx.strokeStyle = c.gridColor;
      ctx.globalAlpha = 0.65;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  };

  const updateRing = () => {
    const appBrush = getSettings().brush;
    const own = sizedSettings(settings);
    const shapeArmed =
      settings.shape.kind !== "default" &&
      (settings.tool === "brush" || settings.tool === "eraser");
    const onPivot =
      pointer !== null &&
      !assist.isOff() &&
      !["transform", "text", "lasso"].includes(settings.tool) &&
      assist.hitPivot(pointer);
    const hideWhileDrawing = appBrush.cursorStyle === "hide-while-drawing" && painter.busy();
    ring.dataset.cursorStyle = appBrush.cursorStyle;
    ring.hidden =
      appBrush.cursorStyle === "off" ||
      hideWhileDrawing ||
      !pointer ||
      !own ||
      shapeArmed ||
      quickPicking ||
      onPivot ||
      stage.classList.contains("is-grabbing-pivot");
    if (ring.hidden || !pointer || !own) return;
    let at = pointer;
    if (assist.mode() === "ruler") {
      const offset = {
        x: pointer.x - stage.clientWidth / 2 - pan.x,
        y: pointer.y - stage.clientHeight / 2 - pan.y,
      };
      const local = rotate(offset, -angle);
      const canvasPt = {
        x: (local.x * (viewFlipped ? -1 : 1)) / scale + width / 2,
        y: local.y / scale + height / 2,
        pressure: 1,
      };
      at = canvasToScreen(assist.constrain(canvasPt));
    }
    ring.style.left = `${at.x}px`;
    ring.style.top = `${at.y}px`;
    const dia = appBrush.cursorStyle === "dot" ? 6 : own.size * scale;
    ring.style.width = ring.style.height = `${dia}px`;
  };

  const layout = () => {
    const { clientWidth, clientHeight } = stage;
    if (!clientWidth || !clientHeight) return;
    const pad = isCompact() ? 12 : MARGIN;
    const prevFit = fitScale;
    fitScale = Math.max(
      0.01,
      Math.min((clientWidth - pad * 2) / width, (clientHeight - pad * 2) / height),
    );
    if (!scale || (prevFit > 0 && Math.abs(scale - prevFit) < 1e-4)) scale = fitScale;
    const shownWidth = width * scale;
    const shownHeight = height * scale;

    // Keep the screen centre on or near the canvas when pan clamping is active.
    if (getSettings().canvas.clampPan) {
      const slack = Math.max(0, Math.min(clientWidth, clientHeight) / 2 - KEEP_VISIBLE);
      const local = rotate(pan, -angle);
      pan = rotate(
        {
          x: clamp(local.x, -shownWidth / 2 - slack, shownWidth / 2 + slack),
          y: clamp(local.y, -shownHeight / 2 - slack, shownHeight / 2 + slack),
        },
        angle,
      );
    }

    paper.style.width = `${shownWidth}px`;
    paper.style.height = `${shownHeight}px`;
    paper.style.left = `${(clientWidth - shownWidth) / 2 + pan.x}px`;
    paper.style.top = `${(clientHeight - shownHeight) / 2 + pan.y}px`;
    paper.style.transform = viewFlipped ? `rotate(${angle}deg) scaleX(-1)` : `rotate(${angle}deg)`;
    paper.classList.toggle("is-magnified", scale >= 4); // show real pixels up close
    viewBar.show({ scale, angle });
    updateRing();
    transform.draw();
    textTool.draw();
    const flipTransform = viewFlipped ? `scale(-1 1)` : "";
    lasso.setView(
      `translate(${clientWidth / 2 + pan.x} ${clientHeight / 2 + pan.y}) rotate(${angle}) ` +
        `${flipTransform} scale(${scale}) translate(${-width / 2} ${-height / 2})`,
    );
    drawAssist();
    drawGuides();
    if (session && collabOverlay) collabOverlay.draw(session.peers());
    collabNotes?.syncLayout();
    if (collabChat) {
      collabChat.resize();
      collabChat.syncBubbles(
        (pt) => canvasToScreen(pt),
        (uid) => {
          if (uid === currentAccount()?.id) return lastCanvasCursor ?? screenCenterOnCanvas();
          const peer = session?.peers().find((p) => p.userId === uid);
          return peer && peer.cursorVisible ? { x: peer.cursorX, y: peer.cursorY } : screenCenterOnCanvas();
        },
      );
    }
  };

  /** Zooms keeping `anchor`, an offset from the screen centre, where it is. */
  const zoomTo = (target: number, anchor: Point = { x: 0, y: 0 }) => {
    if (!scale) return;
    const next = clamp(target, ...scaleRange());
    const ratio = next / scale;
    pan = {
      x: anchor.x - (anchor.x - pan.x) * ratio,
      y: anchor.y - (anchor.y - pan.y) * ratio,
    };
    scale = next;
    layout();
  };

  /** Rotates about the screen centre, so what you are looking at stays in view. */
  const rotateTo = (target: number) => {
    const next = normalizeAngle(target);
    pan = rotate(pan, next - angle);
    angle = next;
    layout();
  };

  const viewBar = createViewBar({ scaleRange, onZoom: zoomTo, onRotate: rotateTo });

  const useTool = () => {
    stage.dataset.tool = settings.tool;
    stage.dataset.shape = settings.shape.kind;
    stage.style.cursor = "";
    if (
      getSettings().brush.autoLeaveLockedLayer &&
      !["text", "transform", "lasso", "picker"].includes(settings.tool)
    ) {
      stack.selectPaintLayer();
    }
    updateRing();
    // Text first: leaving it picks a layer that other tools can work on.
    if (settings.tool === "text") {
      textTool.activate();
      textControls.refresh();
    } else textTool.deactivate();
    if (settings.tool === "transform") transform.activate();
    else transform.deactivate();
    mobileStudio?.sync();
    syncPeerSelections();
  };
  const tools = createToolPanel({
    settings,
    transformControls: transformControls.element,
    textControls: textControls.element,
    onChange: useTool,
    onUndo: () => undo(),
    onRedo: () => redo(),
    onDeselect: () => lasso.deselect(),
    onOpenFx: () => openFx(),
  });
  // Not while a stroke is half done.
  const undo = () => {
    player.stop();
    textTool.commit();
    if (painter.busy()) return;
    if (animator && animator.undoSeq() > stack.undoSeq()) animator.undo();
    else stack.undo();
  };
  const redo = () => {
    player.stop();
    textTool.commit();
    if (painter.busy()) return;
    if (animator && animator.redoOrder() > stack.redoOrder()) animator.redo();
    else stack.redo();
  };
  function updateHistory(): void {
    const canUndo = stack.canUndo() || Boolean(animator?.canUndo());
    const canRedo = stack.canRedo() || Boolean(animator?.canRedo());
    tools.setHistory(canUndo, canRedo);
    mobileStudio?.sync(canUndo, canRedo);
  }
  stage.dataset.tool = settings.tool;
  stage.dataset.shape = settings.shape.kind;

  if (drawing.animation) {
    animator = createAnimator({
      drawing,
      stack: () => stack,
      busy: () => painter.busy() || transform.pending(),
      beforeLeave: () => textTool.commit(),
      onTimeline: () => {
        timeline?.refresh();
        onion.refresh();
        syncPeerSelections();
      },
      onThumb: (id) => timeline?.showThumb(id),
      collab: drawing.collab
        ? {
            sendOp: (kind, payload) => {
              collabDirtySnapshot = true;
              session?.sendOp(kind, payload);
            },
            sendRasterPatch: (layer, frameId, area) => {
              collabDirtySnapshot = true;
              void session?.sendRasterPatch(layer.canvas, layer.id, frameId, area);
            },
            recordRemotePatchDelta: (seq, actorId, layerId, frameId, x, y, w, h, before, after) =>
              session?.recordRemotePatchDelta(seq, actorId, layerId, frameId, x, y, w, h, before, after),
          }
        : undefined,
    });
    timeline = createTimeline({
      animator,
      onion: onionSettings,
      onOnionChange: onion.refresh,
      playing: player.playing,
      togglePlay,
      stop: player.stop,
    });
  }

  let mobileStudio: ReturnType<typeof createMobileStudio> = null!;
  const isCompact = () => {
    const mode = getSettings().workspace.layoutMode;
    if (mode === "mobile") return true;
    if (mode === "desktop") return false;
    return (
      window.innerWidth <= 768 ||
      (window.innerHeight <= 520 && window.matchMedia("(pointer: coarse)").matches)
    );
  };
  const closeDrawers = () => {
    tools.setDrawerOpen(false);
    layerPanel.setShown(false, false);
    assistControls.setOpen(false);
    if (tools.libraryOpen()) tools.toggleLibrary();
    mobileStudio?.closeMenus();
  };

  mobileStudio = createMobileStudio({
    settings,
    tools,
    assist,
    screenCenter: screenCenterOnCanvas,
    isLayerPanelOpen: () => !layerPanel.panel.hidden,
    isAssistPanelOpen: () => assistControls.isOpen(),
    onToggleLayers: () => {
      const opening = layerPanel.panel.hidden === true;
      if (opening && isCompact()) {
        tools.setDrawerOpen(false);
        assistControls.setOpen(false);
      }
      layerPanel.setShown(opening);
    },
    onOpenShapes: () => {
      if (isCompact()) {
        tools.setDrawerOpen(false);
        layerPanel.setShown(false, false);
      }
      assistControls.openShapes();
    },
    onOpenAssistSettings: () => {
      if (isCompact()) {
        tools.setDrawerOpen(false);
        layerPanel.setShown(false, false);
      }
      assistControls.toggleOpen();
    },
    onUndo: undo,
    onRedo: redo,
    onOpenFx: () => openFx(),
    onPanelToggle: () => {
      if (!tools.panel.hidden && isCompact()) {
        layerPanel.setShown(false, false);
        assistControls.setOpen(false);
      }
    },
  });
  assist.onChange(() => mobileStudio.sync());

  const body = document.createElement("div");
  body.className = "editor-body";
  body.append(
    tools.rail,
    tools.panel,
    stage,
    mobileStudio.topHud,
    mobileStudio.toolPopover,
    rightDock,
    layerPanel.rail,
    tools.library,
  );
  showLayers();
  textControls.refresh();
  // Pick up with whichever tool was last in hand.
  useTool();
  if (settings.tool === "transform" && !isCompact()) tools.showSettings();
  if (isCompact()) closeDrawers();
  element.append(viewBar.element, body, mobileStudio.bottomDock);
  if (animator && timeline) {
    element.append(timeline.element);
    for (const area of [timeline.element]) {
      area.addEventListener("pointerdown", () => textTool.commit(), { capture: true });
    }
    timeline.refresh();
    void animator.open();
  }

  // Reaching for a layer or tool button finishes the text being typed first.
  for (const area of [
    tools.rail,
    rightDock,
    layerPanel.rail,
    mobileStudio.topHud,
    mobileStudio.toolPopover,
    mobileStudio.bottomDock,
  ]) {
    area.addEventListener("pointerdown", () => textTool.commit(), { capture: true });
  }

  const resize = new ResizeObserver(layout);
  resize.observe(stage);

  // Where the stage is on the page. Asking makes the browser recalculate its layout,
  // so during a drag the answer is remembered.
  let held: DOMRect | null = null;
  const stageBounds = () => held ?? stage.getBoundingClientRect();

  /** A pointer position as an offset from the screen centre. */
  const fromCentre = (event: { clientX: number; clientY: number }): Point => {
    const bounds = stageBounds();
    return {
      x: event.clientX - bounds.left - bounds.width / 2,
      y: event.clientY - bounds.top - bounds.height / 2,
    };
  };
  const bearing = ({ x, y }: Point) => (Math.atan2(y, x) * 180) / Math.PI;
  /** A pointer position in pixels from the stage's top left corner. */
  const onStage = (event: { clientX: number; clientY: number }): Point => {
    const bounds = stageBounds();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  /** Where on the drawing a pointer is, allowing for pan, zoom, rotation and flip view. */
  const toCanvas = (event: {
    clientX: number;
    clientY: number;
    pointerType?: string;
    pressure?: number;
  }): StrokePoint => {
    const offset = fromCentre(event);
    const local = rotate({ x: offset.x - pan.x, y: offset.y - pan.y }, -angle);
    const curve = getSettings().brush.pressureCurve;
    return {
      x: (local.x * (viewFlipped ? -1 : 1)) / scale + width / 2,
      y: local.y / scale + height / 2,
      // Mice report a made-up half pressure.
      pressure: event.pointerType === "pen" ? applyPressureCurve(event.pressure ?? 1, curve) : 1,
    };
  };

  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault(); // otherwise Ctrl+wheel would zoom the whole page
      const { wheelBehavior, zoomSensitivity } = getSettings().canvas;
      const raw =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
      if (wheelBehavior === "scroll" && !event.ctrlKey && !event.metaKey) {
        if (event.shiftKey) pan.x -= raw;
        else {
          pan.x -= event.deltaX;
          pan.y -= raw;
        }
        layout();
        return;
      }
      zoomTo(
        scale * Math.exp(-raw * ZOOM_SPEED * (zoomSensitivity || 1)),
        fromCentre(event),
      );
    },
    { passive: false },
  );

  // Left button (or pen) uses the tool. Middle-button drag pans; with Shift it rotates,
  // and Ctrl snaps the angle. Double middle-click turns the canvas upright again.
  let drag: { id: number; move: (event: PointerEvent) => void; done?: () => void } | null = null;

  const startPan = (down: PointerEvent) => {
    let last = { x: down.clientX, y: down.clientY };
    return (event: PointerEvent) => {
      pan.x += event.clientX - last.x;
      pan.y += event.clientY - last.y;
      last = { x: event.clientX, y: event.clientY };
      layout();
    };
  };

  const startRotate = (down: PointerEvent) => {
    // Measured from where the drag began, so snapping doesn't accumulate error.
    const startBearing = bearing(fromCentre(down));
    const startAngle = angle;
    return (event: PointerEvent) => {
      const snap = getSettings().canvas.rotationSnap || SNAP_ANGLE;
      const free = startAngle + bearing(fromCentre(event)) - startBearing;
      rotateTo(event.ctrlKey ? Math.round(free / snap) * snap : free);
    };
  };

  const pickColour = (event: PointerEvent) => {
    const { x, y } = toCanvas(event);
    const colour = painter.colourAt(x, y);
    if (colour) tools.setColour(colour);
  };

  /** Follows the pointer until the right button is let go, then takes the colour. */
  const quickPick = () => {
    let colour: string | null = null;
    // With the text tool the colour is for the text.
    const forText = settings.tool === "text";
    current.style.background = forText ? textTool.style().colour : settings.colour;
    return {
      move: (event: PointerEvent) => {
        const { x, y } = toCanvas(event);
        colour = painter.colourAt(x, y);
        const at = onStage(event);
        preview.style.left = `${at.x}px`;
        preview.style.top = `${at.y}px`;
        upcoming.style.background = colour ?? "";
        upcoming.classList.toggle("is-nothing", !colour);
      },
      done: () => {
        preview.hidden = true;
        quickPicking = false;
        updateRing();
        if (!colour) return;
        if (forText) textTool.restyle({ colour });
        else tools.setColour(colour);
      },
    };
  };
  stage.addEventListener("contextmenu", (event) => event.preventDefault());

  stage.addEventListener("mousedown", (event) => {
    if (event.button === 2) event.preventDefault(); // keeps the typing focus
    // Keeps the typing focus where the text tool puts it.
    if (event.button === 0 && settings.tool === "text") event.preventDefault();
    if (event.button !== 1) return;
    event.preventDefault(); // the browser would start its own middle-click scrolling
    if (event.detail === 2) rotateTo(0);
  });
    // Multi-touch gesture tracking (2-finger pinch/pan/twist/undo and 3-finger redo).
  const activeTouches = new Map<number, Point>();
  let touchStartedAt = 0;
  let longPressTimer = 0;
  let longPressStart: Point | null = null;
  const clearLongPress = () => {
    window.clearTimeout(longPressTimer);
    longPressTimer = 0;
    longPressStart = null;
  };
  let pinch: {
    startAt: number;
    moved: boolean;
    maxFingers: number;
    prevMid: Point;
    prevDist: number;
    prevDeg: number;
    twistAccum: number;
    twistActive: boolean;
  } | null = null;

  const pinchMetrics = (): { mid: Point; dist: number; deg: number } | null => {
    const [a, b] = activeTouches.values();
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return {
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: Math.max(10, Math.hypot(dx, dy)),
      deg: (Math.atan2(dy, dx) * 180) / Math.PI,
    };
  };

  stage.addEventListener("pointerdown", (event) => {
    if (!scale || event.button > 2 || event.button < 0) return;
    const appTouch = getSettings().touch;
    const appBrush = getSettings().brush;
    if (event.pointerType === "touch") {
      activeTouches.set(event.pointerId, onStage(event));
      if (activeTouches.size >= 2) {
        clearLongPress();
        if (drag && performance.now() - touchStartedAt < (appTouch.tapSensitivityMs || 260)) {
          painter.cancel();
          drag = null;
        } else if (drag) {
          drag.done?.();
          drag = null;
        }
        stage.classList.remove("is-panning", "is-grabbing-pivot");
        const m = pinchMetrics();
        if (pinch) {
          pinch.maxFingers = Math.max(pinch.maxFingers, activeTouches.size);
        } else if (m) {
          pinch = {
            startAt: performance.now(),
            moved: false,
            maxFingers: activeTouches.size,
            prevMid: m.mid,
            prevDist: m.dist,
            prevDeg: m.deg,
            twistAccum: 0,
            twistActive: false,
          };
        }
        try {
          stage.setPointerCapture(event.pointerId);
        } catch {
          // Ignore if browser rejects capture during simultaneous touch start.
        }
        return;
      }
      touchStartedAt = performance.now();
    }
    if (drag) return;
    // Clicking/tapping while playing stops if enabled in Animation settings.
    if (player.playing() && event.button === 0) {
      if (getSettings().animation.tapCanvasStopsPlayback) player.stop();
      return;
    }
    if (animator?.switching() && event.button === 0) return;
    const id = event.pointerId;
    held = stage.getBoundingClientRect();
    // Alt+click picks up a colour without leaving a paint tool.
    const picking =
      event.altKey && !["transform", "text", "liquify", "lasso"].includes(settings.tool);
    const hitAssistPivot =
      event.button === 0 &&
      !spaceHeld &&
      !picking &&
      !assist.isOff() &&
      !["transform", "text", "lasso"].includes(settings.tool) &&
      assist.hitPivot(onStage(event));

    if (
      event.button === 0 &&
      !spaceHeld &&
      !hitAssistPivot &&
      isCompact() &&
      getSettings().workspace.autoCloseDrawersOnPaint
    ) {
      closeDrawers();
    }

    if (collabNotes && event.button === 0 && !notePlacing) {
      collabNotes.collapseAll();
    }

    if (event.button === 2) {
      if (appBrush.rightClickAction === "off") return;
      if (appBrush.rightClickAction === "menu") {
        openContextMenu(event.clientX, event.clientY, [
          { label: "Brush", icon: PENCIL_ICON, action: () => tools.selectTool("brush") },
          { label: "Lasso", icon: LASSO_ICON, action: () => tools.selectTool("lasso") },
          { label: "Transform", icon: TRANSFORM_ICON, action: () => tools.selectTool("transform") },
          { label: "Effects (FX)", icon: FX_ICON, action: () => openFx() },
          { label: "Layers", icon: LAYERS_ICON, action: () => layerPanel.setShown(true) },
          ...(collabNotes
            ? [
                {
                  label: "Pin Canvas Note Here",
                  icon: NOTE_PIN_ICON,
                  separatorBefore: true,
                  tone: "collab" as const,
                  action: () => collabNotes!.startPlacingAt(toCanvas(event)),
                },
              ]
            : []),
        ]);
        return;
      }
      const pick = quickPick();
      quickPicking = true;
      preview.hidden = !appBrush.showPickPreview;
      updateRing();
      pick.move(event);
      drag = { id, ...pick };
    } else if (event.button === 1 || spaceHeld || (event.pointerType === "touch" && appTouch.palmRejection && !hitAssistPivot)) {
      stage.classList.add("is-panning");
      drag = { id, move: event.shiftKey ? startRotate(event) : startPan(event) };
    } else if (picking) {
      pickColour(event);
      drag = { id, move: pickColour };
    } else if (hitAssistPivot) {
      assist.movePivot(toCanvas(event));
      stage.classList.add("is-grabbing-pivot");
      drag = {
        id,
        move: (move) => assist.movePivot(toCanvas(move)),
        done: () => stage.classList.remove("is-grabbing-pivot"),
      };
    } else if (notePlacing && collabNotes && event.button === 0) {
      collabNotes.startPlacingAt(toCanvas(event));
      notePlacing = false;
      syncCollabBar();
      return;
    } else if (settings.tool === "fill") {
      const { x, y } = toCanvas(event);
      painter.fill(x, y);
      return;
    } else if (settings.tool === "picker") {
      pickColour(event);
      drag = { id, move: pickColour };
    } else if (settings.tool === "transform") {
      const grabbed = transform.pointerDown(toCanvas(event), onStage(event));
      if (!grabbed) return;
      drag = {
        id,
        move: (move) => grabbed(toCanvas(move), onStage(move), move.ctrlKey),
      };
    } else if (settings.tool === "lasso") {
      const loop = lasso.begin(toCanvas(event), { shift: event.shiftKey, alt: event.altKey });
      drag = { id, move: (move) => loop.move(toCanvas(move)), done: loop.done };
    } else if (settings.tool === "text") {
      const grabbed = textTool.pointerDown(toCanvas(event), onStage(event));
      if (!grabbed) return;
      drag = {
        id,
        move: (move) => grabbed.move(toCanvas(move), onStage(move), move.ctrlKey),
        done: grabbed.done,
      };
    } else {
      painter.begin(toCanvas(event));
      updateRing();
      if (event.pointerType === "touch" && appTouch.longPressEyedropper) {
        longPressStart = onStage(event);
        longPressTimer = window.setTimeout(() => {
          if (drag?.id !== id) return;
          painter.cancel();
          const pick = quickPick();
          quickPicking = true;
          preview.hidden = !appBrush.showPickPreview;
          updateRing();
          drag = { id, ...pick };
          showNote("Eyedropper");
        }, appTouch.longPressMs || 520);
      }
      drag = {
        id,
        move: (move) => {
          if (longPressStart) {
            const p = onStage(move);
            if (Math.hypot(p.x - longPressStart.x, p.y - longPressStart.y) > 6) {
              clearLongPress();
            }
          }
          // Fast movements arrive bundled; using every sample keeps curves smooth.
          const samples = move.getCoalescedEvents?.() ?? [];
          for (const sample of samples.length ? samples : [move]) {
            painter.extend(toCanvas(sample), move.shiftKey);
          }
        },
        done: () => {
          clearLongPress();
          const wasShape =
            settings.shape.kind !== "default" &&
            (settings.tool === "brush" || settings.tool === "eraser");
          painter.end();
          if (wasShape && getSettings().brush.resetShapeAfterStroke) {
            settings.shape.kind = "default";
            saveToolSettings(settings);
            stage.dataset.shape = "default";
            assistControls.refresh?.();
            mobileStudio?.sync();
          }
          updateRing();
        },
      };
    }
    stage.setPointerCapture(id);
  });
  stage.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" && activeTouches.has(event.pointerId)) {
      activeTouches.set(event.pointerId, onStage(event));
      if (pinch && activeTouches.size >= 2) {
        const m = pinchMetrics();
        const appTouch = getSettings().touch;
        if (m) {
          const dx = m.mid.x - pinch.prevMid.x;
          const dy = m.mid.y - pinch.prevMid.y;
          const dDist = Math.abs(m.dist - pinch.prevDist);
          if (Math.hypot(dx, dy) > 2.5 || dDist > 2.5) pinch.moved = true;

          if (appTouch.pinchZoom) {
            pan.x += dx;
            pan.y += dy;
            const anchor = {
              x: m.mid.x - stage.clientWidth / 2,
              y: m.mid.y - stage.clientHeight / 2,
            };
            const [minS, maxS] = scaleRange();
            const nextScale = clamp(scale * (m.dist / pinch.prevDist), minS, maxS);
            const ratio = nextScale / scale;
            pan = {
              x: anchor.x - (anchor.x - pan.x) * ratio,
              y: anchor.y - (anchor.y - pan.y) * ratio,
            };
            scale = nextScale;
          }

          if (appTouch.twoFingerRotate) {
            const dDeg = normalizeAngle(m.deg - pinch.prevDeg);
            pinch.twistAccum += dDeg;
            if (!pinch.twistActive && Math.abs(pinch.twistAccum) > 6) {
              pinch.twistActive = true;
              pinch.moved = true;
            }
            if (pinch.twistActive) {
              const anchor = {
                x: m.mid.x - stage.clientWidth / 2,
                y: m.mid.y - stage.clientHeight / 2,
              };
              const nextAngle = normalizeAngle(angle + dDeg);
              const rel = rotate({ x: pan.x - anchor.x, y: pan.y - anchor.y }, nextAngle - angle);
              pan = { x: anchor.x + rel.x, y: anchor.y + rel.y };
              angle = nextAngle;
            }
          }

          pinch.prevMid = m.mid;
          pinch.prevDist = m.dist;
          pinch.prevDeg = m.deg;
          layout();
        }
        return;
      }
    }

    pointer = event.pointerType === "touch" ? null : onStage(event);
    updateRing();
    if (session) {
      const cp = toCanvas(event);
      lastCanvasCursor = cp;
      session.sendCursor(
        cp.x,
        cp.y,
        event.pointerType !== "touch" || Boolean(drag),
        notePlacing ? "note" : settings.tool,
        sizedSettings(settings)?.size ?? 0,
      );
    }
    if (drag?.id === event.pointerId) drag.move(event);
    else if (
      event.pointerType !== "touch" &&
      !assist.isOff() &&
      !["transform", "text", "lasso"].includes(settings.tool) &&
      assist.hitPivot(onStage(event))
    ) {
      stage.style.cursor = "grab";
    } else if (settings.tool === "transform") stage.style.cursor = transform.cursor(onStage(event));
    else if (settings.tool === "text") {
      stage.style.cursor = textTool.cursor(onStage(event), toCanvas(event));
    } else {
      stage.style.cursor = "";
    }
  });
  stage.addEventListener("pointerleave", () => {
    pointer = null;
    updateRing();
    session?.sendCursor(-1, -1, false, notePlacing ? "note" : settings.tool, 0);
  });
  const endPointer = (event: PointerEvent) => {
    if (event.pointerType === "touch") {
      clearLongPress();
      activeTouches.delete(event.pointerId);
      if (pinch && activeTouches.size === 0) {
        const appTouch = getSettings().touch;
        const tapLimit = appTouch.tapSensitivityMs || 260;
        if (!pinch.moved && performance.now() - pinch.startAt < tapLimit) {
          if (pinch.maxFingers >= 3 && appTouch.threeFingerRedo) {
            if (stack.canRedo() || animator?.canRedo()) {
              redo();
              showNote("Redone");
            }
          } else if (pinch.maxFingers === 2 && appTouch.twoFingerUndo) {
            if (stack.canUndo() || animator?.canUndo()) {
              undo();
              showNote("Undone");
            }
          }
        }
        pinch = null;
      }
      pointer = null;
      updateRing();
    }
    if (drag?.id !== event.pointerId) return;
    drag.done?.();
    drag = null;
    held = null;
    stage.classList.remove("is-panning", "is-grabbing-pivot");
  };
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);
  stage.addEventListener("lostpointercapture", endPointer);

  /** Takes the picture as it is now, asks where it should go, and writes it there. */
  const exportAs = (options: ExportOptions) => {
    runArtworkExport({
      name: drawing.name,
      width,
      height,
      background: stack.background(),
      options,
      picture: () => stack.composite(undefined, false).canvas,
      layers: () =>
        stack.layers().map((layer) => ({
          name: layer.name,
          visible: layer.visible,
          opacity: layer.opacity,
          canvas: layer.canvas,
          blend: layer.blend,
          clipped: layer.clipped,
        })),
      animation: animator
        ? {
            frames: animator.frames(),
            fps: animator.fps(),
            background: animator.background(),
            framePieces: animator.pieces,
            frameLayers: animator.frameLayers,
            beforeExport: () => animator.flush(false),
          }
        : undefined,
    });
  };

  const openExport = () => {
    if (!stack.ready() || painter.busy() || document.querySelector("dialog[open]")) return;
    if (transform.pending()) return showNote("Confirm or cancel the transform first");
    textTool.commit(); // words still being typed belong in the picture
    openExportDialog({
      width,
      height,
      transparent: isTransparent(stack.background()),
      animated: Boolean(drawing.animation),
      selectedFrame: animator
        ? { index: animator.index(), total: animator.frames().length }
        : undefined,
      onSave: exportAs,
    });
  };

  const openFx = () => {
    if (!stack.ready() || painter.busy() || document.querySelector("dialog[open]")) return;
    if (transform.pending()) return showNote("Confirm or cancel the transform first");
    player.stop();
    textTool.commit();
    if (isCompact()) closeDrawers();
    openFxFlow({
      getLayerSource: () => {
        const current = stack.active()!;
        return { canvas: current.canvas, isReference: Boolean(current.reference) };
      },
      getCanvasSource: () => stack.composite(undefined, true, false).canvas,
      selectionMask: selection.state(),
      onApply: ({ fx, params, target }) => {
        const applied = stack.applyFx({
          target,
          mask: selection.state(),
          createsTransparency: Boolean(fx.createsTransparency?.(params)),
          label: fx.name,
          transform: (src) => renderFxImageData(fx.id, src, params, 1),
        });
        if (applied) showNote(`Applied ${fx.name}`);
      },
    });
  };

  /** Whether the layers can be copied from or added to just now. */
  const clipboardReady = () => {
    if (!stack.ready() || painter.busy()) return false;
    if (transform.pending()) {
      showNote("Confirm or cancel the transform first");
      return false;
    }
    textTool.commit();
    return true;
  };

  /** Copies the active layer, or just the selected part of it. */
  const copyLayer = () => {
    if (!clipboardReady()) return;
    const layer = stack.active();
    if (!layer) return;
    const picture = selection.active()
      ? selection.cut(layer.canvas, { x: 0, y: 0, width, height })
      : layer.canvas;
    const what = selection.active() ? "Selection" : "Layer";
    showNote(copyPicture(picture, layer.opacity) ? `${what} copied` : "Nothing there to copy");
  };

  /** Set while a paste is being fetched, so another can't start on top of it. */
  let pasting = false;
  /** Pastes into a new layer, then picks up the transform tool to place it. */
  const pasteLayer = async () => {
    if (pasting || !clipboardReady()) return;
    if (!stack.canAdd()) return showNote("This drawing can't hold any more layers");
    pasting = true;
    const paste = await pasteInto(width, height).finally(() => (pasting = false));
    // The canvas may have been left, or something started, while it was fetched.
    if (signal.aborted || !clipboardReady() || !stack.canAdd()) return;
    if (!paste) return showNote("Nothing copied yet (Ctrl+C copies the layer)");
    // A leftover selection would limit the transform to what is inside it.
    if (selection.active()) lasso.deselect();
    // The transform should take hold of the pasted piece alone.
    settings.transform.target = "layer";
    settings.transform.aroundObject = true;
    stack.addPicture(paste.draw, paste.opacity);
    tools.selectTool("transform");
    transformControls.refresh();
  };

  bindEditorKeys(
    {
      openExport,
      openFx,
      copyLayer,
      pasteLayer: () =>
        void pasteLayer().catch((error) => {
          console.error(error);
          showNote("Couldn't paste");
        }),
      selectAll: () => {
        lasso.selectAll();
        tools.selectTool("lasso");
      },
      settings,
      stack,
      tools,
      layers: layerPanel,
      transform,
      text: textTool,
      textControls,
      busy: () => painter.busy() || player.playing(),
      animation: animator
        ? {
            play: togglePlay,
            go: (by) => {
              player.stop();
              void (by === null ? animator!.goTo(0) : animator!.step(by));
            },
            add: () => (player.stop(), void animator!.add()),
            duplicate: () => (player.stop(), void animator!.duplicate()),
            copy: () => (player.stop(), void animator!.copy()),
            paste: () => (player.stop(), void animator!.paste()),
            remove: () => (player.stop(), void animator!.remove()),
            onion: () => timeline!.toggleOnion(),
          }
        : undefined,
      undo,
      redo,
      deselect: lasso.deselect,
      view: {
        zoomBy: (factor) => zoomTo(scale * factor),
        fit: () => {
          pan = { x: 0, y: 0 };
          zoomTo(fitScale);
        },
        actualSize: () => zoomTo(1),
        rotateBy: (degrees) => rotateTo(angle + degrees),
        upright: () => rotateTo(0),
      },
    },
    signal,
  );

  // Holding Space turns a left-button drag into panning (rotating with Shift).
  let spaceHeld = false;
  const holdSpace = (held: boolean) => {
    spaceHeld = held;
    stage.classList.toggle("is-space", held);
  };
  for (const type of ["keydown", "keyup"] as const) {
    window.addEventListener(
      type,
      (event) => {
        if (event.code !== "Space" || isTyping(event.target)) return;
        if (document.querySelector("dialog[open]")) return;
        event.preventDefault(); // or it would press whichever button has focus
        holdSpace(type === "keydown");
      },
      { signal },
    );
  }
  window.addEventListener("blur", () => holdSpace(false), { signal });

  // Crash-safe emergency save across all sudden close / tab suspend / background triggers.
  const emergencyFlush = (finalizePendingTransform: boolean) => {
    if (painter.busy()) painter.end();
    textTool.commit();
    if (finalizePendingTransform && transform.pending()) transform.confirm();
    stack.save(true);
  };
  window.addEventListener("pagehide", () => emergencyFlush(true), { signal });
  window.addEventListener("beforeunload", () => emergencyFlush(true), { signal });
  document.addEventListener("freeze", () => emergencyFlush(true), { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden" && getSettings().performance.saveOnTabHide) {
        emergencyFlush(false);
      }
    },
    { signal },
  );

  const unsubscribeSettings = subscribeSettings(() => {
    onionSettings.beforeColor = getSettings().animation.onionBeforeColor;
    onionSettings.afterColor = getSettings().animation.onionAfterColor;
    onion.refresh();
    layout();
    updateRing();
  });

  const stopTimer = trackDrawingTime(drawing.id);

  // ---- Real-Time Collab Mode Initialization ----
  let collabBar: HTMLElement | undefined;
  if (drawing.collab && currentAccount()) {
    const selfAccount = currentAccount()!;
    const roomId = drawing.collab.roomId;

    collabBar = document.createElement("div");
    collabBar.className = "topbar-collab-strip";
    const avatarRow = document.createElement("div");
    avatarRow.className = "topbar-collab-avatars";
    avatarRow.title = "Active collaborators — click for Collab Settings";

    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "icon-button collab-bar-btn";
    noteBtn.title = "Pin a canvas note";
    noteBtn.setAttribute("aria-label", "Pin canvas note");
    noteBtn.innerHTML = NOTE_PIN_ICON;

    const notesVisBtn = document.createElement("button");
    notesVisBtn.type = "button";
    notesVisBtn.className = "icon-button collab-bar-btn";
    notesVisBtn.title = "Hide canvas notes";
    notesVisBtn.setAttribute("aria-label", "Toggle canvas notes visibility");
    notesVisBtn.setAttribute("aria-pressed", "true");
    notesVisBtn.innerHTML = EYE_ICON;

    const chatBtn = document.createElement("button");
    chatBtn.type = "button";
    chatBtn.className = "icon-button collab-bar-btn collab-chat-toggle";
    chatBtn.title = "Toggle Collab chat";
    chatBtn.setAttribute("aria-label", "Collab chat");
    chatBtn.innerHTML = CHAT_ICON;
    const chatDot = document.createElement("span");
    chatDot.className = "collab-chat-badge";
    chatDot.hidden = true;
    chatBtn.append(chatDot);

    const settingsBtn = document.createElement("button");
    settingsBtn.type = "button";
    settingsBtn.className = "icon-button collab-bar-btn is-collab-settings";
    settingsBtn.title = "Collab code & settings";
    settingsBtn.setAttribute("aria-label", "Collab Settings");
    settingsBtn.innerHTML = COLLAB_ICON;

    collabBar.append(avatarRow, noteBtn, notesVisBtn, chatBtn, settingsBtn);

    const openRoomSettings = () => {
      const latest = loadItems().filter(isDrawing).find((d) => d.id === drawing.id) ?? drawing;
      openCollabModal({
        drawing: latest,
        onUpdated: collabHooks?.onCollabUpdated,
        onRemovedLocal: collabHooks?.onCollabClosed,
      });
    };
    avatarRow.addEventListener("click", openRoomSettings);
    settingsBtn.addEventListener("click", openRoomSettings);

    collabOverlay = createCollabOverlay({
      stage,
      toScreen: (pt) => canvasToScreen(pt),
      layers: () => stack.layers(),
      currentFrameId: () => animator?.currentId() ?? "",
    });

    collabNotes = createCollabNotes({
      host: stage,
      selfUserId: selfAccount.id,
      canvasWidth: width,
      canvasHeight: height,
      toCanvas: (cx, cy) => toCanvas({ clientX: cx, clientY: cy }),
      toScreen: (pt) => canvasToScreen(pt),
      onCreateNote: (x, y, text) => session?.createNote(x, y, text),
      onMoveNote: (id, x, y) => session?.moveNote(id, x, y),
      onEditNote: (id, text) => session?.editNote(id, text),
      onDeleteNote: (id) => session?.deleteNote(id),
    });

    collabChat = createCollabChat({
      host: stage,
      overlayHost: stage,
      selfUserId: selfAccount.id,
      onSend: (text) => session?.sendChatMessage(text, lastCanvasCursor?.x, lastCanvasCursor?.y),
      onUnreadChange: (count) => {
        chatDot.hidden = count <= 0;
        chatBtn.title = count > 0 ? `Toggle Collab chat (${count} unread)` : "Toggle Collab chat";
        chatBtn.classList.toggle("is-active", collabChat?.isOpen() ?? false);
      },
    });

    const syncNotesToggle = () => {
      const shown = collabNotes?.isVisible() ?? true;
      notesVisBtn.setAttribute("aria-pressed", String(shown));
      notesVisBtn.innerHTML = shown ? EYE_ICON : EYE_OFF_ICON;
      notesVisBtn.title = shown ? "Hide canvas notes" : "Show canvas notes";
    };

    noteBtn.addEventListener("click", () => {
      if (collabNotes && !collabNotes.isVisible()) {
        collabNotes.setVisible(true);
        syncNotesToggle();
      }
      notePlacing = !notePlacing;
      stage.classList.toggle("is-placing-note", notePlacing);
      noteBtn.setAttribute("aria-pressed", String(notePlacing));
      if (notePlacing) showNote("Click anywhere on the canvas to pin a note (Esc cancels)");
    });
    notesVisBtn.addEventListener("click", () => {
      if (!collabNotes) return;
      const next = !collabNotes.isVisible();
      if (!next) {
        collabNotes.collapseAll();
        notePlacing = false;
        stage.classList.remove("is-placing-note");
        noteBtn.setAttribute("aria-pressed", "false");
      }
      collabNotes.setVisible(next);
      syncNotesToggle();
    });
    window.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape") {
          collabNotes?.collapseAll();
          if (notePlacing) {
            notePlacing = false;
            stage.classList.remove("is-placing-note");
            noteBtn.setAttribute("aria-pressed", "false");
          }
        }
      },
      { signal },
    );
    chatBtn.addEventListener("click", () => {
      collabChat?.toggle();
      chatBtn.classList.toggle("is-active", collabChat?.isOpen() ?? false);
    });

    let lastSentPresence = "";
    syncPeerSelections = () => {
      const peers = session?.peers() ?? [];
      const curFrame = animator?.currentId() ?? "";
      layerPanel.setPeers(peers, curFrame);
      timeline?.setPeers(peers);
      if (collabOverlay) collabOverlay.draw(peers);

      const nextPresence = JSON.stringify({
        tool: notePlacing ? "note" : settings.tool,
        activeLayerId: stack.active()?.id ?? "",
        activeFrameId: curFrame,
        editingTextLayerId: textTool.editing() ? (stack.active()?.id ?? "") : "",
      });
      if (session && nextPresence !== lastSentPresence) {
        lastSentPresence = nextPresence;
        session.sendPresence(JSON.parse(nextPresence));
      }
    };

    const renderTopbarAvatars = (selfPeer: PeerIdentity | null, peers: RemotePeerState[]) => {
      avatarRow.replaceChildren();
      noteBtn.setAttribute("aria-pressed", String(notePlacing));
      stage.classList.toggle("is-placing-note", notePlacing);
      const unique = new Map<
        string,
        {
          handle: string;
          displayName: string;
          avatarColor: string;
          avatarUrl: string | null;
          cursorColor: string;
        }
      >();
      if (selfPeer) unique.set(selfPeer.userId, selfPeer);
      else {
        unique.set(selfAccount.id, {
          handle: selfAccount.handle,
          displayName: selfAccount.displayName,
          avatarColor: selfAccount.avatarColor,
          avatarUrl: selfAccount.avatarUrl,
          cursorColor: "#2f8cf0",
        });
      }
      for (const p of peers) {
        if (!unique.has(p.userId)) unique.set(p.userId, p);
      }
      const list = [...unique.values()];
      const shown = list.slice(0, 4);
      for (const u of shown) {
        const ringWrap = document.createElement("span");
        ringWrap.className = "topbar-collab-avatar";
        ringWrap.style.borderColor = u.cursorColor;
        ringWrap.title = `${u.displayName} (@${u.handle})`;
        ringWrap.append(createAvatar(u, "is-xs"));
        avatarRow.append(ringWrap);
      }
      if (list.length > 4) {
        const extra = list.length - 4;
        const more = document.createElement("span");
        more.className = "topbar-collab-more";
        more.title = list.slice(4).map((x) => `@${x.handle}`).join(", ");
        const num = document.createElement("span");
        num.textContent = String(extra);
        const plus = document.createElement("span");
        plus.className = "topbar-collab-plus";
        plus.innerHTML = PLUS_ICON;
        more.append(num, plus);
        avatarRow.append(more);
      }
    };
    syncCollabBar = () => renderTopbarAvatars(session?.self ?? null, session?.peers() ?? []);
    syncCollabBar();

    session = new CollabSession({
      width,
      height,
      roomId,
      onStatus: (state, detail) => {
        if (state === "kicked" || state === "deleted") {
          showNote(detail || "Collab session ended");
          collabHooks?.onCollabClosed?.();
        }
      },
      onPeersChanged: (selfPeer, peers) => {
        renderTopbarAvatars(selfPeer, peers);
        syncPeerSelections();
        showLayers();
      },
      onOverlayFrame: () => {
        if (session && collabOverlay) collabOverlay.draw(session.peers());
        collabChat?.syncBubbles(
          (pt) => canvasToScreen(pt),
          (uid) => {
            if (uid === selfAccount.id) return lastCanvasCursor ?? screenCenterOnCanvas();
            const peer = session?.peers().find((p) => p.userId === uid);
            return peer && peer.cursorVisible ? { x: peer.cursorX, y: peer.cursorY } : screenCenterOnCanvas();
          },
        );
      },
      onRemoteLiveStroke: () => {
        showLayers();
      },
      onRemoteRasterPatch: async (meta, bmp) => {
        try {
          if (animator) await animator.applyRemoteRasterPatch(meta, bmp);
          else stack.applyRemoteRasterPatch(meta, bmp);
        } finally {
          bmp.close();
        }
      },
      onRemoteOp: (kind, payload) => {
        if (animator) void animator.applyRemoteOp(kind, payload);
        else stack.applyRemoteOp(kind, payload);
      },
      onNotesLoaded: (notes) => collabNotes?.setNotes(notes),
      onNoteAdded: (note) => collabNotes?.upsertNote(note),
      onNoteMoved: (id, x, y, updatedAt) => collabNotes?.moveNoteLocal(id, x, y, updatedAt),
      onNoteUpdated: (id, text, updatedAt) => collabNotes?.updateNoteLocal(id, text, updatedAt),
      onNoteDeleted: (id) => collabNotes?.removeNoteLocal(id),
      onChatHistory: (msgs) => collabChat?.loadHistory(msgs),
      onChatMessage: (msg) => {
        collabChat?.pushMessage(msg);
        collabChat?.syncBubbles(
          (pt) => canvasToScreen(pt),
          (uid) => {
            if (uid === selfAccount.id) return lastCanvasCursor ?? screenCenterOnCanvas();
            const peer = session?.peers().find((p) => p.userId === uid);
            return peer && peer.cursorVisible ? { x: peer.cursorX, y: peer.cursorY } : screenCenterOnCanvas();
          },
        );
      },
      onMembersChanged: () => syncCollabBar(),
      onErrorNotice: (msg) => showNote(msg),
    });

    // Periodic server snapshot sync (every 12s when edits happen) so joiners see fresh canvas
    const snapInterval = window.setInterval(() => {
      if (signal.aborted || !collabDirtySnapshot || painter.busy()) return;
      collabDirtySnapshot = false;
      animator?.flush(false);
      stack.save(false);
      const latest = loadItems().filter(isDrawing).find((d) => d.id === drawing.id);
      if (latest) {
        void uploadCollabSnapshot(roomId, latest)
          .then(() => session?.notifySnapshotSaved())
          .catch(() => {
            collabDirtySnapshot = true;
          });
      }
    }, 12_000);

    // Lightweight timer keeping cursor speech bubbles gliding & fading smoothly even when idle
    const bubbleInterval = window.setInterval(() => {
      if (signal.aborted) return;
      collabChat?.syncBubbles(
        (pt) => canvasToScreen(pt),
        (uid) => {
          if (uid === selfAccount.id) return lastCanvasCursor ?? screenCenterOnCanvas();
          const peer = session?.peers().find((p) => p.userId === uid);
          return peer && peer.cursorVisible ? { x: peer.cursorX, y: peer.cursorY } : screenCenterOnCanvas();
        },
      );
    }, 50);

    signal.addEventListener("abort", () => {
      window.clearInterval(snapInterval);
      window.clearInterval(bubbleInterval);
    });
  }

  const importImageAsLayer = () => {
    if (!stack.canAdd()) return showNote("Maximum layers reached");
    void pickImages().then(async (files) => {
      const file = files[0];
      if (!file) return;
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        const fit = Math.min(width / bitmap.width, height / bitmap.height, 1);
        const w = Math.max(1, Math.round(bitmap.width * fit));
        const h = Math.max(1, Math.round(bitmap.height * fit));
        stack.addPicture(
          (ctx) => ctx.drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h),
          100,
          file.name.replace(/\.[^.]+$/, "").slice(0, 24) || "Imported",
        );
        bitmap.close();
        showNote("Imported as layer");
      } catch {
        showNote("Couldn't import that picture");
      }
    });
  };

  return {
    element,
    openExport,
    fitView: () => {
      pan = { x: 0, y: 0 };
      angle = 0;
      zoomTo(fitScale);
    },
    saveNow: () => {
      stack.save(true);
      animator?.flush(false);
      showNote("Saved");
    },
    undo,
    redo,
    canUndo: () => stack.canUndo() || Boolean(animator?.canUndo()),
    canRedo: () => stack.canRedo() || Boolean(animator?.canRedo()),
    cutLayer: () => {
      if (!clipboardReady()) return;
      const layer = stack.active();
      if (!layer || layer.reference) return;
      copyLayer();
      if (stack.clearActive(selection.state())) showNote("Cut to clipboard");
    },
    copyLayer,
    pasteLayer: () => void pasteLayer().catch(() => showNote("Couldn't paste")),
    clearLayerOrSelection: () => {
      if (!clipboardReady()) return;
      if (stack.clearActive(selection.state())) {
        showNote(selection.active() ? "Selection cleared" : "Layer cleared");
      }
    },
    newLayer: () => stack.add(),
    duplicateLayer: () => {
      if (stack.duplicateActive()) showNote("Layer duplicated");
    },
    deleteLayer: () => stack.remove(),
    mergeDown: () => stack.merge(-1),
    mergeUp: () => stack.merge(1),
    mirrorLayer: (axis) => stack.mirror(axis),
    selectAll: () => {
      lasso.selectAll();
      tools.selectTool("lasso");
    },
    deselect: () => lasso.deselect(),
    hasSelection: () => selection.active(),
    selectTool: (tool) => tools.selectTool(tool),
    openFx,
    importImageAsLayer,
    zoomBy: (factor) => zoomTo(scale * factor),
    actualSize: () => zoomTo(1),
    rotateBy: (degrees) => rotateTo(angle + degrees),
    resetRotation: () => rotateTo(0),
    toggleFlipView: () => {
      viewFlipped = !viewFlipped;
      layout();
    },
    isViewFlipped: () => viewFlipped,
    cycleBackground: () => {
      const choices = ["white", "light", "dark"];
      stack.setBackground(choices[(choices.indexOf(stack.background()) + 1) % choices.length]);
    },
    toggleOnion: () => timeline?.toggleOnion(),
    hasAnimation: () => Boolean(animator),
    toggleToolsPanel: () => tools.togglePanel(),
    toggleLibrary: () => tools.toggleLibrary(),
    toggleLayersPanel: () => layerPanel.setShown(layerPanel.panel.hidden === true),
    toggleAssistPanel: () => assistControls.toggleOpen(),
    toggleFocusMode: () => {
      const show = settings.panelHidden && settings.layersHidden;
      if (settings.panelHidden === show) tools.togglePanel();
      layerPanel.setShown(show);
      if (!show) assistControls.setOpen(false);
    },
    resetWorkspace: () => {
      updateSettings((d) => {
        d.appearance.showViewBar = true;
        d.workspace.showTimeline = true;
      });
      if (tools.panel.hidden) tools.togglePanel();
      if (layerPanel.panel.hidden) layerPanel.setShown(true);
      assistControls.setOpen(false);
      viewFlipped = false;
      pan = { x: 0, y: 0 };
      angle = 0;
      zoomTo(fitScale);
    },
    panelsState: () => ({
      tools: !tools.panel.hidden,
      library: tools.libraryOpen(),
      layers: !layerPanel.panel.hidden,
      assist: assistControls.isOpen(),
      focus: Boolean(tools.panel.hidden && layerPanel.panel.hidden),
      onion: onionSettings.on,
    }),
    layerState: () => ({
      canAdd: stack.canAdd(),
      canMergeDown: stack.canMerge(-1),
      canMergeUp: stack.canMerge(1),
      canDelete: stack.layers().length > 1,
      count: stack.layers().length,
    }),
    infoSummary: () => ({
      layers: stack.layers().length,
      timeMs: drawing.timeMs ?? 0,
      background: stack.background(),
      activeLayer: stack.active()?.name ?? "",
    }),
    collabBar,
    dispose: () => {
      listeners.abort();
      unsubscribeSettings();
      resize.disconnect();
      player.stop();
      painter.end();
      textTool.deactivate(); // keeps what was typed
      transform.cancel(); // leaving without confirming keeps the original
      timeline?.dispose();
      if (animator) animator.dispose();
      else stack.save(true);
      if (drawing.collab && collabDirtySnapshot) {
        const latest = loadItems().filter(isDrawing).find((d) => d.id === drawing.id);
        if (latest) void uploadCollabSnapshot(drawing.collab.roomId, latest).catch(() => {});
      }
      session?.dispose();
      collabOverlay?.dispose();
      collabNotes?.dispose();
      collabChat?.dispose();
      stopTimer();
    },
  };
}
