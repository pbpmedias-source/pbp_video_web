// Sauvegarde et restauration des projets et des chartes dans un fichier (« .monmontage »).
// Les projets ne vivent que dans ce navigateur : la sauvegarde permet de les garder à l'abri (Drive, ordinateur)
// et de les retrouver sur un autre appareil.
//
// Format : une ligne d'en-tête « MONMONTAGE-SAUVEGARDE-1 », la taille de l'index (12 chiffres) sur la ligne suivante,
// l'index JSON (projets, chartes, liste des médias avec leur position), puis le contenu des médias à la suite.
// Le fichier est assemblé sans tout charger en mémoire (Blob composé des médias enregistrés).
// Ni les clés (rédaction, YouTube, Google) ni les réglages de connexion ne sont inclus.

import type { Branding, Project } from '../model/model'
import * as db from './db'

const MAGIC = 'MONMONTAGE-SAUVEGARDE-1\n'
const LEN_DIGITS = 12

interface BackupMedia { id: string; name: string; type: string; size: number; offset: number }
interface BackupIndex {
  app: 'Mon Montage'; version: 1; createdAt: number
  projects: Project[]; branding: Branding; media: BackupMedia[]
}

/**
 * Projets, chartes et médias à sauvegarder, avec la taille totale (pour l'annoncer avant).
 * projectIds : un ou quelques projets seulement (avec la charte qu'ils utilisent) ; absent : tous les projets.
 */
export async function backupContents(withExports: boolean, projectIds?: string[]) {
  const [all, allBranding, metas] = await Promise.all([db.loadAllProjects(), db.loadBranding(), db.allMediaMeta()])
  const projects = projectIds ? all.filter(p => projectIds.includes(p.id)) : all
  const kitIds = new Set(projects.map(p => p.kitId ?? allBranding.defaultKitId))
  const branding: Branding = projectIds ? { ...allBranding, kits: allBranding.kits.filter(k => kitIds.has(k.id)) } : allBranding
  const used = db.usedMediaIds(projects, branding, withExports)
  const media = metas.filter(m => used.has(m.id))
  // Exports non inclus : retirés des projets sauvegardés (ils se refont en un appui).
  const saved = withExports ? projects : projects.map(p => ({ ...p, lastExport: null, verticalExport: null }))
  return { projects: saved, branding, media, size: media.reduce((n, m) => n + m.size, 0) }
}

/** Crée le fichier de sauvegarde. */
export async function createBackup(withExports: boolean, onProgress?: (done: number, total: number) => void, projectIds?: string[]): Promise<{ file: File; projects: number; missing: number }> {
  const c = await backupContents(withExports, projectIds)
  const parts: Blob[] = []
  const media: BackupMedia[] = []
  let offset = 0
  let missing = 0
  for (let i = 0; i < c.media.length; i++) {
    onProgress?.(i, c.media.length)
    const m = c.media[i]
    const blob = await db.getMedia(m.id)
    if (!blob) { missing++; continue }
    media.push({ id: m.id, name: m.name, type: m.type || blob.type, size: blob.size, offset })
    parts.push(blob)
    offset += blob.size
  }
  const index: BackupIndex = { app: 'Mon Montage', version: 1, createdAt: Date.now(), projects: c.projects, branding: c.branding, media }
  const json = new TextEncoder().encode(JSON.stringify(index))
  const head = MAGIC + String(json.byteLength).padStart(LEN_DIGITS, '0') + '\n'
  const day = new Date().toISOString().slice(0, 10)
  // Un seul projet : fichier à son nom (ex. « Marché-de-Noël_2026-11-30.monmontage »).
  const one = c.projects.length === 1 && projectIds ? c.projects[0].name.normalize('NFD').replace(/\p{Mn}+/gu, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) : ''
  const file = new File([head, json, ...parts], `${one || 'MonMontage-sauvegarde'}_${day}.monmontage`, { type: 'application/octet-stream' })
  return { file, projects: c.projects.length, missing }
}

/**
 * Fichier projet léger (montage, fiche, article, charte) sans les médias : il se range avec les rushes archivés dans
 * Drive ; une fois importé, « Récupérer depuis Drive » retélécharge les médias.
 */
export async function createProjectFile(projectId: string): Promise<File> {
  const c = await backupContents(false, [projectId])
  const index: BackupIndex = { app: 'Mon Montage', version: 1, createdAt: Date.now(), projects: c.projects, branding: c.branding, media: [] }
  const json = new TextEncoder().encode(JSON.stringify(index))
  const head = MAGIC + String(json.byteLength).padStart(LEN_DIGITS, '0') + '\n'
  return new File([head, json], 'projet.monmontage', { type: 'application/octet-stream' })
}

/** Lecture d'une tranche du fichier, réessayée (fichiers transmis par Android parfois lents à être disponibles). */
async function readSlice(file: Blob, start: number, end: number): Promise<ArrayBuffer> {
  let last: unknown = null
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await file.slice(start, end).arrayBuffer() } catch (e) { last = e; await new Promise(r => setTimeout(r, 400 * (attempt + 1))) }
  }
  throw last
}

/** Lit l'index d'une sauvegarde (sans importer) : pour annoncer ce qui sera restauré. */
export async function readBackupIndex(file: File): Promise<{ index: BackupIndex; dataStart: number }> {
  const headLen = MAGIC.length + LEN_DIGITS + 1
  const head = new TextDecoder().decode(await readSlice(file, 0, headLen))
  if (!head.startsWith(MAGIC)) throw new Error("Ce fichier n'est pas une sauvegarde Mon Montage.")
  const len = parseInt(head.slice(MAGIC.length, MAGIC.length + LEN_DIGITS), 10)
  if (!Number.isFinite(len) || len <= 0) throw new Error('Sauvegarde endommagée (index illisible).')
  const index = JSON.parse(new TextDecoder().decode(await readSlice(file, headLen, headLen + len))) as BackupIndex
  if (index.app !== 'Mon Montage' || !Array.isArray(index.projects)) throw new Error('Sauvegarde endommagée (index invalide).')
  return { index, dataStart: headLen + len }
}

/**
 * Restaure une sauvegarde : médias absents copiés dans l'appli, projets ajoutés (ceux qui existent déjà sont remplacés
 * par la version de la sauvegarde), chartes ajoutées si elles n'existent pas encore.
 */
export async function restoreBackup(file: File, onProgress?: (done: number, total: number) => void): Promise<{ projects: number; kits: number }> {
  const { index, dataStart } = await readBackupIndex(file)
  for (let i = 0; i < index.media.length; i++) {
    onProgress?.(i, index.media.length)
    const m = index.media[i]
    if (await db.hasMedia(m.id)) continue
    const start = dataStart + m.offset
    const data = await readSlice(file, start, start + m.size)
    await db.putMediaWithId(m.id, new Blob([data], { type: m.type }), m.name, m.type)
  }
  for (const p of index.projects) await db.saveProject(p)
  const current = await db.loadBranding()
  const known = new Set(current.kits.map(k => k.id))
  const added = (index.branding?.kits ?? []).filter(k => !known.has(k.id))
  if (added.length) await db.saveBranding({ ...current, kits: [...current.kits, ...added] })
  return { projects: index.projects.length, kits: added.length }
}
