// Rushes d'un projet archivés dans Google Drive (« Mon Montage – Rushes / <projet> ») : fichiers d'origine des vidéos et
// photos du montage, photos de la galerie, musique importée, fond des génériques, plus un fichier projet léger.
// But : pouvoir refaire le montage après avoir effacé les fichiers du téléphone (ou sur un autre appareil).
import type { Project } from '../model/model'
import { isCarton } from '../model/model'
import * as db from '../store/db'
import { store } from '../store/app'
import { createProjectFile } from '../store/backup'
import { downloadDriveFile, driveFileAlive, driveToken, subFolder, uploadLarge } from '../google/drive'
import { driveFolderFor } from './projectFolder'

const driveFolderAlive = driveFileAlive

export interface ProjectMedia { mediaId: string; name: string; role: string }

/** Médias utilisés par le projet (sans doublon), avec un nom lisible pour Drive. */
export async function projectMedia(p: Project): Promise<ProjectMedia[]> {
  const metas = new Map((await db.allMediaMeta()).map(m => [m.id, m]))
  const out: ProjectMedia[] = []
  const add = (mediaId: string | null | undefined, name: string | undefined, role: string) => {
    if (!mediaId || out.some(m => m.mediaId === mediaId)) return
    out.push({ mediaId, name: (name || metas.get(mediaId)?.name || 'media').trim(), role })
  }
  p.clips.filter(c => !isCarton(c)).forEach(c => add(c.mediaId, c.displayName, c.type === 'PHOTO' ? 'photo du montage' : 'vidéo'))
  ;(p.article?.gallery ?? []).forEach(g => add(g.mediaId, g.name, 'photo de la galerie'))
  add(p.music.customMediaId, undefined, 'musique')
  add(p.cardBackgroundMediaId, undefined, 'fond des génériques')
  return out
}

/** Médias du projet absents de l'appli (téléphone changé, projet réimporté…). */
export async function missingMedia(p: Project): Promise<ProjectMedia[]> {
  const all = await projectMedia(p)
  const missing: ProjectMedia[] = []
  for (const m of all) if (!(await db.hasMedia(m.mediaId))) missing.push(m)
  return missing
}

/** Rushes pas encore archivés (ou dont le fichier Drive a disparu n'est pas vérifié ici : voir archiveRushes). */
export async function rushesToArchive(p: Project): Promise<ProjectMedia[]> {
  const files = p.archive?.files ?? {}
  return (await projectMedia(p)).filter(m => !files[m.mediaId])
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90)

export interface ArchiveProgress { file: number; files: number; name: string; sent: number; size: number }

/**
 * Archive les rushes du projet ouvert : envoie seulement ceux qui ne sont pas déjà dans le dossier Drive du projet,
 * puis met à jour le fichier projet léger. Les fichiers déjà envoyés restent acquis si l'envoi est interrompu.
 */
export async function archiveRushes(onProgress: (p: ArchiveProgress) => void): Promise<{ sent: number; total: number; folderId: string }> {
  let project = store.get().project
  // Sous-dossier « Rushes » du dossier du projet ; une archive faite avant ce rangement garde son dossier.
  const known = project.archive?.folderId
  const folderId = known && await driveFolderAlive(known) ? known : await subFolder(await driveFolderFor(project.id), 'Rushes')
  const files: Record<string, string> = folderId === project.archive?.folderId ? { ...(project.archive?.files ?? {}) } : {}
  // Fichiers supprimés de Drive entre-temps : à renvoyer.
  for (const [mediaId, fileId] of Object.entries(files)) if (!(await driveFileAlive(fileId))) delete files[mediaId]
  const media = await projectMedia(project)
  const todo = media.filter(m => !files[m.mediaId])
  const save = (extra: Partial<NonNullable<Project['archive']>> = {}) => {
    project = store.get().project
    store.setArchive(project.id, { folderId, files: { ...files }, at: Date.now(), projectFileId: project.archive?.projectFileId, ...extra })
  }
  let i = 0
  for (const m of todo) {
    const blob = await db.getMedia(m.mediaId)
    if (!blob) { i++; continue } // absent de l'appli : rien à envoyer
    const name = `${String(media.indexOf(m) + 1).padStart(2, '0')} - ${safe(m.name)}`
    onProgress({ file: i + 1, files: todo.length, name: m.name, sent: 0, size: blob.size })
    files[m.mediaId] = await uploadLarge(blob, name, folderId, sent => onProgress({ file: i + 1, files: todo.length, name: m.name, sent, size: blob.size }))
    save(); await store.flushSave() // chaque fichier envoyé est noté tout de suite
    i++
  }
  // Fichier projet léger (remplacé à chaque archivage).
  const old = store.get().project.archive?.projectFileId
  const file = await createProjectFile(project.id)
  const projectFileId = await uploadLarge(file, `Projet - ${safe(project.name) || 'Projet'}.monmontage`, folderId)
  save({ projectFileId })
  await store.flushSave() // l'archive est notée tout de suite (pas seulement après le délai d'enregistrement)
  if (old && old !== projectFileId) { try { await trashFile(old) } catch { /* sans importance */ } }
  return { sent: todo.length, total: media.length, folderId }
}

async function trashFile(id: string) {
  const t = await driveToken()
  await fetch(`https://www.googleapis.com/drive/v3/files/${id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) })
}

/** Retélécharge depuis Drive les médias absents de l'appli. Renvoie le nombre récupéré et ceux introuvables. */
export async function recoverRushes(onProgress: (done: number, total: number, name: string) => void): Promise<{ recovered: number; notFound: string[] }> {
  const project = store.get().project
  const files = project.archive?.files ?? {}
  const missing = await missingMedia(project)
  const notFound: string[] = []
  let recovered = 0
  for (let i = 0; i < missing.length; i++) {
    const m = missing[i]
    onProgress(i, missing.length, m.name)
    const fileId = files[m.mediaId]
    const blob = fileId ? await downloadDriveFile(fileId) : null
    if (!blob) { notFound.push(m.name); continue }
    await db.putMediaWithId(m.mediaId, blob, m.name, blob.type || 'application/octet-stream')
    recovered++
  }
  store.mediaChanged()
  await store.refreshProjects()
  return { recovered, notFound }
}
