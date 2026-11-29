// Chaîne complète lancée par « Rédiger l'article » :
//   1. vidéo exportée (si besoin) puis envoyée sur YouTube en non répertoriée (si elle n'y est pas déjà) ;
//   2. lien YouTube inscrit dans la fiche ;
//   3. fiche envoyée dans Google Drive ;
//   4. rédaction par Claude et brouillon WordPress (programme Apps Script).
// Un navigateur n'ouvre qu'une fenêtre Google par appui : si une autorisation manque en cours de route,
// la chaîne s'arrête sur NeedsAuth et l'écran propose « Autoriser … et continuer ». Relancée, elle reprend
// là où elle en était (les étapes déjà faites sont sautées).

import type { ArticleBrief } from './brief'
import { store } from '../store/app'
import { buildDescription } from '../youtube/description'
import { hasYouTubeToken } from '../youtube/auth'
import { startUpload, subscribeUploads, uploadState } from '../youtube/upload'
import { hasDriveToken } from '../google/drive'
import { sendBriefWithGallery } from './send'
import type { RedactionConfig, RedactionResult } from '../automation/redaction'
import { requestArticle } from '../automation/redaction'

export type PipelineStep = 'export' | 'youtube' | 'drive' | 'writing'
export interface PipelineProgress { step: PipelineStep; pct: number | null }

/** Autorisation Google à demander par un appui de l'utilisateur avant de continuer. */
export class NeedsAuth extends Error {
  constructor(public service: 'youtube' | 'drive') { super(service) }
}

export const youtubeUrl = (videoId: string) => `https://youtu.be/${videoId}`

/** La vidéo du projet doit-elle encore être envoyée sur YouTube ? */
export const needsYouTube = () => !store.get().project.youtube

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
function waitForUpload(projectId: string, onPct: (pct: number | null) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const s = uploadState(projectId)
      if (s.kind === 'running') { onPct(s.total > 0 ? Math.floor((s.sent / s.total) * 100) : null); return }
      if (s.kind === 'waitingNetwork' || s.kind === 'idle') { onPct(null); return }
      unsub()
      if (s.kind === 'done') resolve(s.videoId)
      else reject(new Error(`Envoi YouTube impossible : ${s.message}`))
    }
    const unsub = subscribeUploads(check)
    check()
  })
}

export async function runPipeline(config: RedactionConfig, onProgress: (p: PipelineProgress) => void): Promise<RedactionResult> {
  let project = store.get().project
  const projectId = project.id

  // 1. YouTube (non répertoriée), précédé de l'export s'il n'y en a pas encore.
  if (!project.youtube) {
    if (!project.lastExport) {
      onProgress({ step: 'export', pct: null })
      store.startExport()
      await waitForExport(pct => onProgress({ step: 'export', pct }))
      project = store.get().project
    }
    if (!hasYouTubeToken()) throw new NeedsAuth('youtube')
    onProgress({ step: 'youtube', pct: null })
    const brief = project.article
    // L'envoi relit le projet enregistré : on enregistre d'abord (dernier export compris).
    await store.flushSave()
    if (uploadState(projectId).kind !== 'running') {
      await startUpload(projectId, {
        title: (brief?.subject.trim() || project.name).slice(0, 100),
        description: buildDescription(project),
        privacy: 'unlisted', madeForKids: false, publishAt: null,
      }, { wifiOnly: false })
    }
    await waitForUpload(projectId, pct => onProgress({ step: 'youtube', pct }))
    project = store.get().project
  }

  // 2. Lien YouTube dans la fiche.
  let brief = project.article as ArticleBrief
  if (project.youtube) {
    const url = youtubeUrl(project.youtube.videoId)
    if (brief.videoUrl !== url) { brief = { ...brief, videoUrl: url }; store.setArticle(brief) }
  }

  // 3. Fiche dans Google Drive.
  if (!hasDriveToken()) throw new NeedsAuth('drive')
  onProgress({ step: 'drive', pct: null })
  brief = await sendBriefWithGallery(brief, project, (done, total) => onProgress({ step: 'drive', pct: total ? Math.round((done / total) * 100) : null }))
  store.setArticle(brief)
  const drive = brief.drive!

  // 4. Rédaction par Claude et brouillon WordPress.
  onProgress({ step: 'writing', pct: null })
  const r = await requestArticle(config, drive.jsonId)
  store.setArticle({ ...brief, redaction: { title: r.title, profile: r.profile, docUrl: r.docUrl, wpEditUrl: r.wpEditUrl, wpError: r.wpError, missing: r.missing ?? [], at: Date.now(), ytUpdated: r.ytUpdated, ytError: r.ytError ?? null, galleryCount: r.galleryCount ?? null, gallerySent: (brief.gallery ?? []).length } })
  return r
}
