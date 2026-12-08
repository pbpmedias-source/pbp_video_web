// Liste de contrôle avant publication : vérifications simples sur l'article rédigé (titre, textes, classement,
// photos, vidéo). Elle ne bloque rien : chaque point à revoir indique la section de l'écran Article où le corriger.
import type { ArticleBrief } from './brief'

export interface CheckItem {
  id: string
  /** ok : vert ; warn : à revoir (orange) ; info : simple constat (gris). */
  level: 'ok' | 'warn' | 'info'
  label: string
  /** Section de l'écran Article à ouvrir pour corriger. */
  section: string
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length
/** Repères laissés dans le texte : [à compléter], [nom ?], XX, ??? … */
const PLACEHOLDER_RE = /\[[^\]]{0,40}(compléter|completer|préciser|preciser|vérifier|verifier|nom|date|heure|lieu|\?)[^\]]{0,40}\]|\bXX+\b|\?{3,}/i
const isNote = (m: string) => /^(Plume remplacée|Compte WordPress de la plume)/i.test(m)

export function publishChecklist(b: ArticleBrief, opts: { videoIncluded: boolean }): CheckItem[] {
  const r = b.redaction
  const items: CheckItem[] = []
  const add = (id: string, ok: boolean, okLabel: string, warnLabel: string, section: string) =>
    items.push({ id, level: ok ? 'ok' : 'warn', label: ok ? okLabel : warnLabel, section })

  // Titre : lisible en entier dans Google et sur les réseaux.
  const title = b.subject.trim()
  add('titre', title.length >= 20 && title.length <= 90,
    `Titre (${title.length} caractères)`,
    !title ? 'Titre manquant' : title.length < 20 ? `Titre très court (${title.length} caractères) : précisez-le` : `Titre long (${title.length} caractères) : visez 90 au plus, il sera coupé dans Google`,
    'texte')

  const c = r?.content
  if (c) {
    add('chapo', !!c.chapo.trim(), 'Chapô rédigé', 'Chapô vide', 'texte')
    const n = words(c.corps)
    add('corps', n >= 150, `Texte de ${n} mots`, `Texte très court (${n} mots)`, 'texte')
    add('extrait', !!c.extrait.trim() && c.extrait.trim().length <= 300, 'Extrait pour le site et les partages',
      !c.extrait.trim() ? 'Extrait vide (résumé affiché sur le site et dans les partages)' : 'Extrait trop long (300 caractères au plus)', 'texte')
    const marker = [c.chapo, c.corps, c.extrait, title].map(t => t.match(PLACEHOLDER_RE)?.[0]).find(Boolean)
    add('reperes', !marker, 'Aucun repère « à compléter » dans le texte', `Repère à remplacer dans le texte : « ${marker} »`, 'texte')
  }

  const open = (r?.missing ?? []).filter(m => !isNote(m))
    .filter(q => !(b.complements ?? []).some(x => x.question === q && x.answer.trim()))
  if (open.length) items.push({ id: 'questions', level: 'warn', label: `${open.length} question${open.length > 1 ? 's' : ''} de Claude sans réponse`, section: 'completer' })

  add('categorie', !!b.category.trim(), `Catégorie : ${b.category.trim()}`, 'Aucune catégorie choisie', 'classement')
  const tags = b.keywords.split(',').map(t => t.trim()).filter(Boolean)
  add('etiquettes', tags.length >= 2, `${tags.length} étiquettes`, tags.length ? 'Une seule étiquette : ajoutez-en au moins une autre' : 'Aucune étiquette', 'classement')
  add('signature', !!b.author.trim(), `Signature : ${b.author.trim()}`, 'Signature vide', 'classement')

  const photos = b.gallery ?? []
  add('photos', photos.length > 0, `${photos.length} photo${photos.length > 1 ? 's' : ''} (la première sera l'image à la une)`, "Aucune photo : l'article n'aura pas d'image à la une", 'medias')
  if (photos.length) {
    const noCaption = photos.filter(p => !p.caption?.trim()).length
    const noAlt = photos.filter(p => !p.alt?.trim()).length
    // Après la rédaction, les légendes vides sont écrites par Claude à la publication : seulement un constat.
    if (noCaption || noAlt) items.push({ id: 'legendes', level: r?.draft ? 'info' : 'warn',
      label: `${Math.max(noCaption, noAlt)} photo${Math.max(noCaption, noAlt) > 1 ? 's' : ''} sans légende ou description${r?.draft ? ' (Claude les rédigera à la publication)' : ''}`, section: 'medias' })
    else items.push({ id: 'legendes', level: 'ok', label: 'Légendes et descriptions des photos', section: 'medias' })
    add('credit', !!b.photoCredit?.trim(), `Crédit : ${b.photoCredit?.trim()}`, 'Crédit photo non renseigné', 'medias')
  }

  if (opts.videoIncluded || b.videoUrl.trim()) items.push({ id: 'video', level: 'ok', label: opts.videoIncluded ? 'Vidéo du montage intégrée' : 'Vidéo YouTube intégrée', section: 'medias' })
  else items.push({ id: 'video', level: 'info', label: 'Article sans vidéo', section: 'medias' })
  return items
}
