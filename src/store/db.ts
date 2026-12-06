// Stockage local du navigateur (IndexedDB) : projets, chartes et fichiers médias.
// Équivalent web de ProjectRepository (un enregistrement par projet + branding) et de la galerie :
// les photos, vidéos, musiques et MP4 exportés sont copiés ici, car une page web ne peut pas
// relire un fichier de la galerie plus tard sans que l'utilisateur le choisisse à nouveau.

import type { Branding, Project } from '../model/model'
import { defaultBranding, uuid } from '../model/model'

const DB_NAME = 'mon-montage'
const DB_VERSION = 1
const PROJECTS = 'projects'
const SETTINGS = 'settings'
const MEDIA = 'media'
const MEDIA_META = 'mediaMeta'

export interface MediaMeta { id: string; name: string; type: string; size: number; addedAt: number }

let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: 'id' })
        if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS)
        if (!db.objectStoreNames.contains(MEDIA)) db.createObjectStore(MEDIA)
        if (!db.objectStoreNames.contains(MEDIA_META)) db.createObjectStore(MEDIA_META, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(db => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const s = tx.objectStore(store)
    const req = fn(s)
    let result: T
    if (req) req.onsuccess = () => { result = req.result }
    tx.oncomplete = () => resolve(result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée (espace de stockage plein ?)'))
  }))
}

// ---------- Projets ----------

export const loadAllProjects = () =>
  run<Project[]>(PROJECTS, 'readonly', s => s.getAll()).then(list =>
    (list ?? []).map(migrate).sort((a, b) => b.updatedAt - a.updatedAt))

export const loadProject = (id: string) =>
  run<Project | undefined>(PROJECTS, 'readonly', s => s.get(id)).then(p => (p ? migrate(p) : null))

export const saveProject = (p: Project) => run<IDBValidKey>(PROJECTS, 'readwrite', s => s.put(p))
export const deleteProjectRecord = (id: string) => run<undefined>(PROJECTS, 'readwrite', s => s.delete(id))

/** Complète un projet enregistré par une ancienne version (champs manquants). */
function migrate(p: Project): Project {
  return { ...p, cardBackgroundMediaId: p.cardBackgroundMediaId ?? null, kitId: p.kitId ?? null, lastExport: p.lastExport ?? null, youtube: p.youtube ?? null }
}

// ---------- Réglages généraux ----------

export const loadBranding = () =>
  run<Branding | undefined>(SETTINGS, 'readonly', s => s.get('branding')).then(b => (b && b.kits?.length ? b : defaultBranding()))
export const saveBranding = (b: Branding) => run<IDBValidKey>(SETTINGS, 'readwrite', s => s.put(b, 'branding'))

export const getSetting = <T>(key: string) => run<T | undefined>(SETTINGS, 'readonly', s => s.get(key))
export const setSetting = (key: string, value: unknown) => run<IDBValidKey>(SETTINGS, 'readwrite', s => s.put(value, key))

// ---------- Médias ----------

export async function putMedia(blob: Blob, name: string): Promise<string> {
  const id = uuid()
  try {
    await run<IDBValidKey>(MEDIA, 'readwrite', s => s.put(blob, id))
  } catch (e) {
    // Fichier fourni par le sélecteur Android (lien vers la galerie) que la base ne sait pas recopier :
    // on le lit entièrement en mémoire, puis on enregistre cette copie.
    if (isQuotaError(e)) throw e
    const copy = new Blob([await blob.arrayBuffer()], { type: blob.type })
    await run<IDBValidKey>(MEDIA, 'readwrite', s => s.put(copy, id))
    blob = copy
  }
  await run<IDBValidKey>(MEDIA_META, 'readwrite', s => s.put({ id, name, type: blob.type, size: blob.size, addedAt: Date.now() } satisfies MediaMeta))
  return id
}

/** Enregistre un média sous un identifiant donné (restauration d'une sauvegarde). */
export async function putMediaWithId(id: string, blob: Blob, name: string, type: string) {
  try {
    await run<IDBValidKey>(MEDIA, 'readwrite', s => s.put(blob, id))
  } catch (e) {
    if (isQuotaError(e)) throw e
    blob = new Blob([await blob.arrayBuffer()], { type })
    await run<IDBValidKey>(MEDIA, 'readwrite', s => s.put(blob, id))
  }
  blobCache.delete(id)
  await run<IDBValidKey>(MEDIA_META, 'readwrite', s => s.put({ id, name, type, size: blob.size, addedAt: Date.now() } satisfies MediaMeta))
}

export const isQuotaError = (e: unknown) =>
  e instanceof DOMException && (e.name === 'QuotaExceededError' || /quota|space/i.test(e.message))

const blobCache = new Map<string, Blob>()

export async function getMedia(id: string): Promise<Blob | null> {
  if (!id) return null
  const cached = blobCache.get(id)
  if (cached) return cached
  const b = await run<Blob | undefined>(MEDIA, 'readonly', s => s.get(id))
  if (b) blobCache.set(id, b)
  return b ?? null
}

export async function hasMedia(id: string): Promise<boolean> {
  if (!id) return false
  const n = await run<number>(MEDIA_META, 'readonly', s => s.count(id))
  return n > 0
}

export async function deleteMedia(id: string) {
  blobCache.delete(id)
  await run<undefined>(MEDIA, 'readwrite', s => s.delete(id))
  await run<undefined>(MEDIA_META, 'readwrite', s => s.delete(id))
}

export const allMediaMeta = () => run<MediaMeta[]>(MEDIA_META, 'readonly', s => s.getAll())

const urlCache = new Map<string, string>()
/** URL objet (blob:) d'un média, gardée en cache pour l'affichage. */
export async function mediaUrl(id: string): Promise<string | null> {
  const u = urlCache.get(id)
  if (u) return u
  const b = await getMedia(id)
  if (!b) return null
  const url = URL.createObjectURL(b)
  urlCache.set(id, url)
  return url
}

/** Supprime les médias que plus aucun projet ni aucune charte n'utilise. */
/** Médias utilisés par les projets et les chartes (withExports : vidéos exportées comprises). */
export function usedMediaIds(projects: Project[], branding: Branding, withExports = true): Set<string> {
  const used = new Set<string>()
  for (const p of projects) {
    p.clips.forEach(c => c.mediaId && used.add(c.mediaId))
    if (p.music.customMediaId) used.add(p.music.customMediaId)
    if (p.cardBackgroundMediaId) used.add(p.cardBackgroundMediaId)
    if (withExports && p.lastExport) used.add(p.lastExport.exportMediaId)
    if (withExports && p.verticalExport) used.add(p.verticalExport.exportMediaId)
    p.article?.gallery?.forEach(g => g.mediaId && used.add(g.mediaId)) // photos de la galerie (dont « Autres photos »)
  }
  branding.kits.forEach(k => k.logoMediaId && used.add(k.logoMediaId))
  return used
}

export async function collectGarbage(minAgeMs = 0) {
  const [projects, branding, metas] = await Promise.all([loadAllProjects(), loadBranding(), allMediaMeta()])
  const used = usedMediaIds(projects, branding)
  // minAgeMs : épargne les fichiers tout juste importés (projet ouvert pas encore enregistré).
  for (const m of metas) if (!used.has(m.id) && Date.now() - m.addedAt >= minAgeMs) await deleteMedia(m.id)
}

/** Demande au navigateur de ne pas effacer les données du site quand l'espace manque. */
export async function requestPersistence() {
  try { if (navigator.storage?.persist) await navigator.storage.persist() } catch { /* sans importance */ }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.()
    return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null
  } catch { return null }
}
