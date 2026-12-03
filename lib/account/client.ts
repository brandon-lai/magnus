// Your player key and what it holds on the server, from the browser. The key is the account:
// there's no email or password, so the key lives in this browser's localStorage and is shown
// to you once, when it's made. Every server answer is passed on as the server gave it.
import type { Save } from "@/lib/career/store"

export type Answer<T> = { ok: true; status: number; body: T } | { ok: false; status: number; error: string; body?: Record<string, unknown> }

export async function ask<T>(path: string, init: RequestInit & { key?: string | null } = {}): Promise<Answer<T>> {
  const { key, ...rest } = init
  const headers = new Headers(rest.headers)
  if (rest.body) headers.set("content-type", "application/json")
  if (key) headers.set("authorization", `Bearer ${key}`)
  let res: Response
  try {
    res = await fetch(path, { ...rest, headers, cache: "no-store" })
  } catch {
    return { ok: false, status: 0, error: "Couldn't reach the server. Check the connection and try again." }
  }
  let body: Record<string, unknown> | null = null
  try {
    body = (await res.json()) as Record<string, unknown>
  } catch {
    // Not JSON: a platform error page, not one of ours.
  }
  if (res.ok && body) return { ok: true, status: res.status, body: body as T }
  const error = typeof body?.error === "string" ? body.error : `The server answered ${res.status} without a reason.`
  return { ok: false, status: res.status, error, body: body ?? undefined }
}

const KEY = "magnus.playerKey"
export const KEY_PATTERN = /^mgk_[A-Za-z0-9_-]{32}$/

export function getKey(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
export const setKey = (key: string) => localStorage.setItem(KEY, key)
export const forgetKey = () => localStorage.removeItem(KEY)

export type Me = { player: { name: string; created: string }; holds: { cards: number; saves: number; traces: number } }
export const fetchMe = (key: string) => ask<Me>("/api/account", { key })
export const makeAccount = (name: string) => ask<{ key: string; player: { name: string; created: string } }>("/api/account", { method: "POST", body: JSON.stringify({ name }) })
export const renameAccount = (key: string, name: string) => ask<{ player: { name: string } }>("/api/account", { method: "PATCH", key, body: JSON.stringify({ name }) })
export const deleteAccount = (key: string) => ask<{ deleted: Me["holds"] }>("/api/account", { method: "DELETE", key })
export const deleteServerTraces = (key: string | null) => ask<{ deleted: number }>("/api/traces", { method: "DELETE", key })

// --- career backups -----------------------------------------------------------------------

export type Backup = { id: string; name: string | null; season: number | null; week: number | null; updated: string; bytes: number }
export const listBackups = (key: string) => ask<{ saves: Backup[] }>("/api/saves", { key })
export const backUp = (key: string, save: Save) => ask<{ updated: string }>(`/api/saves/${encodeURIComponent(save.id)}`, { method: "PUT", key, body: JSON.stringify(save) })
export const fetchBackup = (key: string, id: string) => ask<{ save: Save; updated: string }>(`/api/saves/${encodeURIComponent(id)}`, { key })
export const deleteBackup = (key: string, id: string) => ask<{ deleted: number }>(`/api/saves/${encodeURIComponent(id)}`, { method: "DELETE", key })
