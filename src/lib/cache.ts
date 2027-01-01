"use client";
// A copy of the company's records on this device (IndexedDB), so Shehena opens at once
// and then only asks the server for what changed. Cleared on sign-out.
const DB = "shehena-cache", STORE = "kv";
function open(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    if (typeof indexedDB === "undefined") return bad(new Error("no indexedDB"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open();
    return await new Promise<T | undefined>((ok) => {
      const tx = db.transaction(STORE, mode); const req = f(tx.objectStore(STORE));
      req.onsuccess = () => ok(req.result); req.onerror = () => ok(undefined);
      tx.oncomplete = () => db.close();
    });
  } catch { return undefined; }
}
export const cacheGet = <T,>(key: string) => run<T>("readonly", (s) => s.get(key) as IDBRequest<T>);
export const cacheSet = (key: string, val: unknown) => run("readwrite", (s) => s.put(val, key));
/** Remove every saved copy on this device (sign-out). */
export const cacheClear = () => run("readwrite", (s) => s.clear());
