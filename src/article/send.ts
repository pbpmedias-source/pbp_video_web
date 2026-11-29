// Envoi de la fiche dans Google Drive avec sa galerie photo, et ajout de photos à la galerie.
import type { Project } from '../model/model'
import { nextId } from '../model/model'
import type { ArticleBrief, GalleryPhoto } from './brief'
import { briefFileName, briefHtml, briefJson, briefMarkdown, MAX_GALLERY } from './brief'
import { ensureGalleryPhoto, sendBriefToDrive } from '../google/drive'
import { getMedia, putMedia } from '../store/db'
import { identifyMedia, probeImageFile, stableCopy, toWebJpeg } from '../render/media'

/**
 * Envoie les photos de la galerie (réduites pour le web, réutilisées si déjà envoyées), puis la fiche (.json + Doc).
 * Renvoie la fiche à jour (identifiants Drive des photos et de la fiche).
 */
export async function sendBriefWithGallery(b: ArticleBrief, project: Project, onPhoto?: (done: number, total: number) => void): Promise<ArticleBrief> {
  const base = briefFileName(b)
  const items = b.gallery ?? []
  const gallery: GalleryPhoto[] = []
  for (let i = 0; i < items.length; i++) {
    onPhoto?.(i, items.length)
    const g = items[i]
    const blob = await getMedia(g.mediaId)
    if (!blob) continue // photo supprimée de l'appli entre-temps
    const driveId = await ensureGalleryPhoto(g.driveId, `${base}_photo-${String(i + 1).padStart(2, '0')}.jpg`, () => toWebJpeg(blob))
    gallery.push({ ...g, driveId })
  }
  const next: ArticleBrief = { ...b, gallery }
  const drive = await sendBriefToDrive(briefFileName(next), briefJson(next, project), briefHtml(briefMarkdown(next, project)), project.id, b.drive)
  return { ...next, drive }
}

/** Ajoute à la galerie des photos choisies sur l'appareil (copiées dans l'appli). Renvoie les photos ajoutées et les refus. */
export async function importGalleryFiles(files: File[], room: number): Promise<{ added: GalleryPhoto[]; refused: string[] }> {
  const added: GalleryPhoto[] = []
  const refused: string[] = []
  for (const picked of files.slice(0, Math.max(0, room))) {
    try {
      const copy = await stableCopy(picked)
      const id = await identifyMedia(copy)
      if (id?.kind !== 'image') throw new Error('pas une photo')
      await probeImageFile(id.file)
      const mediaId = await putMedia(id.file, id.file.name)
      added.push({ id: nextId(), mediaId, name: id.file.name })
    } catch { refused.push(picked.name) }
  }
  if (files.length > room) refused.push(`${files.length - room} photo(s) au-delà de ${MAX_GALLERY}`)
  return { added, refused }
}
