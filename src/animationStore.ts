// The frames of animations. An animation can hold hundreds, so they live in a database
// of their own as compressed pictures, and only the ones being worked on are unpacked.
// Which frames there are, and in what order, is kept with the drawing itself.
import { packIdbBlob, unpackIdbBlob, type IdbBinary } from "./idbBlob";
import { drawLayersComposite, type BlendMode } from "./layerBlend";
import type { TextData } from "./textRender";

export interface StoredLayer {
  id: string;
  name: string;
  visible: boolean;
  /** Percent. */
  opacity: number;
  text?: TextData;
  /** Something to trace over, such as a video, which onion skins leave out. */
  reference?: boolean;
  /** Animation background layer: carried over with its artwork onto new frames. */
  backgroundLayer?: boolean;
  blend?: BlendMode;
  alphaLock?: boolean;
  clipped?: boolean;
  /** Null for an empty layer. */
  blob: Blob | null;
}

export interface FrameRecord {
  drawing: string;
  id: string;
  /** Bottom first. */
  layers: StoredLayer[];
  activeLayer: string;
  /** A small picture for the timeline. */
  thumb: Blob | null;
}

/** Frames copied from a timeline, with the size of the canvas they came from. */
export interface FrameClipboard {
  width: number;
  height: number;
  frames: { layers: StoredLayer[]; activeLayer: string; thumb: Blob | null; hold: number }[];
}

const DATABASE = "vivid-animation";
const FRAMES = "frames";
const CLIPBOARD = "clipboard";
export const THUMB_WIDTH = 128;

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(FRAMES, { keyPath: ["drawing", "id"] });
      open.result.createObjectStore(CLIPBOARD);
    };
    open.onsuccess = () => {
      const db = open.result;
      // iOS Safari can close IDB connections after backgrounding; clear cache so it reopens cleanly.
      db.onclose = () => {
        opening = null;
      };
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    open.onerror = () => {
      opening = null;
      reject(open.error);
    };
  }));
}

interface StoredLayerWire extends Omit<StoredLayer, "blob"> {
  blob: IdbBinary | null;
}

interface FrameRecordWire extends Omit<FrameRecord, "layers" | "thumb"> {
  layers: StoredLayerWire[];
  thumb: IdbBinary | null;
}

interface FrameClipboardWire {
  width: number;
  height: number;
  frames: { layers: StoredLayerWire[]; activeLayer: string; thumb: IdbBinary | null; hold: number }[];
}

async function serializeLayers(layers: StoredLayer[]): Promise<StoredLayerWire[]> {
  return Promise.all(
    layers.map(async (layer) => ({ ...layer, blob: await packIdbBlob(layer.blob) })),
  );
}

async function deserializeLayers(layers: (StoredLayerWire | StoredLayer)[]): Promise<StoredLayer[]> {
  return Promise.all(
    layers.map(async (layer) => ({ ...layer, blob: await unpackIdbBlob(layer.blob) })),
  );
}

async function serializeFrame(record: FrameRecord): Promise<FrameRecordWire> {
  const [layers, thumb] = await Promise.all([
    serializeLayers(record.layers),
    packIdbBlob(record.thumb),
  ]);
  return { ...record, layers, thumb };
}

async function deserializeFrame(
  raw: FrameRecordWire | FrameRecord | undefined,
): Promise<FrameRecord | undefined> {
  if (!raw) return undefined;
  const [layers, thumb] = await Promise.all([
    deserializeLayers(raw.layers),
    unpackIdbBlob(raw.thumb),
  ]);
  return { ...raw, layers, thumb };
}

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error);
  });
}

const store = async (name: string, mode: IDBTransactionMode) =>
  (await database()).transaction(name, mode).objectStore(name);

const framesOf = (drawing: string) => IDBKeyRange.bound([drawing, ""], [drawing, "￿"]);

// Writes happen one after another, so a newer frame can't be overtaken by an older one.
let queue: Promise<unknown> = Promise.resolve();
let onError: (error: unknown) => void = console.error;
let onSaved: ((drawing: string, id: string) => void) | null = null;

export function onFrameSaveError(handler: (error: unknown) => void): void {
  onError = handler;
}

export function onFrameSaved(handler: (drawing: string, id: string) => void): void {
  onSaved = handler;
}

function enqueue(job: () => Promise<unknown>, report = true): Promise<unknown> {
  const next = queue.then(job);
  queue = next.catch((error) => {
    if (report) onError(error);
  });
  return report ? queue : next;
}

/** Saves a frame. It may still be being encoded, and is stored once it is ready. */
export function saveFrame(
  record: FrameRecord | Promise<FrameRecord>,
  report = true,
): Promise<unknown> {
  return enqueue(async () => {
    const ready = await record;
    const wire = await serializeFrame(ready);
    await request((await store(FRAMES, "readwrite")).put(wire));
    onSaved?.(ready.drawing, ready.id);
  }, report);
}

export async function loadFrame(drawing: string, id: string): Promise<FrameRecord | undefined> {
  await queue; // anything still being written
  const raw = await request(
    (await store(FRAMES, "readonly")).get([drawing, id]) as IDBRequest<
      FrameRecordWire | FrameRecord | undefined
    >,
  );
  return deserializeFrame(raw);
}

/** Loads all frames belonging to an animation drawing cleanly for cloning/syncing. */
export async function loadAllDrawingFrames(drawing: string): Promise<FrameRecord[]> {
  await queue;
  const raw = await request(
    (await store(FRAMES, "readonly")).getAll(framesOf(drawing)) as IDBRequest<
      (FrameRecordWire | FrameRecord)[]
    >,
  );
  return Promise.all(
    raw.map(async (r) => (await deserializeFrame(r))!),
  );
}

/** Duplicates every stored frame of `fromDrawing` onto `toDrawing`. */
export function copyAnimationFrames(fromDrawing: string, toDrawing: string): Promise<unknown> {
  return enqueue(async () => {
    const raw = await request(
      (await store(FRAMES, "readonly")).getAll(framesOf(fromDrawing)) as IDBRequest<
        (FrameRecordWire | FrameRecord)[]
      >,
    );
    const records = await Promise.all(raw.map((r) => deserializeFrame(r)));
    for (const rec of records) {
      if (!rec) continue;
      const wire = await serializeFrame({ ...rec, drawing: toDrawing });
      await request((await store(FRAMES, "readwrite")).put(wire));
    }
  });
}

/** Replaces every stored frame of `drawing` atomically with `records`. */
export function replaceAnimationFrames(drawing: string, records: FrameRecord[]): Promise<unknown> {
  return enqueue(async () => {
    await request((await store(FRAMES, "readwrite")).delete(framesOf(drawing)));
    for (const rec of records) {
      const wire = await serializeFrame({ ...rec, drawing });
      await request((await store(FRAMES, "readwrite")).put(wire));
    }
  });
}

/** Removes frames of a drawing that are no longer on its timeline. */
export function keepOnly(drawing: string, ids: string[]): void {
  enqueue(async () => {
    const keys = await request((await store(FRAMES, "readonly")).getAllKeys(framesOf(drawing)));
    const wanted = new Set(ids);
    for (const key of keys) {
      if (wanted.has((key as string[])[1])) continue;
      await request((await store(FRAMES, "readwrite")).delete(key));
    }
  });
}

export function deleteAnimation(drawing: string): void {
  enqueue(async () => request((await store(FRAMES, "readwrite")).delete(framesOf(drawing))));
}

export function copyFrames(clipboard: FrameClipboard): Promise<unknown> {
  return enqueue(async () => {
    const wire: FrameClipboardWire = {
      width: clipboard.width,
      height: clipboard.height,
      frames: await Promise.all(
        clipboard.frames.map(async (frame) => ({
          ...frame,
          layers: await serializeLayers(frame.layers),
          thumb: await packIdbBlob(frame.thumb),
        })),
      ),
    };
    await request((await store(CLIPBOARD, "readwrite")).put(wire, "frames"));
  });
}

/** The frames last copied, in any animation or tab. */
export async function copiedFrames(): Promise<FrameClipboard | undefined> {
  await queue;
  const raw = await request(
    (await store(CLIPBOARD, "readonly")).get("frames") as IDBRequest<
      FrameClipboardWire | FrameClipboard | undefined
    >,
  );
  if (!raw) return undefined;
  return {
    width: raw.width,
    height: raw.height,
    frames: await Promise.all(
      raw.frames.map(async (frame) => {
        const [layers, thumb] = await Promise.all([
          deserializeLayers(frame.layers),
          unpackIdbBlob(frame.thumb),
        ]);
        return { ...frame, layers, thumb };
      }),
    ),
  };
}

export const encode = (canvas: HTMLCanvasElement, type = "image/png", quality?: number) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the picture"))),
      type,
      quality,
    );
  });

export function createCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! };
}

/** The size a picture is shown at when its longer side mustn't pass `most`. */
export function fitted(width: number, height: number, most: number) {
  const scale = Math.min(1, most / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** A part of a frame ready to draw: a layer's canvas, or its stored picture. */
export interface Piece {
  visible: boolean;
  opacity: number;
  blend?: BlendMode;
  clipped?: boolean;
  reference?: boolean;
  backgroundLayer?: boolean;
  source: HTMLCanvasElement | Blob | null;
}

export const piecesOf = (record: FrameRecord): Piece[] =>
  record.layers.map((layer) => ({ ...layer, source: layer.blob }));

/**
 * A frame's layers as one picture of the given size. `background` is painted first if
 * given; `references` / `backgrounds` say whether trace or persistent background layers are included.
 */
export async function composeFrame(
  pieces: Piece[],
  width: number,
  height: number,
  {
    background,
    references = true,
    backgrounds = true,
  }: { background?: string; references?: boolean; backgrounds?: boolean } = {},
): Promise<HTMLCanvasElement> {
  // Filter references/backgrounds before resolving clipped chains; preserve hidden/clipped state for drawLayersComposite.
  const eligible = pieces.filter(
    (piece) => (references || !piece.reference) && (backgrounds || !piece.backgroundLayer),
  );
  const pictures = await Promise.all(
    eligible.map((piece) =>
      piece.visible && piece.source
        ? piece.source instanceof Blob
          ? createImageBitmap(piece.source)
          : piece.source
        : null,
    ),
  );
  const { canvas, context } = createCanvas(width, height);
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  drawLayersComposite(
    context,
    eligible.map((piece, i) => ({
      visible: piece.visible,
      opacity: piece.opacity,
      blend: piece.blend,
      // When Onion Skin excludes static background layers, unclip any layers above them instead of hiding.
      clipped:
        piece.clipped && i > 0 && eligible[i - 1] && !eligible[i - 1].reference
          ? piece.clipped
          : false,
      source: pictures[i],
    })),
    width,
    height,
  );
  for (const picture of pictures) if (picture instanceof ImageBitmap) picture.close();
  return canvas;
}
