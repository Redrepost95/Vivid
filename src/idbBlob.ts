// WebKit / iOS Safari can fail IDBObjectStore.put() with "Error preparing Blob/File data to be stored
// in object store" (especially when re-storing Blobs returned from a prior IndexedDB read). Converting
// Blobs to plain ArrayBuffer payloads before starting an IDB transaction avoids Blob serialization entirely.

export interface IdbBinary {
  bytes: ArrayBuffer;
  type: string;
}

/** Reads a Blob into transferable ArrayBuffer bytes before opening an IndexedDB transaction. */
export async function packIdbBlob(blob: Blob | null): Promise<IdbBinary | null> {
  if (!blob) return null;
  return { bytes: await blob.arrayBuffer(), type: blob.type || "image/png" };
}

/**
 * Rehydrates stored binary bytes (or detaches a legacy IndexedDB Blob into an in-memory Blob)
 * so cached Blobs never hold stale WebKit IDB file handles.
 */
export async function unpackIdbBlob(raw: unknown): Promise<Blob | null> {
  if (!raw) return null;
  if (raw instanceof Blob) {
    try {
      const bytes = await raw.arrayBuffer();
      return new Blob([bytes], { type: raw.type || "image/png" });
    } catch {
      return raw;
    }
  }
  if (typeof raw === "object" && "bytes" in raw) {
    const { bytes, type } = raw as { bytes: ArrayBuffer | Uint8Array; type?: string };
    const view = bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes;
    return new Blob([view], { type: type || "image/png" });
  }
  return null;
}
