// The layers of the drawing being edited, what can be done with them, and saving them.
import {
  blankImage,
  isTransparent,
  newId,
  setDrawingContent,
  type Drawing,
  type SavedLayer,
} from "./drawings";
import { getSettings } from "./appSettings";
import type { Rect } from "./brushEngine";
import {
  canvasToPngBlob,
  clearRecoveryCheckpoint,
  reportSaveStatus,
  writeRecoveryCheckpoint,
} from "./crashRecovery";
import { applyMaskBlend } from "./fxShared";
import { createHistory, pixelStep, type History, type Step } from "./history";
import { drawLayersComposite, type BlendMode } from "./layerBlend";
import { drawText, layOutText, type TextData } from "./textRender";
import { createRecorder } from "./timelapse";

/** Quiet time after a change before the drawing is saved. */
const SAVE_DELAY = 1500;
/** Hard ceiling during continuous painting so strokes always checkpoint within ~2s. */
const MAX_AUTOSAVE_WAIT = 2200;
/** Fast recovery journal interval after edits settle briefly. */
const RECOVERY_DELAY = 420;
/** How long changes like sliding an opacity settle before they are recorded. */
const RECORD_DELAY = 400;
/** Every layer is a full-size picture in memory, so big canvases get fewer. */
const LAYER_MEMORY = 768 * 1024 * 1024;
const MAX_LAYERS = 50;

export interface Layer {
  readonly id: string;
  name: string;
  visible: boolean;
  /** Percent. */
  opacity: number;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  /** The saved form of its pixels, or null if they changed since. */
  encoded: string | null;
  /** Goes up each time its pixels change. */
  version: number;
  /** Set on text layers. Their picture is drawn from this, and can't be painted on. */
  text?: TextData;
  /** Something to trace over, such as a video, which onion skins leave out. */
  reference?: boolean;
  /** Animation background layer: kept with its artwork when creating new frames. */
  backgroundLayer?: boolean;
  /** How this layer's colors combine with layers beneath it. */
  blend?: BlendMode;
  /** Locks transparent pixels so strokes only recolor existing paint. */
  alphaLock?: boolean;
  /** Clips this layer's visible area strictly to the unclipped base layer beneath it. */
  clipped?: boolean;
}

/** One frame of an animation, unpacked: its layers and what can be undone on them. */
export interface FrameState {
  layers: Layer[];
  activeId: string;
  history: History;
}

/** For animations, which look after saving their frames themselves. */
export interface FrameKeeper {
  changed: () => void;
  flush: (immediate?: boolean) => void;
}

/** The layers and one layer's words, from before a change, for undoing it. */
export interface TextState {
  layers: Layer[];
  activeId: string;
  text?: TextData;
}

const textName = (text: TextData) => text.content.trim().split("\n")[0].slice(0, 18) || "Text";

export interface LayerCollabBridge {
  frameId: () => string;
  currentSeq: () => number;
  preservePeerEdits: (
    ctx: CanvasRenderingContext2D,
    layerId: string,
    frameId: string,
    area: Rect,
    afterSeq: number,
  ) => void;
  recordRemotePatchDelta: (
    seq: number,
    actorId: string,
    layerId: string,
    frameId: string,
    x: number,
    y: number,
    width: number,
    height: number,
    before: ImageData,
    after: ImageData,
  ) => void;
  sendRasterPatch: (layer: Layer, frameId: string, area: Rect) => void;
  sendOp: (kind: string, payload: Record<string, unknown>) => void;
}

export type LayerStack = ReturnType<typeof createLayerStack>;

/** `onChange` runs after anything about the layers or background changes. */
export function createLayerStack(
  drawing: Drawing,
  onChange: () => void,
  isBusy: () => boolean,
  /** Given for animations: the stack then holds one frame at a time. */
  keeper?: FrameKeeper,
  collab?: LayerCollabBridge,
) {
  const { width, height } = drawing;
  let history = createHistory();
  const capLayers = () => {
    const override = getSettings().performance.maxLayersOverride;
    return override > 0
      ? override
      : Math.max(2, Math.min(MAX_LAYERS, Math.floor(LAYER_MEMORY / (width * height * 4))));
  };

  const createCanvas = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! };
  };

  /** Bottom first. Replaced rather than edited, so undo can keep the old list. */
  let layers: Layer[] = [];
  let activeId = "";
  let background = drawing.background ?? "white";
  // Nothing can be changed or saved until every layer has loaded,
  // or the drawing could be replaced by a blank one.
  let ready = false;
  let dirty = false;
  let timer = 0;
  let maxWaitTimer = 0;
  let recoveryTimer = 0;
  /** Counts changes, so a save that was overtaken can tell. */
  let changes = 0;
  let saving = false;
  let remoteApplying = false;
  let opacityTimer = 0;
  let textTimer = 0;
  const cachedBlobs = new WeakMap<Layer, { version: number; blob: Promise<Blob> }>();

  const fullArea = (): Rect => ({ x: 0, y: 0, width, height });
  const metaOf = (layer: Layer) => ({
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    opacity: layer.opacity,
    blend: layer.blend,
    alphaLock: layer.alphaLock,
    clipped: layer.clipped,
    backgroundLayer: layer.backgroundLayer,
    reference: layer.reference,
    text: layer.text,
  });

  const nextName = () => {
    const numbers = layers.map((layer) => Number(/^Layer (\d+)$/.exec(layer.name)?.[1] ?? 0));
    return `Layer ${Math.max(0, ...numbers) + 1}`;
  };

  const createLayer = (details: Partial<SavedLayer> = {}): Layer => ({
    id: details.id ?? newId(),
    name: details.name ?? nextName(),
    visible: details.visible ?? true,
    opacity: details.opacity ?? 100,
    encoded: details.image ?? null,
    version: 0,
    text: details.text,
    reference: details.reference,
    backgroundLayer: details.backgroundLayer,
    blend: details.blend,
    alphaLock: details.alphaLock,
    clipped: details.clipped,
    ...createCanvas(),
  });

  const active = () => layers.find((layer) => layer.id === activeId);

  /** The visible layers as one picture, of the whole drawing or a part of it. */
  const composite = (
    area: Rect = { x: 0, y: 0, width, height },
    withBackground = true,
    includeReference = true,
  ) => {
    const canvas = document.createElement("canvas");
    canvas.width = area.width;
    canvas.height = area.height;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    if (withBackground && !isTransparent(background)) {
      context.fillStyle = background === "white" ? "#ffffff" : background;
      context.fillRect(0, 0, area.width, area.height);
    }
    drawLayersComposite(
      context,
      layers.map((layer) => ({
        visible: layer.visible && (includeReference || !layer.reference),
        opacity: layer.opacity,
        blend: layer.blend,
        clipped: layer.clipped,
        source: layer.canvas,
      })),
      area.width,
      area.height,
      area,
    );
    return { canvas, context };
  };

  // The timelapse. A stroke is recorded the moment it ends; other changes once they
  // settle, as the whole picture.
  const recorder = createRecorder(drawing.id, width, height, (area) => composite(area).canvas);
  let unrecorded = false;
  let recordTimer = 0;
  const recordWhole = () => {
    window.clearTimeout(recordTimer);
    if (!unrecorded) return;
    if (isBusy()) {
      recordTimer = window.setTimeout(recordWhole, RECORD_DELAY);
      return;
    }
    unrecorded = false;
    recorder.capture();
  };
  const recordChange = (area?: Rect) => {
    if (area && !unrecorded) return recorder.capture(area);
    unrecorded = true;
    window.clearTimeout(recordTimer);
    if (area) recordWhole();
    else recordTimer = window.setTimeout(recordWhole, RECORD_DELAY);
  };

  const store = (image: string) => {
    dirty = false;
    window.clearTimeout(maxWaitTimer);
    maxWaitTimer = 0;
    window.clearTimeout(recoveryTimer);
    recoveryTimer = 0;
    const savedAtChanges = changes;
    const savePromise = setDrawingContent(drawing.id, {
      image,
      layers: layers.map((layer) => {
        const {
          id,
          name,
          visible,
          opacity,
          encoded,
          text,
          reference,
          backgroundLayer,
          blend,
          alphaLock,
          clipped,
        } = layer;
        return {
          id,
          name,
          visible,
          opacity,
          image: encoded!,
          text,
          reference,
          backgroundLayer,
          blend,
          alphaLock,
          clipped,
        };
      }),
      background,
      activeLayer: activeId,
    });
    void savePromise.then(() => {
      if (changes === savedAtChanges && !dirty) {
        void clearRecoveryCheckpoint(drawing.id);
        reportSaveStatus("saved");
      }
    });
  };

  /** Saves this instant, for when the canvas is being left. It stalls briefly. */
  let probe: CanvasRenderingContext2D | null = null;
  /** The colour seen at a canvas pixel, or null where there is nothing. */
  const colourAt = (x: number, y: number): string | null => {
    if (!ready || x < 0 || y < 0 || x >= width || y >= height) return null;
    if (!probe) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      probe = canvas.getContext("2d", { willReadFrequently: true })!;
    }
    probe.clearRect(0, 0, 1, 1);
    probe.globalAlpha = 1;
    if (!isTransparent(background)) {
      probe.fillStyle = background === "white" ? "#ffffff" : background;
      probe.fillRect(0, 0, 1, 1);
    }
    for (const layer of layers) {
      if (!layer.visible) continue;
      probe.globalAlpha = layer.opacity / 100;
      probe.drawImage(layer.canvas, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1);
    }
    const [r, g, b, alpha] = probe.getImageData(0, 0, 1, 1).data;
    if (!alpha) return null;
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  };

  /** Writes an incremental dirty-layer checkpoint to `vivid-recovery` so crashes don't lose work. */
  const checkpointRecovery = async (synchronous = false) => {
    window.clearTimeout(recoveryTimer);
    recoveryTimer = 0;
    if (!ready || !dirty || keeper) return;
    try {
      const snaps = await Promise.all(
        layers.map(async (layer) => {
          let cached = cachedBlobs.get(layer);
          if (!cached || cached.version !== layer.version) {
            const p = canvasToPngBlob(layer.canvas, synchronous);
            cached = { version: layer.version, blob: p };
            cachedBlobs.set(layer, cached);
          }
          const blob = await cached.blob;
          return {
            id: layer.id,
            name: layer.name,
            visible: layer.visible,
            opacity: layer.opacity,
            text: layer.text,
            reference: layer.reference,
            backgroundLayer: layer.backgroundLayer,
            blend: layer.blend,
            alphaLock: layer.alphaLock,
            clipped: layer.clipped,
            blob,
          };
        }),
      );
      if (!dirty) return;
      await writeRecoveryCheckpoint({
        key: drawing.id,
        drawingId: drawing.id,
        background,
        activeLayer: activeId,
        layers: snaps,
        updatedAt: Date.now(),
        clean: false,
      });
    } catch {
      // ignore if canvas context transiently unavailable
    }
  };

  const save = (immediate = false) => {
    window.clearTimeout(timer);
    window.clearTimeout(maxWaitTimer);
    maxWaitTimer = 0;
    window.clearTimeout(recoveryTimer);
    recoveryTimer = 0;
    // Layers showing something half done mustn't be saved.
    if (keeper) return ready && !isBusy() ? keeper.flush(immediate) : undefined;
    if (ready) recordWhole(); // or leaving would lose the last change from the timelapse
    if (!dirty || isBusy()) return;
    reportSaveStatus("saving");
    changes++; // any save still under way is out of date
    if (immediate) void checkpointRecovery(true);
    // Only layers whose pixels changed are encoded again.
    for (const layer of layers) layer.encoded ??= layer.canvas.toDataURL("image/png");
    store(composite().canvas.toDataURL("image/png"));
  };

  /** Turns a canvas into a data URL without holding up drawing. */
  const encode = (canvas: HTMLCanvasElement) =>
    new Promise<string>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) return reject(new Error("Couldn't encode the picture"));
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      }, "image/png");
    });

  /** The everyday save. Gives up if anything changes while it is working. */
  const saveInBackground = async () => {
    window.clearTimeout(maxWaitTimer);
    maxWaitTimer = 0;
    if (!dirty || saving || isBusy()) return schedule();
    saving = true;
    reportSaveStatus("saving");
    const started = changes;
    try {
      for (const layer of layers) {
        if (layer.encoded !== null) continue;
        const { version } = layer;
        const encoded = await encode(layer.canvas);
        if (layer.version === version) layer.encoded = encoded;
        if (changes !== started) return;
      }
      const image = await encode(composite().canvas);
      if (changes === started && !isBusy()) store(image);
    } catch (error) {
      reportSaveStatus("error");
      console.error(error);
    } finally {
      saving = false;
      if (dirty) schedule();
    }
  };

  /** Saving waits for a pause in the drawing, capped by MAX_AUTOSAVE_WAIT + fast recovery journal. */
  function schedule(): void {
    window.clearTimeout(timer);
    if (dirty) {
      const delay = getSettings().performance.autosaveDelayMs || SAVE_DELAY;
      timer = window.setTimeout(() => void saveInBackground(), delay);
      if (!maxWaitTimer) {
        maxWaitTimer = window.setTimeout(
          () => void saveInBackground(),
          Math.max(delay, MAX_AUTOSAVE_WAIT),
        );
      }
      if (!recoveryTimer) {
        recoveryTimer = window.setTimeout(() => void checkpointRecovery(false), RECOVERY_DELAY);
      }
    }
  }

  const changedFromRemote = () => {
    if (keeper) keeper.changed();
    else {
      dirty = true;
      changes++;
      schedule();
    }
    onChange();
  };

  /** `picture` is false for changes that look the same, like choosing a layer. */
  const changed = (area?: Rect, picture = true, recordPicture = picture) => {
    if (keeper) keeper.changed();
    else {
      dirty = true;
      changes++;
      schedule();
      if (recordPicture) recordChange(area);
    }
    onChange();
  };

  const touch = (layer: Layer) => {
    layer.encoded = null;
    layer.version++;
  };

  const record = (step: Step, recordPicture = true) => {
    history.push(step);
    changed(step.area, true, recordPicture);
  };

  /** Swaps in a new list of layers as one undoable step. */
  const restructure = (
    next: Layer[],
    nextActive: string,
    sync?: { redo: () => void; undo: () => void },
  ) => {
    const before = layers;
    const beforeActive = activeId;
    const apply = (list: Layer[], id: string) => () => {
      layers = list;
      activeId = id;
    };
    const doRedo = () => {
      apply(next, nextActive)();
      if (!remoteApplying && collab) sync?.redo();
    };
    const doUndo = () => {
      apply(before, beforeActive)();
      if (!remoteApplying && collab) sync?.undo();
    };
    doRedo();
    // Layers that left the list are only kept alive by this step.
    const dropped = before.filter((layer) => !next.includes(layer)).length;
    record({ undo: doUndo, redo: doRedo, bytes: dropped * width * height * 4 });
  };

  const flip = (layer: Layer, axis: "horizontal" | "vertical") => {
    const copy = createCanvas();
    copy.context.drawImage(layer.canvas, 0, 0);
    const { context } = layer;
    context.save();
    context.clearRect(0, 0, width, height);
    if (axis === "horizontal") {
      context.translate(width, 0);
      context.scale(-1, 1);
    } else {
      context.translate(0, height);
      context.scale(1, -1);
    }
    context.drawImage(copy.canvas, 0, 0);
    context.restore();
    touch(layer);
  };

  /** Redraws a text layer from its words. */
  const renderText = (layer: Layer) => {
    layer.context.clearRect(0, 0, width, height);
    if (layer.text) {
      drawText(layer.context, layer.text);
      layer.name = textName(layer.text);
    }
    touch(layer);
  };

  /** Records a change to a text layer's words, or to which layers there are, as one step. */
  const recordText = (layer: Layer, before: TextState) => {
    window.clearTimeout(textTimer);
    textTimer = 0;
    const after: TextState = { layers, activeId, text: layer.text };
    const apply = (state: TextState) => () => {
      const prevLen = layers.length;
      layers = state.layers;
      activeId = state.activeId;
      layer.text = state.text;
      if (state.text) renderText(layer);
      if (!remoteApplying && collab) {
        const fId = collab.frameId();
        const stillIn = layers.includes(layer);
        if (!stillIn) {
          collab.sendOp("layer_remove", { frameId: fId, layerId: layer.id });
        } else if (prevLen < layers.length) {
          collab.sendOp("layer_add", {
            frameId: fId,
            index: layers.indexOf(layer),
            layer: metaOf(layer),
          });
        } else {
          collab.sendOp("text_set", {
            frameId: fId,
            layerId: layer.id,
            text: layer.text,
            name: layer.name,
          });
        }
      }
    };
    if (!remoteApplying && collab) {
      collab.sendOp("text_set", {
        frameId: collab.frameId(),
        layerId: layer.id,
        text: layer.text,
        name: layer.name,
      });
    }
    record({ undo: apply(before), redo: apply(after), bytes: width * height * 4 });
  };

  /** Where text ends up when the whole layer is mirrored. */
  const mirrorText = (text: TextData, axis: "horizontal" | "vertical"): TextData => {
    const { box } = layOutText(text);
    const across = axis === "horizontal";
    const turn = (-text.angle * Math.PI) / 180;
    // The flip is about the box's middle, so the anchor has to move to make up for it.
    const shift = across ? -(box.x * 2 + box.width) : -(box.y * 2 + box.height);
    return {
      ...text,
      x: (across ? width - text.x : text.x) + shift * (across ? Math.cos(turn) : -Math.sin(turn)),
      y: (across ? text.y : height - text.y) + shift * (across ? Math.sin(turn) : Math.cos(turn)),
      angle: -text.angle,
      flipX: across ? !text.flipX : text.flipX,
      flipY: across ? text.flipY : !text.flipY,
    };
  };

  /** The layer the active one would merge with: 1 is above, -1 below. */
  const mergeTarget = (direction: 1 | -1) => {
    const current = active();
    const other = current && layers[layers.indexOf(current) + direction];
    // Hidden layers and reference layers don't merge, so nothing unseen is lost or mixed.
    return current?.visible && other?.visible && !current.reference && !other.reference
      ? other
      : null;
  };

  const loadPicture = (layer: Layer, source: string) =>
    new Promise<void>((resolve, reject) => {
      if (!source) return resolve();
      const image = new Image();
      image.onload = () => {
        layer.context.drawImage(image, 0, 0, width, height);
        resolve();
      };
      image.onerror = () => reject(new Error(`Couldn't load ${layer.name}`));
      image.src = source;
    });

  const load = async () => {
    let loaded: [Layer, string][];
    if (drawing.layers?.length) {
      loaded = drawing.layers.map((saved) => [createLayer(saved), saved.image]);
    } else {
      // Made before layers: its picture becomes the first one, unless it is just blank.
      const blank = drawing.image === blankImage(width, height);
      const layer = createLayer({ name: "Layer 1" });
      loaded = [[layer, blank ? "" : drawing.image]];
      layer.encoded = blank ? "" : null;
    }
    await Promise.all(loaded.map(([layer, source]) => loadPicture(layer, source)));
    layers = loaded.map(([layer]) => layer);
    const saved = layers.find((layer) => layer.id === drawing.activeLayer);
    activeId = (saved ?? layers[layers.length - 1]).id;
    ready = true;
    recorder.start();
    onChange();
  };
  // An animation hands over its frames one at a time instead.
  if (!keeper) load().catch(console.error);

  return {
    width,
    height,
    get maxLayers() {
      return capLayers();
    },
    isAnimation: Boolean(keeper),
    layers: () => layers,
    active,
    background: () => background,
    composite,
    colourAt,
    ready: () => ready,

    // ---- Animation frames ----

    /** A new layer of the right size, not yet in the stack. */
    makeLayer: (details: Partial<SavedLayer>): Layer =>
      createLayer({ name: "Layer 1", ...details }),
    makeState: (list: Layer[], active: string): FrameState => ({
      layers: list,
      activeId: list.some((layer) => layer.id === active) ? active : list[list.length - 1].id,
      history: createHistory(),
    }),
    /** What is in the stack now, to be put back later with `attach`. */
    detach: (): FrameState => ({ layers, activeId, history }),
    /** Swaps another frame in, along with its own undo history. */
    attach: (state: FrameState) => {
      ({ layers, activeId, history } = state);
      ready = true;
      onChange();
    },

    select: (id: string) => {
      if (id === activeId) return;
      activeId = id;
      changed(undefined, false);
    },
    add: () => {
      const current = active();
      if (!current || layers.length >= capLayers()) return;
      const layer = createLayer();
      const next = [...layers];
      const idx = layers.indexOf(current) + 1;
      next.splice(idx, 0, layer); // just above the active one
      restructure(next, layer.id, {
        redo: () =>
          collab?.sendOp("layer_add", {
            frameId: collab.frameId(),
            index: layers.indexOf(layer),
            layer: metaOf(layer),
          }),
        undo: () =>
          collab?.sendOp("layer_remove", {
            frameId: collab.frameId(),
            layerId: layer.id,
          }),
      });
    },
    /** Whether another layer can be added. */
    canAdd: () => ready && layers.length < capLayers(),
    /** Adds a layer above the active one with something already on it, as one step. */
    addPicture: (draw: (context: CanvasRenderingContext2D) => void, opacity: number, customName?: string) => {
      const current = active();
      if (!current || layers.length >= capLayers()) return;
      const layer = createLayer({ opacity, ...(customName ? { name: customName } : {}) });
      draw(layer.context);
      const next = [...layers];
      next.splice(layers.indexOf(current) + 1, 0, layer);
      restructure(next, layer.id, {
        redo: () => {
          if (!collab) return;
          const fId = collab.frameId();
          collab.sendOp("layer_add", {
            frameId: fId,
            index: layers.indexOf(layer),
            layer: metaOf(layer),
          });
          collab.sendRasterPatch(layer, fId, fullArea());
        },
        undo: () =>
          collab?.sendOp("layer_remove", {
            frameId: collab.frameId(),
            layerId: layer.id,
          }),
      });
    },
    duplicateActive: (): boolean => {
      const current = active();
      if (!current || layers.length >= capLayers()) return false;
      const layer = createLayer({
        name: `${current.name} copy`.slice(0, 24),
        visible: current.visible,
        opacity: current.opacity,
        blend: current.blend,
        alphaLock: current.alphaLock,
        clipped: current.clipped,
        backgroundLayer: current.backgroundLayer,
        text: current.text ? { ...current.text } : undefined,
      });
      layer.context.drawImage(current.canvas, 0, 0);
      const next = [...layers];
      next.splice(layers.indexOf(current) + 1, 0, layer);
      restructure(next, layer.id, {
        redo: () => {
          if (!collab) return;
          const fId = collab.frameId();
          collab.sendOp("layer_add", {
            frameId: fId,
            index: layers.indexOf(layer),
            layer: metaOf(layer),
          });
          if (!layer.text) collab.sendRasterPatch(layer, fId, fullArea());
        },
        undo: () =>
          collab?.sendOp("layer_remove", {
            frameId: collab.frameId(),
            layerId: layer.id,
          }),
      });
      return true;
    },
    clearActive: (mask?: Uint8Array | null): boolean => {
      const current = active();
      if (!current || current.reference) return false;
      const area = { x: 0, y: 0, width, height };
      const before = current.context.getImageData(0, 0, width, height);
      const beforeText = current.text;
      if (mask) {
        const cur = current.context.getImageData(0, 0, width, height);
        const d = cur.data;
        for (let i = 0; i < mask.length; i++) {
          const factor = (255 - mask[i]) / 255;
          if (factor < 1) {
            const k = i * 4;
            d[k + 3] = Math.round(d[k + 3] * factor);
            if (d[k + 3] === 0) d[k] = d[k + 1] = d[k + 2] = 0;
          }
        }
        current.context.putImageData(cur, 0, 0);
      } else {
        current.context.clearRect(0, 0, width, height);
      }
      current.text = undefined;
      const step = pixelStep(current.context, area, before);
      const afterText = undefined;
      const fId = collab?.frameId() ?? "";
      const baseSeq = collab?.currentSeq() ?? 0;
      const undo = () => {
        touch(current);
        step.undo();
        current.text = beforeText;
        if (collab && !remoteApplying) {
          collab.preservePeerEdits(current.context, current.id, fId, area, baseSeq);
          if (beforeText) {
            collab.sendOp("text_set", {
              frameId: fId,
              layerId: current.id,
              text: beforeText,
              name: current.name,
            });
          } else {
            collab.sendRasterPatch(current, fId, area);
          }
        }
      };
      const redo = () => {
        touch(current);
        step.redo();
        current.text = afterText;
        if (collab && !remoteApplying) {
          collab.preservePeerEdits(current.context, current.id, fId, area, baseSeq);
          collab.sendRasterPatch(current, fId, area);
          if (beforeText) {
            collab.sendOp("layer_meta", {
              frameId: fId,
              layerId: current.id,
              patch: { clearText: true },
            });
          }
        }
      };
      touch(current);
      if (collab && !remoteApplying) {
        collab.sendRasterPatch(current, fId, area);
        if (beforeText) {
          collab.sendOp("layer_meta", {
            frameId: fId,
            layerId: current.id,
            patch: { clearText: true },
          });
        }
      }
      record({ undo, redo, bytes: step.bytes, area });
      return true;
    },
    remove: () => {
      const current = active();
      if (!current || layers.length === 1) return;
      const index = layers.indexOf(current);
      const next = layers.filter((layer) => layer !== current);
      restructure(next, next[Math.max(0, index - 1)].id, {
        redo: () =>
          collab?.sendOp("layer_remove", {
            frameId: collab.frameId(),
            layerId: current.id,
          }),
        undo: () => {
          if (!collab) return;
          const fId = collab.frameId();
          collab.sendOp("layer_add", {
            frameId: fId,
            index: layers.indexOf(current),
            layer: metaOf(current),
          });
          if (!current.text) collab.sendRasterPatch(current, fId, fullArea());
        },
      });
    },
    canMerge: (direction: 1 | -1) => mergeTarget(direction) !== null,
    /** Combines the active layer into its neighbour, keeping the picture as it looked. */
    merge: (direction: 1 | -1) => {
      const current = active();
      const target = mergeTarget(direction);
      if (!current || !target) return;
      const [lower, upper] = direction === 1 ? [current, target] : [target, current];
      const result = createLayer({
        name: target.name,
        backgroundLayer: target.backgroundLayer || lower.backgroundLayer,
        blend: lower.blend,
        alphaLock: lower.alphaLock,
        clipped: lower.clipped,
      });
      drawLayersComposite(
        result.context,
        [
          {
            visible: true,
            opacity: lower.opacity,
            blend: "normal",
            clipped: false,
            source: lower.canvas,
          },
          {
            visible: true,
            opacity: upper.opacity,
            blend: upper.blend,
            clipped: Boolean(upper.clipped),
            source: upper.canvas,
          },
        ],
        width,
        height,
      );
      const next = layers.filter((layer) => layer !== upper);
      next[next.indexOf(lower)] = result;
      restructure(next, result.id, {
        redo: () => {
          if (!collab) return;
          const fId = collab.frameId();
          collab.sendOp("layer_merge", {
            frameId: fId,
            removeId: upper.id,
            intoId: lower.id,
            result: metaOf(result),
          });
          collab.sendRasterPatch(result, fId, fullArea());
        },
        undo: () => {
          if (!collab) return;
          const fId = collab.frameId();
          collab.sendOp("layer_unmerge", {
            frameId: fId,
            replaceId: result.id,
            layers: [metaOf(lower), metaOf(upper)],
          });
          if (!lower.text) collab.sendRasterPatch(lower, fId, fullArea());
          if (!upper.text) collab.sendRasterPatch(upper, fId, fullArea());
        },
      });
    },
    mirror: (axis: "horizontal" | "vertical") => {
      const current = active();
      if (!current) return;
      if (current.text) {
        const before = { layers, activeId, text: current.text };
        current.text = mirrorText(current.text, axis);
        renderText(current);
        recordText(current, before);
        return;
      }
      flip(current, axis);
      if (!remoteApplying && collab) {
        collab.sendOp("layer_mirror", {
          frameId: collab.frameId(),
          layerId: current.id,
          axis,
        });
      }
      // Mirroring again puts it back, so there are no pixels to remember.
      const again = () => {
        flip(current, axis);
        if (!remoteApplying && collab) {
          collab.sendOp("layer_mirror", {
            frameId: collab.frameId(),
            layerId: current.id,
            axis,
          });
        }
      };
      record({ undo: again, redo: again, bytes: 0 });
    },

    /** Moves a layer while it is being dragged. Call `endReorder` when it is let go. */
    reorder: (id: string, index: number) => {
      const layer = layers.find((item) => item.id === id);
      if (!layer || layers.indexOf(layer) === index) return;
      const next = layers.filter((item) => item !== layer);
      next.splice(index, 0, layer);
      layers = next;
      onChange();
    },
    endReorder: (before: Layer[]) => {
      const after = layers;
      if (before.every((layer, i) => after[i] === layer)) return;
      layers = before;
      restructure(after, activeId, {
        redo: () =>
          collab?.sendOp("layer_reorder", {
            frameId: collab.frameId(),
            order: after.map((l) => l.id),
          }),
        undo: () =>
          collab?.sendOp("layer_reorder", {
            frameId: collab.frameId(),
            order: before.map((l) => l.id),
          }),
      });
    },

    // These are as easy to change back as to change, so they aren't part of undo.
    setVisible: (layer: Layer, visible: boolean) => {
      layer.visible = visible;
      if (!remoteApplying && collab) {
        collab.sendOp("layer_meta", {
          frameId: collab.frameId(),
          layerId: layer.id,
          patch: { visible },
        });
      }
      changed();
    },
    setOpacity: (opacity: number) => {
      const current = active();
      if (!current) return;
      const clamped = Math.min(100, Math.max(0, Math.round(opacity)));
      current.opacity = clamped;
      if (!remoteApplying && collab) {
        window.clearTimeout(opacityTimer);
        const fId = collab.frameId();
        const lId = current.id;
        opacityTimer = window.setTimeout(() => {
          collab.sendOp("layer_meta", {
            frameId: fId,
            layerId: lId,
            patch: { opacity: clamped },
          });
        }, 45);
      }
      changed();
    },
    setBackgroundLayer: (layer: Layer, on: boolean) => {
      if (layer.reference || Boolean(layer.backgroundLayer) === on) return;
      const before = Boolean(layer.backgroundLayer);
      const apply = (value: boolean) => () => {
        layer.backgroundLayer = value || undefined;
        if (!remoteApplying && collab) {
          collab.sendOp("layer_meta", {
            frameId: collab.frameId(),
            layerId: layer.id,
            patch: { backgroundLayer: Boolean(layer.backgroundLayer) },
          });
        }
      };
      apply(on)();
      record({ undo: apply(before), redo: apply(on), bytes: 0 }, false);
    },
    setBlend: (blend: BlendMode) => {
      const current = active();
      if (!current || (current.blend ?? "normal") === blend) return;
      current.blend = blend === "normal" ? undefined : blend;
      if (!remoteApplying && collab) {
        collab.sendOp("layer_meta", {
          frameId: collab.frameId(),
          layerId: current.id,
          patch: { blend: blend },
        });
      }
      changed();
    },
    setAlphaLock: (on: boolean) => {
      const current = active();
      if (!current || current.reference || current.text || Boolean(current.alphaLock) === on) return;
      current.alphaLock = on || undefined;
      if (!remoteApplying && collab) {
        collab.sendOp("layer_meta", {
          frameId: collab.frameId(),
          layerId: current.id,
          patch: { alphaLock: Boolean(current.alphaLock) },
        });
      }
      changed(undefined, false, false);
    },
    canClip: (layer: Layer | undefined = active()) =>
      Boolean(layer && !layer.reference && (layers.indexOf(layer) > 0 || layer.clipped)),
    setClipped: (on: boolean) => {
      const current = active();
      if (!current || current.reference || Boolean(current.clipped) === on) return;
      if (on && layers.indexOf(current) <= 0) return;
      current.clipped = on || undefined;
      if (!remoteApplying && collab) {
        collab.sendOp("layer_meta", {
          frameId: collab.frameId(),
          layerId: current.id,
          patch: { clipped: Boolean(current.clipped) },
        });
      }
      changed();
    },
    setBackground: (value: string) => {
      background = value;
      if (!remoteApplying && collab) {
        collab.sendOp("bg_set", { frameId: collab.frameId(), background: value });
      }
      changed();
    },

    /** Applies a destructive pixel FX to the active layer or composited visible canvas as 1 undoable step. */
    applyFx: ({
      target,
      transform,
      mask = null,
      createsTransparency = false,
      label = "FX",
    }: {
      target: "layer" | "canvas";
      transform: (source: ImageData) => ImageData;
      mask?: Uint8Array | null;
      createsTransparency?: boolean;
      label?: string;
    }): boolean => {
      if (!ready) return false;

      if (target === "layer") {
        const current = active();
        if (!current || current.reference) return false;
        const beforePixels = current.context.getImageData(0, 0, width, height);
        const beforeText = current.text;
        const beforeBg = background;
        const raw = transform(beforePixels);
        const finalPixels = applyMaskBlend(beforePixels, raw, mask);
        if (current.alphaLock) {
          const bd = beforePixels.data;
          const fd = finalPixels.data;
          for (let i = 0; i < fd.length; i += 4) {
            const a = bd[i + 3];
            if (a === 0) fd[i] = fd[i + 1] = fd[i + 2] = fd[i + 3] = 0;
            else fd[i + 3] = a;
          }
        }
        const editableCount = layers.filter((layer) => !layer.reference).length;
        const afterBg =
          createsTransparency && !current.alphaLock && !isTransparent(beforeBg) && editableCount === 1
            ? "light"
            : beforeBg;

        const put = (side: "before" | "after") => () => {
          current.context.putImageData(side === "before" ? beforePixels : finalPixels, 0, 0);
          current.text = side === "before" ? beforeText : undefined;
          background = side === "before" ? beforeBg : afterBg;
        };
        put("after")();
        const fId = collab?.frameId() ?? "";
        const baseSeq = collab?.currentSeq() ?? 0;
        const area = fullArea();
        const redo = put("after");
        const undo = put("before");
        const step: Step = {
          bytes: width * height * 8,
          undo: () => {
            touch(current);
            undo();
            if (collab && !remoteApplying) {
              collab.preservePeerEdits(current.context, current.id, fId, area, baseSeq);
              collab.sendRasterPatch(current, fId, area);
              if (afterBg !== beforeBg) collab.sendOp("bg_set", { frameId: fId, background: beforeBg });
            }
          },
          redo: () => {
            touch(current);
            redo();
            if (collab && !remoteApplying) {
              collab.preservePeerEdits(current.context, current.id, fId, area, baseSeq);
              collab.sendRasterPatch(current, fId, area);
              if (afterBg !== beforeBg) collab.sendOp("bg_set", { frameId: fId, background: afterBg });
            }
          },
        };
        touch(current);
        if (collab && !remoteApplying) {
          collab.sendRasterPatch(current, fId, area);
          if (afterBg !== beforeBg) collab.sendOp("bg_set", { frameId: fId, background: afterBg });
        }
        record(step);
        return true;
      }

      // Target = "canvas": composite visible non-reference layers + solid paper background,
      // apply the FX cleanly, and merge those visible layers into a single effected result layer.
      const beforeLayers = layers;
      const beforeActive = activeId;
      const beforeBg = background;
      const flat = composite(undefined, true, false);
      const beforePixels = flat.context.getImageData(0, 0, width, height);
      const raw = transform(beforePixels);
      const finalPixels = applyMaskBlend(beforePixels, raw, mask);
      const afterBg = createsTransparency && !isTransparent(beforeBg) ? "light" : beforeBg;

      const visibleEditable = beforeLayers.filter((layer) => layer.visible && !layer.reference);
      const single = visibleEditable.length === 1 ? visibleEditable[0] : undefined;
      const resultLayer = createLayer({
        name: single ? single.name : `${label}`.slice(0, 24),
        backgroundLayer: single?.backgroundLayer,
        blend: single?.blend,
        alphaLock: single?.alphaLock,
        clipped: single?.clipped,
      });
      resultLayer.context.putImageData(finalPixels, 0, 0);
      touch(resultLayer);

      const nextLayers: Layer[] = [];
      let inserted = false;
      const topEditable = visibleEditable[visibleEditable.length - 1];
      for (const layer of beforeLayers) {
        if (layer.visible && !layer.reference) {
          if (layer === topEditable) {
            nextLayers.push(resultLayer);
            inserted = true;
          }
          continue;
        }
        nextLayers.push(layer);
      }
      if (!inserted) nextLayers.push(resultLayer);

      const applyState = (side: "before" | "after") => () => {
        layers = side === "before" ? beforeLayers : nextLayers;
        activeId = side === "before" ? beforeActive : resultLayer.id;
        background = side === "before" ? beforeBg : afterBg;
        if (!remoteApplying && collab) {
          const fId = collab.frameId();
          collab.sendOp("layers_replace_all", {
            frameId: fId,
            layers: layers.map(metaOf),
            background,
          });
          for (const l of layers) {
            if (!l.text) collab.sendRasterPatch(l, fId, fullArea());
          }
        }
      };
      const redo = applyState("after");
      const undo = applyState("before");
      layers = nextLayers;
      activeId = resultLayer.id;
      background = afterBg;
      if (!remoteApplying && collab) {
        const fId = collab.frameId();
        collab.sendOp("layer_fx_merge", {
          frameId: fId,
          removedIds: visibleEditable.map((l) => l.id),
          insertAtId: topEditable?.id ?? "",
          result: metaOf(resultLayer),
          background: afterBg,
        });
        collab.sendRasterPatch(resultLayer, fId, fullArea());
      }
      record({ undo, redo, bytes: width * height * 4 * (1 + visibleEditable.length) });
      return true;
    },

    /** Records an in-progress chunk of an active stroke so timelapse plays strokes drawing live. */
    captureProgress: (area: Rect) => {
      if (keeper || area.width <= 0 || area.height <= 0) return;
      if (unrecorded) {
        unrecorded = false;
        window.clearTimeout(recordTimer);
        recorder.capture();
        return;
      }
      recorder.capture(area);
    },
    /** Call after painting on a layer or layers, with the step that undoes it. */
    painted: (changedLayers: Layer | Layer[], step: Step, recordPicture = true) => {
      const list = Array.isArray(changedLayers) ? changedLayers : [changedLayers];
      list.forEach(touch);
      const area = step.area ?? fullArea();
      const fId = collab?.frameId() ?? "";
      const baseSeq = collab?.currentSeq() ?? 0;
      if (collab && !remoteApplying) {
        for (const l of list) collab.sendRasterPatch(l, fId, area);
      }
      // Wrapped so that undoing also marks the layers as changed without clobbering peers.
      record(
        {
          bytes: step.bytes,
          area: step.area,
          // Marked first, so the step can see a layer's new version.
          undo: () => {
            list.forEach(touch);
            step.undo();
            if (collab && !remoteApplying) {
              for (const l of list) {
                collab.preservePeerEdits(l.context, l.id, fId, area, baseSeq);
                collab.sendRasterPatch(l, fId, area);
              }
            }
          },
          redo: () => {
            list.forEach(touch);
            step.redo();
            if (collab && !remoteApplying) {
              for (const l of list) {
                collab.preservePeerEdits(l.context, l.id, fId, area, baseSeq);
                collab.sendRasterPatch(l, fId, area);
              }
            }
          },
        },
        recordPicture,
      );
    },
    // ---- Text layers ----

    /** The state to hand back to `recordText` after changing a layer's words. */
    textState: (layer?: Layer): TextState => ({ layers, activeId, text: layer?.text }),
    /** Adds a text layer above the active one. Not undoable until `recordText`. */
    addTextLayer: (text: TextData): Layer | null => {
      const current = active();
      if (!current || layers.length >= capLayers()) return null;
      const layer = createLayer({ name: textName(text), text });
      const next = [...layers];
      next.splice(layers.indexOf(current) + 1, 0, layer);
      layers = next;
      activeId = layer.id;
      renderText(layer);
      if (!remoteApplying && collab) {
        collab.sendOp("layer_add", {
          frameId: collab.frameId(),
          index: layers.indexOf(layer),
          layer: metaOf(layer),
        });
      }
      changed();
      return layer;
    },
    /** Shows new words or styling straight away. */
    setText: (layer: Layer, text: TextData) => {
      layer.text = text;
      renderText(layer);
      if (!remoteApplying && collab) {
        window.clearTimeout(textTimer);
        const fId = collab.frameId();
        textTimer = window.setTimeout(() => {
          collab.sendOp("text_set", {
            frameId: fId,
            layerId: layer.id,
            text,
            name: layer.name,
          });
        }, 55);
      }
      changed();
    },
    recordText,
    /** Takes back a text layer that was never given any words. */
    dropTextLayer: (before: TextState) => {
      const dropped = layers.filter((l) => !before.layers.includes(l));
      layers = before.layers;
      activeId = before.activeId;
      if (!remoteApplying && collab) {
        const fId = collab.frameId();
        for (const d of dropped) collab.sendOp("layer_remove", { frameId: fId, layerId: d.id });
      }
      changed();
    },
    /** Deletes a particular layer, leaving an empty one if it was the last. */
    removeLayer: (layer: Layer) => {
      const index = layers.indexOf(layer);
      if (index < 0) return;
      const rest = layers.filter((item) => item !== layer);
      const fallback = rest.length ? null : createLayer({ name: "Layer 1" });
      const next = fallback ? [fallback] : rest;
      restructure(next, next[Math.max(0, index - 1)].id, {
        redo: () =>
          collab?.sendOp("layer_remove", {
            frameId: collab.frameId(),
            layerId: layer.id,
            ...(fallback ? { fallbackLayer: metaOf(fallback) } : {}),
          }),
        undo: () => {
          if (!collab) return;
          const fId = collab.frameId();
          collab.sendOp("layer_add", {
            frameId: fId,
            index: layers.indexOf(layer),
            layer: metaOf(layer),
          });
          if (fallback) collab.sendOp("layer_remove", { frameId: fId, layerId: fallback.id });
          if (!layer.text) collab.sendRasterPatch(layer, fId, fullArea());
        },
      });
    },
    /** If a text layer is active, moves to the nearest layer that can be painted on. */
    selectPaintLayer: () => {
      const current = active();
      if (!current?.text) return;
      const index = layers.indexOf(current);
      const paintable =
        layers.slice(0, index).reverse().find((layer) => !layer.text && !layer.reference) ??
        layers.slice(index + 1).find((layer) => !layer.text && !layer.reference);
      if (paintable) {
        activeId = paintable.id;
        changed(undefined, false);
      }
    },

    /** Remembers something undoable that doesn't change the saved drawing. */
    remember: (step: Step) => {
      history.push(step);
      onChange();
    },
    undo: () => {
      const step = history.undo();
      if (step) changed(step.area);
    },
    redo: () => {
      const step = history.redo();
      if (step) changed(step.area);
    },
    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),
    undoSeq: () => history.undoSeq(),
    redoOrder: () => history.redoOrder(),
    save,

    // ---- Remote Collab Application (Never modifies local Undo History) ----

    applyRemoteRasterPatch: (
      meta: {
        seq: number;
        actorId: string;
        layerId: string;
        frameId: string;
        x: number;
        y: number;
        width: number;
        height: number;
      },
      bitmap: ImageBitmap,
    ) => {
      const layer = layers.find((l) => l.id === meta.layerId);
      if (!layer) return;
      const x = Math.max(0, Math.min(width - 1, meta.x));
      const y = Math.max(0, Math.min(height - 1, meta.y));
      const w = Math.max(0, Math.min(width - x, meta.width));
      const h = Math.max(0, Math.min(height - y, meta.height));
      if (!w || !h) return;
      const before = layer.context.getImageData(x, y, w, h);
      layer.context.clearRect(x, y, w, h);
      layer.context.drawImage(bitmap, x, y, w, h);
      const after = layer.context.getImageData(x, y, w, h);
      collab?.recordRemotePatchDelta(
        meta.seq,
        meta.actorId,
        meta.layerId,
        meta.frameId,
        x,
        y,
        w,
        h,
        before,
        after,
      );
      touch(layer);
      changedFromRemote();
    },

    applyRemoteOp: (kind: string, payload: Record<string, unknown>) => {
      remoteApplying = true;
      try {
        if (kind === "layer_add") {
          const raw = payload.layer as Partial<SavedLayer> | undefined;
          if (!raw?.id || layers.some((l) => l.id === raw.id)) return;
          const layer = createLayer(raw);
          if (layer.text) renderText(layer);
          const idx = Math.max(0, Math.min(layers.length, Number(payload.index ?? layers.length)));
          const next = [...layers];
          next.splice(idx, 0, layer);
          layers = next;
          changedFromRemote();
        } else if (kind === "layer_remove") {
          const removeId = String(payload.layerId ?? "");
          const fallback = payload.fallbackLayer as Partial<SavedLayer> | undefined;
          let next = layers.filter((l) => l.id !== removeId);
          if (next.length === 0) {
            next = [createLayer(fallback ?? { name: "Layer 1" })];
          }
          layers = next;
          if (!layers.some((l) => l.id === activeId)) {
            activeId = layers[layers.length - 1].id;
          }
          changedFromRemote();
        } else if (kind === "layer_merge") {
          const removeId = String(payload.removeId ?? "");
          const intoId = String(payload.intoId ?? "");
          const rawRes = payload.result as Partial<SavedLayer> | undefined;
          const lower = layers.find((l) => l.id === intoId);
          const upper = layers.find((l) => l.id === removeId);
          const result = createLayer(rawRes ?? { id: intoId, name: lower?.name ?? "Merged" });
          if (lower && upper) {
            drawLayersComposite(
              result.context,
              [
                { visible: true, opacity: lower.opacity, blend: "normal", clipped: false, source: lower.canvas },
                { visible: true, opacity: upper.opacity, blend: upper.blend, clipped: Boolean(upper.clipped), source: upper.canvas },
              ],
              width,
              height,
            );
          }
          let next = layers.filter((l) => l.id !== removeId);
          const pos = next.findIndex((l) => l.id === intoId);
          if (pos >= 0) next[pos] = result;
          else next.push(result);
          layers = next;
          if (!layers.some((l) => l.id === activeId)) activeId = result.id;
          changedFromRemote();
        } else if (kind === "layer_unmerge") {
          const replaceId = String(payload.replaceId ?? "");
          const list = (payload.layers as Partial<SavedLayer>[] | undefined) ?? [];
          const made = list.map((m) => createLayer(m));
          if (!made.length) return;
          const idx = layers.findIndex((l) => l.id === replaceId);
          const next = layers.filter((l) => l.id !== replaceId);
          next.splice(idx >= 0 ? idx : next.length, 0, ...made);
          layers = next;
          if (!layers.some((l) => l.id === activeId)) activeId = made[0].id;
          changedFromRemote();
        } else if (kind === "layer_fx_merge") {
          const removedIds = new Set((payload.removedIds as string[] | undefined) ?? []);
          const rawRes = payload.result as Partial<SavedLayer> | undefined;
          if (!rawRes?.id) return;
          const result = createLayer(rawRes);
          const next: Layer[] = [];
          let inserted = false;
          const insertAtId = String(payload.insertAtId ?? "");
          for (const l of layers) {
            if (removedIds.has(l.id)) {
              if (l.id === insertAtId) {
                next.push(result);
                inserted = true;
              }
              continue;
            }
            next.push(l);
          }
          if (!inserted) next.push(result);
          layers = next;
          if (typeof payload.background === "string") background = payload.background;
          if (!layers.some((l) => l.id === activeId)) activeId = result.id;
          changedFromRemote();
        } else if (kind === "layers_replace_all") {
          const rawList = (payload.layers as Partial<SavedLayer>[] | undefined) ?? [];
          if (!rawList.length) return;
          const byId = new Map(layers.map((l) => [l.id, l]));
          layers = rawList.map((m) => {
            const existing = m.id ? byId.get(m.id) : undefined;
            if (existing) {
              existing.visible = m.visible ?? existing.visible;
              existing.opacity = m.opacity ?? existing.opacity;
              existing.blend = m.blend;
              existing.alphaLock = m.alphaLock;
              existing.clipped = m.clipped;
              existing.backgroundLayer = m.backgroundLayer;
              if (m.text) {
                existing.text = m.text;
                renderText(existing);
              }
              return existing;
            }
            const created = createLayer(m);
            if (created.text) renderText(created);
            return created;
          });
          if (typeof payload.background === "string") background = payload.background;
          if (!layers.some((l) => l.id === activeId)) activeId = layers[layers.length - 1].id;
          changedFromRemote();
        } else if (kind === "layer_reorder") {
          const order = (payload.order as string[] | undefined) ?? [];
          const byId = new Map(layers.map((l) => [l.id, l]));
          const next: Layer[] = [];
          for (const id of order) {
            const l = byId.get(id);
            if (l) {
              next.push(l);
              byId.delete(id);
            }
          }
          for (const leftover of byId.values()) next.push(leftover);
          layers = next;
          onChange();
        } else if (kind === "layer_meta") {
          const layer = layers.find((l) => l.id === payload.layerId);
          const patch = payload.patch as Record<string, unknown> | undefined;
          if (!layer || !patch) return;
          if (typeof patch.visible === "boolean") layer.visible = patch.visible;
          if (typeof patch.opacity === "number") layer.opacity = patch.opacity;
          if ("blend" in patch) {
            layer.blend = patch.blend === "normal" || !patch.blend ? undefined : (patch.blend as BlendMode);
          }
          if (typeof patch.alphaLock === "boolean") layer.alphaLock = patch.alphaLock || undefined;
          if (typeof patch.clipped === "boolean") layer.clipped = patch.clipped || undefined;
          if (typeof patch.backgroundLayer === "boolean") {
            layer.backgroundLayer = patch.backgroundLayer || undefined;
          }
          if (typeof patch.name === "string") layer.name = patch.name;
          if (patch.clearText) layer.text = undefined;
          changedFromRemote();
        } else if (kind === "layer_mirror") {
          const layer = layers.find((l) => l.id === payload.layerId);
          const axis = payload.axis === "vertical" ? "vertical" : "horizontal";
          if (!layer) return;
          flip(layer, axis);
          changedFromRemote();
        } else if (kind === "bg_set" && typeof payload.background === "string") {
          background = payload.background;
          changedFromRemote();
        } else if (kind === "text_set") {
          let layer = layers.find((l) => l.id === payload.layerId);
          const textData = payload.text as TextData | undefined;
          if (!layer && payload.layerId && textData) {
            layer = createLayer({ id: String(payload.layerId), name: String(payload.name ?? "Text"), text: textData });
            layers = [...layers, layer];
          }
          if (!layer) return;
          layer.text = textData;
          if (textData) renderText(layer);
          changedFromRemote();
        }
      } finally {
        remoteApplying = false;
      }
    },
  };
}
