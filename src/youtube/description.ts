// Portage de youtube/Description.kt.
// Description YouTube pré-remplie à partir du projet : présentation (générique),
// chapitres (légendes et intertitres) et crédits (générique de fin).

import type { Project } from '../model/model'
import { creditPairs } from '../model/model'
import { planTimeline } from '../render/timeline'

/** Un chapitre : position dans la vidéo montée (ms) et libellé. */
export type Chapter = [ms: number, label: string]

const MIN_GAP_MS = 10_000

const captionLabel = (c: { name: string; role: string }) =>
  [c.name, c.role].filter(s => s.trim() !== '').join(' — ')

/**
 * Chapitres YouTube : le premier doit être à 0:00, il en faut au moins 3, espacés d'au moins 10 s.
 * Sinon on n'en met pas (YouTube les ignorerait).
 */
export function chapters(project: Project): Chapter[] {
  const timeline = planTimeline(project)
  const t = project.titleCard
  const marks: Chapter[] = [[0, t.enabled && t.title.trim() !== '' ? t.title : 'Introduction']]
  const seen = new Set<string>()
  for (const item of timeline.items) {
    if (item.kind === 'carton') {
      if (!item.clip.cartonQuote && item.clip.cartonText.trim() !== '') marks.push([item.startMs, item.clip.cartonText.trim()])
    } else if (item.kind === 'video' || item.kind === 'photo') {
      for (const c of item.captions) {
        const label = captionLabel(c)
        if (label.trim() !== '' && !seen.has(label)) { seen.add(label); marks.push([item.startMs + c.startMs, label]) }
      }
    }
  }
  const sorted = [...marks].sort((a, b) => a[0] - b[0]) // tri stable, comme sortedBy
  const kept: Chapter[] = []
  for (const m of sorted) if (kept.length === 0 || m[0] - kept[kept.length - 1][0] >= MIN_GAP_MS) kept.push(m)
  // Dernier chapitre trop proche de la fin : retiré.
  if (kept.length > 1 && timeline.totalMs - kept[kept.length - 1][0] < MIN_GAP_MS) kept.pop()
  return kept.length >= 3 ? kept : []
}

/** Description complète, prête à coller dans YouTube. */
export function buildDescription(project: Project): string {
  const lines: string[] = []
  const t = project.titleCard
  if (t.subtitle.trim() !== '') lines.push(t.subtitle.trim(), '')
  const by = [
    t.author.trim() !== '' ? `Un reportage de ${t.author.trim()}` : null,
    [t.place, t.date].filter(s => s.trim() !== '').join(', ') || null,
  ].filter((s): s is string => s !== null).join(' — ')
  if (by.trim() !== '') lines.push(`${by}.`, '')
  const ch = chapters(project)
  if (ch.length > 0) {
    lines.push('Chapitres :')
    for (const [ms, label] of ch) lines.push(`${timestamp(ms)} ${label}`)
    lines.push('')
  }
  const credits = creditPairs(project.endCard)
  if (credits.length > 0) {
    lines.push('Crédits :')
    for (const [role, name] of credits) lines.push(role === '' ? name : `${role} : ${name}`)
  }
  return lines.join('\n').trim()
}

/** 83 456 ms -> "1:23" ; 3 723 000 ms -> "1:02:03". */
export function timestamp(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60
  const p2 = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}`
}
