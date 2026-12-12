// Portage web de youtube/YouTubeUploader.kt et youtube/UploadWorker.kt.
//
// Envoi « reprenable » (resumable upload) de l'API YouTube Data v3 : une session est ouverte,
// puis le fichier part par blocs de 8 Mo ; après une coupure, on demande au serveur où il en est
// et on repart de là. Le MP4 est lu par tranches dans le stockage du navigateur (Blob.slice).
//
// Différences avec Android (WorkManager) : l'envoi tourne dans l'onglet. Il continue si l'on change
// d'écran ou d'onglet, mais pas si la page est fermée ; l'adresse de la session est donc enregistrée
// (réglage `upload:<projet>`) pour reprendre au prochain chargement (resumePendingUploads).

import { useSyncExternalStore } from 'react'
import * as db from '../store/db'
import { store } from '../store/app'
import { AuthError, describeAuthError, getAccessToken, invalidateToken } from './auth'
import { applyThumbnail } from './thumbnail'
import { applyCaptions } from './captions'
import { projectCues } from '../subtitles/srt'

export interface UploadMetadata {
  title: string
  description: string
  /** "private", "unlisted" ou "public" */
  privacy: string
  madeForKids: boolean
  /** Publication programmée (ISO 8601 UTC, ex. 2026-12-01T17:00:00Z) ; la vidéo reste privée jusque-là. */
  publishAt?: string | null
  /** Langue de la vidéo et de la parole : améliore les sous-titres automatiques de YouTube. */
  language?: string
  /** Mots-clés (facultatifs). */
  tags?: string[]
}

export type UploadState =
  | { kind: 'idle' }
  | { kind: 'waitingNetwork' }
  | { kind: 'running'; sent: number; total: number }
  | { kind: 'done'; videoId: string }
  | { kind: 'failed'; message: string }

const CHUNK = 8 * 1024 * 1024 // multiple de 256 Ko, exigé par l'API
const ENDPOINT = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'
/** Aucun octet parti pendant ce délai : connexion considérée comme coupée (équivalent du readTimeout Android). */
const STALL_MS = 120_000
const MAX_ATTEMPTS = 8
const PENDING_KEY = 'uploads:pending'
const recordKey = (projectId: string) => `upload:${projectId}`

/** Ce qui est enregistré pour reprendre un envoi après un rechargement de la page. */
interface UploadRecord {
  projectId: string
  exportMediaId: string
  total: number
  meta: UploadMetadata
  wifiOnly: boolean
  /** Adresse de la session d'envoi YouTube (null tant qu'elle n'est pas ouverte). */
  session: string | null
}

class UploadException extends Error {
  constructor(message: string, public retryable = false, public status = 0) { super(message); this.name = 'UploadException' }
}
/** Erreur réseau (coupure, délai dépassé) : on réessaie. */
class NetworkError extends Error {}
/** Le réseau a disparu ou n'est plus autorisé (Wi-Fi seulement) : on attend, sans compter d'essai. */
class NetworkLost extends Error {}
/** Envoi annulé par l'utilisateur. */
class Cancelled extends Error {}

// ---------- État observable ----------

const IDLE: UploadState = { kind: 'idle' }
const states = new Map<string, UploadState>()
const listeners = new Set<() => void>()

function setState(projectId: string, s: UploadState) {
  states.set(projectId, s)
  listeners.forEach(l => l())
}

export function uploadState(projectId: string): UploadState { return states.get(projectId) ?? IDLE }

export function subscribeUploads(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useUploadState(projectId: string): UploadState {
  return useSyncExternalStore(subscribeUploads, () => uploadState(projectId))
}

// ---------- Enregistrement des envois en cours (écritures en file, dans l'ordre) ----------

let writes: Promise<unknown> = Promise.resolve()
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const p = writes.then(fn, fn)
  writes = p.catch(() => undefined)
  return p
}

const pendingIds = async () => (await db.getSetting<string[]>(PENDING_KEY).catch(() => undefined)) ?? []

function saveRecord(r: UploadRecord) {
  return queued(async () => {
    await db.setSetting(recordKey(r.projectId), { ...r })
    const ids = await pendingIds()
    if (!ids.includes(r.projectId)) await db.setSetting(PENDING_KEY, [...ids, r.projectId])
  })
}

function clearRecord(projectId: string) {
  return queued(async () => {
    await db.setSetting(recordKey(projectId), null)
    const ids = await pendingIds()
    if (ids.includes(projectId)) await db.setSetting(PENDING_KEY, ids.filter(i => i !== projectId))
  })
}

const loadRecord = (projectId: string) =>
  db.getSetting<UploadRecord | null>(recordKey(projectId)).then(r => r ?? null, () => null)

// ---------- Réseau ----------

type NetConnection = EventTarget & { type?: string }
const connection = (): NetConnection | undefined => (navigator as Navigator & { connection?: NetConnection }).connection

/**
 * Réseau utilisable ? Hors ligne : non. « Wi-Fi seulement » : refusé en données mobiles.
 * navigator.connection.type n'existe que sur certains navigateurs (Chrome Android, ChromeOS) ;
 * ailleurs (Safari, Firefox, Chrome de bureau) on ne sait pas distinguer Wi-Fi et données mobiles :
 * on ne bloque alors pas l'envoi.
 */
function networkOk(wifiOnly: boolean): boolean {
  if (navigator.onLine === false) return false
  if (!wifiOnly) return true
  const type = connection()?.type
  if (!type) return true
  return type !== 'cellular' && type !== 'wimax' && type !== 'bluetooth' && type !== 'none'
}

/** Écoute les changements de réseau ; renvoie la fonction de désabonnement. */
function onNetworkChange(fn: () => void): () => void {
  const c = connection()
  window.addEventListener('online', fn)
  window.addEventListener('offline', fn)
  c?.addEventListener?.('change', fn)
  return () => {
    window.removeEventListener('online', fn)
    window.removeEventListener('offline', fn)
    c?.removeEventListener?.('change', fn)
  }
}

/** Attend un réseau acceptable (état « En attente du réseau » pendant ce temps). */
async function waitForNetwork(projectId: string, wifiOnly: boolean, signal: AbortSignal) {
  while (!networkOk(wifiOnly)) {
    if (signal.aborted) throw new Cancelled()
    setState(projectId, { kind: 'waitingNetwork' })
    await new Promise<void>(resolve => {
      const done = () => { off(); clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
      const off = onNetworkChange(done)
      const timer = setTimeout(done, 5000) // vérification régulière en plus des événements
      signal.addEventListener('abort', done)
    })
  }
  if (signal.aborted) throw new Cancelled()
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); signal.aborted ? reject(new Cancelled()) : resolve() }
    const t = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

interface HttpResponse { status: number; text: string; header(name: string): string | null }

/**
 * Requête HTTP par XMLHttpRequest (fetch ne donne pas la progression d'envoi).
 * Un 308 sans en-tête Location (réponse « reprendre » de YouTube) n'est pas suivi : il est renvoyé tel quel.
 */
function http(
  method: string, url: string,
  opts: { headers: Record<string, string>; body?: Blob | string | null; signal: AbortSignal; wifiOnly: boolean; onProgress?: (loaded: number) => void },
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    if (opts.signal.aborted) { reject(new Cancelled()); return }
    const x = new XMLHttpRequest()
    let why: 'stall' | 'lost' | null = null
    let stall = 0
    const arm = () => { clearTimeout(stall); stall = window.setTimeout(() => { why = 'stall'; x.abort() }, STALL_MS) }
    const onAbort = () => x.abort()
    const offNet = onNetworkChange(() => { if (!networkOk(opts.wifiOnly)) { why = 'lost'; x.abort() } })
    const cleanup = () => { clearTimeout(stall); offNet(); opts.signal.removeEventListener('abort', onAbort) }
    opts.signal.addEventListener('abort', onAbort)
    x.open(method, url)
    for (const [k, v] of Object.entries(opts.headers)) x.setRequestHeader(k, v)
    x.upload.onprogress = e => { arm(); opts.onProgress?.(e.loaded) }
    x.onprogress = arm
    x.onload = () => {
      cleanup()
      resolve({ status: x.status, text: x.responseText, header: n => x.getResponseHeader(n) })
    }
    const fail = () => {
      cleanup()
      if (opts.signal.aborted) reject(new Cancelled())
      else if (why === 'lost' || navigator.onLine === false) reject(new NetworkLost())
      else reject(new NetworkError(why === 'stall' ? 'Délai dépassé.' : 'Connexion perdue.'))
    }
    x.onerror = fail
    x.onabort = fail
    x.ontimeout = fail
    arm()
    x.send(opts.body ?? null)
  })
}

// ---------- Client YouTube ----------

/** En-tête d'autorisation : jeton en mémoire seulement (aucune fenêtre Google ici). */
async function auth(required: boolean): Promise<Record<string, string>> {
  try { return { Authorization: `Bearer ${await getAccessToken(false)}` } } catch (e) {
    if (required) throw e
    // Sans jeton valide (page rechargée, jeton d'une heure expiré) on tente quand même : l'adresse de
    // session reprenable identifie déjà l'envoi. Si YouTube exige le jeton, il répond 401 et l'on
    // demande alors de toucher « Reprendre ».
    return {}
  }
}

function snippetAndStatus(meta: UploadMetadata) {
  const language = meta.language || 'fr'
  const title = meta.title.slice(0, 100)
  const tags = (meta.tags ?? []).map(t => t.trim()).filter(Boolean)
  return {
    snippet: {
      title: title.trim() ? title : 'Montage',
      description: meta.description.slice(0, 5000),
      ...(tags.length ? { tags } : {}),
      categoryId: '22',
      defaultLanguage: language,
      defaultAudioLanguage: language,
    },
    status: {
      privacyStatus: meta.publishAt ? 'private' : meta.privacy,
      ...(meta.publishAt ? { publishAt: meta.publishAt } : {}),
      selfDeclaredMadeForKids: meta.madeForKids,
    },
  }
}

/** Ouvre la session d'envoi et renvoie son adresse. */
async function startSession(meta: UploadMetadata, size: number, signal: AbortSignal, wifiOnly: boolean): Promise<string> {
  const r = await http('POST', ENDPOINT, {
    headers: {
      ...(await auth(true)),
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'video/mp4',
      'X-Upload-Content-Length': String(size),
    },
    body: JSON.stringify(snippetAndStatus(meta)),
    signal, wifiOnly,
  })
  if (r.status !== 200) throw httpError(r)
  const location = r.header('Location')
  if (!location) throw new UploadException("Session d'envoi refusée par YouTube.")
  return location
}

/** Position déjà reçue par YouTube, ou identifiant de la vidéo si elle est complète. */
async function queryOffset(session: string, size: number, signal: AbortSignal, wifiOnly: boolean): Promise<{ offset: number; videoId: string | null }> {
  const r = await http('PUT', session, {
    headers: { ...(await auth(false)), 'Content-Range': `bytes */${size}` },
    body: null, signal, wifiOnly,
  })
  if (r.status === 308) return { offset: nextOffset(r), videoId: null }
  if (r.status === 200 || r.status === 201) return { offset: size, videoId: videoId(r) }
  throw httpError(r)
}

/** Envoie un bloc à partir de [offset] ; renvoie la position suivante, ou l'identifiant de la vidéo à la fin. */
async function putChunk(
  session: string, blob: Blob, offset: number, signal: AbortSignal, wifiOnly: boolean, onProgress: (sent: number) => void,
): Promise<{ offset: number; videoId: string | null }> {
  const size = blob.size
  const end = Math.min(size, offset + CHUNK)
  const r = await http('PUT', session, {
    headers: { ...(await auth(false)), 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${offset}-${end - 1}/${size}` },
    body: blob.slice(offset, end, 'video/mp4'),
    signal, wifiOnly,
    onProgress: loaded => onProgress(offset + Math.min(loaded, end - offset)),
  })
  if (r.status === 308) return { offset: nextOffset(r), videoId: null }
  if (r.status === 200 || r.status === 201) {
    const id = videoId(r)
    if (!id) throw new UploadException('Réponse inattendue de YouTube.')
    return { offset: size, videoId: id }
  }
  throw httpError(r)
}

function nextOffset(r: HttpResponse): number {
  const range = r.header('Range') // « bytes=0-1234 »
  const last = range ? Number(range.slice(range.indexOf('-') + 1)) : NaN
  return Number.isFinite(last) ? last + 1 : 0
}

function videoId(r: HttpResponse): string | null {
  try { return (JSON.parse(r.text) as { id?: string }).id || null } catch { return null }
}

function httpError(r: HttpResponse): UploadException {
  const code = r.status
  let reason = ''
  try { reason = (JSON.parse(r.text) as { error?: { errors?: { reason?: string }[] } }).error?.errors?.[0]?.reason ?? '' } catch { /* corps non JSON */ }
  let message: string
  if (code === 401) message = 'Session Google expirée.'
  else if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded') message = "Limite d'envois atteinte pour aujourd'hui. Réessayez demain."
  else if (reason === 'youtubeSignupRequired') message = "Ce compte Google n'a pas encore de chaîne YouTube. Créez-la sur youtube.com (« Créer une chaîne »)."
  else if (reason === 'forbiddenPrivacySetting') message = "Cette visibilité n'est pas autorisée pour ce compte."
  else if (reason === 'invalidTitle') message = "Le titre n'est pas accepté par YouTube."
  else if (reason === 'invalidPublishAt') message = "La date de publication programmée n'est pas valide (elle doit être dans le futur)."
  else if (code === 403) message = `YouTube refuse l'envoi (${reason || 'accès refusé'}). Vérifiez que la YouTube Data API est activée.`
  else if (code >= 500) message = 'YouTube est momentanément indisponible.'
  else message = `Erreur YouTube ${code} ${reason}`.trim()
  return new UploadException(message, code >= 500 || code === 401, code)
}

// ---------- Gestionnaire d'envois ----------

const jobs = new Map<string, AbortController>()

function onBeforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault()
  e.returnValue = '' // le navigateur affiche son propre avertissement « Quitter le site ? »
}
let unloadGuard = false
function updateUnloadGuard() {
  const want = jobs.size > 0
  if (want === unloadGuard) return
  unloadGuard = want
  if (want) window.addEventListener('beforeunload', onBeforeUnload)
  else window.removeEventListener('beforeunload', onBeforeUnload)
}

const MISSING_EXPORT = 'La vidéo exportée est introuvable. Exportez à nouveau.'

/**
 * Lance l'envoi du dernier export du projet (à appeler depuis un clic : un jeton Google peut être
 * demandé). Un seul envoi à la fois par projet ; un nouvel envoi remplace un envoi échoué.
 */
export async function startUpload(projectId: string, meta: UploadMetadata, opts: { wifiOnly: boolean }): Promise<void> {
  if (jobs.has(projectId)) { store.toast('Un envoi est déjà en cours pour ce projet.'); return }
  // Le jeton d'abord, tant que le clic de l'utilisateur autorise l'ouverture de la fenêtre Google.
  try { await getAccessToken(true) } catch (e) { setState(projectId, { kind: 'failed', message: describeAuthError(e) }); return }
  if (jobs.has(projectId)) return
  const project = await db.loadProject(projectId)
  const exportId = project?.lastExport?.exportMediaId
  if (!exportId) { setState(projectId, { kind: 'failed', message: "Exportez d'abord la vidéo : c'est le MP4 exporté qui est envoyé." }); return }
  const blob = await db.getMedia(exportId)
  if (!blob) { setState(projectId, { kind: 'failed', message: MISSING_EXPORT }); return }
  const record: UploadRecord = { projectId, exportMediaId: exportId, total: blob.size, meta: { language: 'fr', ...meta }, wifiOnly: opts.wifiOnly, session: null }
  await saveRecord(record)
  run(record, blob, false)
}

/** Annule l'envoi du projet et oublie la session (la vidéo partielle n'est jamais publiée par YouTube). */
export async function cancelUpload(projectId: string): Promise<void> {
  jobs.get(projectId)?.abort()
  jobs.delete(projectId)
  updateUnloadGuard()
  setState(projectId, IDLE)
  await clearRecord(projectId)
}

/** « Reprendre » (depuis un clic) : redemande un jeton si besoin, puis repart d'où YouTube en est. */
export async function retryUpload(projectId: string): Promise<void> {
  if (jobs.has(projectId)) return
  const record = await loadRecord(projectId)
  if (!record) { setState(projectId, { kind: 'failed', message: 'Aucun envoi à reprendre : relancez la publication.' }); return }
  try { await getAccessToken(true) } catch (e) { setState(projectId, { kind: 'failed', message: describeAuthError(e) }); return }
  if (jobs.has(projectId)) return
  const blob = await db.getMedia(record.exportMediaId)
  if (!blob) { await clearRecord(projectId); setState(projectId, { kind: 'failed', message: MISSING_EXPORT }); return }
  run(record, blob, false)
}

/** Au démarrage de l'application : reprend les envois interrompus par une fermeture ou un rechargement. */
export async function resumePendingUploads(): Promise<void> {
  for (const projectId of await pendingIds()) {
    if (jobs.has(projectId)) continue
    const record = await loadRecord(projectId)
    if (!record) { await clearRecord(projectId); continue }
    const blob = await db.getMedia(record.exportMediaId).catch(() => null)
    if (!blob) { await clearRecord(projectId); setState(projectId, { kind: 'failed', message: MISSING_EXPORT }); continue }
    run(record, blob, true)
  }
}

function run(record: UploadRecord, blob: Blob, afterReload: boolean) {
  const { projectId } = record
  const ac = new AbortController()
  jobs.set(projectId, ac)
  updateUnloadGuard()
  void (async () => {
    try {
      const id = await uploadLoop(record, blob, ac.signal)
      if (ac.signal.aborted) return
      await clearRecord(projectId)
      setState(projectId, { kind: 'done', videoId: id })
      try {
        await store.setYouTubeInfo(projectId, { videoId: id, privacy: record.meta.privacy, publishedAt: Date.now() })
      } catch (e) { console.error('Enregistrement de la vidéo YouTube dans le projet impossible', e) }
      // Miniature tirée du générique (sans bloquer : une chaîne non vérifiée la refuse, c'est noté dans le projet).
      void applyThumbnail(projectId, id).catch(() => undefined)
      // Sous-titres relus : piste CC de la nouvelle vidéo (sans bloquer ; un accord Google manquant est noté dans le projet).
      void (async () => {
        const p = store.get().project.id === projectId ? store.get().project : await db.loadProject(projectId)
        if (p && projectCues(p).length) await applyCaptions(projectId)
      })().catch(() => undefined)
      store.toast('Vidéo envoyée sur YouTube !')
    } catch (e) {
      if (ac.signal.aborted || e instanceof Cancelled) return
      console.warn('Envoi YouTube échoué', e)
      setState(projectId, { kind: 'failed', message: failureMessage(e, afterReload) })
    } finally {
      if (jobs.get(projectId) === ac) jobs.delete(projectId)
      updateUnloadGuard()
    }
  })()
}

function failureMessage(e: unknown, afterReload: boolean): string {
  if (e instanceof AuthError && e.code === 'needs_reconnect') {
    return afterReload
      ? "Envoi interrompu par la fermeture de la page. Appuyez sur « Reprendre » pour continuer l'envoi."
      : "Session Google expirée. Appuyez sur « Reprendre » pour vous reconnecter et continuer l'envoi."
  }
  if (e instanceof UploadException && e.status === 401) {
    return afterReload
      ? "Envoi interrompu par la fermeture de la page. Appuyez sur « Reprendre » pour continuer l'envoi."
      : "Session Google expirée. Appuyez sur « Reprendre » pour vous reconnecter et continuer l'envoi."
  }
  if (e instanceof AuthError) return describeAuthError(e)
  if (e instanceof UploadException) return e.message
  if (e instanceof NetworkError || e instanceof NetworkLost) return 'Connexion perdue. Réessayez quand le réseau est stable.'
  if (e instanceof Error && e.message) return e.message
  return 'Envoi impossible.'
}

async function uploadLoop(record: UploadRecord, blob: Blob, signal: AbortSignal): Promise<string> {
  const { projectId, wifiOnly, meta } = record
  const total = blob.size
  if (total !== record.total) throw new UploadException("Le fichier vidéo a changé pendant l'envoi.")
  let offset = 0
  let needQuery = record.session !== null
  let attempts = 0
  let lastEmit = 0
  const progress = (sent: number, force = false) => {
    const now = Date.now()
    if (!force && now - lastEmit < 250) return
    lastEmit = now
    setState(projectId, { kind: 'running', sent, total })
  }

  while (true) {
    await waitForNetwork(projectId, wifiOnly, signal)
    try {
      if (record.session === null) {
        progress(0, true)
        const session = await startSession(meta, total, signal, wifiOnly)
        if (signal.aborted) throw new Cancelled()
        record.session = session
        await saveRecord(record)
        offset = 0
        needQuery = false
      }
      if (needQuery) {
        const q = await queryOffset(record.session, total, signal, wifiOnly)
        if (q.videoId) return q.videoId
        offset = q.offset
        needQuery = false
      }
      progress(offset, true)
      const r = await putChunk(record.session, blob, offset, signal, wifiOnly, sent => progress(sent))
      if (r.videoId) return r.videoId
      offset = r.offset
      attempts = 0
      progress(offset, true)
    } catch (e) {
      if (signal.aborted || e instanceof Cancelled) throw new Cancelled()
      if (e instanceof NetworkLost) { needQuery = record.session !== null; continue } // on attend le réseau
      if (e instanceof UploadException && (e.status === 404 || e.status === 410) && record.session !== null) {
        // Session expirée côté YouTube (environ une semaine) : on en ouvre une nouvelle, depuis le début.
        record.session = null
        await saveRecord(record)
        if (++attempts > MAX_ATTEMPTS) throw e
        continue
      }
      const retryable = e instanceof NetworkError || (e instanceof UploadException && e.retryable)
      if (!retryable || ++attempts > MAX_ATTEMPTS) throw e
      if (e instanceof UploadException && e.status === 401) {
        // Jeton refusé : on l'oublie. Sans nouveau jeton possible hors clic, l'appel suivant échoue
        // avec « Reprendre ».
        invalidateToken()
        await getAccessToken(false)
      }
      await sleep(Math.min(60_000, 1000 * 2 ** attempts), signal) // 2 s, 4 s, 8 s… jusqu'à 1 min
      needQuery = record.session !== null
    }
  }
}
