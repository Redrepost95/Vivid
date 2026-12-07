// Copying a layer, or the selected part of it, and putting it down again. The last copy
// is kept in the browser's storage, so it can be pasted into another drawing, in another
// tab, or after Vivid has been closed and opened again.

interface Clip {
  /**
   * Cut down to what is painted. Kept as plain pixels: compressing them first would
   * take long enough for closing Vivid to lose the copy.
   */
  picture: ImageData;
  /** Where it was, on a canvas of this size. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Percent. */
  opacity: number;
}

const DATABASE = "vivid-clipboard-pixels";
const STORE = "clip";
const KEY = "layer";

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => void open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  }));
}

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error);
  });
}

const store = async (mode: IDBTransactionMode) =>
  (await database()).transaction(STORE, mode).objectStore(STORE);

/** This tab's last copy, in case storage can't be used. */
let own: Clip | null = null;
/** Finishes when the last copy has been stored. */
let stored: Promise<unknown> = Promise.resolve();

// The database is opened ahead of time, so that the first copy is stored at once.
database().catch(console.error);

/**
 * Copies what is painted on `source`, a canvas the size of the drawing. Returns false,
 * keeping the last copy, if there is nothing there.
 */
export function copyPicture(source: HTMLCanvasElement, opacity: number): boolean {
  const { width, height } = source;
  const context = source.getContext("2d")!;
  const { data } = context.getImageData(0, 0, width, height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return false;
  const picture = context.getImageData(minX, minY, maxX - minX + 1, maxY - minY + 1);
  const clip: Clip = { picture, x: minX, y: minY, width, height, opacity };
  own = clip;
  stored = store("readwrite")
    .then((into) => request(into.put(clip, KEY)))
    .catch(console.error);
  return true;
}

/** The last copy made here or in any other tab, or null if there never was one. */
async function lastCopy(): Promise<Clip | null> {
  await stored; // a copy just made may still be on its way in
  try {
    const found = await request((await store("readonly")).get(KEY) as IDBRequest<Clip | undefined>);
    if (found) return found;
  } catch (error) {
    console.error(error);
  }
  return own;
}

/**
 * The last copy, ready to draw onto a drawing of this size: where it came from if the
 * canvas is the same size, otherwise in the middle, shrunk if it wouldn't fit. Null if
 * nothing has been copied.
 */
export async function pasteInto(width: number, height: number) {
  const clip = await lastCopy();
  if (!clip) return null;
  const picture = await createImageBitmap(clip.picture);
  const same = clip.width === width && clip.height === height;
  const scale = Math.min(1, width / picture.width, height / picture.height);
  const wide = Math.max(1, Math.round(picture.width * scale));
  const high = Math.max(1, Math.round(picture.height * scale));
  const x = same ? clip.x : Math.round((width - wide) / 2);
  const y = same ? clip.y : Math.round((height - high) / 2);
  return {
    opacity: clip.opacity,
    draw: (context: CanvasRenderingContext2D) => context.drawImage(picture, x, y, wide, high),
  };
}
