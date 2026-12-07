// Keeps the chosen directory on the PC in step with the library.
import { onFrameSaved } from "./animationStore";
import { readManifest, restoreAnimationFrames, writeLibrary } from "./diskFiles";
import { deletedIds, isDrawing, loadItems, onItemsSaved, saveItems } from "./drawings";

// Chromium's File System Access API, which TypeScript's DOM types don't fully cover.
declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      id?: string;
      mode?: "read" | "readwrite";
    }) => Promise<FileSystemDirectoryHandle>;
  }
  interface FileSystemHandle {
    queryPermission(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
    requestPermission(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  }
}

export type DiskStatus =
  | { state: "unsupported" }
  | { state: "off" }
  /** A folder is remembered, but the browser wants a click before allowing access. */
  | { state: "locked" | "saving" | "saved"; folder: string }
  | { state: "error"; message: string };

export interface DiskSync {
  chooseFolder: () => Promise<void>;
  reconnect: () => Promise<void>;
}

const ACCESS = { mode: "readwrite" } as const;

/** Directory handles can't go in localStorage, so the chosen one is kept in IndexedDB. */
function handleStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("vivid", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction("handles", mode);
      const request = run(transaction.objectStore("handles"));
      transaction.oncomplete = () => {
        database.close();
        resolve(request.result);
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

export function startDiskSync(
  onStatus: (status: DiskStatus) => void,
  /** Runs after drawings are brought back from the chosen folder. */
  onRestored: () => void,
): DiskSync {
  let handle: FileSystemDirectoryHandle | null = null;
  let connected = false;
  let queued = false;
  let queue = Promise.resolve();
  const dirtyFrames = new Map<string, Set<string>>();
  let frameSyncTimer = 0;

  const fail = (error: unknown) => {
    console.error(error);
    onStatus({ state: "error", message: error instanceof Error ? error.message : String(error) });
  };

  // Writes run one at a time, and changes made while waiting share the next one.
  const sync = () => {
    if (!connected || queued) return;
    queued = true;
    queue = queue.then(async () => {
      queued = false;
      const folder = handle!;
      onStatus({ state: "saving", folder: folder.name });
      try {
        const failed = await writeLibrary(folder, loadItems(), dirtyFrames);
        if (failed.length) throw new Error(`Couldn't save: ${failed.join(", ")}`);
        onStatus({ state: "saved", folder: folder.name });
      } catch (error) {
        fail(error);
      }
    });
  };

  const connect = async () => {
    // First bring back anything the folder has that Vivid doesn't, e.g. after clearing browser data.
    const { items: backedUp } = await readManifest(handle!);
    const items = loadItems();
    const known = new Set(items.map((item) => item.id));
    const deleted = deletedIds();
    const missing = backedUp.filter((item) => !known.has(item.id) && !deleted.has(item.id));
    for (const item of missing) {
      if (isDrawing(item) && item.animation) await restoreAnimationFrames(handle!, item);
    }
    connected = true;
    if (missing.length) {
      saveItems([...items, ...missing]); // this also syncs
      onRestored();
    } else {
      sync();
    }
  };

  const chooseFolder = async () => {
    try {
      const chosen = await window.showDirectoryPicker!({ id: "vivid", ...ACCESS });
      connected = false;
      await queue; // let any write to the previous folder finish
      handle = chosen;
      await handleStore("readwrite", (store) => store.put(chosen, "saveFolder"));
      await connect();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return; // cancelled
      fail(error);
    }
  };

  const reconnect = async () => {
    try {
      if (handle && (await handle.requestPermission(ACCESS)) === "granted") await connect();
    } catch (error) {
      fail(error);
    }
  };

  const resume = async () => {
    if (!window.showDirectoryPicker) return onStatus({ state: "unsupported" });
    handle =
      (await handleStore<FileSystemDirectoryHandle | undefined>("readonly", (store) =>
        store.get("saveFolder"),
      )) ?? null;
    if (!handle) onStatus({ state: "off" });
    else if ((await handle.queryPermission(ACCESS)) === "granted") await connect();
    else onStatus({ state: "locked", folder: handle.name });
  };

  onItemsSaved(sync);
  onFrameSaved((drawingId, frameId) => {
    let set = dirtyFrames.get(drawingId);
    if (!set) {
      set = new Set();
      dirtyFrames.set(drawingId, set);
    }
    set.add(frameId);
    if (!connected) return;
    window.clearTimeout(frameSyncTimer);
    frameSyncTimer = window.setTimeout(() => sync(), 400);
  });
  resume().catch(fail);
  return { chooseFolder, reconnect };
}
