// Chaîne complète lancée par « Rédiger l'article » :
//   1. vidéo exportée (si besoin) puis envoyée sur YouTube en non répertoriée (si elle n'y est pas déjà) ;
//   2. lien YouTube inscrit dans la fiche ;
//   3. fiche envoyée dans Google Drive ;
//   4. rédaction par Claude et brouillon WordPress (programme Apps Script).
// Un navigateur n'ouvre qu'une fenêtre Google par appui : si une autorisation manque en cours de route,
// la chaîne s'arrête sur NeedsAuth et l'écran propose « Autoriser … et continuer ». Relancée, elle reprend
// là où elle en était (les étapes déjà faites sont sautées).

import { aiLevelPayload } from './aiLevel'
import type { ArticleBrief, ArticleText, ArticleVersion } from './brief'
import { prefillBrief, refreshBrief } from './brief'
import { store } from '../store/app'
import { buildDescription } from '../youtube/description'
import { hasYouTubeToken } from '../youtube/auth'
import { startUpload, subscribeUploads, uploadState } from '../youtube/upload'
import { hasDriveToken } from '../google/drive'
import { sendBriefWithGallery } from './send'
import type { RedactionConfig, RedactionResult } from '../automation/redaction'
import { requestArticle, requestDraft, requestRepublish } from '../automation/redaction'
import { briefSignature, contentSignature, ficheSignature, mediaSignature, textSignature, videoSignature, videoStale } from './signatures'
import { htmlToText, textToHtml } from './textFormat'

export type PipelineStep = 'export' | 'youtube' | 'drive' | 'writing'
export interface PipelineProgress { step: PipelineStep; pct: number | null }

/** Autorisation Google à demander par un appui de l'utilisateur avant de continuer. */
export class NeedsAuth extends Error {
  constructor(public service: 'youtube' | 'drive') { super(service) }
}

export const youtubeUrl = (videoId: string) => `https://youtu.be/${videoId}`

/** La vidéo du projet doit-elle encore être envoyée sur YouTube ? */
/** Le montage contient-il une photo ou une vidéo (de quoi faire une vidéo) ? */
export const hasMontage = () => store.get().project.clips.some(c => c.type !== 'CARTON')
/** L'article doit-il intégrer la vidéo du montage ? (montage présent et option « Intégrer la vidéo » active) */
export const videoIncluded = () => hasMontage() && store.get().project.article?.withVideo !== false
/** La vidéo du projet doit-elle encore être envoyée sur YouTube avant la rédaction ? */
export const needsYouTube = () => videoIncluded() && !store.get().project.youtube

/** Attend la fin de l'export lancé par le store. */
function waitForExport(onPct: (pct: number | null) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const s = store.get().exportState
      if (s.kind === 'working') { onPct(s.progress); return }
      unsub()
      if (s.kind === 'exported') resolve()
      else if (s.kind === 'failed') reject(new Error(`L'export de la vidéo a échoué : ${s.message}`))
      else reject(new Error("L'export de la vidéo a été interrompu."))
    }
    const unsub = store.subscribe(check)
    check()
  })
}

/** Attend la fin de l'envoi YouTube du projet et renvoie l'identifiant de la vidéo. */
function waitForUpload(projectId: string, onPct: (pct: number | null) => void, previousVideoId?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const s = uploadState(projectId)
      if (s.kind === 'running') { onPct(s.total > 0 ? Math.floor((s.sent / s.total) * 100) : null); return }
      if (s.kind === 'waitingNetwork' || s.kind === 'idle') { onPct(null); return }
      if (s.kind === 'done' && s.videoId === previousVideoId) { onPct(null); return } // état de l'envoi précédent
      unsub()
      if (s.kind === 'done') resolve(s.videoId)
      else reject(new Error(`Envoi YouTube impossible : ${s.message}`))
    }
    const unsub = subscribeUploads(check)
    check()
  })
}

/** Exporte (si besoin) puis envoie la vidéo sur YouTube ; renvoie l'identifiant de la nouvelle vidéo. */
async function exportAndUpload(onProgress: (p: PipelineProgress) => void, forceExport: boolean): Promise<string> {
  let project = store.get().project
  const projectId = project.id
  // Export absent ou antérieur à une modification du montage : nouvel export.
  const stale = videoStale(project.lastExport?.signature, project, store.get().branding)
  if (forceExport || !project.lastExport || stale) {
    onProgress({ step: 'export', pct: null })
    store.startExport()
    await waitForExport(pct => onProgress({ step: 'export', pct }))
    project = store.get().project
  }
  if (!hasYouTubeToken()) throw new NeedsAuth('youtube')
  onProgress({ step: 'youtube', pct: null })
  const previous = project.youtube?.videoId
  // L'envoi relit le projet enregistré : on enregistre d'abord (dernier export compris).
  await store.flushSave()
  if (uploadState(projectId).kind !== 'running') {
    await startUpload(projectId, {
      title: (project.article?.redaction?.title || project.article?.subject.trim() || project.name).slice(0, 100),
      description: buildDescription(project),
      privacy: 'unlisted', madeForKids: false, publishAt: null,
    }, { wifiOnly: false })
  }
  const videoId = await waitForUpload(projectId, pct => onProgress({ step: 'youtube', pct }), previous)
  // Le lien est inscrit tout de suite dans le projet (avant l'envoi de la fiche).
  await store.setYouTubeInfo(projectId, { videoId, privacy: 'unlisted', publishedAt: Date.now() })
  return videoId
}

/** Fiche (avec le lien de la vidéo) et galerie dans Google Drive. */
async function pushBrief(onProgress: (p: PipelineProgress) => void): Promise<ArticleBrief> {
  const project = store.get().project
  let brief = project.article as ArticleBrief
  if (videoIncluded() && project.youtube) {
    const url = youtubeUrl(project.youtube.videoId)
    if (brief.videoUrl !== url) { brief = { ...brief, videoUrl: url }; store.setArticle(brief) }
  }
  if (!hasDriveToken()) throw new NeedsAuth('drive')
  onProgress({ step: 'drive', pct: null })
  brief = await sendBriefWithGallery(brief, store.get().project, (done, total) => onProgress({ step: 'drive', pct: total ? Math.round((done / total) * 100) : null }))
  store.setArticle(brief)
  return brief
}

/** Le montage a-t-il changé depuis sa publication sur YouTube (vidéo à remplacer) ? */
export function videoOutdated(): boolean {
  const { project, branding } = store.get()
  return videoIncluded() && videoStale(project.youtube?.signature, project, branding)
}

/** Photos ou vidéo à mettre à jour dans l'article publié (galerie, crédit, vidéo ajoutée, retirée ou corrigée). */
/** Identifiant d'une vidéo YouTube tiré d'une adresse (youtu.be, watch?v=, embed, shorts). */
export function youtubeIdOf(url: string | null | undefined): string | null {
  const m = (url ?? '').match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([\w-]+)/)
  return m ? m[1] : null
}

/** Vidéo intégrée dans l'article publié : celle notée par le programme de rédaction, sinon celle de la fiche. */
export function articleVideoId(b: ArticleBrief): string | null {
  if (b.withVideo === false) return null
  const st = b.redaction?.state as { yt_video_id?: unknown } | null | undefined
  if (typeof st?.yt_video_id === 'string' && st.yt_video_id) return st.yt_video_id
  return youtubeIdOf(b.videoUrl)
}

/** L'article publié montre-t-il une autre vidéo que la dernière envoyée sur YouTube (ou aucune) ? */
export function videoMismatch(b: ArticleBrief): boolean {
  const yt = store.get().project.youtube
  if (!yt || !b.redaction || b.redaction.draft || b.withVideo === false) return false
  return articleVideoId(b) !== yt.videoId
}

export function mediaPending(b: ArticleBrief): boolean {
  return !!b.redaction && (b.redaction.mediaSig !== mediaSignature(b, videoIncluded()) || needsYouTube() || videoOutdated() || videoMismatch(b))
}

/** Article à publier, construit à partir des champs communs de la fiche et du contenu modifiable. */
export function articleFromBrief(b: ArticleBrief): ArticleText {
  const r = b.redaction!
  const c = r.content ?? { chapo: r.article?.chapo ?? '', corps: htmlToText(r.article?.corps_html ?? ''), extrait: r.article?.extrait ?? '' }
  return {
    ...(r.article ?? {} as ArticleText),
    titre: b.subject.trim(), categorie: b.category.trim(), signature: b.author.trim(),
    etiquettes: b.keywords.split(',').map(x => x.trim()).filter(Boolean),
    chapo: c.chapo.trim(), corps_html: textToHtml(c.corps), extrait: c.extrait.trim(),
    galerie: (b.gallery ?? []).filter(g => g.driveId).map(g => ({ legende: (g.caption ?? '').trim(), texte_alternatif: (g.alt ?? '').trim(), fichier_id: g.driveId })),
    niveau_ia: aiLevelPayload(b),
  }
}

/**
 * Article renvoyé par le programme → fiche synchronisée : titre, catégorie, étiquettes, signature et légendes sont
 * communs ; chapô, texte et extrait forment le contenu modifiable. Les empreintes notent ce qui vient d'être publié
 * (la fiche n'est « publiée » que si Claude l'a lue, c'est-à-dire après une rédaction complète).
 */
function applyResult(brief: ArticleBrief, r: RedactionResult, full: boolean, versionLabel: string | null): ArticleBrief {
  const a = r.article
  const prev = brief.redaction
  let b: ArticleBrief = versionLabel ? remember(brief, versionLabel, !full) : brief
  if (a) {
    const caps = new Map((a.galerie ?? []).filter(g => g.fichier_id).map(g => [g.fichier_id!, g]))
    b = {
      ...b,
      subject: a.titre || b.subject, category: a.categorie ?? b.category, keywords: (a.etiquettes ?? []).join(', '), author: a.signature ?? b.author,
      gallery: (b.gallery ?? []).map(g => { const c = g.driveId ? caps.get(g.driveId) : undefined; return c ? { ...g, caption: c.legende, alt: c.texte_alternatif } : g }),
    }
  }
  const redaction: NonNullable<ArticleBrief['redaction']> = {
    ...(prev ?? {}),
    title: r.title, profile: r.profile || prev?.profile || '', docUrl: r.docUrl, wpEditUrl: r.wpEditUrl ?? prev?.wpEditUrl ?? null, wpError: r.wpError,
    missing: full ? r.missing ?? [] : prev?.missing ?? [], at: full ? Date.now() : prev?.at ?? Date.now(),
    ytUpdated: r.ytUpdated, ytError: r.ytError ?? null, galleryCount: r.galleryCount ?? null, gallerySent: (b.gallery ?? []).filter(g => g.driveId).length,
    article: a ?? prev?.article, state: r.state ?? prev?.state ?? null,
    content: a ? { chapo: a.chapo ?? '', corps: htmlToText(a.corps_html ?? ''), extrait: a.extrait ?? '' } : prev?.content,
    manualAt: full ? undefined : Date.now(),
  }
  b = { ...b, redaction }
  redaction.mediaSig = mediaSignature(b, videoIncluded())
  redaction.contentSig = contentSignature(b)
  if (full) { redaction.ficheSig = ficheSignature(b); redaction.signature = briefSignature(b) }
  return b
}

/** Envoie la vidéo sur YouTube si l'article doit l'intégrer et qu'elle manque ou a changé ; renvoie l'ancienne vidéo remplacée. */
async function videoIfNeeded(onProgress: (p: PipelineProgress) => void): Promise<string | null> {
  const before = store.get().project.youtube?.videoId ?? null
  const replace = videoOutdated()
  if (!needsYouTube() && !replace) return null
  await exportAndUpload(onProgress, replace)
  const now = store.get().project.youtube?.videoId ?? null
  return before && before !== now ? before : null
}

/**
 * Publication complète (première publication, ou relance après correction de la fiche : réécriture, ou article actuel complété) : vidéo sur YouTube si besoin,
 * fiche dans Drive, rédaction par Claude, article WordPress (créé en brouillon, ou mis à jour sans changer son statut).
 */
export async function runPipeline(config: RedactionConfig, onProgress: (p: PipelineProgress) => void, complete = false): Promise<RedactionResult> {
  const oldVideoId = await videoIfNeeded(onProgress)
  const brief = await pushBrief(onProgress)
  onProgress({ step: 'writing', pct: null })
  // complete : Claude part de l'article actuel (texte corrigé, champs communs, légendes) et le complète avec la fiche.
  const base = complete && brief.redaction?.content ? articleFromBrief(brief) : undefined
  const r = await requestArticle(config, brief.drive!.jsonId, brief.redaction?.state, oldVideoId, base)
  const next = applyResult(store.get().project.article as ArticleBrief, r, true,
    !brief.redaction?.content ? null : base ? 'Avant le complément par Claude' : 'Avant la réécriture par Claude')
  store.setArticle({ ...next, redaction: { ...next.redaction!, draft: false } })
  return r
}

/**
 * Première étape : rédaction par Claude pour relecture, sans rien publier. Seules la fiche et les photos partent dans
 * Drive (Claude les lit) ; ni export, ni YouTube, ni WordPress. complete : Claude complète l'article actuel.
 */
export async function runDraft(config: RedactionConfig, onProgress: (p: PipelineProgress) => void, complete = false): Promise<RedactionResult> {
  const brief = await pushBrief(onProgress)
  onProgress({ step: 'writing', pct: null })
  const base = complete && brief.redaction?.content ? articleFromBrief(brief) : undefined
  const r = await requestDraft(config, brief.drive!.jsonId, brief.redaction?.state, base)
  const next = applyResult(store.get().project.article as ArticleBrief, r, true,
    !brief.redaction?.content ? null : base ? 'Avant le complément par Claude' : 'Avant la réécriture par Claude')
  store.setArticle({ ...next, redaction: { ...next.redaction!, draft: true, docUrl: '', wpError: null, ytUpdated: false, ytError: null } })
  return r
}

/**
 * Seconde étape : publication de l'article relu et corrigé, tel qu'il est dans l'écran : vidéo exportée et envoyée sur
 * YouTube si besoin, fiche et photos dans Drive, puis Google Doc, brouillon WordPress et titre de la vidéo (sans Claude,
 * sauf légendes de photos ajoutées depuis).
 */
export async function runPublishDraft(config: RedactionConfig, onProgress: (p: PipelineProgress) => void): Promise<RedactionResult> {
  let brief = store.get().project.article as ArticleBrief
  if (!brief.redaction?.content) throw new Error("Rédigez d'abord l'article.")
  const oldVideoId = await videoIfNeeded(onProgress)
  brief = await pushBrief(onProgress)
  onProgress({ step: 'writing', pct: null })
  const r = await requestRepublish(config, brief.drive!.jsonId, articleFromBrief(brief), brief.redaction!.state, oldVideoId)
  const next = applyResult(store.get().project.article as ArticleBrief, r, false, null)
  store.setArticle({ ...next, redaction: { ...next.redaction!, draft: false, at: Date.now(), manualAt: undefined } })
  return r
}

/**
 * Republication des modifications sans nouvelle rédaction : contenu corrigé à la main, champs communs, photos et
 * vidéo. La fiche et les photos ne sont renvoyées dans Drive que si les médias ont changé. Claude ne rédige que les
 * légendes des nouvelles photos ; une vidéo remplacée passe en privée.
 */
export async function runRepublish(config: RedactionConfig, onProgress: (p: PipelineProgress) => void): Promise<RedactionResult> {
  let brief = store.get().project.article as ArticleBrief
  if (!brief.redaction?.content || !brief.drive?.jsonId) throw new Error("Le texte de cet article n'est pas connu de l'appli : relancez une fois la rédaction.")
  const media = mediaPending(brief)
  const oldVideoId = await videoIfNeeded(onProgress)
  if (media) brief = await pushBrief(onProgress)
  onProgress({ step: 'writing', pct: null })
  const r = await requestRepublish(config, brief.drive!.jsonId, articleFromBrief(brief), brief.redaction!.state, oldVideoId)
  store.setArticle(applyResult(store.get().project.article as ArticleBrief, r, false, 'Version publiée avant la republication'))
  return r
}

/**
 * Projets publiés avec une version précédente de l'appli : texte de l'article gardé dans `redaction.article`
 * → contenu modifiable et légendes dans la galerie, sans rien marquer comme modifié.
 */
/** Fiche du projet ouvert prête à l'emploi : créée depuis le montage, complétée avec ses nouveautés, anciennes versions reprises. */
export function syncBrief(): ArticleBrief {
  const p = store.get().project
  const b = migrateBrief(p.article ? refreshBrief(p.article, p) : prefillBrief(p))
  store.setArticle(b)
  return b
}

export function migrateBrief(b: ArticleBrief): ArticleBrief {
  const r = b.redaction
  if (!r?.article || r.content) return b
  const ficheWas = r.textSig ? r.textSig === textSignature(b) : r.signature === briefSignature(b)
  const synced = applyResult(b, { title: r.title, profile: r.profile, docUrl: r.docUrl, docId: '', wpPostId: null, wpEditUrl: r.wpEditUrl, wpError: r.wpError,
    missing: r.missing, unused: [], ytUpdated: r.ytUpdated, ytError: r.ytError, galleryCount: r.galleryCount ?? undefined, article: r.article, state: r.state ?? undefined }, false, null)
  return { ...synced, redaction: { ...synced.redaction!, at: r.at, manualAt: r.manualAt, mediaSig: r.mediaSig ?? synced.redaction!.mediaSig, ficheSig: ficheWas ? ficheSignature(synced) : 'ancienne' } }
}

// ---------------------------------------------------------------------------------------------
// Versions précédentes de l'article
// ---------------------------------------------------------------------------------------------

const MAX_VERSIONS = 5

/** Version de l'article telle qu'elle est dans l'écran (corrections non publiées comprises). */
function versionOfBrief(b: ArticleBrief, label: string): ArticleVersion | null {
  const c = b.redaction?.content
  if (!c) return null
  return {
    at: Date.now(), label, subject: b.subject, category: b.category, keywords: b.keywords, author: b.author, content: { ...c },
    captions: (b.gallery ?? []).map(g => ({ mediaId: g.mediaId, caption: g.caption ?? '', alt: g.alt ?? '' })),
  }
}

/** Version publiée en dernier (celle que le programme a renvoyée), légendes retrouvées par photo. */
function versionOfPublished(b: ArticleBrief, label: string): ArticleVersion | null {
  const a = b.redaction?.article
  if (!a) return versionOfBrief(b, label)
  const byDrive = new Map((a.galerie ?? []).filter(g => g.fichier_id).map(g => [g.fichier_id!, g]))
  return {
    at: b.redaction?.manualAt ?? b.redaction?.at ?? Date.now(), label,
    subject: a.titre, category: a.categorie ?? '', keywords: (a.etiquettes ?? []).join(', '), author: a.signature ?? '',
    content: { chapo: a.chapo ?? '', corps: htmlToText(a.corps_html ?? ''), extrait: a.extrait ?? '' },
    captions: (b.gallery ?? []).filter(g => g.driveId && byDrive.has(g.driveId))
      .map(g => ({ mediaId: g.mediaId, caption: byDrive.get(g.driveId!)!.legende, alt: byDrive.get(g.driveId!)!.texte_alternatif })),
  }
}

const sameVersion = (x: ArticleVersion, y: ArticleVersion) =>
  JSON.stringify([x.subject, x.category, x.keywords, x.author, x.content, x.captions]) === JSON.stringify([y.subject, y.category, y.keywords, y.author, y.content, y.captions])

/** Ajoute une version à l'historique (sans doublon avec la plus récente). published : version en ligne plutôt que l'écran. */
function remember(b: ArticleBrief, label: string, published: boolean): ArticleBrief {
  const v = published ? versionOfPublished(b, label) : versionOfBrief(b, label)
  if (!v) return b
  const history = b.history ?? []
  if (history[0] && sameVersion(history[0], v)) return b
  return { ...b, history: [v, ...history].slice(0, MAX_VERSIONS) }
}

/**
 * Remet une version précédente dans l'écran (rien n'est publié : « Republier » la remet en ligne).
 * La version affichée avant le retour est gardée dans l'historique, pour pouvoir annuler.
 */
export function restoreVersion(b: ArticleBrief, index: number): ArticleBrief {
  const v = b.history?.[index]
  if (!v || !b.redaction) return b
  const kept = remember(b, 'Avant le retour à une version précédente', false)
  const caps = new Map(v.captions.map(c => [c.mediaId, c]))
  return {
    ...kept,
    subject: v.subject, category: v.category, keywords: v.keywords, author: v.author,
    gallery: (kept.gallery ?? []).map(g => { const c = caps.get(g.mediaId); return c ? { ...g, caption: c.caption, alt: c.alt } : g }),
    redaction: { ...kept.redaction!, content: { ...v.content } },
  }
}
