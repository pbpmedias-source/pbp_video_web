// Miniature YouTube tirée du générique de début du projet (1280 × 720, JPEG), envoyée après chaque publication.
// YouTube n'accepte les miniatures personnalisées que des chaînes vérifiées (youtube.com/verify).
import type { Project } from '../model/model'
import { kitFor } from '../model/model'
import { drawTitleCard, kitColors, loadCardFonts } from '../render/painter'
import { loadLogo } from '../render/renderer'
import { decodeImage } from '../render/media'
import * as db from '../store/db'
import { store } from '../store/app'
import { getAccessToken } from './auth'

const W = 1280, H = 720

/** Image JPEG du générique de début (affiché même s'il est désactivé dans la vidéo). */
export async function renderThumbnail(p: Project): Promise<Blob> {
  await loadCardFonts()
  const branding = store.get().branding
  const kit = kitFor(branding, p)
  const logo = await loadLogo(kit.logoMediaId, H / 2)
  let background: ImageBitmap | null = null
  if (p.cardBackgroundMediaId) {
    const b = await db.getMedia(p.cardBackgroundMediaId)
    if (b) { try { background = await decodeImage(b, W * 2, H * 2) } catch { background = null } }
  }
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  drawTitleCard(canvas.getContext('2d')!, W, H, p.cardStyle, p.titleCard, logo, background, kitColors(kit))
  background?.close(); logo?.close()
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Image de la miniature impossible.'))), 'image/jpeg', 0.9))
}

/** Envoie la miniature d'une vidéo ; message clair si la chaîne n'est pas vérifiée. */
export async function setThumbnail(videoId: string, image: Blob, interactive = false): Promise<void> {
  const token = await getAccessToken(interactive)
  const r = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' }, body: image,
  })
  if (r.ok) return
  let reason = ''
  try { const j = await r.json(); reason = j?.error?.errors?.[0]?.reason ?? j?.error?.message ?? '' } catch { /* corps vide */ }
  if (r.status === 403) throw new Error('YouTube refuse les miniatures personnalisées pour cette chaîne : vérifiez-la sur youtube.com/verify (numéro de téléphone), puis réessayez.')
  throw new Error(`Miniature refusée par YouTube (${r.status}${reason ? ` : ${reason}` : ''}).`)
}

/** Génère et envoie la miniature de la vidéo du projet ; le résultat est noté dans le projet. */
export async function applyThumbnail(projectId: string, videoId: string, interactive = false): Promise<boolean> {
  const p = store.get().project.id === projectId ? store.get().project : await db.loadProject(projectId)
  if (!p) return false
  try {
    await setThumbnail(videoId, await renderThumbnail(p), interactive)
    await store.setYouTubeThumbnail(projectId, { ok: true, at: Date.now() })
    return true
  } catch (e) {
    await store.setYouTubeThumbnail(projectId, { ok: false, message: e instanceof Error ? e.message : String(e), at: Date.now() })
    return false
  }
}
