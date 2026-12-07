import {
  composeFrame,
  copyAnimationFrames,
  deleteAnimation,
  encode,
  fitted,
  piecesOf,
  saveFrame,
  THUMB_WIDTH,
  type FrameRecord,
} from "./animationStore";
import {
  blobToDataUrlSafe,
  clearRecoveryCheckpoint,
  listPendingRecoveries,
  purgeDrawingRecovery,
  reportSaveStatus,
} from "./crashRecovery";
import { drawLayersComposite, type BlendMode } from "./layerBlend";
import {
  getLibraryScope,
  GUEST_SCOPE,
  openStore,
  replaceScopeStore,
  scopeForUser,
  setLibraryScope,
  writeStore,
} from "./itemStore";
import type { TextData } from "./textRender";
import { copyRecordingFrames, deleteRecording } from "./timelapse";

export interface CollabMeta {
  roomId: string;
  ownerId: string;
  ownerHandle: string;
  role: "owner" | "editor";
}

export interface Drawing {
  kind?: "drawing";
  id: string;
  name: string;
  width: number;
  height: number;
  /** The flattened picture, as a data URL. */
  image: string;
  /** Bottom first. Unset until a drawing is first changed on the canvas. */
  layers?: SavedLayer[];
  /** "white", "light" or "dark" (both transparent), or "#rrggbb". Unset means white. */
  background?: string;
  activeLayer?: string;
  /** The folder it is in. Unset means it is on the dashboard itself. */
  folderId?: string;
  /** Total time its canvas has been open. */
  timeMs?: number;
  /** Epoch timestamps for gallery sorting. */
  createdAt?: number;
  updatedAt?: number;
  /** Set on animations. Their frames are kept apart (animationStore.ts). */
  animation?: AnimationInfo;
  /** Present when this piece is synced with a live Collab Mode Durable Object room. */
  collab?: CollabMeta;
}

export interface AnimationInfo {
  /** Frames per second. */
  fps: number;
  /** The timeline in order. `hold` is how many frames' time each is shown for. */
  frames: { id: string; hold: number }[];
  /** The frame being worked on. */
  current: string;
}

export interface SavedLayer {
  id: string;
  name: string;
  visible: boolean;
  /** Percent. */
  opacity: number;
  /** PNG data URL, or "" for an empty layer. */
  image: string;
  /** Set on text layers, whose picture is drawn from this. */
  text?: TextData;
  /** Something to trace over, such as a video, which onion skins leave out. */
  reference?: boolean;
  /** Animation background layer: kept with its artwork when creating new frames. */
  backgroundLayer?: boolean;
  /** How this layer blends with layers below ("normal" when unset). */
  blend?: BlendMode;
  /** Locks transparent pixels so strokes/FX stay strictly inside existing paint. */
  alphaLock?: boolean;
  /** Clips visually inside the unclipped base layer directly below. */
  clipped?: boolean;
}

/** Whether the background lets the picture stay see-through. */
export const isTransparent = (background = "white") =>
  background === "light" || background === "dark";

export interface Folder {
  kind: "folder";
  id: string;
  name: string;
}

/** Drawings and folders are saved in one list, whose order is the display order. */
export type Item = Drawing | Folder;

export const isFolder = (item: Item): item is Folder => item.kind === "folder";
export const isDrawing = (item: Item): item is Drawing => item.kind !== "folder";

/** Where everything was kept before it moved to IndexedDB. Left there as a fallback copy. */
const OLD_STORAGE_KEY = "vivid.drawings";

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The picture of a canvas nothing has been done to. */
export function blankImage(width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// The whole library is held in memory, and changes are written through to IndexedDB.
let library: Item[] = [];
let saved = false;
let onSaveError: (error: unknown) => void = console.error;

/** Loads the library for `userId` (or signed-out guest store when null). */
export async function openLibrary(
  onError: (error: unknown) => void,
  userId?: string | null,
): Promise<void> {
  onSaveError = onError;
  const scope = scopeForUser(userId);
  setLibraryScope(scope);
  const stored = await openStore(scope);
  if (stored) {
    library = stored;
    saved = true;
    return;
  }
  if (scope === GUEST_SCOPE) {
    const old = localStorage.getItem(OLD_STORAGE_KEY);
    if (old === null) {
      library = [];
      saved = false;
      return;
    }
    const items = JSON.parse(old) as Item[]; // a damaged copy stops here, untouched
    await writeStore(items, [], items.map((item) => item.id), scope);
    library = items;
    saved = true;
    return;
  }
  library = [];
  saved = false;
}

/** Switches active library storage between signed-out guest and a specific account. */
export async function switchLibraryScope(userId: string | null): Promise<boolean> {
  const scope = scopeForUser(userId);
  setLibraryScope(scope);
  const stored = await openStore(scope);
  if (stored) {
    library = stored;
    saved = true;
  } else {
    library = [];
    saved = false;
  }
  saveListeners.forEach((listener) => listener());
  return saved;
}

/** Reads the signed-out guest library without modifying the currently active scope. */
export async function readGuestItems(): Promise<Item[]> {
  if (getLibraryScope() === GUEST_SCOPE) return loadItems();
  return (await openStore(GUEST_SCOPE)) ?? [];
}

/** Atomically replaces every item in `userId`'s (or guest's) library scope. */
export async function replaceLibraryItems(
  items: Item[],
  userId?: string | null,
): Promise<void> {
  const scope = userId === undefined ? getLibraryScope() : scopeForUser(userId);
  await replaceScopeStore(items, scope);
  if (scope === getLibraryScope()) {
    library = items.map((item) => ({ ...item }));
    saved = true;
    saveListeners.forEach((listener) => listener());
  }
}

/**
 * Clones signed-out items (folders, still drawings + layers, and animation frames/timelapses)
 * into a newly created user account with fresh independent IDs, leaving guest art untouched.
 */
export async function cloneItemsIntoUserScope(
  sourceItems: Item[],
  targetUserId: string,
): Promise<Item[]> {
  const folderIdMap = new Map<string, string>();
  const cloned: Item[] = [];
  const animationPairs: [string, string][] = [];

  for (const item of sourceItems) {
    if (isFolder(item)) {
      const freshId = newId();
      folderIdMap.set(item.id, freshId);
      cloned.push({ ...item, id: freshId });
    }
  }

  for (const item of sourceItems) {
    if (!isDrawing(item)) continue;
    const freshId = newId();
    const mappedFolder = item.folderId ? folderIdMap.get(item.folderId) : undefined;
    const copy: Drawing = {
      ...item,
      id: freshId,
      folderId: mappedFolder,
      layers: item.layers?.map((layer) => ({ ...layer })),
      animation: item.animation
        ? {
            ...item.animation,
            frames: item.animation.frames.map((f) => ({ ...f })),
          }
        : undefined,
    };
    delete copy.collab;
    cloned.push(copy);
    animationPairs.push([item.id, freshId]);
  }

  for (const [oldId, freshId] of animationPairs) {
    await copyAnimationFrames(oldId, freshId).catch(() => {});
    await copyRecordingFrames(oldId, freshId).catch(() => {});
  }

  const targetScope = scopeForUser(targetUserId);
  setLibraryScope(targetScope);
  await replaceScopeStore(cloned, targetScope);
  library = cloned.map((item) => ({ ...item }));
  saved = true;
  saveListeners.forEach((listener) => listener());
  return cloned;
}

export function hasSavedItems(): boolean {
  return saved;
}

/** A copy of the items, so changing them has no effect until they are saved. */
export function loadItems(): Item[] {
  return library.map((item) => ({ ...item }));
}

const saveListeners: (() => void)[] = [];

/** Runs `listener` after every change to the saved items. */
export function onItemsSaved(listener: () => void): () => void {
  saveListeners.push(listener);
  return () => {
    const idx = saveListeners.indexOf(listener);
    if (idx >= 0) saveListeners.splice(idx, 1);
  };
}

const differs = (a: Item, b: Item) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Item>;
  return [...keys].some((key) => a[key] !== b[key]);
};

export function saveItems(items: Item[]): Promise<void> {
  const before = new Map(library.map((item) => [item.id, item]));
  library = items.map((item) => ({ ...item }));
  saved = true;

  const changed = library.filter((item) => {
    const old = before.get(item.id);
    return !old || differs(old, item);
  });
  const kept = new Set(library.map((item) => item.id));
  const removed = [...before.keys()].filter((id) => !kept.has(id));
  const pending = writeStore(changed, removed, [...kept]).catch((error) => {
    reportSaveStatus("error");
    onSaveError(error);
  });

  saveListeners.forEach((listener) => listener());
  return pending;
}

/** Stores what was done on the canvas. */
export function setDrawingContent(
  drawingId: string,
  content: Required<Pick<Drawing, "image" | "layers" | "background" | "activeLayer">>,
): Promise<void> {
  const now = Date.now();
  return saveItems(
    loadItems().map((item) =>
      item.id === drawingId ? { ...item, ...content, updatedAt: now } : item,
    ),
  );
}

/** Updates a drawing's Collab Mode metadata cleanly without clobbering pixels. */
export function setDrawingCollab(drawingId: string, collab: CollabMeta | undefined): Promise<void> {
  return saveItems(
    loadItems().map((item) => (item.id === drawingId ? { ...item, collab } : item)),
  );
}

/**
 * Restores any uncommitted crash-recovery checkpoints written right before a browser
 * crash, tab kill, or sudden close so local drawings, animations, and collab work survive.
 */
export async function recoverUnsavedCheckpoints(): Promise<number> {
  const pending = await listPendingRecoveries();
  if (!pending.length) return 0;

  let recovered = 0;
  for (const cp of pending) {
    try {
      const items = loadItems();
      const target = items.filter(isDrawing).find((d) => d.id === cp.drawingId);
      if (!target) {
        await clearRecoveryCheckpoint(cp.drawingId, cp.frameId);
        continue;
      }

      if (cp.frameId && target.animation) {
        const storedLayers = cp.layers.map((l) => ({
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
          blob: l.blob,
        }));
        const thumbSize = fitted(target.width, target.height, THUMB_WIDTH);
        const bgColor = isTransparent(cp.background)
          ? undefined
          : cp.background === "white"
            ? "#ffffff"
            : cp.background;
        const thumbCanvas = await composeFrame(
          storedLayers.map((l) => ({ ...l, source: l.blob })),
          thumbSize.width,
          thumbSize.height,
          { background: bgColor },
        );
        const thumb = await encode(thumbCanvas, "image/png");
        const rec: FrameRecord = {
          drawing: cp.drawingId,
          id: cp.frameId,
          layers: storedLayers,
          activeLayer: cp.activeLayer,
          thumb,
        };
        await saveFrame(rec, false);
        if (target.animation.frames[0]?.id === cp.frameId) {
          const full = await composeFrame(
            piecesOf(rec),
            target.width,
            target.height,
            { background: bgColor },
          );
          await saveItems(
            loadItems().map((item) =>
              item.id === cp.drawingId
                ? { ...item, image: full.toDataURL("image/png"), background: cp.background, updatedAt: cp.updatedAt }
                : item,
            ),
          );
        }
        await clearRecoveryCheckpoint(cp.drawingId, cp.frameId);
        recovered++;
        continue;
      }

      if (!cp.frameId && !target.animation && cp.updatedAt > (target.updatedAt ?? 0)) {
        const savedLayers: SavedLayer[] = await Promise.all(
          cp.layers.map(async (l) => ({
            id: l.id,
            name: l.name,
            visible: l.visible,
            opacity: l.opacity,
            image: l.blob ? await blobToDataUrlSafe(l.blob) : "",
            text: l.text,
            reference: l.reference,
            backgroundLayer: l.backgroundLayer,
            blend: l.blend,
            alphaLock: l.alphaLock,
            clipped: l.clipped,
          })),
        );
        const bitmaps = await Promise.all(
          savedLayers.map((l, idx) =>
            l.visible && cp.layers[idx]?.blob ? createImageBitmap(cp.layers[idx].blob!) : null,
          ),
        );
        const canvas = document.createElement("canvas");
        canvas.width = target.width;
        canvas.height = target.height;
        const ctx = canvas.getContext("2d")!;
        if (!isTransparent(cp.background)) {
          ctx.fillStyle = cp.background === "white" ? "#ffffff" : cp.background;
          ctx.fillRect(0, 0, target.width, target.height);
        }
        drawLayersComposite(
          ctx,
          savedLayers.map((l, i) => ({
            visible: l.visible,
            opacity: l.opacity,
            blend: l.blend,
            clipped: l.clipped,
            source: bitmaps[i],
          })),
          target.width,
          target.height,
        );
        for (const bmp of bitmaps) bmp?.close();
        await setDrawingContent(cp.drawingId, {
          image: canvas.toDataURL("image/png"),
          layers: savedLayers,
          background: cp.background,
          activeLayer: cp.activeLayer,
        });
        await clearRecoveryCheckpoint(cp.drawingId);
        recovered++;
      } else {
        await clearRecoveryCheckpoint(cp.drawingId, cp.frameId);
      }
    } catch (err) {
      console.error("Failed to restore recovery checkpoint:", cp.key, err);
    }
  }
  return recovered;
}

// Untitled names are numbered separately for the dashboard and for each folder,
// and drawings and folders each have their own count.
const AUTO_NAME = /^Untitled #\d+$/;

/** The lowest "Untitled #n" that none of `siblings` is using. */
export function untitledName(siblings: Item[]): string {
  const names = new Set(siblings.map((item) => item.name));
  let n = 1;
  while (names.has(`Untitled #${n}`)) n++;
  return `Untitled #${n}`;
}

const drawingsIn = (items: Item[], folderId?: string) =>
  items.filter(isDrawing).filter((drawing) => drawing.folderId === folderId);

/** Puts a drawing in a new place, renumbering it if its untitled name is taken there. */
function relocate(drawing: Drawing, items: Item[], folderId?: string): Drawing {
  const siblings = drawingsIn(items, folderId);
  const clash = AUTO_NAME.test(drawing.name) && siblings.some((item) => item.name === drawing.name);
  return { ...drawing, folderId, name: clash ? untitledName(siblings) : drawing.name };
}

/** The name a new drawing gets if none is typed. */
export const nextDrawingName = (folderId?: string) =>
  untitledName(drawingsIn(loadItems(), folderId));

/** Saves a new canvas after the existing items. */
export function addBlankDrawing(
  width: number,
  height: number,
  folderId?: string,
  typedName = "",
  background = "white",
): string {
  const items = loadItems();
  const id = newId();
  const name = typedName || nextDrawingName(folderId);
  const image = blankImage(width, height);
  const now = Date.now();
  saveItems([
    ...items,
    { id, name, width, height, image, background, folderId, createdAt: now, updatedAt: now },
  ]);
  return id;
}

/** Saves a drawing made from a picture, which becomes its first layer. */
export function addPictureDrawing(
  details: Required<Pick<Drawing, "name" | "width" | "height" | "image" | "background">> &
    Pick<Drawing, "folderId">,
): void {
  const items = loadItems();
  const layer = { id: newId(), name: "Layer 1", visible: true, opacity: 100, image: details.image };
  const now = Date.now();
  saveItems([
    ...items,
    {
      ...details,
      id: newId(),
      name: details.name || nextDrawingName(details.folderId),
      layers: [layer],
      activeLayer: layer.id,
      createdAt: now,
      updatedAt: now,
    },
  ]);
}

/** Saves a full multi-layer drawing (used when remixing a creator-shared Catalogue artwork). */
export function addFullDrawing(
  details: Required<Pick<Drawing, "name" | "width" | "height" | "image" | "background" | "layers" | "activeLayer">> &
    Pick<Drawing, "folderId">,
): string {
  const items = loadItems();
  const id = newId();
  const now = Date.now();
  saveItems([
    ...items,
    {
      ...details,
      id,
      name: details.name || nextDrawingName(details.folderId),
      createdAt: now,
      updatedAt: now,
    },
  ]);
  return id;
}

/** Saves a new animation. Its frames are stored separately, under the id returned. */
export function addAnimation(
  details: Required<Pick<Drawing, "name" | "width" | "height" | "image" | "animation">> &
    Pick<Drawing, "id" | "folderId" | "background">,
): string {
  const items = loadItems();
  const now = Date.now();
  saveItems([
    ...items,
    {
      ...details,
      name: details.name || nextDrawingName(details.folderId),
      createdAt: now,
      updatedAt: now,
    },
  ]);
  return details.id;
}

/** Stores changes to an animation's timeline, background or cover picture. */
export function updateAnimation(
  drawingId: string,
  changes: Partial<Pick<Drawing, "animation" | "image" | "background">>,
): void {
  const now = Date.now();
  saveItems(
    loadItems().map((item) =>
      item.id === drawingId ? { ...item, ...changes, updatedAt: now } : item,
    ),
  );
}

/** Duplicates a single non-animation drawing into the same folder. */
export function duplicateDrawing(drawingId: string): string | null {
  const items = loadItems();
  const source = items.filter(isDrawing).find((d) => d.id === drawingId);
  if (!source || source.animation) return null;
  const now = Date.now();
  const id = newId();
  const copy: Drawing = {
    ...source,
    id,
    name: `${source.name} copy`.slice(0, 60),
    layers: source.layers?.map((layer) => ({ ...layer })),
    timeMs: 0,
    createdAt: now,
    updatedAt: now,
  };
  saveItems([...items, copy]);
  return id;
}

/** A blank name gets the next untitled one. */
export function addFolder(name: string): string {
  const items = loadItems();
  const finalName = name || untitledName(items.filter(isFolder));
  const id = newId();
  saveItems([...items, { kind: "folder", id, name: finalName }]);
  return id;
}

/** Moves a drawing to the end of a folder, or back to the dashboard if no folder is given. */
export function moveDrawing(drawingId: string, folderId?: string): void {
  const items = loadItems();
  const drawing = items.filter(isDrawing).find((item) => item.id === drawingId);
  if (!drawing) return;
  saveItems([...items.filter((item) => item !== drawing), relocate(drawing, items, folderId)]);
}

export function addDrawingTime(drawingId: string, ms: number): void {
  const items = loadItems();
  const drawing = items.filter(isDrawing).find((item) => item.id === drawingId);
  if (!drawing) return; // deleted meanwhile
  drawing.timeMs = (drawing.timeMs ?? 0) + Math.round(ms);
  saveItems(items);
}

export function renameItem(id: string, name: string): void {
  saveItems(loadItems().map((item) => (item.id === id ? { ...item, name } : item)));
}

// Deleted ids are remembered per scope so a backup in the save folder can't bring them back.
const OLD_DELETED_KEY = "vivid.deleted";

function deletedKeyForScope(): string {
  const scope = getLibraryScope();
  return scope === GUEST_SCOPE ? OLD_DELETED_KEY : `${OLD_DELETED_KEY}.${scope}`;
}

export function deletedIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(deletedKeyForScope()) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Deletes a drawing or folder. A folder's drawings go back to the dashboard
 * unless `withContents` is set.
 */
export function deleteItem(id: string, withContents = false): void {
  const items = loadItems();
  const removed = new Set([id]);
  if (withContents) {
    for (const item of items) {
      if (isDrawing(item) && item.folderId === id) removed.add(item.id);
    }
  }
  localStorage.setItem(deletedKeyForScope(), JSON.stringify([...deletedIds(), ...removed]));
  removed.forEach(deleteRecording);
  removed.forEach(deleteAnimation);
  removed.forEach((rid) => void purgeDrawingRecovery(rid));
  const kept = items.filter((item) => !removed.has(item.id));
  // One at a time, so drawings coming back can't be renumbered onto each other.
  kept.forEach((item, i) => {
    if (isDrawing(item) && item.folderId === id) kept[i] = relocate(item, kept);
  });
  saveItems(kept);
}

/** Puts the listed items in the given order, using the positions they already occupy. */
export function reorderItems(ids: string[]): void {
  const items = loadItems();
  const byId = new Map(items.map((item) => [item.id, item]));
  const listed = new Set(ids);
  let next = 0;
  saveItems(items.map((item) => (listed.has(item.id) ? byId.get(ids[next++])! : item)));
}

/** Size in bytes of everything saved, or of one folder and its drawings. */
export function storageBytes(folderId?: string): number {
  const items = folderId
    ? library.filter((item) =>
        isFolder(item) ? item.id === folderId : item.folderId === folderId,
      )
    : library;
  return items.length ? new Blob([JSON.stringify(items)]).size : 0;
}
