// Recordings of drawings being made. Each change is kept as the part of the picture it
// altered, so playing them back in order rebuilds the drawing, at full size. They live
// in a database of their own, so the library doesn't have to carry them around.
import { getSettings } from "./appSettings";
import type { Rect } from "./brushEngine";
import { packIdbBlob, unpackIdbBlob, type IdbBinary } from "./idbBlob";

const DATABASE = "vivid-timelapse";
const STORE = "frames";
/** A whole picture is kept at least this often, so skipping about stays quick. */
const WHOLE_EVERY = 100;

export interface Frame extends Rect {
  drawing: string;
  seq: number;
  /** Whether this is the whole picture, needing nothing before it. */
  full: boolean;
  blob: Blob;
}

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(STORE, { keyPath: ["drawing", "seq"] });
    };
    open.onsuccess = () => {
      const db = open.result;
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

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error);
  });
}

const framesOf = (drawing: string) =>
  IDBKeyRange.bound([drawing, 0], [drawing, Number.MAX_SAFE_INTEGER]);

const store = async (mode: IDBTransactionMode) =>
  (await database()).transaction(STORE, mode).objectStore(STORE);

// Writes happen one after another, so frames can't land out of order.
let queue: Promise<unknown> = Promise.resolve();

const enqueue = (job: () => Promise<unknown>) => {
  queue = queue.then(job).catch(console.error);
};

interface FrameWire extends Omit<Frame, "blob"> {
  blob: IdbBinary;
}

/** Every frame of a drawing's recording, in order. */
export async function loadFrames(drawing: string): Promise<Frame[]> {
  await queue; // anything still being written
  const raw = await request(
    (await store("readonly")).getAll(framesOf(drawing)) as IDBRequest<(FrameWire | Frame)[]>,
  );
  return Promise.all(
    raw.map(async (frame) => ({
      ...frame,
      blob: (await unpackIdbBlob(frame.blob)) ?? new Blob([], { type: "image/png" }),
    })),
  );
}

export function deleteRecording(drawing: string): void {
  enqueue(async () => request((await store("readwrite")).delete(framesOf(drawing))));
}

/** Duplicates a timelapse recording onto a newly cloned drawing ID cleanly. */
export function copyRecordingFrames(fromDrawing: string, toDrawing: string): Promise<void> {
  const job = queue.then(async () => {
    const raw = await request(
      (await store("readonly")).getAll(framesOf(fromDrawing)) as IDBRequest<(FrameWire | Frame)[]>,
    );
    for (const f of raw) {
      const blob = (await unpackIdbBlob(f.blob)) ?? new Blob([], { type: "image/png" });
      const wire = await packIdbBlob(blob);
      if (!wire) continue;
      const copy: FrameWire = { ...f, drawing: toDrawing, blob: wire };
      await request((await store("readwrite")).put(copy));
    }
  });
  queue = job.catch(console.error);
  return job;
}

export type Recorder = ReturnType<typeof createRecorder>;

/** Records one drawing. `render` returns that part of the picture on a canvas its size. */
export function createRecorder(
  drawing: string,
  width: number,
  height: number,
  render: (area: Rect) => HTMLCanvasElement,
) {
  const everything = { x: 0, y: 0, width, height };
  let next: number | null = null;
  let sinceWhole = 0;

  const encode = (canvas: HTMLCanvasElement) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't record the picture"))),
        "image/png",
      );
    });

  const count = async () => request((await store("readonly")).count(framesOf(drawing)));

  /** Adds a frame. The picture is taken at once; the rest happens in the background. */
  const keep = (area: Rect, full: boolean, onlyIfFirst = false) => {
    const encoded = encode(render(area));
    enqueue(async () => {
      const blob = await encoded;
      const wire = await packIdbBlob(blob);
      if (!wire) return;
      next ??= await count();
      if (onlyIfFirst && next > 0) return;
      const frame: FrameWire = { drawing, seq: next++, full, blob: wire, ...area };
      await request((await store("readwrite")).put(frame));
    });
  };

  return {
    /** Keeps how the drawing looks now, if nothing of it was recorded before. */
    start: () => {
      if (!getSettings().performance.recordTimelapse) return;
      keep(everything, true, true);
    },
    /** Records a change to `area`, or to anywhere if no area is given. */
    capture: (area?: Rect) => {
      const { recordTimelapse, timelapseWholeEvery } = getSettings().performance;
      if (!recordTimelapse) return;
      const interval = timelapseWholeEvery || WHOLE_EVERY;
      const full = !area || sinceWhole >= interval;
      sinceWhole = full ? 0 : sinceWhole + 1;
      keep(full ? everything : area!, full);
    },
  };
}
