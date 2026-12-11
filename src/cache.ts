/** The last answers from the server, kept in IndexedDB so Colisée opens at once, even offline. */
const DATABASE = 'colisee';
const STORE = 'cache';

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const run = async <Result>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<Result>) => {
  const database = await open();
  try {
    return await new Promise<Result>((resolve, reject) => {
      const request = work(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
};

/**
 * The same answers in memory once read or kept, for a tab opened again to draw them at once: waiting for IndexedDB left
 * the page empty for a moment at each switch.
 */
const memory = new Map<string, unknown>();

export const remembered = <Value>(key: string): Value | undefined => memory.get(key) as Value | undefined;

export async function cached<Value>(key: string): Promise<Value | undefined> {
  try {
    const value = await run<Value | undefined>('readonly', store => store.get(key));
    if (undefined !== value && !memory.has(key)) memory.set(key, value);

    return value;
  } catch {
    return undefined;
  }
}

export async function keep(key: string, value: unknown) {
  memory.set(key, value);
  try {
    await run('readwrite', store => store.put(value, key));
  } catch {
    // No IndexedDB (private window): Colisée only opens online.
  }
}

export async function forget(key: string) {
  memory.delete(key);
  try {
    await run('readwrite', store => store.delete(key));
  } catch {
    // Nothing kept.
  }
}
