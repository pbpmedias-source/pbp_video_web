// Fiche « Article » d'un projet : les éléments d'information que l'IA utilisera pour rédiger l'article
// publié sur le site (WordPress), à côté de la vidéo. La fiche est pré-remplie avec ce que le montage
// contient déjà, puis exportée en JSON (pour l'automatisation) et en texte lisible (Google Doc, copier-coller).

import { aiLevelPayload } from './aiLevel'
import type { Project } from '../model/model'
import { creditPairs, formatShort, nextId } from '../model/model'
import { planTimeline } from '../render/timeline'
import { chapters, timestamp } from '../youtube/description'

/**
 * Photo de la galerie : média enregistré dans l'appli ; driveId une fois envoyée dans Drive ;
 * légende et texte alternatif rédigés par Claude à la publication, modifiables ensuite.
 */
export interface GalleryPhoto { id: number; mediaId: string; name: string; driveId?: string; caption?: string; alt?: string }
export const MAX_GALLERY = 20

export interface BriefPerson { id: number; name: string; role: string; says: string }
export interface BriefQuote { id: number; text: string; author: string }

export type ArticleFormat = 'actualite' | 'portrait' | 'evenement' | 'compte_rendu' | 'reportage'
export const ARTICLE_FORMATS: { id: ArticleFormat; label: string }[] = [
  { id: 'actualite', label: 'Actualité' },
  { id: 'reportage', label: 'Reportage' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'evenement', label: 'Annonce d\'événement' },
  { id: 'compte_rendu', label: 'Compte rendu' },
]
export type ArticleLength = 'court' | 'moyen' | 'long'
export const ARTICLE_LENGTHS: { id: ArticleLength; label: string; words: number }[] = [
  { id: 'court', label: 'Court · ~300 mots', words: 300 },
  { id: 'moyen', label: 'Moyen · ~600 mots', words: 600 },
  { id: 'long', label: 'Long · ~1 000 mots', words: 1000 },
]

/**
 * Plumes de rédaction : styles d'écriture virtuels de PBP Médias, générés avec l'IA (pas des personnes) ; voir le prompt
 * dans automation/apps-script/Code.gs. Une fiche peut contenir un ancien nom de profil : le prompt le traduit.
 */
export type Plume = 'Laura' | 'François' | 'Loïc' | 'Maëlle' | 'Yann' | 'Soizic'
export type WriterProfile = 'auto' | Plume | (string & {})
export const WRITER_PROFILES: { id: 'auto' | Plume; label: string; description: string }[] = [
  { id: 'auto', label: 'Automatique', description: "Choisie d'après la catégorie, sinon le format (sujets municipaux ou graves : Laura ou François)" },
  { id: 'Laura', label: 'Laura', description: 'Référence : neutre et factuelle, pyramide inversée (vie municipale, sujets sensibles)' },
  { id: 'François', label: 'François', description: 'Explicative : chiffres, calendrier, ce que cela change (décisions, budgets, travaux, commerce)' },
  { id: 'Loïc', label: 'Loïc', description: 'Sportive : vive, résultat ou enjeu dès le chapô' },
  { id: 'Maëlle', label: 'Maëlle', description: 'Proximité : chaleureuse, met en avant les bénévoles (associations, événements)' },
  { id: 'Yann', label: 'Yann', description: 'Conteur : style soigné, touche d\'humour légère (patrimoine, culture)' },
  { id: 'Soizic', label: 'Soizic', description: 'Environnement : calme et précise (littoral, mer, nature, actions locales)' },
]
/** Plume enregistrée (ou « auto ») ; un ancien nom de profil n'est pas une plume de la liste. */
export const writerInfo = (w: WriterProfile | undefined) => WRITER_PROFILES.find(x => x.id === (w ?? 'auto'))

/** Statut suivi par la chaîne automatique : « a_rediger » à l'envoi, puis à elle de le faire évoluer. */
export type BriefStatus = 'brouillon' | 'a_rediger'

/** Article rédigé (format du programme de rédaction), modifiable à la main. */
export interface ArticleText {
  titre: string
  chapo: string
  /** Corps en HTML (paragraphes, intertitres h2, citations, listes). */
  corps_html: string
  signature: string
  extrait: string
  categorie: string
  etiquettes: string[]
  profil?: string
  /** Autres titres proposés par Claude. */
  variantes_titre?: string[]
  /** Légende de chaque photo, rattachée à la photo par son identifiant Drive. */
  galerie?: { legende: string; texte_alternatif: string; fichier_id?: string }[]
  /** Niveau d'utilisation de l'IA (phare en bas de l'article), envoyé par l'appli. */
  niveau_ia?: { niveau: number; nom: string; detail: string }
}

/** Version précédente de l'article (pour revenir en arrière après une relance ou une republication). */
export interface ArticleVersion {
  at: number
  label: string
  subject: string; category: string; keywords: string; author: string
  content: { chapo: string; corps: string; extrait: string }
  /** Légendes par photo (identifiant du média dans l'appli). */
  captions: { mediaId: string; caption: string; alt: string }[]
}

export interface ArticleBrief {
  subject: string
  angle: string
  facts: string
  date: string
  place: string
  people: BriefPerson[]
  quotes: BriefQuote[]
  context: string
  sources: string
  category: string
  keywords: string
  format: ArticleFormat
  length: ArticleLength
  author: string
  videoUrl: string
  instructions: string
  /** Galerie photo publiée en fin d'article (photos du montage ou autres), dans l'ordre. */
  gallery?: GalleryPhoto[]
  /** Crédit des photos de la galerie (ex. « Photos : Marie Le Goff »). */
  photoCredit?: string
  /** false : article publié sans la vidéo du montage (absent = vidéo intégrée s'il y a un montage). */
  withVideo?: boolean
  /** Profil de rédaction voulu (absent ou 'auto' : choisi par l'IA d'après le format). */
  writer?: WriterProfile
  /** false : projet absent de la page « Village en images » du site (absent = présent quand l'article est en ligne). */
  village?: boolean
  /** Textes de partage sur les réseaux sociaux (rédigés par la plume, modifiables). */
  social?: { facebook: string; instagram: string; hashtags: string; at: number } | null
  /**
   * Transcriptions des interviews de la vidéo (sous-titres relus), reportées automatiquement depuis le montage :
   * informations en plus pour Claude. Une transcription arrivée après la rédaction propose de la relancer.
   */
  transcripts?: InterviewTranscript[]
  /** Niveau d'utilisation de l'IA affiché en bas de l'article (phare, page « Éthique IA ») ; absent = 4. */
  aiLevel?: 1 | 2 | 3 | 4
  /** Phrase de détail sous le phare (vide = phrase type du niveau). */
  aiDetail?: string
  /** Citations choisies par Claude dans chaque interview (clé : transcriptKey), proposées dans « Personnes et citations ». */
  quoteIdeas?: Record<string, string[]>
  /**
   * Questions proposées par Claude pour compléter la fiche (action « questions », assistant étape 3), d'après tout ce qui est
   * connu (fiche, transcriptions, légendes, article rédigé). Réponses dans `complements`, comme celles de la rédaction.
   */
  questionIdeas?: { at: number; questions: string[] } | null
  /** Réponses aux informations manquantes signalées par Claude (transmises dans la fiche). */
  complements?: { question: string; answer: string }[]
  /** Questions de Claude ignorées : plus comptées dans le suivi ni dans « Avant de publier » (même texte = même question). */
  ignoredQuestions?: string[]
  /** Versions précédentes de l'article (5 au plus, la plus récente en premier). */
  history?: ArticleVersion[]
  /** Dernière rédaction automatique (article Google Doc + brouillon WordPress). */
  redaction?: {
    title: string; profile: string; docUrl: string; wpEditUrl: string | null; wpError: string | null; missing: string[]; at: number
    ytUpdated?: boolean; ytError?: string | null; galleryCount?: number | null; gallerySent?: number; signature?: string
    /** Empreintes du texte de la fiche et des médias (galerie, vidéo) au moment de la rédaction ou de la dernière mise à jour. */
    textSig?: string; mediaSig?: string
    /** Article tel que renvoyé par le programme lors de la dernière publication. */
    article?: ArticleText
    /**
     * Contenu propre à l'article, modifiable à la main (le titre, la catégorie, les étiquettes, la signature et les
     * légendes sont communs avec la fiche : subject, category, keywords, author, gallery). Corps en texte simple.
     */
    content?: { chapo: string; corps: string; extrait: string }
    /** Empreintes au moment de la dernière publication : fiche (pour Claude), contenu publié, médias. */
    ficheSig?: string; contentSig?: string
    /** Dernier statut lu dans WordPress (brouillon, programmé, en ligne) et présence sur « Village en images ». */
    wp?: { status: string; date: string | null; link: string | null; village: boolean; checkedAt: number }
    /** Article rédigé pour relecture, pas encore publié (ni YouTube, ni WordPress). */
    draft?: boolean
    /** Date de la dernière republication après modification à la main. */
    manualAt?: number
    /** Modifications vues mais non retenues (validation à la main) : empreinte de l'état vu (`followUpKey`) et date. */
    ack?: { key: string; at: number } | null
    /** État gardé par le programme de rédaction (article WordPress, photos déjà envoyées…), remis dans la fiche à chaque envoi. */
    state?: Record<string, unknown> | null
  } | null
  /** Dernier envoi dans Google Drive (identifiants des fichiers pour les mettre à jour). */
  drive?: { jsonId: string; docId: string; folderId: string; sentAt: number } | null
}

const uniq = <T,>(list: T[], key: (t: T) => string) => {
  const seen = new Set<string>()
  return list.filter(t => { const k = key(t).trim().toLowerCase(); if (!k || seen.has(k)) return false; seen.add(k); return true })
}

/** Fiche pré-remplie avec le projet : titre, sous-titre, lieu, date, auteur, personnes (légendes), citations (cartons), vidéo. */
export interface InterviewTranscript { video: string; personne: string; texte: string }

/** Paroles des interviews (sous-titres des parties conservées, dans l'ordre du montage), avec la personne de la légende. */
export function interviewTranscripts(p: Project): InterviewTranscript[] {
  return p.clips.filter(c => c.type === 'INTERVIEW' && c.subtitles?.length).map(c => {
    const kept = (c.subtitles ?? []).filter(q => q.text.trim() && c.segments.some(s => q.endMs > s.startMs && q.startMs < s.endMs))
    const cap = c.captions.find(x => x.name.trim() && x.name !== 'Prénom Nom')
    return {
      video: c.displayName,
      personne: cap ? [cap.name.trim(), cap.role.trim() !== 'Fonction' ? cap.role.trim() : ''].filter(Boolean).join(', ') : '',
      texte: kept.map(q => q.text.trim()).join(' ').replace(/\s+/g, ' ').slice(0, 20000),
    }
  }).filter(t => t.texte)
}

export function prefillBrief(p: Project): ArticleBrief {
  const t = p.titleCard
  const people = uniq(p.clips.flatMap(c => c.captions.map(cap => ({ id: nextId(), name: cap.name.trim(), role: cap.role.trim(), says: '' }))), x => x.name)
    .filter(x => x.name && x.name !== 'Prénom Nom')
  const quotes = p.clips.filter(c => c.type === 'CARTON' && c.cartonQuote && c.cartonText.trim())
    .map(c => ({ id: nextId(), text: c.cartonText.trim(), author: c.cartonAuthor.trim() }))
  return {
    subject: t.title.trim() && t.title !== 'Titre du reportage' ? t.title.trim() : p.name,
    angle: t.subtitle.trim(), facts: '', date: t.date.trim(), place: t.place.trim(),
    people, quotes, context: '', sources: '', category: '', keywords: '',
    format: 'reportage', length: 'moyen', author: t.author.trim(),
    videoUrl: p.youtube ? `https://youtu.be/${p.youtube.videoId}` : '',
    instructions: '', drive: null, transcripts: interviewTranscripts(p),
  }
}

/**
 * Complète la fiche enregistrée avec les nouveautés du projet (personnes et citations ajoutées depuis,
 * vidéo publiée), sans écraser ce que l'utilisateur a saisi.
 */
export function refreshBrief(b: ArticleBrief, p: Project): ArticleBrief {
  const fresh = prefillBrief(p)
  const names = new Set(b.people.map(x => x.name.trim().toLowerCase()))
  const texts = new Set(b.quotes.map(x => x.text.trim().toLowerCase()))
  return {
    ...b,
    people: [...b.people, ...fresh.people.filter(x => !names.has(x.name.toLowerCase()))],
    quotes: [...b.quotes, ...fresh.quotes.filter(x => !texts.has(x.text.toLowerCase()))],
    videoUrl: b.videoUrl || fresh.videoUrl,
    date: b.date || fresh.date, place: b.place || fresh.place, author: b.author || fresh.author,
    transcripts: fresh.transcripts,
  }
}

export const briefStatus = (b: ArticleBrief | null | undefined): 'vide' | 'brouillon' | 'envoyee' =>
  !b ? 'vide' : b.drive ? 'envoyee' : 'brouillon'

/** Champs obligatoires manquants avant l'envoi. */
export function missingFields(b: ArticleBrief): string[] {
  const m: string[] = []
  if (!b.subject.trim()) m.push('le sujet')
  // Faits facultatifs quand la vidéo apporte déjà la transcription des interviews.
  if (!b.facts.trim() && !b.transcripts?.length) m.push('les faits essentiels')
  return m
}

const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)

/** Données structurées (schéma versionné) lues par l'automatisation qui rédige et publie l'article. */
export function briefJson(b: ArticleBrief, p: Project) {
  const tl = p.clips.length ? planTimeline(p) : null
  const len = ARTICLE_LENGTHS.find(l => l.id === b.length)!
  return {
    schema: 'monmontage.article/1',
    statut: 'a_rediger' as BriefStatus,
    projet: { id: p.id, nom: p.name },
    cree_le: new Date().toISOString(),
    sujet: b.subject.trim(),
    angle: b.angle.trim(),
    faits: b.facts.trim(),
    date: b.date.trim(),
    lieu: b.place.trim(),
    personnes: b.people.filter(x => x.name.trim()).map(x => ({ nom: x.name.trim(), fonction: x.role.trim(), propos: x.says.trim() })),
    citations: b.quotes.filter(x => x.text.trim()).map(x => ({ texte: x.text.trim(), auteur: x.author.trim() })),
    contexte: b.context.trim(),
    sources: lines(b.sources),
    wordpress: {
      categorie: b.category.trim(),
      etiquettes: b.keywords.split(',').map(s => s.trim()).filter(Boolean),
      auteur: b.author.trim(),
    },
    format: b.format,
    longueur_mots: len.words,
    consignes: b.instructions.trim(),
    redacteur: b.writer && b.writer !== 'auto' ? b.writer : null,
    // Vidéo facultative : rien à intégrer si l'article est publié sans vidéo.
    video: b.withVideo === false ? { url: '', youtube_id: null, duree: null, chapitres: [] } : {
      url: b.videoUrl.trim(),
      youtube_id: b.videoUrl.includes(p.youtube?.videoId ?? '\u0000') ? p.youtube!.videoId : null,
      duree: tl && p.youtube ? formatShort(tl.totalMs) : null,
      chapitres: p.youtube ? chapters(p).map(([ms, label]) => ({ temps: timestamp(ms), titre: label })) : [],
    },
    credits: creditPairs(p.endCard).map(([role, nom]) => ({ role, nom })),
    // Galerie en fin d'article (photos réduites, envoyées dans le dossier Drive de la fiche), première = image à la une.
    galerie: (b.gallery ?? []).filter(g => g.driveId).map((g, i) => ({ fichier_id: g.driveId!, nom: g.name, ordre: i + 1 })),
    credit_photo: (b.photoCredit ?? '').trim(),
    village_en_images: b.village !== false,
    // Niveau d'utilisation de l'IA (phare en bas de l'article).
    niveau_ia: aiLevelPayload(b),
    // Réponses de la rédaction aux informations que Claude avait signalées comme manquantes.
    // Paroles des interviews, transcrites sur l'appareil puis relues (complément des faits).
    transcriptions_interviews: (b.transcripts ?? []).map(t => ({ video: t.video, personne: t.personne, paroles: t.texte })),
    informations_complementaires: (b.complements ?? []).filter(c => c.answer.trim()).map(c => ({ question: c.question, reponse: c.answer.trim() })),
    // État de la dernière rédaction (renvoyé par le programme) : sans lui, l'article WordPress serait recréé.
    ...(b.redaction?.state ? { redaction: b.redaction.state } : {}),
  }
}

/** Version lisible (Markdown), aussi utilisée pour « Copier » et coller dans une IA. */
export function briefMarkdown(b: ArticleBrief, p: Project): string {
  const j = briefJson(b, p)
  const out: string[] = []
  const fmt = ARTICLE_FORMATS.find(f => f.id === b.format)!.label
  out.push(`# Fiche article : ${j.sujet || '(sans sujet)'}`, '')
  out.push(`**Format :** ${fmt} · **Longueur :** ~${j.longueur_mots} mots${j.wordpress.auteur ? ` · **Signature :** ${j.wordpress.auteur}` : ''}`)
  if (j.date || j.lieu) out.push(`**Date et lieu :** ${[j.date, j.lieu].filter(Boolean).join(', ')}`)
  if (j.video.url) out.push(`**Vidéo à intégrer :** ${j.video.url}${j.video.duree ? ` (${j.video.duree})` : ''}`)
  out.push('')
  if (j.angle) out.push('## Angle', j.angle, '')
  out.push('## Faits essentiels', j.faits || '(à compléter)', '')
  if (j.personnes.length) {
    out.push('## Personnes')
    for (const x of j.personnes) out.push(`- **${x.nom}**${x.fonction ? `, ${x.fonction}` : ''}${x.propos ? ` : ${x.propos}` : ''}`)
    out.push('')
  }
  if (j.citations.length) {
    out.push('## Citations (à reprendre mot pour mot)')
    for (const q of j.citations) out.push(`> « ${q.texte} »${q.auteur ? ` (${q.auteur})` : ''}`, '')
  }
  if (j.contexte) out.push('## Contexte et chiffres', j.contexte, '')
  if (j.transcriptions_interviews.length) out.push('## Paroles des interviews (transcription relue)', ...j.transcriptions_interviews.flatMap(t => [`**${t.personne || t.video}** :`, `> ${t.paroles}`, '']))
  if (j.informations_complementaires.length) out.push('## Informations complémentaires', ...j.informations_complementaires.map(c => `- **${c.question}** : ${c.reponse}`), '')
  if (j.sources.length) out.push('## Sources', ...j.sources.map(s => `- ${s}`), '')
  if (j.video.chapitres.length) out.push('## Déroulé de la vidéo', ...j.video.chapitres.map(c => `- ${c.temps} ${c.titre}`), '')
  if (j.wordpress.categorie || j.wordpress.etiquettes.length) {
    out.push('## WordPress')
    if (j.wordpress.categorie) out.push(`- Catégorie : ${j.wordpress.categorie}`)
    if (j.wordpress.etiquettes.length) out.push(`- Étiquettes : ${j.wordpress.etiquettes.join(', ')}`)
    out.push('')
  }
  if (j.consignes) out.push('## Consignes pour la rédaction', j.consignes, '')
  if ((b.gallery ?? []).length) out.push('## Galerie photo', `${b.gallery!.length} photo(s) en fin d'article, la première en image à la une${j.credit_photo ? ` (${j.credit_photo})` : ''}. Légendes à rédiger d'après les photos.`, '')
  out.push("_Règle : n'utiliser que les informations de cette fiche, ne rien inventer ; citations reprises telles quelles._")
  return out.join('\n').trim()
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** HTML minimal à partir du Markdown ci-dessus : Google Drive le convertit en Google Doc. */
export function briefHtml(md: string): string {
  const html: string[] = []
  let inList = false
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/_(.+?)_/g, '<i>$1</i>')
  for (const raw of md.split('\n')) {
    const l = raw.trimEnd()
    const li = l.startsWith('- ')
    if (inList && !li) { html.push('</ul>'); inList = false }
    if (l.startsWith('# ')) html.push(`<h1>${inline(l.slice(2))}</h1>`)
    else if (l.startsWith('## ')) html.push(`<h2>${inline(l.slice(3))}</h2>`)
    else if (li) { if (!inList) { html.push('<ul>'); inList = true } html.push(`<li>${inline(l.slice(2))}</li>`) }
    else if (l.startsWith('> ')) html.push(`<blockquote>${inline(l.slice(2))}</blockquote>`)
    else if (l) html.push(`<p>${inline(l)}</p>`)
  }
  if (inList) html.push('</ul>')
  return `<!doctype html><html><head><meta charset="utf-8"></head><body>${html.join('')}</body></html>`
}

/** Nom de fichier : date du jour + sujet simplifié. */
export function briefFileName(b: ArticleBrief): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const slug = b.subject.normalize('NFD').replace(/\p{Mn}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'article'
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${slug}`
}

/** Messages de la rédaction sur la plume (pas des questions). */
export const isPlumeNote = (m: string) => /^(Plume remplacée|Compte WordPress de la plume)/i.test(m)

/**
 * Toutes les questions de Claude : celles proposées pour compléter la fiche (« Proposer les questions », assistant
 * étape 3) puis celles signalées par la dernière rédaction, sans doublon ni message sur la plume.
 */
export function allQuestions(b: ArticleBrief): string[] {
  const list = [...(b.questionIdeas?.questions ?? []), ...(b.redaction?.missing ?? [])].map(q => q.trim()).filter(q => q && !isPlumeNote(q))
  return list.filter((q, i) => list.indexOf(q) === i)
}

/** Questions de Claude encore ouvertes : ni répondues, ni ignorées. */
export function openQuestions(b: ArticleBrief): string[] {
  const ignored = new Set(b.ignoredQuestions ?? [])
  return allQuestions(b).filter(q => !ignored.has(q) && !(b.complements ?? []).some(c => c.question === q && c.answer.trim()))
}
