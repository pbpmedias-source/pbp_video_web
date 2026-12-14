// Actions de l'écran Article : première publication, puis « Republier mes modifications » (sans nouvelle rédaction)
// ou « Relancer la rédaction » (Claude réécrit à partir de la fiche). Progression des étapes, pause pour une
// autorisation Google (le navigateur n'ouvre qu'une fenêtre par appui), liens vers WordPress et le Google Doc.
import { useEffect, useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { briefMarkdown, missingFields, openQuestions } from '../../article/brief'
import { store, useApp } from '../../store/app'
import { describeDriveError, docUrl, driveToken, folderUrl, hasDriveToken } from '../../google/drive'
import { sendBriefWithGallery } from '../../article/send'
import { AuthError, connect, connectedEmail, describeAuthError, getAccessToken, hasYouTubeToken } from '../../youtube/auth'
import type { RedactionConfig } from '../../automation/redaction'
import { getRedactionConfig } from '../../automation/redaction'
import type { PipelineProgress, PipelineStep } from '../../article/pipeline'
import { PublishChecklist } from '../components/checklist'
import { articleVideoId, mediaPending, needsYouTube, videoMismatch, NeedsAuth, restoreVersion, runDraft, runPipeline, runPublishDraft, runRepublish, videoIncluded, videoOutdated } from '../../article/pipeline'
import { briefSignature, contentSignature, ficheSignature, hash, mediaSignature, textSignature } from '../../article/signatures'
import { BottomSheet, SheetAction } from '../components/common'
import { IcCheck, IcCopy, IcEdit, IcLines } from '../icons'
import { refreshWpStatus, wpStatusLabel } from '../../article/wpStatus'
import { SubmitPanel } from '../components/submit'
import { awakeHint, useKeepAwake } from '../components/keepAwake'

/** draft : rédaction seule (relecture) ; publishDraft : publication de l'article relu ; publish : tout d'un coup ou relance après publication. */
type Mode = 'publish' | 'republish' | 'draft' | 'publishDraft'
/** Informations manquantes, hors messages sur la plume (affichés à côté du titre). */
const when = (t: number) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/** Empreinte de ce qui reste à publier (fiche, contenu, médias, vidéo) : une validation à la main ne vaut que pour cet état-là. */
export function followUpKey(b: ArticleBrief): string {
  return hash(JSON.stringify([ficheSignature(b), contentSignature(b), mediaSignature(b, videoIncluded()), needsYouTube(), videoOutdated(), videoMismatch(b)]))
}

/**
 * Situation d'un article rédigé ou publié : résumé d'une ligne et état du suivi.
 * pending = une action attend (publier, republier, relancer) → encadré rouge ; ok = version publiée à jour ;
 * ack = modifications vues mais non retenues (validées à la main) → encadré vert.
 */
export function articleSituation(b: ArticleBrief | null | undefined): { summary: string; needsAction: boolean; state: 'none' | 'pending' | 'ok' | 'ack' } {
  const r = b?.redaction
  if (!b || !r) return { summary: '', needsAction: false, state: 'none' }
  const ch = pendingChanges(b)
  const toPublish = !r.draft && (ch.content || ch.media)
  const changed = !!r.draft || toPublish || ch.fiche
  const acked = changed && !r.draft && !!r.ack && r.ack.key === followUpKey(b)
  const where = r.draft ? 'Rédigé, pas encore publié' : r.wp ? `Sur le site : ${wpStatusLabel(r.wp)}` : 'Envoyé dans WordPress'
  return {
    summary: acked
      ? `${where} · OK · modifications vues, non retenues (${when(r.ack!.at)})`
      : [where, toPublish && (videoMismatch(b) && !ch.content ? 'vidéo de l\'article à mettre à jour' : 'modifications à republier'), ch.fiche && 'fiche modifiée depuis la rédaction', !changed && 'OK, à jour'].filter(Boolean).join(' · '),
    needsAction: changed && !acked,
    state: acked ? 'ack' : changed ? 'pending' : 'ok',
  }
}

/** Famille de couleur des encadrés de suivi : rouge s'il reste des modifications à prendre en compte, vert sinon. */
export const followUpFamily = (state: ReturnType<typeof articleSituation>['state']) => (state === 'pending' ? 'suivi' : 'suiviOk') as 'suivi' | 'suiviOk'

/**
 * Validation à la main du suivi : « Vu, non retenu » quand des modifications attendent, puis « Relancer le diagnostic »
 * (efface la validation et relit le statut de l'article sur le site).
 */
export function FollowUpControls({ brief: b }: { brief: ArticleBrief }) {
  const [checking, setChecking] = useState(false)
  const r = b.redaction
  const sit = articleSituation(b)
  if (!r || r.draft) return null
  if (sit.state === 'pending') return (
    <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
      onClick={() => { store.setArticle({ ...b, redaction: { ...r, ack: { key: followUpKey(b), at: Date.now() } } }); store.toast('Suivi validé : modifications vues, non retenues.') }}>
      <IcCheck size={18} /> Vu, non retenu : valider le suivi tel quel
    </button>
  )
  return (
    <div className="col" style={{ gap: 6 }}>
      {sit.state === 'ack' && <div className="notice ok">Suivi validé à la main le {when(r.ack!.at)} : modifications vues, non retenues dans la version publiée.</div>}
      <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={checking} onClick={async () => {
        setChecking(true)
        const cur = store.get().project.article
        if (cur?.redaction?.ack) store.setArticle({ ...cur, redaction: { ...cur.redaction, ack: null } })
        try { await refreshWpStatus() } catch { /* statut du site non relu : le diagnostic local suffit */ }
        const now = articleSituation(store.get().project.article)
        store.toast(now.state === 'pending' ? `Diagnostic : ${now.summary}.` : 'Diagnostic : la version publiée est à jour.')
        setChecking(false)
      }}>{checking ? 'Diagnostic en cours…' : 'Relancer le diagnostic de suivi'}</button>
    </div>
  )
}

/** Ce qui a changé depuis la dernière publication. */
export function pendingChanges(b: ArticleBrief) {
  const r = b.redaction
  if (!r) return { fiche: false, content: false, media: false, editable: false }
  const fiche = r.ficheSig ? r.ficheSig !== ficheSignature(b) : r.textSig ? r.textSig !== textSignature(b) : !!r.signature && r.signature !== briefSignature(b)
  const editable = !!r.content
  return { fiche, content: editable && r.contentSig !== contentSignature(b), media: editable && mediaPending(b), editable }
}

/** Liens (adresse visible) de la dernière vidéo envoyée sur YouTube et de celle utilisée dans l'article WordPress. */
function VideoLinks({ brief: b }: { brief: ArticleBrief }) {
  const yt = useApp(s => s.project.youtube)
  const used = articleVideoId(b)
  const link = (id: string) => {
    const url = `https://youtu.be/${id}`
    return <a href={url} target="_blank" rel="noopener" style={{ overflowWrap: 'anywhere' }}>{url}</a>
  }
  return (
    <>
      <span>
        <b>Vidéo sur YouTube (dernière version envoyée) : </b>
        {yt ? <>{link(yt.videoId)} · envoyée le {when(yt.publishedAt)}</> : 'aucune vidéo envoyée pour ce projet'}
      </span>
      <span>
        <b>Vidéo utilisée dans l'article WordPress : </b>
        {b.withVideo === false ? 'aucune (article publié sans vidéo)' : used ? link(used) : 'aucune vidéo dans l\'article'}
      </span>
      {yt && used && used !== yt.videoId && (
        <span style={{ color: '#FFD2AE' }}>L'article montre une version plus ancienne de la vidéo : republiez l'article pour y mettre la dernière.</span>
      )}
      {yt && !used && b.withVideo !== false && (
        <span style={{ color: '#FFD2AE' }}>La vidéo YouTube n'est pas encore dans l'article : republiez-le pour l'ajouter.</span>
      )}
    </>
  )
}

/** État de l'article publié : liens, erreurs, informations manquantes. */
export function PublishedStatus({ brief: b, site = false }: { brief: ArticleBrief; site?: boolean }) {
  const r = b.redaction
  if (!r) return null
  if (r.draft) return (
    <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span><b>Article rédigé</b> ({r.profile}) le {when(r.at)} · <b>pas encore publié</b></span>
      <span>Rien n'est en ligne : relisez, corrigez, puis « Publier ».</span>
      {openQuestions(b).length > 0 && <span>{openQuestions(b).length} information(s) manquante(s) signalée(s) par Claude : à compléter (ou ignorer) dans la section « À compléter ».</span>}
    </div>
  )
  return (
    <div className="notice ok" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span><b>Article envoyé dans WordPress</b> ({r.profile}) le {when(r.at)}{r.manualAt ? ` · modifié le ${when(r.manualAt)}` : ''}</span>
      <span>
        {r.wpEditUrl && <><a href={r.wpEditUrl} target="_blank" rel="noopener">Ouvrir dans WordPress</a> · </>}
        <a href={r.docUrl} target="_blank" rel="noopener">Google Doc</a>
        {b.drive && <> · <a href={folderUrl(b.drive.folderId)} target="_blank" rel="noopener">Dossier Drive</a></>}
      </span>
      {site && r.wp && (
        <span>
          <b>Sur le site : </b>{wpStatusLabel(r.wp)}
          {r.wp.status === 'publish' && r.wp.link && <> · <a href={r.wp.link} target="_blank" rel="noopener">Voir l'article</a></>}
          {r.wp.status === 'publish' && <> · {r.wp.village ? 'affiché sur « Village en images »' : (b.village === false ? 'exclu de « Village en images »' : '« Village en images » : mise à jour dans l\'heure')}</>}
        </span>
      )}
      {r.wpError && <span style={{ color: '#FFD2AE' }}>WordPress : {r.wpError}</span>}
      {(r.galleryCount ?? 0) > 0 && <span>Galerie : {r.galleryCount} photo(s) en fin d'article, la première en image à la une.</span>}
      {(r.gallerySent ?? 0) > 0 && (r.galleryCount ?? null) === null && (
        <span style={{ color: '#FFD2AE' }}>Galerie absente : le programme de rédaction (Apps Script) est d'une version ancienne. Recollez Code.gs puis redéployez.</span>
      )}
      <VideoLinks brief={b} />
      {r.ytUpdated && <span>Vidéo YouTube : titre de l'article, chapô en description.</span>}
      {r.ytError && <span style={{ color: '#FFD2AE' }}>YouTube : {r.ytError}</span>}
      {openQuestions(b).length > 0 && <span>{openQuestions(b).length} information(s) manquante(s) signalée(s) par Claude : à compléter (ou ignorer) dans la section « À compléter ».</span>}
    </div>
  )
}

/** Profil Reporter : pas de rédaction ni de publication, l'owner s'en charge après validation. */
/**
 * scope (assistant) : seulement l'action d'une étape — « draft » = rédiger la version 1 sans rien publier, « relaunch » =
 * relancer la rédaction (version 2), « publish » = publier l'article rédigé ; sans scope : toutes les actions.
 */
export type ActionScope = 'draft' | 'relaunch' | 'publish'

export function ArticleActions(props: { brief: ArticleBrief; onInvalid: () => void; onReveal?: (section: string) => void; scope?: ActionScope }) {
  const role = useApp(s => s.role)
  if (role === 'reporter') return (
    <div className="col" style={{ gap: 8 }}>
      <p className="body-sm muted" style={{ margin: 0 }}>Profil Reporter : complétez la fiche et le montage, puis envoyez le projet. L'owner relit, corrige, fait rédiger l'article et le publie.</p>
      <SubmitPanel />
    </div>
  )
  return <OwnerArticleActions {...props} />
}

function OwnerArticleActions({ brief: b, onInvalid, onReveal, scope }: { brief: ArticleBrief; onInvalid: () => void; onReveal?: (section: string) => void; scope?: ActionScope }) {
  const project = useApp(s => s.project)
  const [config, setConfig] = useState<RedactionConfig | null | undefined>(undefined)
  const [progress, setProgress] = useState<PipelineProgress | null>(null)
  const [mode, setMode] = useState<Mode>('publish')
  const [withVideo, setWithVideo] = useState(false)
  const [awaitingAuth, setAwaitingAuth] = useState<null | 'youtube' | 'drive'>(null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [complete, setComplete] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [versions, setVersions] = useState(false)
  useEffect(() => { void getRedactionConfig().then(setConfig) }, [])
  useKeepAwake(progress !== null || sending)
  // Fermer la page interromprait l'export, l'envoi YouTube ou la publication : le navigateur demande confirmation.
  useEffect(() => {
    if (!progress) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [progress])

  const busy = progress !== null || sending
  const published = !!b.redaction
  const isDraft = !!b.redaction?.draft
  const ch = pendingChanges(b)
  const missing = missingFields(b)
  const videoStep = needsYouTube() || videoOutdated()

  /** completeArticle : relance qui garde l'article actuel et le complète avec la fiche (au lieu de tout réécrire). */
  const run = async (which: Mode, authFirst?: 'youtube' | 'drive', completeArticle = complete) => {
    if (!config) return
    if ((which === 'publish' || which === 'draft') && missing.length) { onInvalid(); setError(`À compléter avant la rédaction : ${missing.join(' et ')}.`); return }
    const needsDrive = which !== 'republish' || ch.media
    const video = which !== 'draft' && videoStep // la rédaction seule n'envoie pas la vidéo
    setMode(which); setComplete(completeArticle); setWithVideo(video); setError(null); setAwaitingAuth(null)
    setProgress({ step: video ? (project.lastExport && !videoOutdated() ? 'youtube' : 'export') : needsDrive ? 'drive' : 'writing', pct: null })
    try {
      const first = authFirst ?? (video && !hasYouTubeToken() ? 'youtube' : needsDrive && !hasDriveToken() ? 'drive' : null)
      if (first === 'youtube') { if (connectedEmail()) await getAccessToken(true); else await connect() }
      if (first === 'drive') await driveToken()
      const r = which === 'draft' ? await runDraft(config, setProgress, completeArticle)
        : which === 'publishDraft' ? await runPublishDraft(config, setProgress)
          : which === 'publish' ? await runPipeline(config, setProgress, completeArticle) : await runRepublish(config, setProgress)
      // Après la rédaction : retour en haut de l'écran, où se trouvent l'article à relire et le bouton « Publier ».
      if (which === 'draft') { document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' }); window.scrollTo({ top: 0, behavior: 'smooth' }) }
      store.toast(r.wpError ? 'Publié, avec une erreur WordPress (voir en bas de page).'
        : which === 'draft' ? 'Article rédigé : relisez et corrigez-le, puis « Publier ». Rien n\'est encore en ligne.'
          : which === 'publishDraft' ? 'Article publié en brouillon dans WordPress.'
            : which === 'publish' ? (!published ? 'Article publié en brouillon dans WordPress.' : completeArticle ? 'Article complété et mis à jour dans WordPress.' : 'Article réécrit et mis à jour dans WordPress.')
              : 'Modifications republiées.')
    } catch (e) {
      if (e instanceof NeedsAuth) setAwaitingAuth(e.service)
      else setError(e instanceof AuthError ? describeAuthError(e) : e instanceof Error ? e.message : String(e))
    } finally { setProgress(null) }
  }
  const sendOnly = async () => {
    setError(null); setSending(true)
    try { store.setArticle(await sendBriefWithGallery(b, project)); store.toast('Fiche envoyée dans Google Drive.') }
    catch (e) { setError(describeDriveError(e)) } finally { setSending(false) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(briefMarkdown(b, project)); store.toast('Fiche copiée : collez-la dans votre IA.') }
    catch { store.toast('Copie impossible dans ce navigateur.') }
  }

  const changes = [ch.content && 'texte ou champs communs', ch.media && 'photos ou vidéo'].filter(Boolean) as string[]
  const acked = articleSituation(b).state === 'ack'
  return (
    <div className="card column" style={{ gap: 10 }}>
      {config === null && (
        <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>Rédaction automatique pas encore reliée à l'appli.</b>
          <span>Mes projets › Réglages généraux › <b>Rédaction automatique</b> : adresse du programme et clé (guide « automation/README.md » du dépôt).</span>
        </div>
      )}
      {error && <div className="notice">{error}</div>}

      {awaitingAuth ? (
        <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span>{awaitingAuth === 'youtube' ? 'Une autorisation YouTube est nécessaire pour envoyer la vidéo.' : 'Une autorisation Google Drive est nécessaire pour envoyer la fiche et les photos.'} La suite reprend automatiquement.</span>
          <button className="btn block" onClick={() => void run(mode, awaitingAuth)}>{awaitingAuth === 'youtube' ? 'Autoriser YouTube et continuer' : 'Autoriser Google Drive et continuer'}</button>
        </div>
      ) : !published ? (scope && scope !== 'draft' ? null : (
        <>
          <button className="btn lg block" disabled={busy || !config} onClick={() => void run('draft')}>
            {progress && mode === 'draft' ? 'Claude rédige l\'article…' : "Rédiger l'article (sans rien publier)"}
          </button>
          <span className="body-sm muted">
            Étape 1 : Claude rédige l'article d'après la fiche. Il revient ici pour relecture et corrections ; ni la vidéo ni l'article ne sont mis en ligne.
            Étape 2 : « Publier ».
          </span>
          {!scope && (
            <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy || !config} onClick={() => void run('publish')}>
              {progress && mode === 'publish' ? 'Publication en cours…' : 'Ou tout faire d\'un coup (rédiger et publier)'}
            </button>
          )}
        </>
      )) : isDraft ? (scope === 'draft' ? null : scope === 'relaunch' ? (
        <>
          {ch.fiche && <span className="body-sm muted">La fiche a changé depuis la version 1 (réponses, faits…) : Claude en tiendra compte.</span>}
          <button className="btn lg block" disabled={busy || !config} onClick={() => setChoosing(true)}>
            {progress && mode === 'draft' ? (complete ? 'Claude complète l\'article…' : 'Rédaction en cours…') : 'Rédiger la version 2 (rien n\'est publié)'}
          </button>
          {(b.history ?? []).length > 0 && (
            <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy} onClick={() => setVersions(true)}>
              Revenir à une version précédente ({b.history!.length})
            </button>
          )}
        </>
      ) : scope === 'publish' ? (
        <>
          {onReveal && <PublishChecklist brief={b} onReveal={onReveal} />}
          <button className="btn lg block" disabled={busy || !config} onClick={() => void run('publishDraft')}>
            {progress && mode === 'publishDraft' ? 'Publication en cours…' : videoIncluded() ? 'Publier : vidéo sur YouTube et article dans WordPress' : "Publier l'article dans WordPress"}
          </button>
          <span className="body-sm muted">
            {needsYouTube() && `La vidéo sera ${project.lastExport && !videoOutdated() ? '' : 'exportée puis '}envoyée sur YouTube en non répertoriée et intégrée à l'article. `}
            L'article arrive en brouillon dans WordPress : il n'est mis en ligne sur le site qu'à l'étape suivante, par vous.
          </span>
        </>
      ) : (
        <>
          <div className="notice info">
            <b>Article rédigé, pas encore publié.</b> Relisez et corrigez le titre, le chapô, le texte et les légendes ci-dessous, puis publiez.
          </div>
          {onReveal && <PublishChecklist brief={b} onReveal={onReveal} />}
          <button className="btn lg block" disabled={busy || !config} onClick={() => void run('publishDraft')}>
            {progress && mode === 'publishDraft' ? 'Publication en cours…' : videoIncluded() ? 'Publier : vidéo sur YouTube et article dans WordPress' : "Publier l'article dans WordPress"}
          </button>
          <span className="body-sm muted">
            {needsYouTube() && `La vidéo sera ${project.lastExport && !videoOutdated() ? '' : 'exportée puis '}envoyée sur YouTube en non répertoriée et intégrée à l'article. `}
            L'article arrive en brouillon dans WordPress : il n'est mis en ligne sur le site que par vous.
          </span>
          {ch.fiche && <span className="body-sm muted">La fiche a changé depuis la rédaction : « Relancer la rédaction » pour que Claude en tienne compte.</span>}
          <button className="btn-outline block" disabled={busy || !config} onClick={() => setChoosing(true)}>
            {progress && mode === 'draft' ? (complete ? 'Claude complète l\'article…' : 'Rédaction en cours…') : 'Relancer la rédaction par Claude'}
          </button>
          {(b.history ?? []).length > 0 && (
            <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy} onClick={() => setVersions(true)}>
              Revenir à une version précédente ({b.history!.length})
            </button>
          )}
        </>
      )) : scope ? null : (
        <>
          {(changes.length > 0 || ch.fiche) && articleSituation(b).state === 'pending' && (
            <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>Modifications non publiées</b>
              {changes.length > 0 && <span>{changes.join(' et ')[0].toUpperCase() + changes.join(' et ').slice(1)} : « Republier » les met en ligne sans réécrire l'article.</span>}
              {ch.fiche && <span>Informations pour Claude : « Relancer la rédaction » pour qu'il en tienne compte (article complété ou réécrit, au choix).</span>}
              {videoOutdated() && <span>Le montage a changé : la vidéo sera réexportée et envoyée sur YouTube (nouveau lien), l'ancienne passera en privée.</span>}
            </div>
          )}
          {ch.editable && changes.length > 0 && !acked && onReveal && <PublishChecklist brief={b} onReveal={onReveal} />}
          {ch.editable ? (
            <button className={changes.length && !acked ? 'btn lg block' : 'btn-outline block'} disabled={busy || !config || !changes.length} onClick={() => void run('republish')}>
              {progress && mode === 'republish' ? 'Republication en cours…' : 'Republier mes modifications'}
            </button>
          ) : (
            <span className="body-sm muted">Article publié avec une version précédente de l'appli : relancez une fois la rédaction pour pouvoir ensuite modifier son texte ici.</span>
          )}
          <button className={ch.fiche && !changes.length && !acked ? 'btn lg block' : 'btn-outline block'} disabled={busy || !config}
            onClick={() => (ch.editable ? setChoosing(true) : void run('publish', undefined, false))}>
            {progress && mode === 'publish' ? (complete ? 'Claude complète l\'article…' : 'Rédaction en cours…') : 'Relancer la rédaction par Claude'}
          </button>
          {(b.history ?? []).length > 0 && (
            <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy} onClick={() => setVersions(true)}>
              Revenir à une version précédente ({b.history!.length})
            </button>
          )}
          <FollowUpControls brief={b} />
          <span className="body-sm muted">L'article WordPress est mis à jour sans changer son statut (un brouillon reste un brouillon, un article en ligne est corrigé en ligne). Les retouches faites directement dans WordPress seront remplacées.</span>
        </>
      )}
      {versions && (
        <BottomSheet onDismiss={() => setVersions(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 4px' }}>Versions précédentes</h2>
          <p className="body-sm muted" style={{ margin: '0 8px 8px' }}>
            Touchez une version pour la remettre dans l'écran (titre, texte, champs communs, légendes). Rien n'est publié : relisez, puis « Republier mes modifications ». La version actuelle est gardée dans cette liste.
          </p>
          <div className="col" style={{ gap: 8, maxHeight: '55vh', overflowY: 'auto', padding: '0 4px' }}>
            {(b.history ?? []).map((v, i) => (
              <button key={`${v.at}-${i}`} className="card column" style={{ gap: 2, textAlign: 'left', padding: 12, cursor: 'pointer' }}
                onClick={() => { setVersions(false); store.setArticle(restoreVersion(b, i)); store.toast('Version rétablie dans l\'écran : « Republier mes modifications » pour la remettre en ligne.') }}>
                <span className="body-md semi">{v.subject || 'Sans titre'}</span>
                <span className="body-sm muted">{v.label} · {when(v.at)}</span>
                <span className="body-sm muted" style={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{v.content.chapo}</span>
              </button>
            ))}
          </div>
        </BottomSheet>
      )}
      {choosing && (
        <BottomSheet onDismiss={() => setChoosing(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 4px' }}>Relancer la rédaction</h2>
          <p className="body-sm muted" style={{ margin: '0 8px 8px' }}>Claude relit la fiche (faits, personnes, citations, consignes){isDraft ? ' ; rien n\'est publié, vous relisez ensuite.' : " et met à jour l'article dans WordPress."}</p>
          <SheetAction icon={<IcEdit size={20} />} label="Compléter l'article actuel"
            onClick={() => { setChoosing(false); void run(isDraft ? 'draft' : 'publish', undefined, true) }} />
          <p className="body-sm muted" style={{ margin: '-4px 8px 10px 52px' }}>
            Garde votre texte, vos corrections et vos légendes{ch.content ? ' (y compris les modifications pas encore republiées)' : ''} ; Claude ajoute les informations de la fiche qu'il n'utilise pas encore et ne corrige que ce qui la contredit.
          </p>
          <SheetAction icon={<IcLines size={20} />} label="Tout réécrire à partir de la fiche"
            onClick={() => { setChoosing(false); void run(isDraft ? 'draft' : 'publish', undefined, false) }} />
          <p className="body-sm muted" style={{ margin: '-4px 8px 4px 52px' }}>Nouvel article : vos corrections à la main du texte sont remplacées.</p>
        </BottomSheet>
      )}
      {progress && <PipelineSteps progress={progress} mode={mode} withVideo={withVideo} withDrive={mode === 'publish' || ch.media} />}

      {!scope && <div className="grid-2">
        <button className="btn-outline" style={{ height: 44 }} disabled={busy} onClick={() => void sendOnly()}>
          {sending ? 'Envoi…' : b.drive ? <><IcCheck size={16} /> Fiche dans Drive</> : 'Fiche dans Drive'}
        </button>
        <button className="btn-outline" style={{ height: 44 }} onClick={() => void copy()}><IcCopy size={16} /> Copier la fiche</button>
      </div>}
      {b.drive && !scope && <span className="body-sm muted">Fiche envoyée le {when(b.drive.sentAt)} · <a href={docUrl(b.drive.docId)} target="_blank" rel="noopener">ouvrir</a></span>}
    </div>
  )
}

const STEP_LABELS: Record<PipelineStep, string> = {
  export: 'Export de la vidéo (1080p)',
  youtube: 'Envoi sur YouTube (non répertoriée)',
  drive: 'Fiche, photos et lien vidéo dans Google Drive',
  writing: 'Rédaction par Claude et article WordPress',
}

/** Étapes de la publication, avec la progression de l'étape en cours. */
function PipelineSteps({ progress, mode, withVideo, withDrive }: { progress: PipelineProgress; mode: Mode; withVideo: boolean; withDrive: boolean }) {
  const steps: PipelineStep[] = [...(withVideo ? ['export' as const, 'youtube' as const] : []), ...(withDrive ? ['drive' as const] : []), 'writing']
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
              <span className="body-md grow" style={{ color: status === 0 ? 'var(--muted)' : 'var(--ink)', fontWeight: status === 1 ? 600 : 400 }}>
                {st === 'writing' && mode === 'republish' ? 'Mise à jour de l\'article (WordPress, Google Doc, YouTube)'
                  : st === 'writing' && mode === 'draft' ? 'Rédaction par Claude (rien n\'est publié)'
                    : st === 'writing' && mode === 'publishDraft' ? 'Publication : WordPress, Google Doc, titre de la vidéo' : STEP_LABELS[st]}
              </span>
              {status === 1 && progress.pct !== null && <span className="body-sm muted">{progress.pct} %</span>}
            </div>
            {status === 1 && <div className={`progress${progress.pct === null ? ' indeterminate' : ''}`}><div style={{ width: `${progress.pct ?? 0}%` }} /></div>}
          </div>
        )
      })}
      <span className="body-sm muted" style={{ padding: '4px 0 8px' }}>{awakeHint} Gardez cette page ouverte.</span>
    </div>
  )
}
