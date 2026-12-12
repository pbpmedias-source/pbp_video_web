// Piste de sous-titres (CC) de la vidéo YouTube : les sous-titres relus dans l'appli sont envoyés à côté de la vidéo
// (API captions, format SRT) au lieu d'être incrustés ; une correction se met à jour sans renvoyer la vidéo.
import type { Project } from '../model/model'
import { store } from '../store/app'
import * as db from '../store/db'
import { captionsSignature, projectCues, timingSignature, toSrt } from '../subtitles/srt'
import { AuthError, describeAuthError, getCaptionsToken, invalidateToken } from './auth'

const API = 'https://www.googleapis.com/youtube/v3/captions'
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/captions'
/** Nom de la piste dans YouTube (sert aussi à la retrouver pour la mettre à jour). */
export const TRACK_NAME = 'Français (relu par PBP Médias)'

export type CaptionsState =
  | { kind: 'none' }        // pas de vidéo YouTube ou pas de sous-titres
  | { kind: 'mismatch' }    // montage modifié depuis l'envoi : horaires faux, renvoyer la vidéo d'abord
  | { kind: 'todo' }        // jamais envoyée
  | { kind: 'outdated' }    // sous-titres corrigés depuis l'envoi
  | { kind: 'failed'; message: string }
  | { kind: 'ok' }

/** Où en est la piste CC de la vidéo YouTube du projet. */
export function captionsState(p: Project): CaptionsState {
  const yt = p.youtube
  if (!yt) return { kind: 'none' }
  const lines = projectCues(p).length
  const c = yt.captions
  if (!lines && !c?.trackId) return { kind: 'none' }
  if (yt.timing && yt.timing !== timingSignature(p)) return { kind: 'mismatch' }
  if (!c) return { kind: 'todo' }
  if (!c.ok) return { kind: 'failed', message: c.message ?? 'Envoi refusé.' }
  return c.signature === captionsSignature(p) ? { kind: 'ok' } : { kind: 'outdated' }
}

async function api(url: string, init: RequestInit, token: string): Promise<Response> {
  const r = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } })
  if (r.status === 401) invalidateToken(token)
  return r
}

async function failure(r: Response, what: string): Promise<Error> {
  let reason = '', message = ''
  try { const j = await r.json(); reason = j?.error?.errors?.[0]?.reason ?? ''; message = j?.error?.message ?? '' } catch { /* corps vide */ }
  if (r.status === 401) return new AuthError('needs_reconnect')
  if (r.status === 403 && /insufficient|scope/i.test(reason + message)) return new AuthError('captions_scope_missing')
  if (r.status === 403) return new Error(`YouTube refuse de modifier les sous-titres de cette vidéo (${reason || 'accès refusé'}) : la vidéo a-t-elle été envoyée avec ce compte ?`)
  if (r.status === 404) return new Error('Vidéo introuvable sur YouTube (supprimée ?).')
  return new Error(`${what} refusé par YouTube (${r.status}${reason ? ` : ${reason}` : ''}).`)
}

/** Corps multipart : métadonnées JSON + fichier SRT. */
function multipart(meta: object, srt: string): { body: Blob; type: string } {
  const b = 'monmontage' + Math.random().toString(36).slice(2)
  const body = new Blob([
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`, srt, `\r\n--${b}--\r\n`,
  ])
  return { body, type: `multipart/related; boundary=${b}` }
}

/** Envoie ou met à jour la piste ; une piste vide (plus aucun sous-titre) est retirée de YouTube. */
async function pushCaptions(p: Project, interactive: boolean): Promise<{ trackId?: string; lines: number }> {
  const yt = p.youtube!
  const cues = projectCues(p)
  const token = await getCaptionsToken(interactive)
  // Piste déjà créée par l'appli : celle notée, sinon retrouvée par son nom.
  let trackId = yt.captions?.trackId
  const list = await api(`${API}?part=snippet&videoId=${encodeURIComponent(yt.videoId)}`, {}, token)
  if (!list.ok) throw await failure(list, 'Lecture des sous-titres')
  const items = ((await list.json()) as { items?: { id: string; snippet?: { name?: string; trackKind?: string } }[] }).items ?? []
  if (!trackId || !items.some(i => i.id === trackId)) trackId = items.find(i => i.snippet?.name === TRACK_NAME)?.id
  if (!cues.length) {
    if (trackId) {
      const del = await api(`${API}?id=${encodeURIComponent(trackId)}`, { method: 'DELETE' }, token)
      if (!del.ok && del.status !== 404) throw await failure(del, 'Suppression des sous-titres')
    }
    return { lines: 0 }
  }
  const srt = toSrt(cues)
  const { body, type } = trackId
    ? multipart({ id: trackId, snippet: { isDraft: false } }, srt)
    : multipart({ snippet: { videoId: yt.videoId, language: 'fr', name: TRACK_NAME, isDraft: false } }, srt)
  const r = await api(`${UPLOAD}?part=snippet&uploadType=multipart`, { method: trackId ? 'PUT' : 'POST', headers: { 'Content-Type': type }, body }, token)
  if (!r.ok) throw await failure(r, 'Envoi des sous-titres')
  const j = await r.json() as { id?: string }
  return { trackId: j.id ?? trackId, lines: cues.length }
}

/** Envoie la piste de la vidéo YouTube du projet et note le résultat. interactive : depuis un clic (fenêtre Google possible). */
export async function applyCaptions(projectId: string, interactive = false): Promise<boolean> {
  const p = store.get().project.id === projectId ? store.get().project : await db.loadProject(projectId)
  if (!p?.youtube) return false
  const signature = captionsSignature(p)
  try {
    const { trackId, lines } = await pushCaptions(p, interactive)
    await store.setYouTubeCaptions(projectId, { ok: true, at: Date.now(), signature, trackId, lines })
    return true
  } catch (e) {
    const message = e instanceof AuthError ? describeAuthError(e) : e instanceof Error ? e.message : String(e)
    await store.setYouTubeCaptions(projectId, { ...(p.youtube.captions ?? {}), ok: false, message, at: Date.now() })
    return false
  }
}
