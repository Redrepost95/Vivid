// Mirrors the library into a real directory: folders become directories, drawings become
// PNGs, and vivid-library.json keeps everything needed to restore them into Vivid.
// It never overwrites a file it didn't create, and only removes one after copying it
// to its new place (for deleted drawings, that is _Deleted).
import { loadFrame, saveFrame, type FrameRecord, type StoredLayer } from "./animationStore";
import { deletedIds, isDrawing, isFolder, type Drawing, type Item } from "./drawings";

const MANIFEST = "vivid-library.json";
const TRASH = "_Deleted";
const ANIMATIONS = "_Animations";

interface SerializedLayer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blend?: StoredLayer["blend"];
  alphaLock?: boolean;
  clipped?: boolean;
  text?: StoredLayer["text"];
  reference?: boolean;
  backgroundLayer?: boolean;
  dataUrl: string | null;
}

interface SerializedFrame {
  drawing: string;
  id: string;
  activeLayer: string;
  layers: SerializedLayer[];
  thumb: string | null;
}

interface Manifest {
  version: 1;
  items: Item[];
  /** Item id to its path relative to the chosen directory. */
  paths: Record<string, string>;
}

const isNotFound = (error: unknown) =>
  error instanceof DOMException && error.name === "NotFoundError";

export async function readManifest(root: FileSystemDirectoryHandle): Promise<Manifest> {
  let text: string;
  try {
    text = await (await (await root.getFileHandle(MANIFEST)).getFile()).text();
  } catch (error) {
    if (isNotFound(error)) return { version: 1, items: [], paths: {} };
    throw error;
  }
  try {
    const data = JSON.parse(text) as Manifest;
    if (Array.isArray(data.items) && data.paths) return data;
  } catch {
    // Reported below.
  }
  // Carrying on would overwrite the only record of what was backed up.
  throw new Error(`${MANIFEST} is damaged. Move it out of the folder to start a new one.`);
}

/** Makes a name Windows accepts as a file or directory name. */
function safeName(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned)) return `_${cleaned}`;
  return cleaned || fallback;
}

async function exists(directory: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    return !isNotFound(error); // any other error means something else has the name
  }
}

/** The first of "base", "base (2)", ... that nothing is using, as a relative path. */
async function unusedPath(
  directory: FileSystemDirectoryHandle,
  prefix: string,
  base: string,
  extension: string,
  taken: Set<string>,
): Promise<string> {
  for (let n = 1; ; n++) {
    const name = `${base}${n > 1 ? ` (${n})` : ""}${extension}`;
    const path = prefix + name;
    if (!taken.has(path.toLowerCase()) && !(await exists(directory, name))) {
      taken.add(path.toLowerCase());
      return path;
    }
  }
}

async function writeFile(
  directory: FileSystemDirectoryHandle,
  name: string,
  data: Blob | string,
): Promise<void> {
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
}

/** The directory holding a relative path, and the file's name in it. */
async function locate(root: FileSystemDirectoryHandle, path: string) {
  const parts = path.split("/");
  const name = parts.pop()!;
  let directory = root;
  for (const part of parts) directory = await directory.getDirectoryHandle(part);
  return { directory, name };
}

async function readIfPresent(root: FileSystemDirectoryHandle, path: string): Promise<File | null> {
  try {
    const { directory, name } = await locate(root, path);
    return await (await directory.getFileHandle(name)).getFile();
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Removes a file, or a directory only if it is empty. */
async function removeIfPossible(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  try {
    const { directory, name } = await locate(root, path);
    await directory.removeEntry(name);
  } catch (error) {
    // Already gone, or a directory still holding the user's own files.
    const expected = ["NotFoundError", "InvalidModificationError"];
    if (!(error instanceof DOMException && expected.includes(error.name))) throw error;
  }
}

/** Whether a rename calls for a new file name. Windows ignores case, so that alone doesn't. */
const renamed = (before: Item | undefined, now: Item) =>
  before !== undefined &&
  safeName(before.name, "").toLowerCase() !== safeName(now.name, "").toLowerCase();

async function renderPng({ name, image, width, height }: Drawing): Promise<Blob> {
  // Painted drawings are already PNGs at full size.
  if (image.startsWith("data:image/png")) return (await fetch(image)).blob();
  const source = new Image();
  source.src = image;
  await source.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(source, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(`${name} is too large for a PNG`))),
      "image/png",
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read frame data"));
    reader.readAsDataURL(blob);
  });
}

async function serializeFrame(record: FrameRecord): Promise<SerializedFrame> {
  const layers: SerializedLayer[] = await Promise.all(
    record.layers.map(async (layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      opacity: layer.opacity,
      ...(layer.blend && layer.blend !== "normal" ? { blend: layer.blend } : {}),
      ...(layer.alphaLock ? { alphaLock: true } : {}),
      ...(layer.clipped ? { clipped: true } : {}),
      ...(layer.text ? { text: layer.text } : {}),
      ...(layer.reference ? { reference: true } : {}),
      ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
      dataUrl: layer.blob ? await blobToDataUrl(layer.blob) : null,
    })),
  );
  return {
    drawing: record.drawing,
    id: record.id,
    activeLayer: record.activeLayer,
    layers,
    thumb: record.thumb ? await blobToDataUrl(record.thumb) : null,
  };
}

async function deserializeFrame(data: SerializedFrame): Promise<FrameRecord> {
  const layers: StoredLayer[] = await Promise.all(
    data.layers.map(async (layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      opacity: layer.opacity,
      ...(layer.blend ? { blend: layer.blend } : {}),
      ...(layer.alphaLock ? { alphaLock: true } : {}),
      ...(layer.clipped ? { clipped: true } : {}),
      ...(layer.text ? { text: layer.text } : {}),
      ...(layer.reference ? { reference: true } : {}),
      ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
      blob: layer.dataUrl ? await (await fetch(layer.dataUrl)).blob() : null,
    })),
  );
  return {
    drawing: data.drawing,
    id: data.id,
    activeLayer: data.activeLayer,
    layers,
    thumb: data.thumb ? await (await fetch(data.thumb)).blob() : null,
  };
}

/** Restores all stored frames of a backed-up animation into browser storage. */
export async function restoreAnimationFrames(
  root: FileSystemDirectoryHandle,
  drawing: Drawing,
): Promise<void> {
  if (!drawing.animation) return;
  let dir: FileSystemDirectoryHandle;
  try {
    const animRoot = await root.getDirectoryHandle(ANIMATIONS);
    dir = await animRoot.getDirectoryHandle(drawing.id);
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  for (const frame of drawing.animation.frames) {
    try {
      const file = await (await dir.getFileHandle(`${frame.id}.json`)).getFile();
      const parsed = JSON.parse(await file.text()) as SerializedFrame;
      await saveFrame(await deserializeFrame(parsed), false);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }
}

async function syncAnimationFrames(
  animRoot: FileSystemDirectoryHandle,
  drawing: Drawing,
  dirtyIds?: Set<string>,
): Promise<void> {
  const info = drawing.animation;
  if (!info) return;
  const dir = await animRoot.getDirectoryHandle(drawing.id, { create: true });
  const wanted = new Set(info.frames.map((frame) => `${frame.id}.json`));
  const iterable = dir as FileSystemDirectoryHandle & { keys?: () => AsyncIterable<string> };
  if (iterable.keys) {
    const stale: string[] = [];
    for await (const entry of iterable.keys()) {
      if (entry.endsWith(".json") && !wanted.has(entry)) stale.push(entry);
    }
    for (const entry of stale) await dir.removeEntry(entry).catch(() => {});
  }
  for (const frame of info.frames) {
    const fileName = `${frame.id}.json`;
    if (!dirtyIds?.has(frame.id) && (await exists(dir, fileName))) continue;
    const record = await loadFrame(drawing.id, frame.id);
    if (!record) continue;
    await writeFile(dir, fileName, JSON.stringify(await serializeFrame(record)));
    dirtyIds?.delete(frame.id);
  }
}

/** Brings the directory up to date. Returns the names of drawings that couldn't be written. */
export async function writeLibrary(
  root: FileSystemDirectoryHandle,
  items: Item[],
  dirtyFrames?: Map<string, Set<string>>,
): Promise<string[]> {
  const previous = await readManifest(root);
  const paths = { ...previous.paths };
  const taken = new Set(
    [MANIFEST, TRASH, ANIMATIONS, ...Object.values(paths)].map((path) => path.toLowerCase()),
  );
  const recorded = new Map(previous.items.map((item) => [item.id, item]));

  const moved: string[] = []; // files to remove once their copies are safe
  const emptied: string[] = []; // directories to remove if nothing is left in them
  const failed: string[] = [];

  const directories = new Map<string, FileSystemDirectoryHandle>();
  for (const folder of items.filter(isFolder)) {
    const old = paths[folder.id];
    if (old === undefined || renamed(recorded.get(folder.id), folder)) {
      paths[folder.id] = await unusedPath(root, "", safeName(folder.name, "Folder"), "", taken);
      if (old !== undefined) emptied.push(old);
    }
    directories.set(folder.id, await root.getDirectoryHandle(paths[folder.id], { create: true }));
  }

  // Move what was deleted in Vivid out of the way, and forget it.
  const deleted = deletedIds();
  const forgotten = new Set<string>();
  for (const item of previous.items.filter((entry) => deleted.has(entry.id))) {
    try {
      const old = paths[item.id];
      if (isFolder(item)) {
        if (old !== undefined) emptied.push(old);
      } else {
        const file = old === undefined ? null : await readIfPresent(root, old);
        if (file) {
          const trash = await root.getDirectoryHandle(TRASH, { create: true });
          const path = await unusedPath(trash, `${TRASH}/`, safeName(item.name, "Drawing"), ".png", taken);
          await writeFile(trash, path.slice(TRASH.length + 1), file);
          moved.push(old);
        }
        if (item.animation) {
          try {
            const animRoot = await root.getDirectoryHandle(ANIMATIONS);
            await animRoot.removeEntry(item.id, { recursive: true });
          } catch (error) {
            if (!isNotFound(error)) throw error;
          }
        }
      }
      delete paths[item.id];
      forgotten.add(item.id);
    } catch (error) {
      console.error(error);
      failed.push(item.name);
    }
  }

  let animRoot: FileSystemDirectoryHandle | null = null;
  for (const drawing of items.filter(isDrawing)) {
    try {
      const folder = drawing.folderId ? directories.get(drawing.folderId) : undefined;
      const directory = folder ?? root;
      const prefix = folder ? `${paths[drawing.folderId!]}/` : "";
      const old = paths[drawing.id];
      const inPlace =
        old !== undefined &&
        old.slice(0, old.lastIndexOf("/") + 1) === prefix &&
        !renamed(recorded.get(drawing.id), drawing);
      const path = inPlace
        ? old
        : await unusedPath(directory, prefix, safeName(drawing.name, "Drawing"), ".png", taken);
      const name = path.slice(prefix.length);

      const before = recorded.get(drawing.id) as Drawing | undefined;
      const changed = before !== undefined && before.image !== drawing.image;
      if (!inPlace || changed || !(await exists(directory, name))) {
        // A moved drawing takes its file along, keeping any edits made outside Vivid.
        const carried = !inPlace && old && !changed ? await readIfPresent(root, old) : null;
        await writeFile(directory, name, carried ?? (await renderPng(drawing)));
        paths[drawing.id] = path;
        if (!inPlace && old) moved.push(old);
      }

      if (drawing.animation) {
        animRoot ??= await root.getDirectoryHandle(ANIMATIONS, { create: true });
        await syncAnimationFrames(animRoot, drawing, dirtyFrames?.get(drawing.id));
      }
    } catch (error) {
      console.error(error);
      failed.push(drawing.name);
    }
  }

  // Anything backed up earlier but unknown here stays recorded.
  const known = new Set(items.map((item) => item.id));
  const manifest: Manifest = {
    version: 1,
    items: [
      ...items,
      ...previous.items.filter((item) => !known.has(item.id) && !forgotten.has(item.id)),
    ],
    paths,
  };
  await writeFile(root, MANIFEST, JSON.stringify(manifest, null, 2));

  // Old copies go last, so an interruption leaves a duplicate rather than a loss.
  for (const path of [...moved, ...emptied]) await removeIfPossible(root, path);
  return failed;
}
