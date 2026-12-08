// Sous-titres : transcription des parties conservées d'une vidéo (Whisper sur l'appareil, voir whisperWorker.ts),
// puis découpe en lignes lisibles (2 lignes de 42 caractères, 6 s au plus). Temps exprimés dans la vidéo d'origine.
import type { Clip, SubtitleCue } from '../model/model'
import { nextId } from '../model/model'
import * as db from '../store/db'
import { decodeAudio } from '../render/media'

export const WHISPER_MODELS = {
  rapide: { id: 'onnx-community/whisper-base', label: 'Rapide', size: 'environ 80 Mo à télécharger une fois' },
  precis: { id: 'onnx-community/whisper-small', label: 'Précise', size: 'environ 250 Mo à télécharger une fois, plus lente' },
} as const
export type WhisperQuality = keyof typeof WHISPER_MODELS

export type TranscribeProgress =
  | { phase: 'audio' }
  | { phase: 'download'; pct: number | null }
  | { phase: 'transcribe'; part: number; parts: number; device?: string }

const RATE = 16000
const MAX_CHARS = 84
const MAX_MS = 6000
/** Phrases inventées par Whisper sur les silences ou la musique (génériques de sous-titrage, etc.). */
const HALLUCINATION_RE = /sous-titr|amara\.org|merci d'avoir regardé|abonnez-vous|^\s*\.{2,}\s*$|^\s*\[?musique\]?\s*$/i

let worker: Worker | null = null
let seq = 0

function getWorker(): Worker {
  if (!worker) worker = new Worker(new URL('./whisperWorker.ts', import.meta.url), { type: 'module' })
  return worker
}

function runWorker(audio: Float32Array, model: string, onProgress: (p: TranscribeProgress) => void, part: number, parts: number): Promise<{ start: number; end: number; text: string }[]> {
  const w = getWorker()
  const id = ++seq
  const files = new Map<string, [number, number]>()
  return new Promise((resolve, reject) => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data
      if (m.type === 'download') {
        files.set(m.file, [m.loaded, m.total])
        let l = 0, t = 0
        files.forEach(([a, b]) => { l += a; t += b })
        onProgress({ phase: 'download', pct: t ? Math.round((l / t) * 100) : null })
      } else if (m.type === 'ready') onProgress({ phase: 'transcribe', part, parts, device: m.device })
      else if (m.id === id && m.type === 'result') { w.removeEventListener('message', onMsg); resolve(m.chunks) }
      else if (m.id === id && m.type === 'error') { w.removeEventListener('message', onMsg); reject(new Error(m.message)) }
    }
    w.addEventListener('message', onMsg)
    w.postMessage({ type: 'run', id, model, audio }, [audio.buffer])
  })
}

/** Arrête une transcription en cours (le modèle devra être rechargé). */
export function cancelTranscription() { worker?.terminate(); worker = null }

/** Coupe un passage trop long en lignes de sous-titres, au plus près de la ponctuation, temps répartis selon le texte. */
export function splitCue(startMs: number, endMs: number, text: string): { startMs: number; endMs: number; text: string }[] {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return []
  const pieces: string[] = []
  let rest = t
  const dur = Math.max(1, endMs - startMs)
  const maxChars = Math.min(MAX_CHARS, Math.max(30, Math.floor((t.length * MAX_MS) / dur)))
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars + 1)
    let cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '))
    if (cut < maxChars * 0.4) cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': '))
    if (cut < maxChars * 0.4) cut = window.lastIndexOf(' ')
    if (cut <= 0) cut = maxChars
    pieces.push(rest.slice(0, cut + 1).trim())
    rest = rest.slice(cut + 1).trim()
  }
  if (rest) pieces.push(rest)
  const total = pieces.reduce((n, p) => n + p.length, 0)
  let at = startMs
  return pieces.map((p, i) => {
    const end = i === pieces.length - 1 ? endMs : Math.round(at + (dur * p.length) / total)
    const cue = { startMs: Math.round(at), endMs: end, text: p }
    at = end
    return cue
  })
}

/**
 * Transcrit des plages de la vidéo (par défaut ses parties conservées) ; renvoie les sous-titres en temps de la vidéo
 * d'origine et les plages effectivement transcrites.
 */
export async function transcribeClip(clip: Clip, quality: WhisperQuality, onProgress: (p: TranscribeProgress) => void,
  ranges: [number, number][] = clip.segments.map(s => [s.startMs, s.endMs])): Promise<{ cues: SubtitleCue[]; ranges: [number, number][] }> {
  onProgress({ phase: 'audio' })
  const blob = await db.getMedia(clip.mediaId)
  if (!blob) throw new Error(`Vidéo introuvable : ${clip.displayName}`)
  const buf = await decodeAudio(blob, RATE)
  if (!buf) throw new Error(`Le son de « ${clip.displayName} » ne peut pas être lu par ce navigateur.`)
  const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i))
  const segs = ranges.map(([startMs, endMs]) => ({ startMs, endMs })).filter(s => s.endMs - s.startMs >= 500)
  const cues: SubtitleCue[] = []
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const a = Math.floor((s.startMs / 1000) * RATE), b = Math.min(buf.length, Math.ceil((s.endMs / 1000) * RATE))
    if (b - a < RATE / 2) continue
    const mono = new Float32Array(b - a)
    for (const c of ch) for (let k = 0; k < mono.length; k++) mono[k] += c[a + k] / ch.length
    const chunks = await runWorker(mono, WHISPER_MODELS[quality].id, onProgress, i + 1, segs.length)
    for (const c of chunks) {
      const text = c.text.trim()
      if (!text || HALLUCINATION_RE.test(text)) continue
      const start = s.startMs + c.start * 1000
      const end = Math.min(s.endMs, s.startMs + Math.max(c.end, c.start + 0.8) * 1000)
      for (const piece of splitCue(start, end, text)) cues.push({ id: nextId(), ...piece })
    }
  }
  return { cues, ranges: segs.map(s => [s.startMs, s.endMs] as [number, number]) }
}

/** Modèle déjà téléchargé (cache du navigateur) ? Permet de ne pas lancer seul un gros téléchargement sur le réseau mobile. */
export async function modelCached(quality: WhisperQuality): Promise<boolean> {
  try {
    const cache = await caches.open('transformers-cache')
    const keys = await cache.keys()
    return keys.some(k => k.url.includes(WHISPER_MODELS[quality].id) && /encoder_model/.test(k.url))
  } catch { return false }
}
