// Envoi de la fiche dans Google Drive avec sa galerie photo, et ajout de photos à la galerie.
import type { Project } from '../model/model'
import { nextId } from '../model/model'
import type { ArticleBrief, GalleryPhoto } from './brief'
import { briefFileName, briefHtml, briefJson, briefMarkdown, MAX_GALLERY } from './brief'
import { ensureGalleryPhoto, sendBriefToDrive } from '../google/drive'
import { getMedia, putMedia } from '../store/db'
import { identifyMedia, MediaImportError, stableCopy, toWebJpeg, usableImage } from '../render/media'
import { describeImportError } from '../store/app'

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

/**
 * Ajoute à la galerie des photos choisies sur l'appareil (copiées dans l'appli, HEIC converties en JPEG).
 * Renvoie les photos ajoutées et, pour chaque refus, le nom du fichier et la raison.
 */
export async function importGalleryFiles(files: File[], room: number, onProgress?: (done: number, total: number) => void): Promise<{ added: GalleryPhoto[]; refused: string[] }> {
  const added: GalleryPhoto[] = []
  const refused: string[] = []
  const list = files.slice(0, Math.max(0, room))
  for (let i = 0; i < list.length; i++) {
    const picked = list[i]
    onProgress?.(i, list.length)
    try {
      const copy = await stableCopy(picked)
      const id = await identifyMedia(copy)
      if (id?.kind === 'video') throw new MediaImportError("c'est une vidéo : la galerie ne contient que des photos (les vidéos vont dans le montage).")
      if (!id) throw new MediaImportError("ce n'est pas une photo.")
      const img = await usableImage(id.file)
      const mediaId = await putMedia(img, img.name)
      added.push({ id: nextId(), mediaId, name: img.name })
    } catch (e) {
      console.warn('Photo ignorée', picked.name, picked.type, e)
      refused.push(`« ${picked.name} » : ${e instanceof MediaImportError ? e.message : await describeImportError(e)}`)
    }
  }
  if (files.length > room) refused.push(`${files.length - room} photo(s) au-delà de ${MAX_GALLERY} : non ajoutée(s).`)
  return { added, refused }
}
