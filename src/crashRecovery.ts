// Crash-Safe Write-Ahead Recovery Journal for Vivid:
// Protects local drawings, local animations, and Collab artworks against sudden crashes,
// force-closes, tab kills, and OOM restarts using incremental IndexedDB journaling
// + multi-signal page termination flushes + dirty-layer recovery.
import type { BlendMode } from "./layerBlend";
import type { TextData } from "./textRender";

const DB_NAME = "vivid-recovery";
const STORE = "checkpoints";

export interface RecoveryLayerSnapshot {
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
  /** Encoded PNG blob of layer pixels, or null if empty layer. */
  blob: Blob | null;
}

export interface RecoveryCheckpoint {
  /** Key: drawingId for still drawings, `${drawingId}:${frameId}` for animation frames. */
  key: string;
  drawingId: string;
  frameId?: string;
  background: string;
  activeLayer: string;
  layers: RecoveryLayerSnapshot[];
  updatedAt: number;
  /** False while an edit session has un-flushed local work; set true once cleanly saved. */
  clean: boolean;
}

type SaveStateListener = (status: "idle" | "saving" | "saved" | "error") => void;

const statusListeners = new Set<SaveStateListener>();
let currentStatus: "idle" | "saving" | "saved" | "error" = "idle";

export function subscribeSaveStatus(listener: SaveStateListener): () => void {
  statusListeners.add(listener);
  listener(currentStatus);
  return () => statusListeners.delete(listener);
}

export function reportSaveStatus(status: "idle" | "saving" | "saved" | "error"): void {
  currentStatus = status;
  for (const listener of statusListeners) listener(status);
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openRecoveryDb(): Promise<IDBDatabase> {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => (dbPromise = null);
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  }));
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function checkpointKey(drawingId: string, frameId?: string): string {
  return frameId ? `${drawingId}:${frameId}` : drawingId;
}

/** Writes an atomic un-clean recovery checkpoint for the active drawing or frame. */
export async function writeRecoveryCheckpoint(cp: RecoveryCheckpoint): Promise<void> {
  try {
    const db = await openRecoveryDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(cp);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("Recovery checkpoint skipped:", err);
  }
}

/** Marks a drawing's recovery checkpoint as cleanly flushed & removes stale crash state. */
export async function clearRecoveryCheckpoint(drawingId: string, frameId?: string): Promise<void> {
  try {
    const db = await openRecoveryDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(checkpointKey(drawingId, frameId));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal
  }
}

/** Removes all recovery records for a deleted drawing. */
export async function purgeDrawingRecovery(drawingId: string): Promise<void> {
  try {
    const db = await openRecoveryDb();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const all = await idbReq(store.getAllKeys() as IDBRequest<string[]>);
    for (const key of all) {
      if (key === drawingId || key.startsWith(`${drawingId}:`)) {
        store.delete(key);
      }
    }
  } catch {
    // ignore
  }
}

/** Reads any un-cleaned crash checkpoints left behind after an abrupt browser crash or close. */
export async function listPendingRecoveries(): Promise<RecoveryCheckpoint[]> {
  try {
    const db = await openRecoveryDb();
    const tx = db.transaction(STORE, "readonly");
    const rows = await idbReq(tx.objectStore(STORE).getAll() as IDBRequest<RecoveryCheckpoint[]>);
    return rows.filter((r) => !r.clean).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

/** Converts a Blob to PNG data URL without asynchronous FileReader failure on unload. */
export async function blobToDataUrlSafe(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return `data:${blob.type || "image/png"};base64,${btoa(binary)}`;
}

/** Fast canvas -> Blob helper yielding control cleanly, with synchronous dataURL fallback for unload. */
export function canvasToPngBlob(canvas: HTMLCanvasElement, synchronous = false): Promise<Blob> {
  if (synchronous) {
    const url = canvas.toDataURL("image/png");
    const raw = atob(url.split(",")[1] ?? "");
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return Promise.resolve(new Blob([bytes], { type: "image/png" }));
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode layer checkpoint"))),
      "image/png",
    );
  });
}
