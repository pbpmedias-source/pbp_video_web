// Envoi de la fiche dans Google Drive avec sa galerie photo, et ajout de photos à la galerie.
import type { Project } from '../model/model'
import { nextId } from '../model/model'
import type { ArticleBrief, GalleryPhoto } from './brief'
import { briefFileName, briefHtml, briefJson, briefMarkdown, MAX_GALLERY } from './brief'
import { downloadGalleryPhoto, ensureGalleryPhoto, sendBriefToDrive } from '../google/drive'
import { getMedia, putMedia } from '../store/db'
import { driveFolderFor } from '../archive/projectFolder'
import { identifyMedia, MediaImportError, stableCopy, toWebJpeg, usableImage } from '../render/media'
import { describeImportError } from '../store/app'

/**
 * Envoie les photos de la galerie (réduites pour le web, réutilisées si déjà envoyées), puis la fiche (.json + Doc).
 * Renvoie la fiche à jour (identifiants Drive des photos et de la fiche).
 */
export async function sendBriefWithGallery(b: ArticleBrief, project: Project, onPhoto?: (done: number, total: number) => void): Promise<ArticleBrief> {
  const base = briefFileName(b)
  const folderId = await driveFolderFor(project.id) // dossier du projet dans Drive
  const items = b.gallery ?? []
  const gallery: GalleryPhoto[] = []
  for (let i = 0; i < items.length; i++) {
    onPhoto?.(i, items.length)
    const g = items[i]
    const blob = await getMedia(g.mediaId)
    if (!blob) {
      // Photo absente de l'appli (effacée par erreur par le ménage des anciennes versions) : on la garde si elle est
      // dans Drive, et on la remet dans l'appli.
      if (!g.driveId) continue
      const restored = await downloadGalleryPhoto(g.driveId).catch(() => null)
      if (restored) gallery.push({ ...g, mediaId: await putMedia(restored.blob, g.name) })
      else gallery.push(g)
      continue
    }
    const driveId = await ensureGalleryPhoto(g.driveId, `${base}_photo-${String(i + 1).padStart(2, '0')}.jpg`, () => toWebJpeg(blob), folderId)
    gallery.push({ ...g, driveId })
  }
  const next: ArticleBrief = { ...b, gallery }
  const drive = await sendBriefToDrive(briefFileName(next), briefJson(next, project), briefHtml(briefMarkdown(next, project)), project.id, b.drive, folderId)
  return { ...next, drive }
}

/** Photos de l'article publié (identifiants Drive gardés lors de la rédaction) absentes de la galerie de la fiche. */
export function missingPublishedPhotos(b: ArticleBrief): string[] {
  const state = b.redaction?.state as { article?: { galerie?: { fichier_id?: string }[] }; wp_media?: Record<string, unknown> } | null | undefined
  if (!state) return []
  const fromCaptions = (state.article?.galerie ?? []).map(g => g.fichier_id).filter((x): x is string => !!x)
  const ids = fromCaptions.length ? fromCaptions : Object.keys(state.wp_media ?? {})
  const have = new Set((b.gallery ?? []).map(g => g.driveId))
  return ids.filter(id => !have.has(id))
}

/** Récupère depuis Google Drive les photos de l'article publié qui ont disparu de la galerie de la fiche. */
export async function recoverPublishedPhotos(ids: string[]): Promise<{ added: GalleryPhoto[]; failed: number }> {
  const added: GalleryPhoto[] = []
  let failed = 0
  for (const id of ids) {
    try {
      const f = await downloadGalleryPhoto(id)
      if (!f) { failed++; continue }
      added.push({ id: nextId(), mediaId: await putMedia(f.blob, f.name), name: f.name, driveId: id })
    } catch { failed++ }
  }
  return { added, failed }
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
