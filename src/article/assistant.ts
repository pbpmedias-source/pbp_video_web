// Assistant de publication d'un nouveau projet : 7 étapes, dont l'état est déduit du projet (rien à cocher en double).
//  1 Médias et transcriptions · 2 Fiche, version 1 et ébauche des génériques (1 et 2 dans l'ordre voulu)
//  3 Questions pour compléter · 4 Version 2 et génériques · 5 Vidéo vérifiée puis publication (brouillon WordPress)
//  6 Contrôle WordPress et validation · 7 Réseaux sociaux (facultatif)
// Profil Reporter : étapes 1 à 3, puis envoi du projet pour validation (pas de rédaction ni de publication).
import type { Project } from '../model/model'
import type { Role } from '../auth/session'
import { isCarton } from '../model/model'
import { missingFields, openQuestions } from './brief'

export type StepId = 1 | 2 | 3 | 4 | 5 | 6 | 7
export type StepState = 'done' | 'partial' | 'todo'

export interface StepInfo {
  id: StepId
  title: string
  /** Résumé d'une ligne de ce qui est fait ou reste à faire. */
  summary: string
  state: StepState
  /** Étape facultative (réseaux sociaux). */
  optional?: boolean
}

export const STEP_TITLES: Record<StepId, string> = {
  1: 'Médias et transcriptions',
  2: 'Infos, version 1 et ébauche des génériques',
  3: 'Questions pour compléter',
  4: 'Version 2 et génériques',
  5: 'Vérification de la vidéo, puis publication',
  6: 'Contrôle dans WordPress et validation',
  7: 'Réseaux sociaux (facultatif)',
}

/** Repères notés par l'assistant (clé → date) : génériques créés, étape marquée faite à la main… */
export const MARK = {
  cardsDraft: 'cartes2', // ébauche des génériques (étape 2)
  cardsFinal: 'cartes4', // génériques depuis la version 2 (étape 4)
  done: (n: StepId) => `fait${n}`,
} as const

const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`
const hasName = (p: Project, clipId: number) => {
  const c = p.clips.find(x => x.id === clipId)
  return !!c?.captions.some(x => x.name.trim() && x.name !== 'Prénom Nom')
}

/** État des étapes (celles du profil : 1 à 3 pour un reporter). */
export function assistantSteps(p: Project, role: Role | null): StepInfo[] {
  const marks = p.assistant?.marks ?? {}
  const manual = (n: StepId) => !!marks[MARK.done(n)]
  const b = p.article
  const r = b?.redaction
  const steps: StepInfo[] = []

  // 1 — Médias et transcriptions des interviews (avec le nom de la personne dans la légende).
  const media = p.clips.filter(c => !isCarton(c))
  const interviews = p.clips.filter(c => c.type === 'INTERVIEW')
  const transcribed = interviews.filter(c => c.subtitles?.length)
  const unnamed = interviews.filter(c => !hasName(p, c.id))
  const s1done = media.length > 0 && transcribed.length === interviews.length && unnamed.length === 0
  steps.push({
    id: 1, title: STEP_TITLES[1],
    summary: !media.length ? 'Ajoutez les photos et les vidéos du reportage'
      : [plural(media.length, 'média'),
        interviews.length ? `${transcribed.length}/${plural(interviews.length, 'interview')} transcrite${transcribed.length > 1 ? 's' : ''}` : 'aucune interview',
        unnamed.length && `${plural(unnamed.length, 'nom')} à saisir`].filter(Boolean).join(' · '),
    state: s1done || manual(1) ? 'done' : media.length ? 'partial' : 'todo',
  })

  // 2 — Fiche (sujet, faits), version 1 rédigée sans rien publier (owner), ébauche des génériques.
  const ficheOk = !!b && missingFields(b).length === 0
  const v1 = !!r
  const cards = !!marks[MARK.cardsDraft] || !!marks[MARK.cardsFinal]
  const owner = role === 'owner'
  const s2done = ficheOk && cards && (!owner || v1)
  steps.push({
    id: 2, title: owner ? STEP_TITLES[2] : 'Infos et ébauche des génériques',
    summary: [ficheOk ? 'fiche remplie' : 'fiche à remplir (sujet, faits)', owner && (v1 ? 'version 1 rédigée' : 'version 1 à rédiger'),
      cards ? 'génériques ébauchés' : 'génériques à ébaucher'].filter(Boolean).join(' · '),
    state: s2done || manual(2) ? 'done' : ficheOk || v1 || cards ? 'partial' : 'todo',
  })

  // 3 — Questions de Claude, d'après tout ce qui est connu ; faite quand toutes ont une réponse ou sont ignorées.
  const asked = !!b?.questionIdeas
  const open = b ? openQuestions(b).length : 0
  steps.push({
    id: 3, title: STEP_TITLES[3],
    summary: !asked && !open ? 'Claude propose les questions qui manquent' : open ? `${plural(open, 'question')} sans réponse` : 'Toutes les questions sont traitées',
    state: (asked && !open) || manual(3) ? 'done' : asked || open ? 'partial' : 'todo',
  })
  if (!owner) return steps

  // 4 — Version 2 : rédaction relancée (trace « Avant le complément / la réécriture par Claude » dans l'historique) ou
  // article déjà publié ; génériques refaits depuis l'article.
  const relaunched = (b?.history ?? []).some(v => /^Avant (le complément|la réécriture) par Claude/.test(v.label))
  const v2 = !!r && (!r.draft || relaunched)
  const cards4 = !!marks[MARK.cardsFinal]
  steps.push({
    id: 4, title: STEP_TITLES[4],
    summary: !r ? "Rédigez d'abord la version 1 (étape 2)" : [v2 ? 'version 2 rédigée' : 'version 2 à rédiger', cards4 ? 'génériques faits depuis l\'article' : 'génériques à refaire depuis l\'article'].join(' · '),
    state: (v2 && cards4) || manual(4) ? 'done' : v2 || cards4 ? 'partial' : 'todo',
  })

  // 5 — Vidéo vérifiée (aperçu, sous-titres), puis publication : YouTube non répertoriée + article en brouillon WordPress.
  const published = !!r && !r.draft
  steps.push({
    id: 5, title: STEP_TITLES[5],
    summary: published ? `Publié${p.youtube ? ' · vidéo sur YouTube (non répertoriée)' : ''} · article en brouillon dans WordPress` : p.lastExport ? 'Vidéo exportée · à publier' : 'Aperçu, sous-titres, puis publication',
    state: published ? 'done' : p.lastExport ? 'partial' : 'todo',
  })

  // 6 — Contrôle de l'article dans WordPress puis mise en ligne (ou programmation).
  const status = r?.wp?.status
  const live = status === 'publish' || status === 'future'
  steps.push({
    id: 6, title: STEP_TITLES[6],
    summary: live ? (status === 'publish' ? 'Article en ligne' : 'Mise en ligne programmée') : published ? 'Relisez dans WordPress, puis validez' : 'Après la publication (étape 5)',
    state: live || manual(6) ? 'done' : published ? 'partial' : 'todo',
  })

  // 7 — Textes Facebook et Instagram (facultatif).
  steps.push({
    id: 7, title: STEP_TITLES[7], optional: true,
    summary: b?.social ? 'Textes Facebook et Instagram prêts' : 'Textes de partage proposés par la plume',
    state: b?.social || manual(7) ? 'done' : 'todo',
  })
  return steps
}

/** Étape à faire en premier : la première non faite (la 7, facultative, seulement une fois la 6 faite). */
export function currentStep(steps: StepInfo[]): StepId {
  const next = steps.find(s => s.state !== 'done' && !s.optional)
  if (next) return next.id
  const opt = steps.find(s => s.state !== 'done')
  return opt?.id ?? steps[steps.length - 1].id
}

/** Avancement affiché (« étape 3 sur 7 », « terminé »). */
export function assistantProgress(p: Project, role: Role | null): { current: StepId; total: number; finished: boolean; label: string } {
  const steps = assistantSteps(p, role)
  const required = steps.filter(s => !s.optional)
  const finished = required.every(s => s.state === 'done')
  const current = currentStep(steps)
  return { current, total: steps.length, finished, label: finished ? (role === 'owner' ? 'Toutes les étapes sont faites' : 'Prêt à envoyer pour validation') : `Étape ${current} sur ${steps.length} : ${steps.find(s => s.id === current)!.title}` }
}
