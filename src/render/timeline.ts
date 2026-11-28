// Portage de TimelinePlanner.kt, MusicEnvelope.kt et de la partie calcul de TransitionEffects.kt.

import type { Caption, Clip, Project, Segment, TransitionSettings } from '../model/model'
import { clipSpeed, isCarton, isVideo, segDuration } from '../model/model'

/** Légende ramenée au temps local d'un élément de la timeline (ms). */
export interface LocalCaption { name: string; role: string; startMs: number; endMs: number }

export type TimelineItem =
  | { kind: 'title'; startMs: number; durationMs: number }
  | { kind: 'end'; startMs: number; durationMs: number }
  | { kind: 'photo'; clip: Clip; startMs: number; durationMs: number; captions: LocalCaption[] }
  | { kind: 'carton'; clip: Clip; startMs: number; durationMs: number }
  /** speed : vitesse du clip ; l'image au temps local t vient de segment.startMs + t × speed. */
  | { kind: 'video'; clip: Clip; segment: Segment; speed: number; startMs: number; durationMs: number; captions: LocalCaption[] }

export interface Timeline {
  items: TimelineItem[]
  totalMs: number
  /** Plages [début, fin] en ms où une interview est à l'écran. */
  interviewRanges: [number, number][]
}

const MIN_ITEM_MS = 100

/** Transforme le projet en timeline à plat : source unique pour l'aperçu, l'export et la musique. */
export function planTimeline(project: Project): Timeline {
  const items: TimelineItem[] = []
  let t = 0
  if (project.titleCard.enabled) {
    items.push({ kind: 'title', startMs: t, durationMs: project.titleCard.durationMs })
    t += project.titleCard.durationMs
  }
  for (const clip of project.clips) {
    if (isCarton(clip)) {
      items.push({ kind: 'carton', clip, startMs: t, durationMs: clip.photoDurationMs })
      t += clip.photoDurationMs
    } else if (!isVideo(clip)) {
      const d = clip.photoDurationMs
      items.push({ kind: 'photo', clip, startMs: t, durationMs: d, captions: localCaptions(clip.captions, 0, d) })
      t += d
    } else {
      const speed = clipSpeed(clip)
      let editedOffset = 0
      for (const seg of clip.segments) {
        const d = Math.round(segDuration(seg) / speed) // durée dans le montage
        if (d >= MIN_ITEM_MS) {
          items.push({ kind: 'video', clip, segment: seg, speed, startMs: t, durationMs: d, captions: localCaptions(clip.captions, editedOffset, d) })
          t += d
        }
        editedOffset += d
      }
    }
  }
  if (project.endCard.enabled) {
    items.push({ kind: 'end', startMs: t, durationMs: project.endCard.durationMs })
    t += project.endCard.durationMs
  }
  const ranges: [number, number][] = []
  for (const item of items) {
    if (item.kind !== 'video' || item.clip.type !== 'INTERVIEW') continue
    const last = ranges[ranges.length - 1]
    if (last && item.startMs - last[1] <= 50) last[1] = item.startMs + item.durationMs // interviews consécutives fusionnées
    else ranges.push([item.startMs, item.startMs + item.durationMs])
  }
  return { items, totalMs: t, interviewRanges: ranges }
}

function localCaptions(captions: Caption[], offsetMs: number, lengthMs: number): LocalCaption[] {
  const out: LocalCaption[] = []
  for (const c of captions) {
    const s = Math.max(c.startMs, offsetMs)
    const e = Math.min(c.startMs + c.durationMs, offsetMs + lengthMs)
    if (e - s >= 100) out.push({ name: c.name, role: c.role, startMs: s - offsetMs, endMs: e - offsetMs })
  }
  return out
}

const smooth = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c) }

/**
 * Courbe de volume de la musique sur toute la timeline : fondu d'entrée et de sortie, descente douce
 * qui se termine au début de chaque interview, remontée douce qui commence à sa fin.
 */
export class MusicEnvelope {
  private ranges: [number, number][]
  constructor(
    interviewRangesMs: [number, number][],
    private totalMs: number,
    private volume: number,
    private duckLevel: number, // 0 = coupure, 0.12 = sourdine
    private fadeMs = 800,
    private introMs = 1000,
    private outroMs = 2000,
  ) {
    // Deux interviews trop proches : la musique ne remonte pas entre les deux.
    this.ranges = []
    for (const r of interviewRangesMs) {
      const last = this.ranges[this.ranges.length - 1]
      if (last && r[0] - last[1] < 2 * fadeMs) last[1] = r[1]
      else this.ranges.push([r[0], r[1]])
    }
  }

  gainAtMs(t: number): number {
    let ramp = 1
    for (const [a, b] of this.ranges) {
      let r = 1
      if (t >= a && t <= b) r = 0
      else if (t >= a - this.fadeMs && t < a) r = (a - t) / this.fadeMs
      else if (t > b && t <= b + this.fadeMs) r = (t - b) / this.fadeMs
      ramp = Math.min(ramp, smooth(r))
    }
    let g = this.duckLevel + (1 - this.duckLevel) * ramp
    if (t < this.introMs) g *= smooth(t / this.introMs)
    const remaining = this.totalMs - t
    if (remaining < this.outroMs) g *= smooth(Math.max(0, remaining) / this.outroMs)
    return g * this.volume
  }
}

/** Forme d'une transition sur un élément : 0 = image normale, 1 = transition au maximum. */
export class EdgeShape {
  private half: number
  constructor(private itemMs: number, halfMs: number, private atStart: boolean, private atEnd: boolean) {
    this.half = Math.max(1, Math.min(halfMs, itemMs / 3))
  }
  amount(localMs: number): number {
    let a = 0
    if (this.atStart && localMs < this.half) a = Math.max(a, 1 - localMs / this.half)
    const remaining = this.itemMs - localMs
    if (this.atEnd && remaining < this.half) a = Math.max(a, 1 - Math.max(0, remaining) / this.half)
    return smooth(a)
  }
  static forItem(settings: TransitionSettings, index: number, count: number, itemMs: number): EdgeShape | null {
    const first = index === 0, last = index === count - 1
    let start: boolean, end: boolean
    switch (settings.style) {
      case 'NONE': return null
      case 'FADE_BLACK': start = true; end = true; break // ouverture et fermeture au noir comprises
      case 'FLASH_WHITE': start = !first; end = !last; break // pas de flash au tout début ni à la toute fin
      case 'ZOOM': start = !first; end = false; break
    }
    if (!start && !end) return null
    return new EdgeShape(itemMs, settings.durationMs / 2, start, end)
  }
}

/**
 * Gain du son d'origine d'un élément : suit le fondu de l'image (fondu au noir / flash),
 * et dans tous les cas un micro-fondu de 20 ms aux bords pour éviter les « clics ».
 */
export function audioGain(settings: TransitionSettings, index: number, count: number, itemMs: number): (localMs: number) => number {
  const shape = settings.style === 'FADE_BLACK' || settings.style === 'FLASH_WHITE'
    ? EdgeShape.forItem(settings, index, count, itemMs) : null
  return t => {
    const declick = Math.min(1, Math.max(0, Math.min(t / 20, (itemMs - t) / 20)))
    const fade = shape ? 1 - shape.amount(t) : 1
    return Math.min(declick, fade)
  }
}
