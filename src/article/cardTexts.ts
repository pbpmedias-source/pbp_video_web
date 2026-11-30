// Textes des génériques tirés de l'article : source envoyée à Claude, proposition locale (sans Claude) et application
// aux génériques de début et de fin (longueurs limitées comme dans l'éditeur).
import type { EndCard, Project, TitleCard } from '../model/model'
import type { CardTexts } from '../automation/redaction'

const cut = (s: string | undefined, max: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const short = t.slice(0, max - 1)
  return short.slice(0, Math.max(short.lastIndexOf(' '), max * 0.6)).replace(/[\s,;:.–-]+$/, '') + '…'
}

/** De quoi écrire les génériques : l'article publié s'il existe, sinon la fiche. null si la fiche est vide. */
export function cardSource(p: Project): object | null {
  const b = p.article
  if (!b || (!b.subject.trim() && !b.facts.trim())) return null
  const c = b.redaction?.content
  return {
    titre: b.subject, chapo: c?.chapo ?? '', texte: c?.corps.slice(0, 6000) ?? '',
    angle: b.angle, faits: b.facts, date: b.date, lieu: b.place, auteur_signature: b.author,
    personnes: b.people.filter(x => x.name.trim()).map(x => ({ nom: x.name, fonction: x.role })),
    format: b.format, categorie: b.category,
  }
}

/** Proposition sans Claude (rédaction automatique non reliée) : reprise directe des champs de la fiche. */
export function localCardTexts(p: Project): CardTexts | null {
  const b = p.article
  if (!b) return null
  const people = b.people.filter(x => x.name.trim())
  return {
    debut: { etiquette: (b.category || 'REPORTAGE').toUpperCase(), titre: b.subject, sous_titre: b.angle || b.redaction?.content?.chapo || '', auteur: b.author, date: b.date, lieu: b.place },
    fin: {
      etiquette: 'À BIENTÔT', titre: 'Merci de nous avoir suivis', sous_titre: '',
      credits: [...(b.author ? [{ role: 'Reportage', nom: b.author }] : []), ...(people.length ? [{ role: 'Avec', nom: people.map(x => x.name).join(', ') }] : [])],
    },
  }
}

/** Générique de début avec les textes proposés (durée, affichage gardés). */
export const applyTitle = (t: TitleCard, x: CardTexts['debut']): TitleCard => ({
  ...t, tag: cut(x.etiquette, 24), title: cut(x.titre, 60), subtitle: cut(x.sous_titre, 80),
  author: cut(x.auteur, 40) || t.author, date: cut(x.date, 30) || t.date, place: cut(x.lieu, 40) || t.place,
})

/** Générique de fin avec les textes proposés. */
export const applyEnd = (e: EndCard, x: CardTexts['fin']): EndCard => ({
  ...e, tag: cut(x.etiquette, 24), title: cut(x.titre, 60), subtitle: cut(x.sous_titre, 80),
  credits: x.credits.filter(c => c.nom.trim()).slice(0, 6).map(c => (c.role.trim() ? `${c.role.trim()} : ${c.nom.trim()}` : c.nom.trim())).join('\n').slice(0, 400) || e.credits,
})
