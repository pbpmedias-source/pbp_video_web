// Empreintes du montage et de la fiche : elles permettent de savoir si la vidéo ou la fiche ont été corrigées
// depuis le dernier export, la publication YouTube ou la rédaction de l'article (et de proposer une mise à jour).
import type { Branding, Project } from '../model/model'
import { kitFor, subtitleSettings } from '../model/model'
import type { ArticleBrief } from './brief'

/** Empreinte courte (FNV-1a 32 bits) d'un texte. */
export function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0).toString(36)
}

/** Tout ce qui change l'image ou le son de la vidéo exportée. */
/**
 * Empreinte d'une vidéo exportée. Les sous-titres n'y comptent que s'ils sont incrustés dans ce format (vertical ou 16:9) :
 * sinon (piste CC YouTube), les corriger ne rend pas la vidéo périmée.
 */
export function videoSignature(p: Project, b: Branding, vertical = false): string {
  const st = subtitleSettings(p)
  const burned = vertical ? st.vertical : st.horizontal
  return signatureOf(p, b, burned ? p.clips : p.clips.map(({ subtitles: _s, subtitleRanges: _r, ...c }) => c))
}

function signatureOf(p: Project, b: Branding, clips: unknown): string {
  const kit = b.kits.length ? kitFor(b, p) : null
  return hash(JSON.stringify({
    clips, music: p.music, transition: p.transition, cardStyle: p.cardStyle, kb: !!p.kenBurns, st: p.subtitles ? [p.subtitles.horizontal, p.subtitles.vertical] : null,
    titleCard: p.titleCard, endCard: p.endCard, bg: p.cardBackgroundMediaId,
    kit: kit && { accent: kit.accent, primary: kit.primary, dark: kit.dark, logo: kit.logoMediaId },
  }))
}

/** La vidéo d'empreinte sig est-elle périmée ? (Les exports d'avant la piste CC comptaient toujours les sous-titres.) */
export function videoStale(sig: string | undefined | null, p: Project, b: Branding, vertical = false): boolean {
  return !!sig && sig !== videoSignature(p, b, vertical) && sig !== signatureOf(p, b, p.clips)
}

/** Contenu de la fiche (sans les informations d'envoi et de rédaction). */
export function briefSignature(b: ArticleBrief): string {
  return hash(JSON.stringify({
    s: b.subject, a: b.angle, f: b.facts, d: b.date, pl: b.place, pe: b.people.map(x => [x.name, x.role, x.says]),
    q: b.quotes.map(x => [x.text, x.author]), c: b.context, so: b.sources, cat: b.category, k: b.keywords,
    fo: b.format, l: b.length, au: b.author, i: b.instructions, w: b.writer ?? 'auto', pc: b.photoCredit ?? '',
    g: (b.gallery ?? []).map(x => x.mediaId),
  }))
}

/** Informations réservées à Claude (hors champs communs à la fiche et à l'article) : les changer demande une nouvelle rédaction. */
export function ficheSignature(b: ArticleBrief): string {
  return hash(JSON.stringify({
    a: b.angle, f: b.facts, d: b.date, pl: b.place, pe: b.people.map(x => [x.name, x.role, x.says]),
    q: b.quotes.map(x => [x.text, x.author]), c: b.context, so: b.sources,
    fo: b.format, l: b.length, i: b.instructions, w: b.writer ?? 'auto',
    co: (b.complements ?? []).filter(c => c.answer.trim()).map(c => [c.question, c.answer.trim()]),
    // Seulement s'il y en a : les articles publiés sans transcription gardent leur empreinte.
    ...(b.transcripts?.length ? { tr: b.transcripts.map(t => [t.personne, t.texte]) } : {}),
  }))
}

/** Contenu publié : champs communs (titre, catégorie, étiquettes, signature, légendes) et texte de l'article. */
export function contentSignature(b: ArticleBrief): string {
  const c = b.redaction?.content
  return hash(JSON.stringify({
    t: b.subject.trim(), cat: b.category.trim(), k: b.keywords.trim(), au: b.author.trim(),
    ch: c?.chapo.trim() ?? '', co: c?.corps.trim() ?? '', ex: c?.extrait.trim() ?? '',
    // Légendes saisies (une nouvelle photo sans légende relève des médias, pas du texte).
    g: (b.gallery ?? []).filter(x => (x.caption ?? '').trim() || (x.alt ?? '').trim()).map(x => [x.mediaId, (x.caption ?? '').trim(), (x.alt ?? '').trim()]),
    // Niveau d'utilisation de l'IA : compté seulement s'il a été réglé (les empreintes existantes restent valables).
    ...(b.aiLevel || (b.aiDetail ?? '').trim() ? { ia: [b.aiLevel ?? 4, (b.aiDetail ?? '').trim()] } : {}),
  }))
}

/** Ce qui demande une nouvelle rédaction : le contenu de la fiche hors photos et vidéo. */
export function textSignature(b: ArticleBrief): string {
  return hash(JSON.stringify({
    s: b.subject, a: b.angle, f: b.facts, d: b.date, pl: b.place, pe: b.people.map(x => [x.name, x.role, x.says]),
    q: b.quotes.map(x => [x.text, x.author]), c: b.context, so: b.sources, cat: b.category, k: b.keywords,
    fo: b.format, l: b.length, au: b.author, i: b.instructions, w: b.writer ?? 'auto',
  }))
}

/** Médias de l'article (galerie, crédit photo, vidéo intégrée ou non) : mis à jour sans réécrire le texte. */
export function mediaSignature(b: ArticleBrief, videoIncluded: boolean): string {
  // « Village en images » : compté seulement s'il est désactivé (les empreintes existantes restent valables).
  return hash(JSON.stringify({ g: (b.gallery ?? []).map(x => x.mediaId), pc: (b.photoCredit ?? '').trim(), v: videoIncluded, u: b.withVideo === false ? '' : b.videoUrl.trim(), ...(b.village === false ? { vi: false } : {}) }))
}
