// Gestion de la publication : vidéo (aperçu 480p, export MP4 1080p, téléchargement, partage), YouTube (non répertoriée)
// et résumé de l'article (sa préparation, sa publication et ses corrections se font dans l'écran Article).
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { prefillBrief, refreshBrief } from '../../article/brief'
import { formatShort } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import { prepareAuth } from '../../youtube/auth'
import { videoSignature } from '../../article/signatures'
import { relative, TopBar } from '../components/common'
import { YouTubeCard } from './HomeScreen'
import { ThumbnailLine } from '../components/thumbnailLine'
import { ValidationPanel } from '../components/validation'
import { articleSituation, FollowUpControls, followUpFamily, pendingChanges, PublishedStatus } from './ArticleActions'
import { FoldSection, useFoldState, type FoldFamily } from '../components/foldSection'
import { IcDownload, IcPlay, IcShare } from '../icons'

export function PublicationScreen(p: { onBack: () => void; onPreview: () => void; onExport: () => void; onYouTube: () => void; onUploadProgress: () => void; onArticle: () => void; onExportVertical: () => void }) {
  const project = useApp(s => s.project)
  const hasClips = project.clips.length > 0
  // La fiche existe toujours (pré-remplie) : la publication peut s'en servir même si l'article n'a pas été ouvert.
  useEffect(() => {
    store.setArticle(project.article ? refreshBrief(project.article, project) : prefillBrief(project))
    void prepareAuth()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const branding = useApp(st => st.branding)
  const sig = videoSignature(project, branding)
  const mp4Outdated = !!project.lastExport?.signature && project.lastExport.signature !== sig
  const verticalOutdated = !!project.verticalExport?.signature && project.verticalExport.signature !== sig
  const folds = useFoldState('publication', ['situation', 'mp4', 'youtube'])
  const fold = (id: string, title: string, family: FoldFamily, summary: string, children: ReactNode, accent?: boolean) => (
    <FoldSection key={id} id={id} title={title} summary={summary} family={family} accent={accent} open={folds.isOpen(id)} onToggle={() => folds.toggle(id)}>{children}</FoldSection>
  )
  // Situation de l'article : état sur le site, validation, modifications en attente. Ouverte d'office si une action attend.
  const situation = articleSituation(project.article)
  const situationShown = useRef(false)
  useEffect(() => {
    if (situationShown.current || !situation.needsAction) return
    situationShown.current = true
    if (!folds.isOpen('situation')) folds.reveal(['situation'])
  }, [situation.needsAction]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="screen">
      <TopBar wide title="Gestion de la publication" subtitle={project.name} onBack={p.onBack} backLabel="Retour au projet" />
      <main className="content wide">
        <div className="split">
          <section className="col" style={{ gap: 12 }}>
            {fold('situation', "Situation de l'article", project.article?.redaction ? followUpFamily(situation.state) : 'suivi', situation.summary || articleSummary(project.article),
              project.article && <ArticleSummary brief={project.article} onArticle={p.onArticle} />, situation.needsAction)}
          </section>
          <section className="col" style={{ gap: 12 }}>
            {fold('mp4', 'Vidéo MP4 (1080p)', 'video', exportSummary(project.lastExport, mp4Outdated),
              <VideoExportBlock hasClips={hasClips} onPreview={p.onPreview} onExport={p.onExport} />)}
            {fold('vertical', 'Vidéo verticale 9:16', 'video', exportSummary(project.verticalExport, verticalOutdated),
              <VerticalExportBlock hasClips={hasClips} onExport={p.onExportVertical} />)}
            {fold('youtube', 'YouTube', 'diffusion', project.youtube ? `En ligne (non répertoriée) · envoyée ${relative(project.youtube.publishedAt)}` : 'Pas encore sur YouTube', (
              <>
                <YouTubeCard hasClips={hasClips} onPublish={p.onYouTube} onExport={p.onExport} onProgress={p.onUploadProgress} />
                <ThumbnailLine />
                <p className="body-sm muted" style={{ margin: 0 }}>Toujours en non répertoriée. La rédaction de l'article publie aussi la vidéo si elle n'est pas encore sur YouTube.</p>
              </>
            ))}
          </section>
        </div>
      </main>
    </div>
  )
}

/** Export vertical 9:16 pour Reels, Shorts et TikTok : à télécharger ou partager vers l'application. */
function VerticalExportBlock({ hasClips, onExport }: { hasClips: boolean; onExport: () => void }) {
  const project = useApp(s => s.project)
  const branding = useApp(st => st.branding)
  const exp = project.verticalExport
  const outdated = !!exp?.signature && exp.signature !== videoSignature(project, branding)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { let alive = true; if (exp) void mediaUrl(exp.exportMediaId).then(u => { if (alive) setUrl(u) }); return () => { alive = false } }, [exp])
  const share = async () => {
    try {
      if (!url || !exp) return
      const blob = await (await fetch(url)).blob()
      const file = new File([blob], exp.fileName, { type: 'video/mp4' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: exp.fileName })
      else store.toast("Le partage de fichiers n'est pas disponible ici : téléchargez la vidéo.")
    } catch (e) { if ((e as DOMException)?.name !== 'AbortError') store.toast('Partage impossible.') }
  }
  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-sm muted">
        Pour Reels (Instagram, Facebook), Shorts et TikTok : images recadrées plein écran, génériques et cartons au centre, légendes et logo replacés.
        {exp ? ` Dernier export ${relative(exp.exportedAt)} · ${formatShort(exp.durationMs)}.` : ''}
      </span>
      {outdated && <div className="notice">Le montage a été modifié depuis cet export : exportez à nouveau.</div>}
      <button className={exp ? 'btn-outline block' : 'btn block'} disabled={!hasClips} onClick={onExport}>{exp ? 'Exporter à nouveau en vertical' : 'Exporter en vertical 9:16'}</button>
      {exp && url && (
        <div className="grid-2">
          <a className="btn-outline" href={url} download={exp.fileName} style={{ textDecoration: 'none' }}><IcDownload size={18} /> Télécharger</a>
          <button className="btn-outline" onClick={() => void share()}><IcShare size={18} /> Partager</button>
        </div>
      )}
    </div>
  )
}

/** Aperçu, export MP4, et dernier export (télécharger, partager, voir). */
function VideoExportBlock({ hasClips, onPreview, onExport }: { hasClips: boolean; onPreview: () => void; onExport: () => void }) {
  const project = useApp(s => s.project)
  const exp = project.lastExport
  const branding = useApp(st => st.branding)
  const outdated = !!exp?.signature && exp.signature !== videoSignature(project, branding)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { let alive = true; if (exp) void mediaUrl(exp.exportMediaId).then(u => { if (alive) setUrl(u) }); return () => { alive = false } }, [exp])
  const share = async () => {
    try {
      if (!url || !exp) return
      const blob = await (await fetch(url)).blob()
      const file = new File([blob], exp.fileName, { type: 'video/mp4' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: exp.fileName })
      else store.toast("Le partage de fichiers n'est pas disponible ici : téléchargez la vidéo.")
    } catch (e) { if ((e as DOMException)?.name !== 'AbortError') store.toast('Partage impossible.') }
  }
  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-sm muted">
        {exp ? `Dernier export ${relative(exp.exportedAt)} · ${formatShort(exp.durationMs)} · MP4 1080p` : "Pas encore d'export."}
      </span>
      {outdated && <div className="notice">Le montage a été modifié depuis cet export : exportez à nouveau pour obtenir la version corrigée.</div>}
      <div className="grid-2">
        <button className="btn-outline" disabled={!hasClips} onClick={onPreview}><IcPlay size={18} /> Aperçu</button>
        <button className="btn" style={{ height: 48, borderRadius: 14 }} disabled={!hasClips} onClick={onExport}>{exp ? 'Exporter à nouveau' : 'Exporter le MP4'}</button>
      </div>
      {exp && url && (
        <div className="grid-2">
          <a className="btn-outline" href={url} download={exp.fileName} style={{ textDecoration: 'none' }}><IcDownload size={18} /> Télécharger</a>
          <button className="btn-outline" onClick={() => void share()}><IcShare size={18} /> Partager</button>
        </div>
      )}
    </div>
  )
}

/** Résumés d'une ligne des sections fermées. */
function articleSummary(b: ArticleBrief | null | undefined): string {
  if (!b?.redaction) return 'Pas encore rédigé'
  if (b.redaction.draft) return 'Rédigé, à relire et publier'
  const st = b.redaction.wp?.status
  return st === 'publish' ? 'En ligne sur le site' : st === 'future' ? 'Programmé sur le site' : 'Brouillon WordPress, à valider'
}
function exportSummary(exp: { exportedAt: number; durationMs: number } | null | undefined, outdated: boolean): string {
  if (!exp) return 'Pas encore exportée'
  return `Exportée ${relative(exp.exportedAt)} · ${formatShort(exp.durationMs)}${outdated ? ' · à refaire (montage modifié)' : ''}`
}

/** Résumé de l'article : tout se gère dans l'écran Article. */
function ArticleSummary({ brief: b, onArticle }: { brief: ArticleBrief; onArticle: () => void }) {
  const ch = pendingChanges(b)
  const acked = articleSituation(b).state === 'ack'
  const pending = b.redaction?.draft || acked ? [] : [ch.content && 'texte', ch.media && 'photos ou vidéo', ch.fiche && 'informations pour Claude'].filter(Boolean)
  return (
    <>
      {b.redaction ? <PublishedStatus brief={b} site /> : (
        <div className="card column" style={{ gap: 4 }}>
          <span className="body-md semi">{b.subject.trim() || 'Article sans sujet'}</span>
          <span className="body-sm muted">Pas encore publié. La fiche et la publication se font dans l'écran Article.</span>
        </div>
      )}
      {b.redaction && <ValidationPanel brief={b} />}
      {pending.length > 0 && <div className="notice info">Modifications non publiées : {pending.join(', ')}.</div>}
      {b.redaction && <FollowUpControls brief={b} />}
      <button className={b.redaction && !b.redaction.draft && !pending.length ? 'btn-outline block' : 'btn lg block'} onClick={onArticle}>
        {b.redaction?.draft ? "Relire et publier l'article" : b.redaction ? (pending.length ? "Ouvrir l'article et republier" : "Ouvrir l'article") : "Préparer et publier l'article"}
      </button>
    </>
  )
}
