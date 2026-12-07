// Runs an animation on the canvas: which frame is in the layer stack, saving them, and
// everything that can be done to the timeline.
import {
  composeFrame,
  copiedFrames,
  copyFrames,
  createCanvas,
  encode,
  fitted,
  keepOnly,
  loadFrame,
  piecesOf,
  saveFrame,
  THUMB_WIDTH,
  type FrameRecord,
  type Piece,
  type StoredLayer,
} from "./animationStore";
import { isTransparent, newId, updateAnimation, type AnimationInfo, type Drawing } from "./drawings";
import { getSettings } from "./appSettings";
import {
  blobToDataUrlSafe,
  checkpointKey,
  clearRecoveryCheckpoint,
  reportSaveStatus,
  writeRecoveryCheckpoint,
} from "./crashRecovery";
import { nextEditSeq, nextUndoOrder } from "./history";
import { showNote } from "./imageExport";
import { drawLayersComposite } from "./layerBlend";
import type { FrameState, Layer, LayerStack } from "./layerStack";
import { drawText } from "./textRender";

/** Quiet time after a change before the frame is saved. */
const SAVE_DELAY = 1200;
/** Roughly how much memory unpacked frames may take. */
const FRAME_MEMORY = 640 * 1024 * 1024;

export const FPS_RANGE: [number, number] = [1, 60];

function dataUrlBlob(url: string): Blob {
  const [head, body] = url.split(",");
  const mime = /:(.*?);/.exec(head)?.[1] ?? "image/png";
  const raw = atob(body);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export interface AnimatorCollabBridge {
  sendOp: (kind: string, payload: Record<string, unknown>) => void;
  sendRasterPatch: (
    layer: Layer,
    frameId: string,
    area: { x: number; y: number; width: number; height: number },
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
}

export interface AnimatorOptions {
  drawing: Drawing;
  stack: () => LayerStack;
  /** Whether a stroke or transform is under way, so the frame mustn't change. */
  busy: () => boolean;
  /** Called before leaving a frame, to finish anything in hand. */
  beforeLeave: () => void;
  /** Called after anything about the timeline changes. */
  onTimeline: () => void;
  /** Called with a frame's id when its small picture changes. */
  onThumb: (id: string) => void;
  collab?: AnimatorCollabBridge;
}

export type Animator = ReturnType<typeof createAnimator>;

export function createAnimator(options: AnimatorOptions) {
  const { drawing, stack, busy, beforeLeave, onTimeline, onThumb, collab } = options;
  const { width, height } = drawing;
  const source = drawing.animation!;
  const info: AnimationInfo = { ...source, frames: source.frames.map((f) => ({ ...f })) };
  if (!info.frames.some((frame) => frame.id === info.current)) info.current = info.frames[0].id;

  /** Unpacked frames, the longest unused first. */
  const unpacked = new Map<string, FrameState>();
  /** The compressed form of each layer, and the version of it that form shows. */
  const packed = new WeakMap<Layer, { version: number; blob: Promise<Blob> }>();
  const thumbs = new Map<string, string>();
  const dirty = new Set<string>();
  let timer = 0;
  let maxWaitTimer = 0;
  let recoveryTimer = 0;
  /** Frames ticked along with the current one, for doing things to several. */
  let chosen = new Set<string>();
  let anchor = info.current;
  let targetId = info.current;
  let mutating = false;
  let remoteApplying = false;
  let gone = false;

  const layerMetaForWire = (l: StoredLayer) => ({
    id: l.id,
    name: l.name,
    visible: l.visible,
    opacity: l.opacity,
    text: l.text,
    reference: l.reference,
    backgroundLayer: l.backgroundLayer,
    blend: l.blend,
    alphaLock: l.alphaLock,
    clipped: l.clipped,
  });

  const broadcastInsertedRecords = async (
    insertAt: number,
    records: { record: FrameRecord; hold: number }[],
  ) => {
    if (!collab || remoteApplying || !records.length) return;
    collab.sendOp("frame_insert", {
      insertAt,
      entries: records.map(({ record, hold }) => ({
        id: record.id,
        hold,
        activeLayer: record.activeLayer,
        layers: record.layers.map(layerMetaForWire),
      })),
    });
    for (const { record } of records) {
      for (const layer of record.layers) {
        if (!layer.blob) continue;
        try {
          const bmp = await createImageBitmap(layer.blob);
          const tmp = stack().makeLayer(layer);
          tmp.context.drawImage(bmp, 0, 0, width, height);
          bmp.close();
          collab.sendRasterPatch(tmp, record.id, { x: 0, y: 0, width, height });
        } catch {
          // ignore bitmap error
        }
      }
    }
  };

  interface TimelineStep {
    seq: number;
    undoneAt: number;
    undo: () => void;
    redo: () => void;
  }
  const removedDone: TimelineStep[] = [];
  const removedUndone: TimelineStep[] = [];

  const room = Math.max(3, Math.min(24, Math.floor(FRAME_MEMORY / (width * height * 4 * 3))));
  const indexOf = (id: string) => info.frames.findIndex((frame) => frame.id === id);
  const saveDelay = () => getSettings().performance.autosaveDelayMs || SAVE_DELAY;
  const currentIndex = () => indexOf(info.current);
  const keepInfo = () => updateAnimation(drawing.id, { animation: { ...info } });

  const setThumb = (id: string, blob: Blob | null) => {
    const old = thumbs.get(id);
    if (old) URL.revokeObjectURL(old);
    if (blob) thumbs.set(id, URL.createObjectURL(blob));
    else thumbs.delete(id);
    onThumb(id);
  };

  /** Turns a stored frame into canvases that can be painted on. */
  const unpack = async (record: FrameRecord): Promise<FrameState> => {
    const layers = await Promise.all(
      record.layers.map(async (saved) => {
        const layer = stack().makeLayer(saved);
        if (saved.blob) {
          const picture = await createImageBitmap(saved.blob);
          layer.context.drawImage(picture, 0, 0, width, height);
          picture.close();
          packed.set(layer, { version: layer.version, blob: Promise.resolve(saved.blob) });
        }
        return layer;
      }),
    );
    return stack().makeState(layers, record.activeLayer);
  };

  const blankRecord = (id: string): FrameRecord => {
    const layer = newId();
    return {
      drawing: drawing.id,
      id,
      layers: [{ id: layer, name: "Layer 1", visible: true, opacity: 100, blob: null }],
      activeLayer: layer,
      thumb: null,
    };
  };

  const stateOf = async (id: string): Promise<FrameState> => {
    let state = unpacked.get(id);
    if (!state) {
      state = await unpack((await loadFrame(drawing.id, id)) ?? blankRecord(id));
      // Another request may have unpacked it meanwhile.
      state = unpacked.get(id) ?? state;
    }
    unpacked.delete(id);
    unpacked.set(id, state); // now the most recently used
    return state;
  };

  const background = () => {
    const value = stack().background();
    if (isTransparent(value)) return undefined;
    return value === "white" ? "#ffffff" : value;
  };

  const piecesFrom = (state: FrameState): Piece[] =>
    state.layers.map((layer) => ({
      visible: layer.visible,
      opacity: layer.opacity,
      blend: layer.blend,
      clipped: layer.clipped,
      reference: layer.reference,
      source: layer.canvas,
    }));

  /** A frame's layers, from memory if it is unpacked, otherwise from storage. */
  const pieces = async (id: string): Promise<Piece[]> => {
    const state = id === info.current && stack().ready() ? stack().detach() : unpacked.get(id);
    if (state) return piecesFrom(state);
    const record = await loadFrame(drawing.id, id);
    return record ? piecesOf(record) : [];
  };

  /** Every named layer of a frame, for layered exports (ZIP / PSD). */
  const frameLayers = async (id: string) => {
    const state = id === info.current && stack().ready() ? stack().detach() : unpacked.get(id);
    if (state) {
      return state.layers.map((layer) => ({
        name: layer.name,
        visible: layer.visible,
        opacity: layer.opacity,
        blend: layer.blend,
        clipped: layer.clipped,
        reference: layer.reference,
        canvas: layer.canvas,
      }));
    }
    const record = await loadFrame(drawing.id, id);
    if (!record) return [];
    return Promise.all(
      record.layers.map(async (layer) => {
        const { canvas, context } = createCanvas(width, height);
        if (layer.blob) {
          const picture = await createImageBitmap(layer.blob);
          context.drawImage(picture, 0, 0, width, height);
          picture.close();
        }
        return {
          name: layer.name,
          visible: layer.visible,
          opacity: layer.opacity,
          blend: layer.blend,
          clipped: layer.clipped,
          reference: layer.reference,
          canvas,
        };
      }),
    );
  };

  const layerBlob = (layer: Layer, immediate = false): Promise<Blob> => {
    const known = packed.get(layer);
    if (known?.version === layer.version) return known.blob;
    const blob = immediate
      ? Promise.resolve(dataUrlBlob(layer.canvas.toDataURL("image/png")))
      : encode(layer.canvas);
    packed.set(layer, { version: layer.version, blob });
    return blob;
  };

  /** The frame as it is now, in the form it is stored in. */
  const pack = (id: string, state: FrameState, immediate = false): Promise<FrameRecord> => {
    const quickBlob = (canvas: HTMLCanvasElement) =>
      Promise.resolve(dataUrlBlob(canvas.toDataURL("image/png")));

    // Pictures are taken straight away; only the compressing happens later.
    const layers = state.layers.map((layer) => {
      const { id: layerId, name, visible, opacity, text, reference, backgroundLayer, blend, alphaLock, clipped } =
        layer;
      return {
        id: layerId,
        name,
        visible,
        opacity,
        text,
        reference,
        backgroundLayer,
        blend,
        alphaLock,
        clipped,
        blob: layerBlob(layer, immediate),
      };
    });
    const small = fitted(width, height, THUMB_WIDTH);
    const fill = background();
    let thumb: Promise<Blob>;
    if (immediate) {
      const canvas = createCanvas(small.width, small.height);
      if (fill) {
        canvas.context.fillStyle = fill;
        canvas.context.fillRect(0, 0, small.width, small.height);
      }
      drawLayersComposite(
        canvas.context,
        state.layers.map((layer) => ({
          visible: layer.visible,
          opacity: layer.opacity,
          blend: layer.blend,
          clipped: layer.clipped,
          source: layer.canvas,
        })),
        small.width,
        small.height,
      );
      thumb = quickBlob(canvas.canvas);
    } else {
      thumb = composeFrame(piecesFrom(state), small.width, small.height, {
        background: fill,
      }).then((canvas) => encode(canvas));
    }

    return Promise.all([thumb, ...layers.map((layer) => layer.blob)]).then(([cover, ...blobs]) => {
      setThumb(id, cover);
      return {
        drawing: drawing.id,
        id,
        layers: layers.map((layer, i): StoredLayer => ({ ...layer, blob: blobs[i] })),
        activeLayer: state.activeId,
        thumb: cover,
      };
    });
  };

  /** The picture the dashboard shows: the first frame. */
  let coverDue = false;
  const saveCover = (now: boolean) => {
    const first = unpacked.get(info.frames[0].id);
    if (!coverDue || !first) return;
    coverDue = false;
    const canvas = createCanvas(width, height);
    const fill = background();
    if (fill) {
      canvas.context.fillStyle = fill;
      canvas.context.fillRect(0, 0, width, height);
    }
    drawLayersComposite(
      canvas.context,
      first.layers.map((layer) => ({
        visible: layer.visible,
        opacity: layer.opacity,
        blend: layer.blend,
        clipped: layer.clipped,
        source: layer.canvas,
      })),
      width,
      height,
    );
    if (now) updateAnimation(drawing.id, { image: canvas.canvas.toDataURL("image/png") });
    else {
      encode(canvas.canvas)
        .then((blob) => blobToDataUrlSafe(blob))
        .then((dataUrl) => updateAnimation(drawing.id, { image: dataUrl }))
        .catch(console.error);
    }
  };

  const checkpointCurrentFrame = async (immediate = false) => {
    window.clearTimeout(recoveryTimer);
    recoveryTimer = 0;
    const frameId = info.current;
    const state = stack().ready() ? stack().detach() : unpacked.get(frameId);
    if (!state || !dirty.has(frameId)) return;
    try {
      const record = await pack(frameId, state, immediate);
      if (!dirty.has(frameId)) return;
      await writeRecoveryCheckpoint({
        key: checkpointKey(drawing.id, frameId),
        drawingId: drawing.id,
        frameId,
        background: stack().background(),
        activeLayer: state.activeId,
        layers: record.layers.map((l) => ({ ...l })),
        updatedAt: Date.now(),
        clean: false,
      });
    } catch {
      // non-fatal
    }
  };

  /** Stores every frame changed since last time. */
  const flush = (leaving = false, immediate = leaving) => {
    window.clearTimeout(timer);
    window.clearTimeout(maxWaitTimer);
    maxWaitTimer = 0;
    window.clearTimeout(recoveryTimer);
    recoveryTimer = 0;
    if (!dirty.size && !leaving && !immediate) return;
    if (!leaving && !immediate && busy()) {
      timer = window.setTimeout(() => flush(), saveDelay());
      return;
    }
    reportSaveStatus("saving");
    const pendingSaves: Promise<unknown>[] = [];
    for (const id of dirty) {
      const state = unpacked.get(id);
      if (!state) continue;
      // The layer stack holds the newest list for the frame on screen.
      const latest = id === info.current ? stack().detach() : state;
      unpacked.set(id, latest);
      if (id === info.frames[0].id) coverDue = true;
      const done = saveFrame(pack(id, latest, immediate)).then(() => {
        if (!dirty.has(id)) void clearRecoveryCheckpoint(drawing.id, id);
      });
      pendingSaves.push(done);
    }
    dirty.clear();
    if (stack().ready() && stack().background() !== (drawing.background ?? "white")) {
      drawing.background = stack().background();
      updateAnimation(drawing.id, { background: drawing.background });
      coverDue = true;
    }
    saveCover(immediate);
    if (pendingSaves.length) {
      void Promise.all(pendingSaves).then(() => {
        if (!dirty.size) reportSaveStatus("saved");
      });
    } else if (!dirty.size) {
      reportSaveStatus("saved");
    }
  };

  /** Drops frames that haven't been used for a while. Their undo history goes too. */
  const trim = () => {
    for (const id of unpacked.keys()) {
      if (unpacked.size <= room) return;
      if (id !== info.current && !dirty.has(id)) unpacked.delete(id);
    }
  };

  // Changes of frame happen one at a time, in the order asked.
  let moving: Promise<void> = Promise.resolve();
  let switching = 0;

  const show = (id: string): Promise<void> => {
    targetId = id;
    switching++;
    moving = moving
      .then(async () => {
        if (gone || indexOf(id) < 0 || id !== targetId) return;
        const state = await stateOf(id);
        if (gone || id !== targetId) return;
        info.current = id;
        stack().attach(state);
        keepInfo();
        onTimeline();
        trim();
      })
      .catch((error) => {
        console.error(error);
        showNote("Couldn't open that frame");
      })
      .finally(() => {
        switching--;
      });
    return moving;
  };

  /** Whether the timeline can be changed or moved along just now. */
  const free = () => {
    if (busy()) return false;
    beforeLeave();
    return true;
  };
  const canMutate = () => !mutating && switching === 0 && free();

  /** Saves the current frame, ready to leave it. */
  const leaveFrame = () => {
    if (stack().ready()) {
      unpacked.set(info.current, stack().detach());
      flush();
    }
  };

  const goTo = (index: number, keepChosen = false) => {
    if (mutating) return Promise.resolve();
    const frame = info.frames[Math.min(info.frames.length - 1, Math.max(0, index))];
    if (!keepChosen) {
      chosen = new Set();
      anchor = frame.id;
    }
    if (frame.id === targetId && stack().ready() && switching === 0) {
      onTimeline();
      return Promise.resolve();
    }
    if (!free()) return Promise.resolve();
    if (switching === 0) leaveFrame();
    return show(frame.id);
  };

  /** The ticked frames in timeline order, or just the current one. */
  const selected = () => {
    const ids = new Set(chosen.size ? chosen : [info.current]);
    return info.frames.filter((frame) => ids.has(frame.id));
  };

  /** Puts stored frames on the timeline after the last of the selected ones. */
  const insert = async (records: { record: FrameRecord; hold: number }[]) => {
    if (!records.length) return;
    await Promise.all(
      records.map(({ record }) => {
        setThumb(record.id, record.thumb);
        return saveFrame(record);
      }),
    );
    if (gone) return;
    removedUndone.length = 0;
    const list = selected();
    const after = indexOf(list[list.length - 1].id);
    const prevFirst = info.frames[0]?.id;
    info.frames.splice(after + 1, 0, ...records.map(({ record, hold }) => ({ id: record.id, hold })));
    leaveFrame();
    chosen = new Set(records.length > 1 ? records.map(({ record }) => record.id) : []);
    anchor = records[0].record.id;
    keepInfo();
    if (prevFirst !== info.frames[0]?.id) {
      coverDue = true;
      void refreshCover().catch(console.error);
    }
    void broadcastInsertedRecords(after + 1, records);
    await show(records[0].record.id);
  };

  /** A stored copy of a frame with ids of its own. */
  const copyOf = (record: Omit<FrameRecord, "drawing" | "id">): FrameRecord => {
    const ids = new Map(record.layers.map((layer) => [layer.id, newId()]));
    return {
      drawing: drawing.id,
      id: newId(),
      layers: record.layers.map((layer) => ({ ...layer, id: ids.get(layer.id)! })),
      activeLayer: ids.get(record.activeLayer) ?? "",
      thumb: record.thumb,
    };
  };

  /** The selected frames as they would be stored right now. */
  const recordsOfSelected = async () => {
    leaveFrame();
    return Promise.all(
      selected().map(async ({ id, hold }) => {
        const state = unpacked.get(id);
        const record = state ? await pack(id, state) : await loadFrame(drawing.id, id);
        return { record: record ?? blankRecord(id), hold };
      }),
    );
  };

  /**
   * A new frame: normal layers start empty, while Background layers carry their artwork
   * forward so animation scenes keep their painted background automatically.
   */
  const add = async () => {
    if (!canMutate()) return;
    mutating = true;
    try {
      const sourceLayers = stack()
        .layers()
        .filter((layer) => !layer.reference && (!layer.text || layer.backgroundLayer));
      const made: StoredLayer[] = await Promise.all(
        sourceLayers.map(async (layer) => ({
          id: newId(),
          name: layer.name,
          visible: layer.visible,
          opacity: layer.opacity,
          blend: layer.blend,
          alphaLock: layer.alphaLock,
          clipped: layer.clipped,
          text: layer.backgroundLayer ? layer.text : undefined,
          backgroundLayer: layer.backgroundLayer || undefined,
          blob: layer.backgroundLayer ? await layerBlob(layer) : null,
        })),
      );

      let thumb: Blob | null = null;
      if (made.some((layer) => layer.backgroundLayer && layer.blob && layer.visible)) {
        const small = fitted(width, height, THUMB_WIDTH);
        const canvas = await composeFrame(
          made.map((layer) => ({ ...layer, source: layer.blob })),
          small.width,
          small.height,
          { background: background() },
        );
        thumb = await encode(canvas);
      }

      const record: FrameRecord = made.length
        ? { drawing: drawing.id, id: newId(), layers: made, activeLayer: "", thumb }
        : blankRecord(newId());
      const activeSource = stack().active();
      let activeIndex = sourceLayers.findIndex((layer) => layer.id === activeSource?.id);
      if (activeSource?.backgroundLayer) {
        const drawLayerIndex = sourceLayers.findIndex(
          (layer) => !layer.backgroundLayer && !layer.text,
        );
        if (drawLayerIndex >= 0) activeIndex = drawLayerIndex;
      }
      record.activeLayer = record.layers[Math.max(0, activeIndex)].id;
      chosen = new Set();
      await insert([{ record, hold: 1 }]);
    } finally {
      mutating = false;
    }
  };

  const duplicate = async () => {
    if (!canMutate()) return;
    mutating = true;
    try {
      const originals = await recordsOfSelected();
      if (gone) return;
      await insert(originals.map(({ record, hold }) => ({ record: copyOf(record), hold })));
    } finally {
      mutating = false;
    }
  };

  const copy = async () => {
    if (!canMutate()) return;
    mutating = true;
    try {
      const records = await recordsOfSelected();
      if (gone) return;
      await copyFrames({
        width,
        height,
        frames: records.map(({ record, hold }) => ({
          layers: record.layers,
          activeLayer: record.activeLayer,
          thumb: record.thumb,
          hold,
        })),
      });
      showNote(records.length === 1 ? "Frame copied" : `${records.length} frames copied`);
    } finally {
      mutating = false;
    }
  };

  const paste = async () => {
    if (!canMutate()) return;
    mutating = true;
    try {
      const clipboard = await copiedFrames();
      if (gone) return;
      if (!clipboard) return showNote("No frames copied yet");
      const records = await Promise.all(
        clipboard.frames.map(async ({ hold, ...frame }) => {
          const record = copyOf(frame);
          // From a canvas of another size, the layers are stretched to fit this one.
          if (clipboard.width !== width || clipboard.height !== height) {
            record.layers = await Promise.all(
              record.layers.map(async (layer) => {
                if (!layer.blob) return layer;
                const fit = await composeFrame(
                  [{ visible: true, opacity: 100, source: layer.blob }],
                  width,
                  height,
                );
                return { ...layer, text: undefined, blob: await encode(fit) };
              }),
            );
          }
          return { record, hold };
        }),
      );
      if (gone) return;
      await insert(records);
    } finally {
      mutating = false;
    }
  };

  const remove = async () => {
    if (!canMutate()) return;
    mutating = true;
    try {
      const doomed = new Set(selected().map((frame) => frame.id));
      if (doomed.size >= info.frames.length) {
        return showNote("An animation needs at least one frame");
      }
      leaveFrame();
      const before = info.frames.map((frame) => ({ ...frame }));
      const beforeCurrent = info.current;
      const at = currentIndex();
      const after = before.filter((frame) => !doomed.has(frame.id));
      const next = after[Math.min(at, after.length - 1)].id;
      const coverChanged = before[0]?.id !== after[0]?.id;

      const apply = (list: typeof before, id: string) => {
        const prevFirst = info.frames[0]?.id;
        const prevIds = new Set(info.frames.map((f) => f.id));
        info.frames = list.map((frame) => ({ ...frame }));
        chosen = new Set();
        anchor = id;
        keepInfo();
        if (prevFirst !== info.frames[0]?.id) {
          coverDue = true;
          void refreshCover().catch(console.error);
        }
        if (collab && !remoteApplying) {
          const restoredIds = info.frames.filter((f) => !prevIds.has(f.id)).map((f) => f.id);
          const deletedIds = [...prevIds].filter((fid) => !info.frames.some((f) => f.id === fid));
          if (deletedIds.length) collab.sendOp("frame_remove", { ids: deletedIds });
          if (restoredIds.length) {
            void Promise.all(
              restoredIds.map(async (fid) => {
                const st = unpacked.get(fid);
                const rec = st ? await pack(fid, st) : await loadFrame(drawing.id, fid);
                const hold = info.frames.find((f) => f.id === fid)?.hold ?? 1;
                return rec ? { record: rec, hold } : null;
              }),
            ).then((items) => {
              const valid = items.filter(Boolean) as { record: FrameRecord; hold: number }[];
              if (valid.length) {
                const firstAt = Math.max(0, info.frames.findIndex((f) => f.id === valid[0].record.id));
                void broadcastInsertedRecords(firstAt, valid);
              }
            });
          }
        }
        leaveFrame();
        void show(id);
      };
      info.frames = after;
      chosen = new Set();
      anchor = next;
      keepInfo();
      if (collab && !remoteApplying) {
        collab.sendOp("frame_remove", { ids: [...doomed] });
      }
      if (coverChanged) {
        coverDue = true;
        void refreshCover().catch(console.error);
      }
      removedUndone.length = 0;
      removedDone.push({
        seq: nextEditSeq(),
        undoneAt: 0,
        undo: () => apply(before, beforeCurrent),
        redo: () => apply(after, next),
      });
      await show(next);
      showNote(`${doomed.size === 1 ? "Frame" : `${doomed.size} frames`} deleted (Ctrl+Z undoes)`);
    } finally {
      mutating = false;
    }
  };

  /** Unpacks the first frame, which the cover picture is made from, if needed. */
  const refreshCover = async () => {
    await stateOf(info.frames[0].id);
    saveCover(false);
  };

  // Anything deleted before this opening can't be undone any more, so it goes.
  keepOnly(
    drawing.id,
    info.frames.map((frame) => frame.id),
  );
  // The timeline's small pictures.
  for (const { id } of info.frames) {
    loadFrame(drawing.id, id)
      .then((record) => {
        if (!gone && record?.thumb && !thumbs.has(id)) setThumb(id, record.thumb);
      })
      .catch(console.error);
  }

  return {
    currentId: () => info.current,
    fps: () => info.fps,
    setFps: (fps: number) => {
      info.fps = Math.min(FPS_RANGE[1], Math.max(FPS_RANGE[0], Math.round(fps)));
      keepInfo();
      if (collab && !remoteApplying) collab.sendOp("frame_fps", { fps: info.fps });
      onTimeline();
    },
    frames: () => info.frames,
    index: currentIndex,
    isChosen: (id: string) => chosen.has(id),
    thumb: (id: string) => thumbs.get(id),
    switching: () => switching > 0,
    open: () => show(info.current),
    changed: () => {
      if (!stack().ready()) return;
      removedUndone.length = 0;
      // Kept in step, so the newest list of layers is what gets saved.
      unpacked.set(info.current, stack().detach());
      dirty.add(info.current);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => flush(), saveDelay());
      if (!maxWaitTimer) {
        maxWaitTimer = window.setTimeout(() => flush(), Math.max(saveDelay(), 2500));
      }
      if (!recoveryTimer) {
        recoveryTimer = window.setTimeout(() => void checkpointCurrentFrame(false), 450);
      }
    },
    flush: (immediate = false) => flush(false, immediate),
    goTo,
    step: (by: number) => {
      const count = info.frames.length;
      const base = Math.max(0, indexOf(targetId));
      return goTo((base + by + count) % count);
    },
    /** Shift picks every frame from the last one clicked; Ctrl adds or takes one. */
    click: (id: string, { shift, ctrl }: { shift: boolean; ctrl: boolean }) => {
      if (shift) {
        const [a, b] = [indexOf(anchor), indexOf(id)].sort((x, y) => x - y);
        chosen = new Set(info.frames.slice(a, b + 1).map((frame) => frame.id));
        return goTo(indexOf(id), true);
      }
      if (ctrl) {
        if (!chosen.size) chosen = new Set([info.current]);
        if (chosen.has(id) && chosen.size > 1) chosen.delete(id);
        else chosen.add(id);
        anchor = id;
        return goTo(indexOf(chosen.has(id) ? id : [...chosen][0]), true);
      }
      return goTo(indexOf(id));
    },
    add,
    importImages: async (files: File[]) => {
      if (!files.length || !canMutate()) return;
      mutating = true;
      try {
        const sorted = [...files].sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true }),
        );
        const fill = background();
        const small = fitted(width, height, THUMB_WIDTH);
        const created: { record: FrameRecord; hold: number }[] = [];
        let failed = 0;

        for (const file of sorted) {
          try {
            const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
            const { canvas, context } = createCanvas(width, height);
            const scale = Math.min(width / bmp.width, height / bmp.height);
            const drawW = Math.max(1, Math.round(bmp.width * scale));
            const drawH = Math.max(1, Math.round(bmp.height * scale));
            const drawX = Math.floor((width - drawW) / 2);
            const drawY = Math.floor((height - drawH) / 2);
            context.imageSmoothingQuality = "high";
            context.drawImage(bmp, drawX, drawY, drawW, drawH);
            bmp.close();

            const blob = await encode(canvas);
            const thumbCanvas = await composeFrame(
              [{ visible: true, opacity: 100, source: canvas }],
              small.width,
              small.height,
              { background: fill },
            );
            const thumb = await encode(thumbCanvas);
            const layerId = newId();
            created.push({
              hold: 1,
              record: {
                drawing: drawing.id,
                id: newId(),
                layers: [{ id: layerId, name: "Layer 1", visible: true, opacity: 100, blob }],
                activeLayer: layerId,
                thumb,
              },
            });
          } catch (error) {
            console.error(error);
            failed++;
          }
        }

        if (gone || !created.length) {
          if (!gone && failed) showNote("Couldn't import that image");
          return;
        }
        chosen = new Set();
        await insert(created);
        const label = created.length === 1 ? "1 frame imported" : `${created.length} frames imported`;
        showNote(failed ? `${label} (${failed} skipped)` : label);
      } finally {
        mutating = false;
      }
    },
    duplicate,
    copy,
    paste,
    remove,
    /** How long the selected frames are each shown for, in frames. */
    hold: () => info.frames[currentIndex()]?.hold ?? 1,
    setHold: (hold: number) => {
      const value = Math.min(99, Math.max(1, Math.round(hold)));
      const picks = selected();
      for (const frame of picks) frame.hold = value;
      keepInfo();
      if (collab && !remoteApplying) {
        collab.sendOp("frame_hold", { ids: picks.map((f) => f.id), hold: value });
      }
      onTimeline();
    },
    /** Moves the selected frames (or `id`) so they start at position `to`. */
    move: (id: string, to: number) => {
      if (!canMutate()) return;
      const ids = new Set(chosen.has(id) ? chosen : [id]);
      const movingFrames = info.frames.filter((frame) => ids.has(frame.id));
      const before = info.frames.slice(0, to).filter((frame) => !ids.has(frame.id));
      const rest = info.frames.slice(to).filter((frame) => !ids.has(frame.id));
      const next = [...before, ...movingFrames, ...rest];
      if (next.every((frame, i) => frame === info.frames[i])) return;
      removedUndone.length = 0;
      info.frames = next;
      keepInfo();
      if (collab && !remoteApplying) {
        collab.sendOp("frame_move", { frames: info.frames.map((f) => ({ id: f.id, hold: f.hold })) });
      }
      coverDue = true;
      void refreshCover().catch(console.error);
      onTimeline();
    },
    canUndo: () => removedDone.length > 0,
    canRedo: () => removedUndone.length > 0,
    undoSeq: () => (removedDone.length ? removedDone[removedDone.length - 1].seq : 0),
    redoOrder: () => (removedUndone.length ? removedUndone[removedUndone.length - 1].undoneAt : 0),
    undo: () => {
      if (mutating || switching > 0) return;
      const step = removedDone.pop();
      if (!step) return;
      step.undoneAt = nextUndoOrder();
      removedUndone.push(step);
      step.undo();
    },
    redo: () => {
      if (mutating || switching > 0) return;
      const step = removedUndone.pop();
      if (!step) return;
      removedDone.push(step);
      step.redo();
    },
    pieces,
    frameLayers,
    background,

    applyRemoteRasterPatch: async (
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
      if (!meta.frameId || meta.frameId === info.current) {
        stack().applyRemoteRasterPatch(meta, bitmap);
        return;
      }
      const state = await stateOf(meta.frameId);
      if (gone) return;
      const layer = state.layers.find((l) => l.id === meta.layerId);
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
      layer.encoded = null;
      layer.version++;
      dirty.add(meta.frameId);
      const rec = await pack(meta.frameId, state);
      await saveFrame(rec);
      onThumb(meta.frameId);
    },

    applyRemoteOp: async (kind: string, payload: Record<string, unknown>) => {
      remoteApplying = true;
      try {
        if (kind === "frame_fps" && typeof payload.fps === "number") {
          info.fps = Math.min(FPS_RANGE[1], Math.max(FPS_RANGE[0], Math.round(payload.fps)));
          keepInfo();
          onTimeline();
          return;
        }
        if (kind === "frame_hold" && Array.isArray(payload.ids) && typeof payload.hold === "number") {
          const idSet = new Set(payload.ids as string[]);
          for (const f of info.frames) {
            if (idSet.has(f.id)) f.hold = Math.min(99, Math.max(1, Math.round(payload.hold)));
          }
          keepInfo();
          onTimeline();
          return;
        }
        if (kind === "frame_move" && Array.isArray(payload.frames)) {
          const ordered = (payload.frames as { id: string; hold: number }[]).filter((f) =>
            info.frames.some((orig) => orig.id === f.id),
          );
          for (const existing of info.frames) {
            if (!ordered.some((f) => f.id === existing.id)) ordered.push(existing);
          }
          info.frames = ordered;
          keepInfo();
          coverDue = true;
          void refreshCover().catch(console.error);
          onTimeline();
          return;
        }
        if (kind === "frame_insert" && Array.isArray(payload.entries)) {
          const entries = payload.entries as {
            id: string;
            hold: number;
            activeLayer: string;
            layers: Omit<StoredLayer, "blob">[];
          }[];
          const insertAt = Math.max(0, Math.min(info.frames.length, Number(payload.insertAt ?? info.frames.length)));
          const addedFrames: { id: string; hold: number }[] = [];
          for (const entry of entries) {
            if (info.frames.some((f) => f.id === entry.id)) continue;
            const record: FrameRecord = {
              drawing: drawing.id,
              id: entry.id,
              layers: entry.layers.map((l) => ({ ...l, blob: null })),
              activeLayer: entry.activeLayer || entry.layers[0]?.id || newId(),
              thumb: null,
            };
            await saveFrame(record);
            addedFrames.push({ id: entry.id, hold: entry.hold ?? 1 });
          }
          if (addedFrames.length) {
            info.frames.splice(insertAt, 0, ...addedFrames);
            keepInfo();
            onTimeline();
          }
          return;
        }
        if (kind === "frame_remove" && Array.isArray(payload.ids)) {
          const doomed = new Set(payload.ids as string[]);
          const surviving = info.frames.filter((f) => !doomed.has(f.id));
          if (!surviving.length) return;
          info.frames = surviving;
          keepInfo();
          if (doomed.has(info.current)) {
            await show(surviving[0].id);
          } else {
            onTimeline();
          }
          return;
        }

        // Layer / text / background op targeting either active frame or an offscreen frame
        const frameId = String(payload.frameId ?? info.current);
        if (!frameId || frameId === info.current) {
          stack().applyRemoteOp(kind, payload);
          return;
        }
        const st = await stateOf(frameId);
        if (gone) return;
        // Apply layer structural mutations cleanly to offscreen frame state
        if (kind === "layer_add") {
          const raw = payload.layer as Partial<StoredLayer> | undefined;
          if (!raw?.id || st.layers.some((l) => l.id === raw.id)) return;
          const layer = stack().makeLayer(raw);
          if (layer.text) drawText(layer.context, layer.text);
          const idx = Math.max(0, Math.min(st.layers.length, Number(payload.index ?? st.layers.length)));
          st.layers.splice(idx, 0, layer);
        } else if (kind === "layer_remove") {
          const rId = String(payload.layerId ?? "");
          st.layers = st.layers.filter((l) => l.id !== rId);
          if (!st.layers.length) st.layers = [stack().makeLayer({ name: "Layer 1" })];
          if (!st.layers.some((l) => l.id === st.activeId)) {
            st.activeId = st.layers[st.layers.length - 1].id;
          }
        } else if (kind === "layer_meta") {
          const l = st.layers.find((x) => x.id === payload.layerId);
          const patch = payload.patch as Record<string, unknown> | undefined;
          if (l && patch) {
            if (typeof patch.visible === "boolean") l.visible = patch.visible;
            if (typeof patch.opacity === "number") l.opacity = patch.opacity;
            if ("blend" in patch) l.blend = patch.blend === "normal" || !patch.blend ? undefined : (patch.blend as Layer["blend"]);
            if (typeof patch.alphaLock === "boolean") l.alphaLock = patch.alphaLock || undefined;
            if (typeof patch.clipped === "boolean") l.clipped = patch.clipped || undefined;
            if (typeof patch.backgroundLayer === "boolean") l.backgroundLayer = patch.backgroundLayer || undefined;
          }
        } else if (kind === "text_set") {
          let l = st.layers.find((x) => x.id === payload.layerId);
          if (!l && payload.layerId && payload.text) {
            l = stack().makeLayer({ id: String(payload.layerId), name: String(payload.name ?? "Text"), text: payload.text as Layer["text"] });
            st.layers.push(l);
          }
          if (l) {
            l.text = payload.text as Layer["text"];
            l.context.clearRect(0, 0, width, height);
            if (l.text) drawText(l.context, l.text);
            l.version++;
          }
        } else if (kind === "layer_reorder") {
          const order = (payload.order as string[] | undefined) ?? [];
          const byId = new Map(st.layers.map((l) => [l.id, l]));
          const next: Layer[] = [];
          for (const id of order) {
            const found = byId.get(id);
            if (found) {
              next.push(found);
              byId.delete(id);
            }
          }
          for (const left of byId.values()) next.push(left);
          st.layers = next;
        }
        const rec = await pack(frameId, st);
        await saveFrame(rec);
        onThumb(frameId);
      } finally {
        remoteApplying = false;
      }
    },

    dispose: () => {
      window.clearTimeout(timer);
      window.clearTimeout(maxWaitTimer);
      window.clearTimeout(recoveryTimer);
      if (stack().ready()) unpacked.set(info.current, stack().detach());
      flush(true, true);
      gone = true;
      for (const url of thumbs.values()) URL.revokeObjectURL(url);
    },
  };
}
