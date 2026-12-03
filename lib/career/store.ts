// Career saves live in this browser's IndexedDB: one record per career, holding the career
// and any rounds you've played for the current week's event. Nothing here leaves the device.
import type { Career, Played } from "./engine"

export type Save = { id: string; career: Career; played: Played; updated: number }

const DB = "magnus"
const STORE = "careers"

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser can't store saves (IndexedDB is off)."))
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error("Couldn't open the save store."))
  })
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode)
      const req = run(t.objectStore(STORE))
      t.oncomplete = () => resolve(req.result)
      t.onerror = () => reject(t.error ?? new Error("The save didn't complete."))
      t.onabort = () => reject(t.error ?? new Error("The save was interrupted."))
    })
  } finally {
    db.close()
  }
}

export const listSaves = async () => ((await tx("readonly", (s) => s.getAll())) as Save[]).sort((a, b) => b.updated - a.updated)
export const loadSave = async (id: string) => ((await tx("readonly", (s) => s.get(id))) as Save | undefined) ?? null
export const writeSave = (career: Career, played: Played = {}) =>
  tx("readwrite", (s) => s.put({ id: career.id, career, played, updated: Date.now() } satisfies Save))
export const deleteSave = (id: string) => tx("readwrite", (s) => s.delete(id))
