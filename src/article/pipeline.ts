// Chaîne complète lancée par « Rédiger l'article » :
//   1. vidéo exportée (si besoin) puis envoyée sur YouTube en non répertoriée (si elle n'y est pas déjà) ;
//   2. lien YouTube inscrit dans la fiche ;
//   3. fiche envoyée dans Google Drive ;
//   4. rédaction par Claude et brouillon WordPress (programme Apps Script).
// Un navigateur n'ouvre qu'une fenêtre Google par appui : si une autorisation manque en cours de route,
// la chaîne s'arrête sur NeedsAuth et l'écran propose « Autoriser … et continuer ». Relancée, elle reprend
// là où elle en était (les étapes déjà faites sont sautées).

import type { ArticleBrief, ArticleText } from './brief'
import { store } from '../store/app'
import { buildDescription } from '../youtube/description'
import { hasYouTubeToken } from '../youtube/auth'
import { startUpload, subscribeUploads, uploadState } from '../youtube/upload'
import { hasDriveToken } from '../google/drive'
import { sendBriefWithGallery } from './send'
import type { RedactionConfig, RedactionResult, VideoUpdateResult } from '../automation/redaction'
import { requestArticle, requestRepublish, requestVideoUpdate } from '../automation/redaction'
import { briefSignature, mediaSignature, textSignature, videoSignature } from './signatures'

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
  const stale = !!project.lastExport?.signature && project.lastExport.signature !== videoSignature(project, store.get().branding)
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

/** Chaîne complète : YouTube si besoin, fiche dans Drive, rédaction par Claude, brouillon (ou article) WordPress. */
export async function runPipeline(config: RedactionConfig, onProgress: (p: PipelineProgress) => void): Promise<RedactionResult> {
  // Sans montage (ou vidéo non intégrée), l'article part directement : pas d'export ni de YouTube.
  if (needsYouTube()) await exportAndUpload(onProgress, false)
  const brief = await pushBrief(onProgress)
  onProgress({ step: 'writing', pct: null })
  const r = await requestArticle(config, brief.drive!.jsonId, brief.redaction?.state)
  store.setArticle({ ...brief, redaction: {
    title: r.title, profile: r.profile, docUrl: r.docUrl, wpEditUrl: r.wpEditUrl, wpError: r.wpError, missing: r.missing ?? [], at: Date.now(),
    ytUpdated: r.ytUpdated, ytError: r.ytError ?? null, galleryCount: r.galleryCount ?? null, gallerySent: (brief.gallery ?? []).length,
    signature: briefSignature(brief), textSig: textSignature(brief), mediaSig: mediaSignature(brief, videoIncluded()),
    article: r.article, state: r.state ?? brief.redaction?.state ?? null,
  } })
  return r
}

/** Le montage a-t-il changé depuis sa publication sur YouTube (vidéo à remplacer) ? */
export function videoOutdated(): boolean {
  const { project, branding } = store.get()
  return videoIncluded() && !!project.youtube?.signature && project.youtube.signature !== videoSignature(project, branding)
}

/**
 * Photos ou vidéo modifiées après la rédaction, texte conservé : nouvelle vidéo sur YouTube si besoin (montage corrigé
 * ou ajouté), fiche et photos dans Drive, puis republication de l'article avec la galerie et la vidéo actuelles.
 * Claude ne rédige que les légendes des nouvelles photos ; l'ancienne vidéo éventuelle passe en privée.
 */
export async function runMediaUpdate(config: RedactionConfig, onProgress: (p: PipelineProgress) => void): Promise<RedactionResult & { oldVideoPrivate?: boolean }> {
  const before = store.get().project.youtube?.videoId ?? null
  const replace = videoOutdated()
  if (needsYouTube() || replace) await exportAndUpload(onProgress, replace)
  const brief = await pushBrief(onProgress)
  if (!brief.redaction?.article) throw new Error("Rédigez d'abord l'article à nouveau : son texte n'est pas encore connu de l'appli.")
  onProgress({ step: 'writing', pct: null })
  const now = store.get().project.youtube?.videoId ?? null
  const r = await requestRepublish(config, brief.drive!.jsonId, brief.redaction.article, brief.redaction.state, before && before !== now ? before : null)
  const latest = store.get().project.article as ArticleBrief
  store.setArticle({ ...latest, redaction: {
    ...latest.redaction!,
    title: r.title, docUrl: r.docUrl, wpEditUrl: r.wpEditUrl ?? latest.redaction!.wpEditUrl, wpError: r.wpError,
    ytUpdated: r.ytUpdated, ytError: r.ytError ?? null, galleryCount: r.galleryCount ?? null, gallerySent: (brief.gallery ?? []).length,
    article: r.article ?? brief.redaction.article, state: r.state ?? latest.redaction!.state ?? null,
    mediaSig: mediaSignature(brief, videoIncluded()),
  } })
  return r
}

/**
 * Article modifié à la main : republication sans nouvelle rédaction par Claude. La fiche n'est pas renvoyée
 * (le programme relit celle de Drive) : pas besoin d'autorisation Google dans l'appli.
 */
export async function runRepublish(config: RedactionConfig, article: ArticleText): Promise<RedactionResult> {
  const brief = store.get().project.article as ArticleBrief
  if (!brief.drive?.jsonId || !brief.redaction) throw new Error("Rédigez d'abord l'article (Gestion de la publication).")
  const r = await requestRepublish(config, brief.drive.jsonId, article, brief.redaction.state)
  const latest = store.get().project.article as ArticleBrief
  store.setArticle({ ...latest, redaction: {
    ...latest.redaction!,
    title: r.title, docUrl: r.docUrl, wpEditUrl: r.wpEditUrl ?? latest.redaction!.wpEditUrl, wpError: r.wpError,
    ytUpdated: r.ytUpdated, ytError: r.ytError ?? null, galleryCount: r.galleryCount ?? null,
    article: r.article ?? article, state: r.state ?? latest.redaction!.state ?? null, manualAt: Date.now(),
  } })
  return r
}

/**
 * Montage corrigé après publication : nouvel export, nouvel envoi YouTube (une vidéo YouTube ne peut pas être
 * remplacée), lien remplacé dans la fiche et dans l'article WordPress (sans le réécrire), titre et description
 * repris sur la nouvelle vidéo, ancienne vidéo passée en privée.
 */
export async function runVideoUpdate(config: RedactionConfig, onProgress: (p: PipelineProgress) => void): Promise<VideoUpdateResult> {
  const oldVideoId = store.get().project.youtube?.videoId ?? null
  await exportAndUpload(onProgress, true)
  const brief = await pushBrief(onProgress)
  onProgress({ step: 'writing', pct: null })
  const r = await requestVideoUpdate(config, brief.drive!.jsonId, oldVideoId, brief.redaction?.state)
  if (brief.redaction) store.setArticle({ ...brief, redaction: { ...brief.redaction, ytUpdated: r.ytUpdated, ytError: r.ytError ?? null, wpError: r.wpError ?? null, state: r.state ?? brief.redaction.state ?? null } })
  return r
}
