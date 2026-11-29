// Gestion de la publication : tout ce qui produit ou envoie quelque chose à partir du projet.
//  - Vidéo : aperçu 480p, export MP4 1080p, téléchargement et partage du dernier export ;
//  - YouTube : publication non répertoriée ;
//  - Article : chaîne complète (YouTube si besoin → fiche dans Drive → rédaction par Claude → brouillon WordPress),
//    envoi de la fiche seule, copie de la fiche pour une IA.
import { useEffect, useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { briefMarkdown, missingFields, prefillBrief, refreshBrief } from '../../article/brief'
import { formatShort } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import { describeDriveError, docUrl, driveToken, folderUrl, hasDriveToken } from '../../google/drive'
import { sendBriefWithGallery } from '../../article/send'
import { AuthError, connect, connectedEmail, describeAuthError, getAccessToken, hasYouTubeToken, prepareAuth } from '../../youtube/auth'
import type { RedactionConfig } from '../../automation/redaction'
import { getRedactionConfig } from '../../automation/redaction'
import type { PipelineProgress, PipelineStep } from '../../article/pipeline'
import { needsYouTube, NeedsAuth, runMediaUpdate, runPipeline, runVideoUpdate, videoIncluded } from '../../article/pipeline'
import { briefSignature, mediaSignature, textSignature, videoSignature } from '../../article/signatures'
import { relative, TopBar } from '../components/common'
import { YouTubeCard } from './HomeScreen'
import { IcCheck, IcCopy, IcDownload, IcEdit, IcPlay, IcShare } from '../icons'

export function PublicationScreen(p: { onBack: () => void; onPreview: () => void; onExport: () => void; onYouTube: () => void; onUploadProgress: () => void; onArticle: () => void; onEditText: () => void }) {
  const project = useApp(s => s.project)
  const hasClips = project.clips.length > 0
  // La fiche existe toujours (pré-remplie) : la publication peut s'en servir même si l'article n'a pas été ouvert.
  useEffect(() => {
    store.setArticle(project.article ? refreshBrief(project.article, project) : prefillBrief(project))
    void prepareAuth()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="screen">
      <TopBar wide title="Gestion de la publication" subtitle={project.name} onBack={p.onBack} backLabel="Retour au projet" />
      <main className="content wide">
        <div className="split">
          <section className="col" style={{ gap: 12 }}>
            <h2 className="title-md">Article et WordPress</h2>
            {project.article && <ArticlePublication brief={project.article} onArticle={p.onArticle} onEditText={p.onEditText} />}
          </section>
          <section className="col" style={{ gap: 12 }}>
            <h2 className="title-md">Vidéo</h2>
            <VideoExportBlock hasClips={hasClips} onPreview={p.onPreview} onExport={p.onExport} />
            <h2 className="title-md" style={{ marginTop: 8 }}>YouTube</h2>
            <YouTubeCard hasClips={hasClips} onPublish={p.onYouTube} onExport={p.onExport} onProgress={p.onUploadProgress} />
            <p className="body-sm muted" style={{ margin: 0 }}>Toujours en non répertoriée. La rédaction de l'article publie aussi la vidéo si elle n'est pas encore sur YouTube.</p>
          </section>
        </div>
      </main>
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

/** Fiche dans Drive, rédaction par Claude et brouillon WordPress (avec publication YouTube si besoin). */
function ArticlePublication({ brief: b, onArticle, onEditText }: { brief: ArticleBrief; onArticle: () => void; onEditText: () => void }) {
  const project = useApp(s => s.project)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [config, setConfig] = useState<RedactionConfig | null>(null)
  const [progress, setProgress] = useState<PipelineProgress | null>(null)
  const [awaitingAuth, setAwaitingAuth] = useState<null | 'youtube' | 'drive'>(null)
  const [showSetup, setShowSetup] = useState(false)
  const [mode, setMode] = useState<Mode>('article')
  const [mediaVideo, setMediaVideo] = useState(false)
  const redacting = progress !== null
  const missing = missingFields(b)
  const branding = useApp(st => st.branding)
  // Corrections depuis la dernière rédaction (fiche) ou la dernière publication YouTube (montage).
  // Texte de la fiche (nouvelle rédaction) et médias (galerie, vidéo : mise à jour en gardant le texte) sont distingués
  // pour les rédactions récentes ; les plus anciennes n'ont qu'une empreinte globale.
  const r0 = b.redaction
  const ficheChanged = r0?.textSig ? r0.textSig !== textSignature(b) : !!r0?.signature && r0.signature !== briefSignature(b)
  const videoChanged = !!project.youtube?.signature && project.youtube.signature !== videoSignature(project, branding)
  const canMedia = !!r0?.article && !!r0.mediaSig
  const mediaChanged = canMedia && r0!.mediaSig !== mediaSignature(b, videoIncluded())
  const showMedia = canMedia && (mediaChanged || needsYouTube() || (videoChanged && videoIncluded()))
  useEffect(() => { void getRedactionConfig().then(setConfig) }, [])
  // Fermer la page interromprait l'export, l'envoi YouTube ou la rédaction : le navigateur demande confirmation.
  useEffect(() => {
    if (!progress) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [progress])

  const missingMessage = (what: string) => `À compléter dans Gestion de l'article avant ${what} : ${missing.join(' et ')}.`
  const send = async () => {
    if (missing.length) { setError(missingMessage("l'envoi")); return }
    setError(null); setSending(true)
    try {
      store.setArticle(await sendBriefWithGallery(b, project))
      store.toast('Fiche envoyée dans Google Drive.')
    } catch (e) { setError(describeDriveError(e)) }
    finally { setSending(false) }
  }
  /**
   * Chaîne complète : export et envoi YouTube (non répertoriée) si besoin, lien dans la fiche, fiche dans Drive,
   * rédaction et brouillon WordPress. La première autorisation Google manquante est demandée tout de suite
   * (le navigateur n'en accepte qu'une par appui) ; une autre éventuelle le sera par « Autoriser … et continuer ».
   */
  const redact = async (authFirst?: 'youtube' | 'drive', which: Mode = mode) => {
    if (!config) return
    if (missing.length) { setError(missingMessage('la rédaction')); return }
    setMode(which)
    setError(null); setAwaitingAuth(null)
    const withVideo = which === 'video' || needsYouTube() || (which === 'media' && videoChanged && videoIncluded())
    setMediaVideo(withVideo)
    setProgress({ step: withVideo ? (which === 'video' || !project.lastExport ? 'export' : 'youtube') : 'drive', pct: null })
    try {
      const first = authFirst ?? (withVideo && !hasYouTubeToken() ? 'youtube' : !hasDriveToken() ? 'drive' : null)
      if (first === 'youtube') { if (connectedEmail()) await getAccessToken(true); else await connect() }
      if (first === 'drive') await driveToken()
      if (which === 'media') {
        const r = await runMediaUpdate(config, setProgress)
        store.toast(r.wpError ? 'Article mis à jour, avec une erreur WordPress.' : 'Photos et vidéo mises à jour dans l\'article, texte conservé.')
      } else if (which === 'video') {
        const r = await runVideoUpdate(config, setProgress)
        store.toast(r.wpUpdated ? 'Vidéo mise à jour sur YouTube et dans l\'article.' : 'Nouvelle vidéo envoyée sur YouTube.')
      } else {
        const r = await runPipeline(config, setProgress)
        store.toast(r.wpEditUrl ? (b.redaction ? 'Article mis à jour dans WordPress.' : 'Vidéo sur YouTube et brouillon créé dans WordPress.') : 'Article rédigé dans Google Drive.')
      }
    } catch (e) {
      if (e instanceof NeedsAuth) setAwaitingAuth(e.service)
      else setError(e instanceof AuthError ? describeAuthError(e) : e instanceof Error ? e.message : String(e))
    } finally { setProgress(null) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(briefMarkdown(b, project)); store.toast('Fiche copiée : collez-la dans votre IA.') }
    catch { store.toast('Copie impossible dans ce navigateur.') }
  }
  const mainLabel = needsYouTube() ? "Publier sur YouTube, puis rédiger l'article" : "Rédiger l'article et créer le brouillon WordPress"

  return (
    <>
      <div className="card column" style={{ gap: 4 }}>
        <span className="body-md semi">{b.subject.trim() || 'Article sans sujet'}</span>
        <span className="body-sm muted">
          {missing.length ? `À compléter : ${missing.join(' et ')}` : 'Fiche prête'} · {(b.gallery ?? []).length
            ? `${b.gallery!.length} photo(s) en galerie`
            : "aucune photo en galerie (à choisir dans Gestion de l'article › Galerie photo)"}
        </span>
        <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={onArticle}>Modifier l'article</button>
      </div>

      {error && <div className="notice">{error}</div>}
      {b.redaction && (
        <div className="notice ok" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span><b>Article rédigé</b> ({b.redaction.profile}) le {new Date(b.redaction.at).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} : « {b.redaction.title} »</span>
          <span>
            {b.redaction.wpEditUrl && <><a href={b.redaction.wpEditUrl} target="_blank" rel="noopener">Ouvrir le brouillon WordPress</a> · </>}
            <a href={b.redaction.docUrl} target="_blank" rel="noopener">Article (Google Doc)</a>
          </span>
          {b.redaction.wpError && <span style={{ color: '#FFD2AE' }}>WordPress : {b.redaction.wpError}</span>}
          {(b.redaction.gallerySent ?? 0) > 0 && (b.redaction.galleryCount ?? null) === null && (
            <span style={{ color: '#FFD2AE' }}>Galerie absente du brouillon : le programme de rédaction (Apps Script) est d'une version sans galerie. Recollez la nouvelle version de Code.gs puis redéployez (Gérer les déploiements › Nouvelle version).</span>
          )}
          {(b.redaction.galleryCount ?? 0) > 0 && <span>Galerie : {b.redaction.galleryCount} photo(s) en fin d'article, la première en image à la une.</span>}
          {b.redaction.ytUpdated && <span>Vidéo YouTube mise à jour : titre de l'article, chapô en description.</span>}
          {b.redaction.ytError && <span style={{ color: '#FFD2AE' }}>YouTube : {b.redaction.ytError}</span>}
          {b.redaction.missing.length > 0 && <span>À compléter avant publication : {b.redaction.missing.join(' ; ')}</span>}
          {b.redaction.manualAt && <span>Corrigé à la main et republié le {new Date(b.redaction.manualAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</span>}
        </div>
      )}
      {b.redaction && (
        <button className="btn-outline block" disabled={redacting || sending} onClick={onEditText}><IcEdit size={18} /> Modifier le texte à la main et republier</button>
      )}
      {b.drive && (
        <div className="notice ok">
          Fiche envoyée le {new Date(b.drive.sentAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.{' '}
          <a href={docUrl(b.drive.docId)} target="_blank" rel="noopener">Ouvrir la fiche</a> · <a href={folderUrl(b.drive.folderId)} target="_blank" rel="noopener">Dossier Drive</a>
        </div>
      )}

      {awaitingAuth ? (
        <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span>{awaitingAuth === 'youtube' ? 'Une autorisation YouTube est nécessaire pour envoyer la vidéo.' : 'Une autorisation Google Drive est nécessaire pour envoyer la fiche.'} La suite reprend automatiquement.</span>
          <button className="btn block" onClick={() => void redact(awaitingAuth, mode)}>{awaitingAuth === 'youtube' ? 'Autoriser YouTube et continuer' : 'Autoriser Google Drive et continuer'}</button>
        </div>
      ) : (
        <>
          {b.redaction && (ficheChanged || showMedia || (videoChanged && videoIncluded())) && (
            <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>Corrections à publier</b>
              {ficheChanged && <span>La fiche a été modifiée depuis la rédaction de l'article.</span>}
              {mediaChanged && <span>Les photos de la galerie ou le choix de la vidéo ont changé.</span>}
              {canMedia && needsYouTube() && !mediaChanged && <span>La vidéo du montage n'est pas encore dans l'article.</span>}
              {videoChanged && videoIncluded() && <span>Le montage a été modifié depuis la publication sur YouTube.</span>}
            </div>
          )}
          {showMedia && (
            <button className="btn lg block" disabled={redacting || sending} onClick={() => (config ? void redact(undefined, 'media') : setShowSetup(true))}>
              {redacting && mode === 'media' ? 'Mise à jour en cours…' : 'Mettre à jour photos et vidéo (texte conservé)'}
            </button>
          )}
          {b.redaction && !canMedia && videoChanged && videoIncluded() && (
            <button className="btn lg block" disabled={redacting || sending} onClick={() => (config ? void redact(undefined, 'video') : setShowSetup(true))}>
              {redacting && mode === 'video' ? 'Mise à jour en cours…' : 'Mettre à jour la vidéo (YouTube et article)'}
            </button>
          )}
          <button className={b.redaction && (!ficheChanged || showMedia) ? 'btn-outline block' : 'btn lg block'} disabled={redacting || sending} onClick={() => (config ? void redact(undefined, 'article') : setShowSetup(true))}>
            {redacting && mode === 'article' ? 'Traitement en cours…' : b.redaction ? (ficheChanged ? "Mettre à jour l'article (WordPress)" : "Rédiger à nouveau l'article") : mainLabel}
          </button>
          {b.redaction && (
            <span className="body-sm muted">
              La mise à jour de l'article le réécrit à partir de la fiche et remplace son contenu dans WordPress, sans changer son statut (un brouillon reste un brouillon ; un article publié est corrigé en ligne).
              {b.redaction.manualAt && ' Attention : elle remplace aussi vos corrections à la main.'}
              {showMedia && " « Mettre à jour photos et vidéo » garde le texte (et vos corrections à la main) : seules les légendes des nouvelles photos sont rédigées ; une vidéo corrigée est réexportée et envoyée sur YouTube (nouveau lien), l'ancienne passe en privée."}
              {!canMedia && videoChanged && " La mise à jour de la vidéo réexporte le montage, l'envoie sur YouTube (nouveau lien), remplace la vidéo dans l'article sans le réécrire et passe l'ancienne vidéo en privée."}
            </span>
          )}
        </>
      )}
      {!config && showSetup && (
        <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>Rédaction automatique pas encore reliée à l'appli.</b>
          <span>1. Mettez en place le programme Google Apps Script (guide « automation/README.md » du dépôt pbp_video_web).</span>
          <span>2. Puis Mes projets › Réglages généraux › <b>Rédaction automatique</b> : adresse du programme et clé, puis « Enregistrer et tester ».</span>
        </div>
      )}
      {config && !redacting && !awaitingAuth && needsYouTube() && (
        <span className="body-sm muted">La vidéo sera {project.lastExport ? '' : 'exportée puis '}envoyée sur YouTube en non répertoriée ; son lien sera intégré à l'article.</span>
      )}
      {progress && <PipelineSteps progress={progress} mode={mode} withYouTube={mode === 'video' || (mode === 'media' && mediaVideo) || progress.step === 'export' || progress.step === 'youtube'} withExport={mode === 'video' || progress.step === 'export'} />}

      <button className="btn-outline block" disabled={sending || redacting} onClick={() => void send()}>
        {sending ? 'Envoi…' : b.drive ? <><IcCheck size={18} /> Mettre à jour la fiche dans Google Drive</> : 'Envoyer seulement la fiche dans Google Drive'}
      </button>
      <button className="btn-outline block" onClick={() => void copy()}><IcCopy size={18} /> Copier la fiche (pour coller dans une IA)</button>
    </>
  )
}

type Mode = 'article' | 'video' | 'media'

const STEP_LABELS: Record<PipelineStep, string> = {
  export: 'Export de la vidéo (1080p)',
  youtube: 'Envoi sur YouTube (non répertoriée)',
  drive: 'Fiche, photos et lien vidéo dans Google Drive',
  writing: 'Rédaction par Claude et brouillon WordPress',
}

/** Étapes de la chaîne, avec la progression de l'étape en cours. */
function PipelineSteps({ progress, withYouTube, withExport, mode }: { progress: PipelineProgress; withYouTube: boolean; withExport: boolean; mode: Mode }) {
  const steps: PipelineStep[] = [...(withExport ? ['export' as const] : []), ...(withYouTube ? ['youtube' as const] : []), 'drive', 'writing']
  const current = steps.indexOf(progress.step)
  return (
    <div className="card column" style={{ padding: '8px 14px', gap: 0 }}>
      {steps.map((st, i) => {
        const status = i < current ? 2 : i === current ? 1 : 0
        return (
          <div key={st} className="col" style={{ gap: 4, padding: '8px 0' }}>
            <div className="row" style={{ gap: 10 }}>
              {status === 2
                ? <span style={{ width: 22, height: 22, borderRadius: 11, background: 'var(--success)', color: '#0B1F18', display: 'grid', placeItems: 'center', flex: 'none' }}><IcCheck size={14} /></span>
                : <span style={{ width: 22, height: 22, borderRadius: 11, border: status === 1 ? '3px solid var(--accent)' : '2px solid var(--outline)', flex: 'none' }} />}
              <span className="body-md grow" style={{ color: status === 0 ? 'var(--muted)' : 'var(--ink)', fontWeight: status === 1 ? 600 : 400 }}>{st === 'writing' && mode === 'video' ? "Nouvelle vidéo dans l'article et sur YouTube" : st === 'writing' && mode === 'media' ? "Photos et vidéo dans l'article (texte conservé)" : STEP_LABELS[st]}</span>
              {status === 1 && progress.pct !== null && <span className="body-sm muted">{progress.pct} %</span>}
            </div>
            {status === 1 && <div className={`progress${progress.pct === null ? ' indeterminate' : ''}`}><div style={{ width: `${progress.pct ?? 0}%` }} /></div>}
          </div>
        )
      })}
      <span className="body-sm muted" style={{ padding: '4px 0 8px' }}>Gardez cette page ouverte. Rien n'est publié sur le site sans vous : l'article reste en brouillon.</span>
    </div>
  )
}
