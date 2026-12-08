// Transcription automatique des interviews : dès qu'une vidéo Interview est ajoutée (ou recoupée), ses parties
// conservées pas encore transcrites le sont en tâche de fond, une vidéo à la fois. Les sous-titres servent à la vidéo
// verticale et complètent la fiche de l'article (voir interviewTranscripts dans article/brief.ts).
// Le modèle (≈ 80 Mo) n'est téléchargé seul qu'en Wi-Fi ; sinon on attend un clic.
import { useSyncExternalStore } from 'react'
import type { Clip } from '../model/model'
import { isVideo, subtitleSettings, untranscribedRanges } from '../model/model'
import { store } from '../store/app'
import type { TranscribeProgress, WhisperQuality } from './transcribe'

export type AutoState =
  | { status: 'idle' }
  | { status: 'running'; clipName: string; progress: TranscribeProgress | null; left: number }
  | { status: 'needsDownload'; count: number }
  | { status: 'error'; message: string }

let state: AutoState = { status: 'idle' }
const listeners = new Set<() => void>()
const set = (s: AutoState) => { state = s; listeners.forEach(l => l()) }

let running = false
let paused = false
let allowDownload = false
let timer = 0
/** Échecs par vidéo et découpe : pas de nouvel essai automatique tant que rien ne change. */
const failed = new Set<string>()

export function useAutoTranscription(): AutoState {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => state)
}

/** Interviews du projet ouvert dont une partie conservée n'est pas encore transcrite. */
export function pendingInterviews(): Clip[] {
  const p = store.get().project
  if (!p || !subtitleSettings(p).auto) return []
  return p.clips.filter(c => isVideo(c) && c.type === 'INTERVIEW' && untranscribedRanges(c).length > 0 && !failed.has(failKey(p.id, c)))
}
const failKey = (projectId: string, c: Clip) => `${projectId}:${c.id}:${JSON.stringify(c.segments)}`

/** Relance la file après un changement (délai : laisser finir une découpe en cours). */
export function scheduleAuto(delayMs = 3000) {
  clearTimeout(timer)
  timer = window.setTimeout(() => void run(), delayMs)
}

/** Transcription manuelle en cours dans l'écran Sous-titres : la file automatique attend. */
export function pauseAuto(on: boolean) { paused = on; if (!on) scheduleAuto(1500) }

/** Accord pour télécharger le modèle hors Wi-Fi (bouton « Lancer la transcription »). */
export function startAutoNow() { allowDownload = true; scheduleAuto(0) }

/** Nouvel essai après une erreur (réseau revenu, etc.). */
export function retryAuto() { failed.clear(); set({ status: 'idle' }); startAutoNow() }

function onWifi(): boolean {
  const c = (navigator as unknown as { connection?: { type?: string; saveData?: boolean } }).connection
  return !!c && !c.saveData && (c.type === 'wifi' || c.type === 'ethernet')
}

async function run() {
  if (running || paused) return
  const st = store.get()
  if (!st.role || st.exportState.kind === 'working' || st.previewState.kind === 'working') { if (pendingInterviews().length) scheduleAuto(10_000); return }
  const queue = pendingInterviews()
  if (!queue.length) { if (state.status === 'running' || state.status === 'needsDownload') set({ status: 'idle' }); return }
  const p = st.project
  const quality: WhisperQuality = subtitleSettings(p).model === 'precis' ? 'precis' : 'rapide'
  const mod = await import('./transcribe')
  if (!allowDownload && !onWifi() && !(await mod.modelCached(quality))) { set({ status: 'needsDownload', count: queue.length }); return }

  const clip = queue[0]
  const ranges = untranscribedRanges(clip)
  running = true
  set({ status: 'running', clipName: clip.displayName, progress: null, left: queue.length })
  try {
    const r = await mod.transcribeClip(clip, quality, prog => set({ status: 'running', clipName: clip.displayName, progress: prog, left: queue.length }), ranges)
    const cur = store.get().project
    const now = cur?.id === p.id ? cur.clips.find(c => c.id === clip.id) : null
    if (now) {
      // Sous-titres déjà relus gardés ; seuls les passages nouvellement transcrits sont ajoutés.
      const keep = (now.subtitles ?? []).filter(c => !r.ranges.some(([a, b]) => c.startMs < b && c.endMs > a))
      store.setSubtitles(clip.id, [...keep, ...r.cues], p.id, [...(now.subtitleRanges ?? []), ...r.ranges])
      store.toast(`Interview « ${clip.displayName} » transcrite : sous-titres et fiche de l'article complétés.`)
    }
    set({ status: 'idle' })
  } catch (e) {
    failed.add(failKey(p.id, clip))
    set({ status: 'error', message: `Transcription automatique de « ${clip.displayName} » impossible : ${e instanceof Error ? e.message : String(e)}` })
  } finally {
    running = false
    scheduleAuto(1000)
  }
}
