// Coordinates per-account local IndexedDB libraries, signed-out guest preservation,
// and compressed cloud synchronization so switching accounts works seamlessly across devices.
import {
  loadAllDrawingFrames,
  onFrameSaved,
  replaceAnimationFrames,
  type FrameRecord,
  type StoredLayer,
} from "./animationStore";
import {
  currentAccount,
  registerAuthLibraryHooks,
  type AuthTransitionKind,
  type PublicUser,
} from "./catalogueApi";
import {
  cloneItemsIntoUserScope,
  hasSavedItems,
  isDrawing,
  loadItems,
  onItemsSaved,
  openLibrary,
  readGuestItems,
  replaceLibraryItems,
  switchLibraryScope,
  type Item,
} from "./drawings";
import type { BlendMode } from "./layerBlend";
import type { TextData } from "./textRender";

interface PackedLayer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  text?: TextData;
  reference?: boolean;
  backgroundLayer?: boolean;
  blend?: BlendMode;
  alphaLock?: boolean;
  clipped?: boolean;
  imageDataUrl: string;
}

interface PackedAnimFrame {
  id: string;
  activeLayer: string;
  layers: PackedLayer[];
  thumbDataUrl: string;
}

interface PackedEntry {
  item: Item;
  frames?: PackedAnimFrame[];
}

interface AccountLibraryArchive {
  format: "vivid-account-library-v1";
  updatedAt: number;
  entries: PackedEntry[];
}

const SYNC_DEBOUNCE_MS = 1500;
let syncTimer = 0;
let suspendingSync = false;
let initialized = false;
let cloudSyncInFlight: Promise<void> | null = null;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not serialize image"));
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  if (!dataUrl) return null;
  const res = await fetch(dataUrl);
  return res.blob();
}

async function gzipBytes(raw: Uint8Array<ArrayBuffer>): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  encoding: "gzip" | "identity";
}> {
  if (typeof CompressionStream === "undefined") {
    return { bytes: raw, encoding: "identity" };
  }
  try {
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf = await new Response(stream).arrayBuffer();
    return { bytes: new Uint8Array(buf), encoding: "gzip" };
  } catch {
    return { bytes: raw, encoding: "identity" };
  }
}

async function gunzipToString(
  buf: ArrayBuffer,
  encoding: string | null,
): Promise<string> {
  if (encoding === "gzip" && typeof DecompressionStream !== "undefined") {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  }
  return new TextDecoder().decode(buf);
}

async function packCurrentScopeArchive(updatedAt = Date.now()): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  encoding: "gzip" | "identity";
  updatedAt: number;
}> {
  const items = loadItems();
  const entries: PackedEntry[] = [];

  for (const item of items) {
    if (!isDrawing(item) || !item.animation) {
      entries.push({ item });
      continue;
    }

    const frameRecords = await loadAllDrawingFrames(item.id);
    const frames: PackedAnimFrame[] = await Promise.all(
      frameRecords.map(async (rec) => ({
        id: rec.id,
        activeLayer: rec.activeLayer,
        layers: await Promise.all(
          rec.layers.map(async (layer) => ({
            id: layer.id,
            name: layer.name,
            visible: layer.visible,
            opacity: layer.opacity,
            ...(layer.text ? { text: layer.text } : {}),
            ...(layer.reference ? { reference: true } : {}),
            ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
            ...(layer.blend ? { blend: layer.blend } : {}),
            ...(layer.alphaLock ? { alphaLock: true } : {}),
            ...(layer.clipped ? { clipped: true } : {}),
            imageDataUrl: layer.blob ? await blobToDataUrl(layer.blob) : "",
          })),
        ),
        thumbDataUrl: rec.thumb ? await blobToDataUrl(rec.thumb) : "",
      })),
    );
    entries.push({ item, frames });
  }

  const archive: AccountLibraryArchive = {
    format: "vivid-account-library-v1",
    updatedAt,
    entries,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(archive));
  const raw = new Uint8Array(new ArrayBuffer(jsonBytes.byteLength));
  raw.set(jsonBytes);
  const packed = await gzipBytes(raw);
  return { ...packed, updatedAt };
}

function newestTimestampOf(items: Item[]): number {
  let latest = 0;
  for (const item of items) {
    if (!isDrawing(item)) continue;
    latest = Math.max(latest, item.updatedAt ?? 0, item.createdAt ?? 0);
  }
  return latest;
}

export async function pushAccountLibraryNow(
  expectedUserId?: string,
  ignoreCachedAccount = false,
): Promise<void> {
  const me = currentAccount();
  const activeId = expectedUserId ?? me?.id;
  if (!activeId || (!ignoreCachedAccount && me?.id !== activeId)) return;

  const job = (async () => {
    try {
      const packed = await packCurrentScopeArchive(Math.max(Date.now(), newestTimestampOf(loadItems())));
      const res = await fetch("/api/account/library", {
        method: "PUT",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Library-Encoding": packed.encoding,
          "X-Library-Updated-At": String(packed.updatedAt),
        },
        body: packed.bytes,
      });
      if (!res.ok) {
        // Leave local copy intact; non-fatal if over cloud limit or offline.
      }
    } catch {
      // Offline or transient network issue.
    }
  })();

  cloudSyncInFlight = job;
  try {
    await job;
  } finally {
    if (cloudSyncInFlight === job) cloudSyncInFlight = null;
  }
}

function scheduleAccountCloudSync(): void {
  if (suspendingSync || !currentAccount()) return;
  window.clearTimeout(syncTimer);
  const uid = currentAccount()!.id;
  syncTimer = window.setTimeout(() => {
    void pushAccountLibraryNow(uid);
  }, SYNC_DEBOUNCE_MS);
}

async function fetchCloudLibrary(): Promise<AccountLibraryArchive | null> {
  const res = await fetch("/api/account/library", { credentials: "same-origin" });
  if (!res.ok) return null;
  if (res.headers.get("X-Library-Exists") !== "1") return null;
  const encoding = res.headers.get("X-Library-Encoding");
  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) return null;
  const text = await gunzipToString(buf, encoding);
  const parsed = JSON.parse(text) as AccountLibraryArchive;
  if (parsed?.format !== "vivid-account-library-v1" || !Array.isArray(parsed.entries)) {
    return null;
  }
  return parsed;
}

async function installCloudArchive(archive: AccountLibraryArchive, userId: string): Promise<void> {
  const nextItems: Item[] = [];
  for (const entry of archive.entries) {
    nextItems.push(entry.item);
    if (isDrawing(entry.item) && entry.item.animation && entry.frames?.length) {
      const records: FrameRecord[] = await Promise.all(
        entry.frames.map(async (f) => {
          const layers: StoredLayer[] = await Promise.all(
            f.layers.map(async (l) => ({
              id: l.id,
              name: l.name,
              visible: l.visible,
              opacity: l.opacity,
              ...(l.text ? { text: l.text } : {}),
              ...(l.reference ? { reference: true } : {}),
              ...(l.backgroundLayer ? { backgroundLayer: true } : {}),
              ...(l.blend ? { blend: l.blend } : {}),
              ...(l.alphaLock ? { alphaLock: true } : {}),
              ...(l.clipped ? { clipped: true } : {}),
              blob: l.imageDataUrl ? await dataUrlToBlob(l.imageDataUrl) : null,
            })),
          );
          return {
            drawing: entry.item.id,
            id: f.id,
            activeLayer: f.activeLayer,
            layers,
            thumb: f.thumbDataUrl ? await dataUrlToBlob(f.thumbDataUrl) : null,
          };
        }),
      );
      await replaceAnimationFrames(entry.item.id, records);
    }
  }
  await replaceLibraryItems(nextItems, userId);
}

async function syncExistingAccountLibrary(userId: string, hadLocal: boolean): Promise<void> {
  try {
    const cloud = await fetchCloudLibrary();
    if (cloud) {
      const localItems = loadItems();
      const localTs = newestTimestampOf(localItems);
      if (!hadLocal || localItems.length === 0 || cloud.updatedAt >= localTs) {
        await installCloudArchive(cloud, userId);
        return;
      }
      await pushAccountLibraryNow(userId, true);
      return;
    }
    if (!hadLocal) {
      // Existing account has no cloud artworks yet -> start clean with empty library (do not keep guest art).
      await replaceLibraryItems([], userId);
    } else if (loadItems().length > 0) {
      await pushAccountLibraryNow(userId, true);
    }
  } catch {
    if (!hadLocal) {
      await replaceLibraryItems([], userId);
    }
  }
}

async function handleAuthTransition(
  user: PublicUser | null,
  kind: AuthTransitionKind,
  prevUser: PublicUser | null,
): Promise<void> {
  window.clearTimeout(syncTimer);
  suspendingSync = true;
  try {
    if (kind === "signup" && user) {
      if (prevUser && prevUser.id !== user.id) {
        await pushAccountLibraryNow(prevUser.id, true);
      }
      // New account inherits all current signed-out artworks (keeping signed-out store untouched).
      const guestItems = await readGuestItems();
      await cloneItemsIntoUserScope(guestItems, user.id);
      await pushAccountLibraryNow(user.id, true);
      return;
    }

    if (kind === "login" && user) {
      if (prevUser && prevUser.id !== user.id) {
        await pushAccountLibraryNow(prevUser.id, true);
      }
      const hadLocal = await switchLibraryScope(user.id);
      await syncExistingAccountLibrary(user.id, hadLocal);
      return;
    }

    if (kind === "logout") {
      await switchLibraryScope(null);
    }
  } finally {
    suspendingSync = false;
  }
}

export async function initializeAccountLibrary(
  initialUser: PublicUser | null,
  onSaveError: (error: unknown) => void,
): Promise<void> {
  await openLibrary(onSaveError, initialUser?.id ?? null);
  const hadLocal = hasSavedItems();

  if (initialUser) {
    suspendingSync = true;
    try {
      await syncExistingAccountLibrary(initialUser.id, hadLocal);
    } finally {
      suspendingSync = false;
    }
  }

  if (!initialized) {
    initialized = true;
    onItemsSaved(() => scheduleAccountCloudSync());
    onFrameSaved(() => scheduleAccountCloudSync());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && syncTimer && currentAccount()) {
        window.clearTimeout(syncTimer);
        syncTimer = 0;
        void pushAccountLibraryNow(currentAccount()!.id);
      }
    });
    registerAuthLibraryHooks({
      beforeLogout: async (prevUser) => {
        window.clearTimeout(syncTimer);
        if (prevUser) await pushAccountLibraryNow(prevUser.id);
      },
      onTransition: handleAuthTransition,
    });
  }
}
