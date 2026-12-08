// Propositions de citations tirées des paroles des interviews (transcriptions relues) : un passage continu, recopié
// mot pour mot. Choix sur l'appareil (phrases notées) ou par Claude (action « citations »), toujours vérifié mot pour mot.
import type { InterviewTranscript } from './brief'

/** Clé d'une interview : change si sa transcription change (propositions recalculées). */
export function transcriptKey(t: InterviewTranscript): string {
  let h = 0
  for (const ch of t.video + '\u0000' + t.texte) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0
  return `${t.video}:${(h >>> 0).toString(36)}`
}

/** Auteur de la citation : le nom de la personne (sans sa fonction). */
export const quoteAuthor = (t: InterviewTranscript) => t.personne.split(',')[0].trim()

const norm = (s: string) => s.toLowerCase().replace(/[«»"“”'’.,;:!?…()\-–—\s]+/g, ' ').trim()

/** Le passage figure-t-il mot pour mot dans la transcription (ponctuation et majuscules mises à part) ? */
export function isVerbatim(quote: string, transcript: string): boolean {
  const q = norm(quote)
  return q.length >= 12 && norm(transcript).includes(q)
}

const FILLER_START = /^(euh|heu|bah|ben|alors|donc|voilà|bon|enfin|et puis|et|mais|oui|non|ouais)\b[\s,]*/i
const FIRST_PERSON = /\b(je|j'|nous|on|notre|nos|mon|ma|mes|moi)\b/i

/** Passages candidats (phrases ou paires de phrases), du plus parlant au moins parlant. */
export function localQuoteCandidates(texte: string, max = 5): string[] {
  const sentences = texte.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+|[^.!?…]+$/g)?.map(s => s.trim()).filter(Boolean) ?? []
  const pool: string[] = []
  // Phrases très courtes (« Bon. », « Voilà. ») : jamais citées, ni accolées à une voisine.
  const meaningful = (s: string) => s.replace(FILLER_START, '').length >= 20
  for (let i = 0; i < sentences.length; i++) {
    if (!meaningful(sentences[i])) continue
    pool.push(sentences[i])
    if (i + 1 < sentences.length && meaningful(sentences[i + 1])) pool.push(`${sentences[i]} ${sentences[i + 1]}`)
  }
  const score = (s: string) => {
    const len = s.length
    let v = len < 40 ? -5 : len <= 220 ? 4 - Math.abs(len - 130) / 45 : -3 - (len - 220) / 40
    if (FIRST_PERSON.test(s)) v += 2
    if (/\d/.test(s)) v += 1
    if (FILLER_START.test(s)) v -= 1.5
    if (/\b(euh|heu)\b/i.test(s)) v -= 2
    if (/[!?]/.test(s)) v += 0.5
    return v
  }
  const seen = new Set<string>()
  return pool
    .map(s => ({ s: s.replace(FILLER_START, '').replace(/^./, c => c.toUpperCase()), v: score(s) }))
    .filter(x => x.s.length >= 30 && x.v > -2)
    .sort((a, b) => b.v - a.v)
    .map(x => x.s)
    .filter(s => { const k = norm(s); if (seen.has(k)) return false; seen.add(k); return true })
    .slice(0, max)
}
