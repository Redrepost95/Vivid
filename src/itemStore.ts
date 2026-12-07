// Where the library lives in the browser. Signed-out artworks stay in "vivid-library"
// ("guest" scope) while each signed-in account owns its own isolated IndexedDB database.
import type { Item } from "./drawings";

const BASE_DATABASE = "vivid-library";
export const GUEST_SCOPE = "guest";

let currentScope = GUEST_SCOPE;
const databases = new Map<string, Promise<IDBDatabase>>();

export function getLibraryScope(): string {
  return currentScope;
}

export function setLibraryScope(scope: string): void {
  currentScope = scope || GUEST_SCOPE;
}

export function scopeForUser(userId: string | null | undefined): string {
  return userId ? `user:${userId}` : GUEST_SCOPE;
}

function dbNameForScope(scope: string): string {
  return scope === GUEST_SCOPE ? BASE_DATABASE : `${BASE_DATABASE}--${scope}`;
}

function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result);
    source.onerror = () => reject(source.error);
  });
}

function openDatabase(scope = currentScope): Promise<IDBDatabase> {
  const dbName = dbNameForScope(scope);
  const existing = databases.get(dbName);
  if (existing) return existing;

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("items", { keyPath: "id" });
      open.result.createObjectStore("meta");
    };
    open.onsuccess = () => {
      const db = open.result;
      db.onclose = () => databases.delete(dbName);
      db.onversionchange = () => {
        db.close();
        databases.delete(dbName);
      };
      resolve(db);
    };
    open.onerror = () => {
      databases.delete(dbName);
      reject(open.error);
    };
  });
  databases.set(dbName, opening);
  return opening;
}

/** Opens the store for `scope`. Returns saved items, or null if nothing was ever saved in that scope. */
export async function openStore(scope = currentScope): Promise<Item[] | null> {
  const db = await openDatabase(scope);
  const transaction = db.transaction(["items", "meta"], "readonly");
  const [items, order] = await Promise.all([
    request(transaction.objectStore("items").getAll() as IDBRequest<Item[]>),
    request(transaction.objectStore("meta").get("order") as IDBRequest<string[] | undefined>),
  ]);
  if (!order) return null;

  const position = new Map(order.map((id, i) => [id, i]));
  return items.sort(
    (a, b) => (position.get(a.id) ?? order.length) - (position.get(b.id) ?? order.length),
  );
}

/** Writes what changed in `scope`, as one all-or-nothing transaction. */
export async function writeStore(
  changed: Item[],
  removed: string[],
  order: string[],
  scope = currentScope,
): Promise<void> {
  const db = await openDatabase(scope);
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(["items", "meta"], "readwrite");
    const items = transaction.objectStore("items");
    for (const item of changed) items.put(item);
    for (const id of removed) items.delete(id);
    transaction.objectStore("meta").put(order, "order");
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** Atomically replaces every item and order key in `scope` with `nextItems`. */
export async function replaceScopeStore(
  nextItems: Item[],
  scope = currentScope,
): Promise<void> {
  const db = await openDatabase(scope);
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(["items", "meta"], "readwrite");
    const itemsStore = transaction.objectStore("items");
    itemsStore.clear();
    for (const item of nextItems) itemsStore.put(item);
    transaction.objectStore("meta").put(
      nextItems.map((i) => i.id),
      "order",
    );
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
