// Projet : accueil à trois espaces (article, vidéo, publication) et écran « Gestion de la vidéo » (portage de HomeScreen.kt).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Clip, ClipType } from '../../model/model'
import { cardStyleLabel, clipFraming, clipSourceVolume, clipSpeed, editedDurationMs, isDefaultFraming, speedLabel, formatShort, isCarton, isVideo, musicLabel, subtitleSettings, transitionLabel } from '../../model/model'
import { store, useApp } from '../../store/app'
import { planTimeline } from '../../render/timeline'
import { briefStatus } from '../../article/brief'
import { articleSituation, pendingChanges } from './ArticleActions'
import { assistantProgress, assistantSteps } from '../../article/assistant'
import { SubmitPanel } from '../components/submit'
import { RushesCard } from '../components/rushes'
import { FoldSection, useFoldState } from '../components/foldSection'
import { BottomSheet, SheetAction, DurationBadge, IconTile, MediaThumbnail, Progress, RenameDialog, TopBar, TypeTag } from '../components/common'
import { AutoStatus } from './SubtitlesScreen'
import { IcAdd, IcArticle, IcDelete, IcDown, IcDrag, IcImage, IcLines, IcMusic, IcTitle, IcTransition, IcSubtitles, IcUp, IcVideo, IcYouTube } from '../icons'
import { useDragReorder } from '../components/dragReorder'
import { useUploadState } from '../../youtube/upload'
import { relative } from '../components/common'

/** Sur Android, la galerie peut transmettre des fichiers modifiés que Chrome refuse de lire : on propose aussi « Fichiers ». */
const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

/** Gestion de la vidéo : génériques, séquences, cartons, musique, transitions, ajout de médias. */
export function VideoScreen(p: {
  onEditClip: (id: number) => void; onEditTitle: () => void; onEditEnd: () => void; onMusic: () => void
  onTransitions: () => void; onPreview: () => void; onBack: () => void; onSubtitles: () => void
}) {
  const project = useApp(s => s.project)
  const role = useApp(s => s.role)
  const busy = useApp(s => s.busy)
  const picker = useRef<HTMLInputElement>(null)
  const filesPicker = useRef<HTMLInputElement>(null)
  const [sourceSheet, setSourceSheet] = useState(false)
  // Glisser-déposer des séquences (en plus des flèches).
  const drag = useDragReorder((from, to) => { const c = project.clips[from]; if (c) store.moveClip(c.id, to - from) })
  const totalMs = useMemo(() => planTimeline(project).totalMs, [project])
  const hasClips = project.clips.length > 0
  const t = project.titleCard, e = project.endCard
  // Rushes (photos, vidéos, cartons) et leur archive Drive, dans une section repliable, rouverte à chaque ajout de média.
  const folds = useFoldState('video', ['rushes'])
  const clipCount = project.clips.length
  const lastCount = useRef(clipCount)
  useEffect(() => {
    if (clipCount > lastCount.current && !folds.isOpen('rushes')) folds.reveal(['rushes'])
    lastCount.current = clipCount
  }, [clipCount]) // eslint-disable-line react-hooks/exhaustive-deps
  const nPhotos = project.clips.filter(c => !isVideo(c) && !isCarton(c)).length
  const nVideos = project.clips.filter(isVideo).length
  const nCartons = project.clips.filter(isCarton).length
  const rushesSummary = clipCount ? [
    nVideos && `${nVideos} vidéo${nVideos > 1 ? 's' : ''}`, nPhotos && `${nPhotos} photo${nPhotos > 1 ? 's' : ''}`,
    nCartons && `${nCartons} carton${nCartons > 1 ? 's' : ''}`, project.archive && 'archivés dans Drive',
  ].filter(Boolean).join(' · ') : 'Aucun média : ajoutez des photos et des vidéos'

  return (
    <div className="screen">
      <TopBar
        onBack={p.onBack} backLabel="Retour au projet"
        title="Gestion de la vidéo" subtitle={`${formatShort(totalMs)} · ${project.clips.length} élément(s) · enregistré automatiquement`}
        actions={<button className="btn-text" onClick={p.onPreview} disabled={!hasClips}>Aperçu</button>}
      />
      <main className="content with-fab" style={{ gap: 10 }}>
        {busy && <Progress value={null} />}
        <section className="col" style={{ gap: 10 }}>
          <SectionCard icon={<IcTitle size={20} />} title="Générique de début"
            subtitle={t.enabled ? `${cardStyleLabel(project.cardStyle)} · ${t.title.trim() || '(sans titre)'} · ${Math.floor(t.durationMs / 1000)} s` : 'Désactivé'}
            onClick={p.onEditTitle} />
          <FoldSection id="rushes" family="rushes" title="Rushes et séquences" summary={rushesSummary} open={folds.isOpen('rushes')} onToggle={() => folds.toggle('rushes')}>
            {!hasClips && (
              <p className="body-md muted" style={{ margin: 0, padding: '0 4px' }}>
                Ajoutez des photos et des vidéos depuis votre appareil avec le bouton ci-dessous. Elles s'enchaînent dans l'ordre de la liste.
              </p>
            )}
            {project.clips.length > 1 && <span className="body-sm muted" style={{ padding: '0 4px' }}>Maintenez la poignée ⠿ et glissez pour changer l'ordre.</span>}
            {project.clips.map((clip, index) => (
              <ClipRow key={clip.id} clip={clip} index={index} count={project.clips.length} drag={drag}
                onEdit={() => p.onEditClip(clip.id)}
                onUp={() => store.moveClip(clip.id, -1)} onDown={() => store.moveClip(clip.id, +1)}
                onDelete={() => store.removeClip(clip.id)} onType={tp => store.setClipType(clip.id, tp)} />
            ))}
            <button className="btn-outline block" onClick={() => p.onEditClip(store.addCarton())}>
              <IcAdd size={18} /> Ajouter un carton (intertitre ou citation)
            </button>
            {role === 'owner' && <RushesCard />}
          </FoldSection>
          <SectionCard icon={<IcLines size={20} />} title="Générique de fin"
            subtitle={e.enabled ? `${cardStyleLabel(project.cardStyle)} · ${Math.floor(e.durationMs / 1000)} s` : 'Désactivé'}
            onClick={p.onEditEnd} />
          <div className="grid-2">
            <TileCard icon={<IcMusic size={18} />} bg="var(--music-bg)" tint="var(--music)" title="Musique"
              subtitle={`${musicLabel(project.music)} · ${Math.round(project.music.volume * 100)} %`} onClick={p.onMusic} />
            <TileCard icon={<IcTransition size={18} />} bg="#2A3550" tint="var(--link)" title="Transitions"
              subtitle={`${transitionLabel(project.transition.style)}${project.kenBurns ? ' · zoom lent' : ''}`} onClick={p.onTransitions} />
          </div>
          {project.clips.some(isVideo) && (() => {
            const subs = project.clips.filter(c => c.subtitles?.length).length
            const st = subtitleSettings(project)
            const where = [st.vertical && 'verticale', st.horizontal && '16:9'].filter(Boolean).join(' et ')
            return <SectionCard icon={<IcSubtitles size={20} />} title="Sous-titres"
              subtitle={subs ? `${subs} vidéo${subs > 1 ? 's' : ''} sous-titrée${subs > 1 ? 's' : ''} · ${where ? `incrustés dans la vidéo ${where}` : 'non incrustés'}` : 'Transcrire les paroles pour les vidéos regardées sans le son'}
              onClick={p.onSubtitles} />
          })()}
          <AutoStatus />
        </section>
      </main>
      <button className="fab" onClick={() => (IS_ANDROID ? setSourceSheet(true) : picker.current?.click())}><IcAdd /> Ajouter des médias</button>
      {/* Galerie : sélecteur de photos du système, sans autre autorisation. */}
      <input ref={picker} type="file" accept="image/*,video/*" multiple hidden
        onChange={ev => { const f = Array.from(ev.target.files ?? []); ev.target.value = ''; void store.addMedia(f.slice(0, 50)) }} />
      {/* Fichiers : explorateur de fichiers d'Android, qui donne le fichier d'origine intact. */}
      <input ref={filesPicker} type="file" accept="*/*" multiple hidden
        onChange={ev => { const f = Array.from(ev.target.files ?? []); ev.target.value = ''; void store.addMedia(f.slice(0, 50)) }} />
      {sourceSheet && (
        <BottomSheet onDismiss={() => setSourceSheet(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 8px' }}>Ajouter des médias</h2>
          <SheetAction icon={<IcImage size={20} />} label="Galerie (photos et vidéos)" onClick={() => { setSourceSheet(false); picker.current?.click() }} />
          <SheetAction icon={<IcLines size={20} />} label="Fichiers du téléphone" onClick={() => { setSourceSheet(false); filesPicker.current?.click() }} />
          <p className="body-sm muted" style={{ margin: '8px 8px 0' }}>
            Si la galerie refuse un média (« fichier inaccessible »), choisissez « Fichiers du téléphone » puis le dossier DCIM › Camera : le fichier d'origine est alors transmis intact.
          </p>
        </BottomSheet>
      )}
    </div>
  )
}

/**
 * Accueil d'un projet : trois espaces. Gestion de l'article (la fiche), gestion de la vidéo (le montage),
 * gestion de la publication (aperçu, export, YouTube, fiche dans Drive, rédaction et brouillon WordPress).
 */
export function HomeScreen(p: { onArticle: () => void; onVideo: () => void; onPublication: () => void; onAssistant: () => void; onBack: () => void }) {
  const project = useApp(s => s.project)
  const role = useApp(s => s.role)
  const upload = useUploadState(project.id)
  const [renaming, setRenaming] = useState(false)
  const totalMs = useMemo(() => planTimeline(project).totalMs, [project])
  const a = project.article
  const ch = a && articleSituation(a).state === 'pending' ? pendingChanges(a) : null
  const articleStatus = a?.redaction?.wp && !a.redaction.draft ? `${a.redaction.wp.status === 'publish' ? 'En ligne sur le site' : a.redaction.wp.status === 'future' ? 'Programmé sur le site' : 'Brouillon WordPress à valider'}${ch && (ch.content || ch.media || ch.fiche) ? ' · modifications à republier' : ''}`
    : a?.redaction?.draft ? 'Rédigé · à relire puis publier' : a?.redaction ? `Publié${a.redaction.wpEditUrl ? ' dans WordPress' : ''}${ch && (ch.content || ch.media || ch.fiche) ? ' · modifications à republier' : ''}`
    : briefStatus(a) === 'vide' ? 'Fiche à préparer' : (a?.facts.trim() ? 'Fiche prête' : 'Fiche à compléter')
  const pub: string[] = []
  pub.push(project.lastExport ? `vidéo exportée ${relative(project.lastExport.exportedAt)}` : 'vidéo pas encore exportée')
  if (upload.kind === 'running') pub.push(`envoi YouTube ${upload.total ? Math.floor((upload.sent / upload.total) * 100) : 0} %`)
  else if (project.youtube) pub.push('sur YouTube')
  if (a?.redaction?.wpEditUrl) pub.push('brouillon WordPress')
  return (
    <div className="screen">
      <TopBar onBack={p.onBack} backLabel="Retour à mes projets" title={project.name} subtitle="enregistré automatiquement"
        onTitleClick={() => setRenaming(true)} titleLabel="Renommer le projet" />
      <main className="content" style={{ gap: 12, paddingTop: 12 }}>
        <AssistantEntry onClick={p.onAssistant} />
        <HubButton icon={<IcArticle size={24} />} tint="var(--on-accent)" bg="var(--accent)" title="Gestion de l'article"
          detail={a?.subject?.trim() || "Fiche, publication et corrections de l'article"} status={articleStatus} onClick={p.onArticle} highlight />
        <HubButton icon={<IcVideo size={24} />} tint="var(--link)" bg="var(--title-bg)" title="Gestion de la vidéo"
          detail={`${formatShort(totalMs)} · ${project.clips.length} élément(s) · ${musicLabel(project.music)}`} status="Génériques, séquences, cartons, musique, transitions" onClick={p.onVideo} />
        {role === 'reporter' ? <SubmitPanel /> : (
          <HubButton icon={<IcYouTube size={24} />} tint="#FF8A80" bg="#3A1A1A" title="Gestion de la publication"
            detail="Aperçu, export MP4, YouTube, rédaction et brouillon WordPress" status={pub.join(' · ')} onClick={p.onPublication} />
        )}
      </main>
      {renaming && <RenameDialog current={project.name} onDismiss={() => setRenaming(false)} onConfirm={n => { store.renameCurrent(n); setRenaming(false) }} />}
    </div>
  )
}

/** Accès à l'assistant de publication, avec l'étape en cours (barre d'avancement). */
function AssistantEntry({ onClick }: { onClick: () => void }) {
  const project = useApp(s => s.project)
  const role = useApp(s => s.role)
  const started = !!project.assistant
  const steps = assistantSteps(project, role)
  const prog = assistantProgress(project, role)
  return (
    <button className="card column" onClick={onClick} style={{ padding: 14, gap: 8, alignItems: 'stretch', textAlign: 'left' }}>
      <span className="row" style={{ gap: 8 }}>
        <span className="body-lg semi grow">Assistant de publication</span>
        <span className="link" aria-hidden style={{ fontSize: 22 }}>›</span>
      </span>
      <span className="assistant-progress" style={{ padding: 0 }}>
        {steps.map(s => <span key={s.id} className={`dot ${s.state}${s.id === prog.current && !prog.finished ? ' current' : ''}${s.optional ? ' optional' : ''}`} />)}
      </span>
      <span className="body-sm muted">{started ? prog.label : 'Les étapes guidées, des médias à la mise en ligne'}</span>
    </button>
  )
}

function HubButton({ icon, bg, tint, title, detail, status, onClick, highlight }: { icon: React.ReactNode; bg: string; tint: string; title: string; detail: string; status: string; onClick: () => void; highlight?: boolean }) {
  return (
    <button className="card" onClick={onClick} style={{ padding: 18, gap: 14, alignItems: 'center', ...(highlight ? { boxShadow: 'inset 0 0 0 2px var(--accent)', background: 'var(--surface-high)' } : {}) }}>
      <IconTile icon={icon} bg={bg} tint={tint} size={52} />
      <div className="col grow" style={{ gap: 3 }}>
        <span className="title-md">{title}</span>
        <span className="body-md" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{detail}</span>
        <span className="body-sm muted">{status}</span>
      </div>
      <span className="link" style={{ fontSize: 22 }} aria-hidden>›</span>
    </button>
  )
}

function TileCard({ icon, bg, tint, title, subtitle, onClick }: { icon: React.ReactNode; bg: string; tint: string; title: string; subtitle: string; onClick: () => void }) {
  return (
    <button className="card column" style={{ padding: 14, gap: 10, alignItems: 'flex-start' }} onClick={onClick}>
      <IconTile icon={icon} bg={bg} tint={tint} size={36} />
      <div className="col" style={{ gap: 0, width: '100%' }}>
        <span className="body-md semi">{title}</span>
        <span className="body-sm muted ellipsis">{subtitle}</span>
      </div>
    </button>
  )
}

function SectionCard({ icon, title, subtitle, onClick }: { icon: React.ReactNode; title: string; subtitle: string; onClick: () => void }) {
  return (
    <button className="card" onClick={onClick}>
      <IconTile icon={icon} bg="var(--title-bg)" tint="var(--link)" />
      <div className="col grow" style={{ gap: 0 }}>
        <span className="body-lg semi">{title}</span>
        <span className="body-sm muted" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{subtitle}</span>
      </div>
      <span className="label-lg link">Modifier</span>
    </button>
  )
}

function ClipRow({ clip, index, count, drag, onEdit, onUp, onDown, onDelete, onType }: {
  clip: Clip; index: number; count: number; drag: ReturnType<typeof useDragReorder>
  onEdit: () => void; onUp: () => void; onDown: () => void; onDelete: () => void; onType: (t: ClipType) => void
}) {
  const highlighted = clip.type === 'INTERVIEW' && clip.captions.length > 0
  const details: string[] = []
  if (isVideo(clip) && clip.segments.length > 1) details.push(`${clip.segments.length} segments`)
  if (clip.captions.length) details.push(`${clip.captions.length} légende(s)`)
  if (clip.type === 'ILLUSTRATION') details.push(clipSourceVolume(clip) > 0 ? `ambiance ${Math.round(clipSourceVolume(clip) * 100)} %` : 'son coupé')
  if (isVideo(clip) && clipSpeed(clip) !== 1) details.push(`vitesse ${speedLabel(clipSpeed(clip))}`)
  if (!isCarton(clip) && !isDefaultFraming(clipFraming(clip))) details.push('recadré')
  if (clip.showLogo) details.push('logo')
  const name = isCarton(clip) ? (clip.cartonQuote ? 'Citation' : clip.cartonText.trim() || 'Intertitre') : clip.displayName
  const dur = <DurationBadge text={formatShort(editedDurationMs(clip))} />
  return (
    <div ref={drag.rowRef(index)} className={`card clickable compact${highlighted ? ' bordered' : ''}`} style={{ cursor: 'pointer', ...drag.rowStyle(index) }}
      onClick={() => { if (!drag.dragging) onEdit() }} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) onEdit() }} aria-label={`Modifier ${name}`}>
      {count > 1 && (
        <span className="muted" aria-hidden="true" {...drag.handleProps(index)}
          style={{ ...drag.handleProps(index).style, display: 'grid', placeItems: 'center', width: 28, alignSelf: 'stretch', margin: '-8px -4px -8px -8px', flex: 'none' }}>
          <IcDrag size={20} />
        </span>
      )}
      {isCarton(clip)
        ? <div className="thumb" style={{ width: 72, height: 54, background: '#1E3A33', color: 'var(--success)' }}><span className="title-md">{clip.cartonQuote ? '« »' : 'Aa'}</span>{dur}</div>
        : <MediaThumbnail mediaId={clip.mediaId} isVideo={isVideo(clip)} width={72} height={54}>{dur}</MediaThumbnail>}
      <div className="col grow" style={{ gap: 4 }}>
        <span className="body-md semi ellipsis">{index + 1}. {name}</span>
        {isVideo(clip) ? (
          <div className="row" style={{ gap: 6 }}>
            {(['ILLUSTRATION', 'INTERVIEW'] as const).map(t => <TypeTag key={t} type={t} selected={clip.type === t} onClick={() => onType(t)} />)}
          </div>
        ) : <div className="row"><TypeTag type={isCarton(clip) ? 'CARTON' : 'PHOTO'} /></div>}
        {details.length > 0 && <span className="label-sm muted">{details.join(' · ')}</span>}
      </div>
      <div className="col" style={{ gap: 0 }}>
        <button className="icon-btn sm muted" disabled={index === 0} onClick={e => { e.stopPropagation(); onUp() }} aria-label="Monter"><IcUp /></button>
        <button className="icon-btn sm muted" disabled={index >= count - 1} onClick={e => { e.stopPropagation(); onDown() }} aria-label="Descendre"><IcDown /></button>
      </div>
      <button className="icon-btn muted" onClick={e => { e.stopPropagation(); onDelete() }} aria-label="Supprimer"><IcDelete /></button>
    </div>
  )
}

/**
 * Publication YouTube du projet, toujours disponible (fiche article ou non).
 * Sans export : on exporte d'abord (l'écran d'export propose ensuite « Publier sur YouTube »).
 */
export function YouTubeCard({ hasClips, onPublish, onExport, onProgress }: { hasClips: boolean; onPublish: () => void; onExport: () => void; onProgress: () => void }) {
  const project = useApp(s => s.project)
  const upload = useUploadState(project.id)
  const exp = project.lastExport
  let subtitle: string, action: string, onClick: () => void
  if (upload.kind === 'running' || upload.kind === 'waitingNetwork') {
    const pct = upload.kind === 'running' && upload.total > 0 ? ` · ${Math.floor((upload.sent / upload.total) * 100)} %` : ''
    subtitle = upload.kind === 'waitingNetwork' ? 'Envoi en attente du réseau' : `Envoi en cours${pct}`
    action = 'Suivre'; onClick = onProgress
  } else if (upload.kind === 'failed') {
    subtitle = "L'envoi a échoué : touchez pour le reprendre"; action = 'Reprendre'; onClick = onProgress
  } else if (project.youtube) {
    subtitle = `En ligne sur YouTube · envoyée ${relative(project.youtube.publishedAt)}`; action = 'Renvoyer'; onClick = exp ? onPublish : onExport
  } else if (exp) {
    subtitle = `Vidéo exportée ${relative(exp.exportedAt)} · prête à publier`; action = 'Publier'; onClick = onPublish
  } else {
    subtitle = hasClips ? "La vidéo sera d'abord exportée en 1080p, puis publiée" : "Ajoutez des médias pour pouvoir publier"; action = 'Publier'; onClick = onExport
  }
  return (
    <button className="card" onClick={onClick} disabled={!hasClips && !exp} style={!hasClips && !exp ? { opacity: 0.55 } : undefined}>
      <IconTile icon={<IcYouTube size={20} />} bg="#3A1A1A" tint="#FF8A80" />
      <div className="col grow" style={{ gap: 0 }}>
        <span className="body-lg semi">YouTube</span>
        <span className="body-sm muted">{subtitle}</span>
      </div>
      <span className="label-lg link">{action}</span>
    </button>
  )
}
