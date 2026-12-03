// The browser's one IndexedDB database. Version 2 added the weekly store; opening at the
// new version upgrades an old database in place and keeps its careers.
const DB = "magnus"
const VERSION = 2
export const STORES = { careers: "careers", weekly: "weekly" } as const
type Store = (typeof STORES)[keyof typeof STORES]

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser can't store saves (IndexedDB is off)."))
    const req = indexedDB.open(DB, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORES.careers)) db.createObjectStore(STORES.careers, { keyPath: "id" })
      if (!db.objectStoreNames.contains(STORES.weekly)) db.createObjectStore(STORES.weekly, { keyPath: "id" })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error("Couldn't open the save store."))
    req.onblocked = () => reject(new Error("Magnus is open in another tab with an older version. Close it and try again."))
  })
}

export async function tx<T>(store: Store, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode)
      const req = run(t.objectStore(store))
      t.oncomplete = () => resolve(req.result)
      t.onerror = () => reject(t.error ?? new Error("The save didn't complete."))
      t.onabort = () => reject(t.error ?? new Error("The save was interrupted."))
    })
  } finally {
    db.close()
  }
}
