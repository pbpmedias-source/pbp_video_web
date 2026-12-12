// Sous-titres du montage en temps de la vidéo exportée (16:9), au format SRT : piste CC envoyée à YouTube.
// Chaque ligne relue (temps de la vidéo d'origine) est ramenée dans chaque partie conservée de son interview,
// en tenant compte de la vitesse ; une ligne coupée par une découpe est raccourcie d'autant.
import type { Project } from '../model/model'
import { planTimeline } from '../render/timeline'
import { hash } from '../article/signatures'

export interface SrtCue { startMs: number; endMs: number; text: string }

/** Lignes de sous-titres dans le temps de la vidéo montée. */
export function projectCues(p: Project): SrtCue[] {
  const out: SrtCue[] = []
  for (const item of planTimeline(p).items) {
    if (item.kind !== 'video' || !item.clip.subtitles?.length) continue
    const { segment, speed } = item
    const segEnd = segment.startMs + item.durationMs * speed
    for (const c of item.clip.subtitles) {
      const text = c.text.trim()
      const a = Math.max(c.startMs, segment.startMs), b = Math.min(c.endMs, segEnd)
      if (!text || b - a < 150) continue
      out.push({ startMs: Math.round(item.startMs + (a - segment.startMs) / speed), endMs: Math.round(item.startMs + (b - segment.startMs) / speed), text })
    }
  }
  return out.sort((x, y) => x.startMs - y.startMs)
}

const stamp = (ms: number) => {
  const t = Math.max(0, Math.round(ms)), pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(Math.floor(t / 3_600_000))}:${pad(Math.floor(t / 60_000) % 60)}:${pad(Math.floor(t / 1000) % 60)},${pad(t % 1000, 3)}`
}

/** Fichier SRT (lignes numérotées, horaires « HH:MM:SS,mmm »). */
export function toSrt(cues: SrtCue[]): string {
  return cues.map((c, i) => `${i + 1}\n${stamp(c.startMs)} --> ${stamp(c.endMs)}\n${c.text}\n`).join('\n')
}

/** Empreinte des horaires du montage (ordre, durées, découpes, vitesses) : la piste n'est valable que pour ce montage. */
export function timingSignature(p: Project): string {
  return hash(JSON.stringify(planTimeline(p).items.map(i => [i.kind, i.startMs, i.durationMs, i.kind === 'video' ? [i.clip.id, i.segment.startMs, i.speed] : 0])))
}

/** Empreinte des sous-titres tels qu'ils seraient envoyés. */
export const captionsSignature = (p: Project) => hash(toSrt(projectCues(p)))
