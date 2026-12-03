// Career saves live in this browser's IndexedDB: one record per career, holding the career
// and any rounds you've played for the current week's event. It leaves the device only when
// you back a career up to your player key (/api/saves).
import { STORES, tx as idb } from "@/lib/idb"
import type { Career, Played } from "./engine"

export type Save = { id: string; career: Career; played: Played; updated: number }

const tx = <T,>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) => idb(STORES.careers, mode, run)

export const listSaves = async () => ((await tx("readonly", (s) => s.getAll())) as Save[]).sort((a, b) => b.updated - a.updated)
export const loadSave = async (id: string) => ((await tx("readonly", (s) => s.get(id))) as Save | undefined) ?? null
export const writeSave = (career: Career, played: Played = {}) =>
  tx("readwrite", (s) => s.put({ id: career.id, career, played, updated: Date.now() } satisfies Save))
export const deleteSave = (id: string) => tx("readwrite", (s) => s.delete(id))
/** Put a whole save record back as it was, as when restoring a backup. */
export const putSave = (save: Save) => tx("readwrite", (s) => s.put(save))
