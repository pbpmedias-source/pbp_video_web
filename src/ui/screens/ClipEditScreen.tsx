// Édition d'un média : découpe, légendes, logo (portage de ClipEditScreen.kt et TrimEditor.kt) ; édition d'un carton.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Caption, CardStyle, Clip, Framing, Segment } from '../../model/model'
import { cardStyleLabel, clipFraming, clipSourceVolume, clipSpeed, DEFAULT_AMBIENCE, DEFAULT_FRAMING, editedDurationMs, formatMs, framedRect, isCarton, isDefaultFraming, isVideo, keptSourceMs, kitFor, nextId, SegmentOps, SPEEDS, speedLabel } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import type { KitColors } from '../../render/painter'
import { drawCaption, drawCarton, kitColors } from '../../render/painter'
import { Field, Slider, Switch, TopBar, TypeTag } from '../components/common'
import { PainterCanvas, useLogoUrl } from '../components/painted'
import { FoldSection, useFoldState, type FoldFamily } from '../components/foldSection'
import { IcDelete, IcPause, IcPlay, IcScissors } from '../icons'

export function ClipEditScreen({ clipId, onBack }: { clipId: number; onBack: () => void }) {
  const project = useApp(s => s.project)
  const branding = useApp(s => s.branding)
  const clip = project.clips.find(c => c.id === clipId)
  useEffect(() => { if (!clip) onBack() }, [clip, onBack])
  const kit = kitFor(branding, project)
  const colors = useMemo(() => kitColors(kit), [kit])
  const logoUrl = useLogoUrl(kit)
  /** Dernière légende modifiée : montrée dans l'aperçu tant qu'aucune autre n'est à l'écran. */
  const [focusedId, setFocusedId] = useState<number | null>(null)
  const folds = useFoldState('media', ['legendes'])
  /** Position de lecture de la vidéo (temps source), lue au clic sur « Apparaît ici » / « Disparaît ici ». */
  const sourcePos = useRef(0)
  if (!clip) return null
  if (isCarton(clip)) return <CartonEditScreen clip={clip} style={project.cardStyle} colors={colors} onBack={onBack} />
  const focused = clip.captions.find(c => c.id === focusedId) ?? null
  const video = isVideo(clip)
  const fold = (id: string, title: string, summary: string, children: React.ReactNode) => (
    <FoldSection key={id} id={id} title={title} summary={summary} family={MEDIA_FAMILY[id]} open={folds.isOpen(id)} onToggle={() => folds.toggle(id)}>{children}</FoldSection>
  )
  const playhead = video ? () => SegmentOps.editedTimeAt(clip.segments, sourcePos.current, clipSpeed(clip)) : undefined

  return (
    <div className="screen">
      <TopBar wide title={video ? 'Découpe de la vidéo' : 'Photo, cadrage, légendes'} onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col sticky" style={{ gap: 14 }}>
            <h2 className="title-md ellipsis">{clip.displayName}</h2>
            {video
              ? <VideoTrimEditor clip={clip} positionRef={sourcePos} onSegmentsChange={s => store.setSegments(clip.id, s)}
                  overlay={pos => <MediaOverlay clip={clip} editedMs={SegmentOps.editedTimeAt(clip.segments, pos, clipSpeed(clip))} fallback={focused} logoUrl={logoUrl} colors={colors} />} />
              : <PhotoEditor clip={clip} overlay={<MediaOverlay clip={clip} editedMs={null} fallback={focused ?? clip.captions[0] ?? null} logoUrl={logoUrl} colors={colors} />}
                  onDuration={ms => store.updateClip({ ...clip, photoDurationMs: ms })} />}
            <p className="body-sm muted" style={{ margin: 0 }}>L'aperçu simule le rendu final : légende façon JT et logo en miniature à leur place réelle.</p>
          </section>
          <section className="col" style={{ gap: 14 }}>
            {/* Réglages du média, rangés par famille dans des sections repliables (titre + résumé quand fermé). */}
            {fold('legendes', 'Légendes', clip.captions.length ? `${plural(clip.captions.length, 'légende')} : ${clip.captions.map(c => c.name).join(', ')}` : 'Aucune légende',
              <CaptionsEditor captions={clip.captions} clipDurationMs={editedDurationMs(clip)} onChange={c => store.setCaptions(clip.id, c)} onFocus={setFocusedId} playhead={playhead} />)}
            {fold('logo', 'Logo', clip.showLogo ? 'Logo en miniature affiché' : 'Sans logo', <LogoOnClip clip={clip} />)}
            {video && fold('son', 'Type et son', soundSummary(clip), (
              <>
                <TypeEditor clip={clip} />
                {clip.type === 'ILLUSTRATION' && <><hr className="divider" /><AmbienceEditor clip={clip} /></>}
              </>
            ))}
            {fold('cadrage', 'Cadrage', framingSummary(clip), <FramingEditor clip={clip} />)}
            {video && fold('vitesse', 'Vitesse', `${speedLabel(clipSpeed(clip))} · ${formatMs(editedDurationMs(clip))} dans le montage`, <SpeedEditor clip={clip} />)}
          </section>
        </div>
      </main>
    </div>
  )
}

/** Calque de simulation par-dessus le média : légende active (sinon `fallback`) et logo si activé. */
function MediaOverlay({ clip, editedMs, fallback, logoUrl, colors }: { clip: Clip; editedMs: number | null; fallback: Caption | null; logoUrl: string | null; colors: KitColors }) {
  const active = editedMs !== null ? clip.captions.find(c => editedMs >= c.startMs && editedMs <= c.startMs + c.durationMs) : undefined
  const caption = active ?? fallback
  return (
    <>
      {caption && (
        <PainterCanvas width={640} height={360} label="Simulation de la légende" deps={[caption.name, caption.role, colors]}
          draw={ctx => drawCaption(ctx, 640, 360, caption.name, caption.role, colors)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
      )}
      {clip.showLogo && logoUrl && (
        <img src={logoUrl} alt="Simulation du logo"
          style={{ position: 'absolute', right: '3%', bottom: '3%', height: '7%', width: 'auto', opacity: 0.9, objectFit: 'contain', inset: 'auto 3% 3% auto', pointerEvents: 'none' }} />
      )}
    </>
  )
}

function useMediaUrl(id: string) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { let alive = true; void mediaUrl(id).then(u => { if (alive) setUrl(u) }); return () => { alive = false } }, [id])
  return url
}

function PhotoEditor({ clip, overlay, onDuration }: { clip: Clip; overlay: React.ReactNode; onDuration: (ms: number) => void }) {
  const url = useMediaUrl(clip.mediaId)
  const seconds = Math.round(clip.photoDurationMs / 1000)
  return (
    <>
      {/* Photo en « ajustement » sur fond noir : comme dans la vidéo (bandes noires si elle n'est pas en 16:9). */}
      <FramedMedia kind="image" url={url} clip={clip} label={clip.displayName}>{overlay}</FramedMedia>
      <div className="col" style={{ gap: 0 }}>
        <span>Durée d'affichage : {seconds} s</span>
        <Slider label="Durée d'affichage" value={seconds} min={2} max={10} onChange={v => onDuration(v * 1000)} />
      </div>
    </>
  )
}

/**
 * Découpe d'une vidéo : on place la tête de lecture (lecteur ou barre), puis on scinde,
 * on ajuste début/fin du segment sélectionné, ou on supprime un segment (portion retirée).
 * « Lire la découpe » rejoue uniquement les segments conservés, enchaînés.
 */
function VideoTrimEditor({ clip, positionRef, onSegmentsChange, overlay }: { clip: Clip; positionRef?: React.MutableRefObject<number>; onSegmentsChange: (s: Segment[]) => void; overlay: (sourcePosMs: number) => React.ReactNode }) {
  const url = useMediaUrl(clip.mediaId)
  const ref = useRef<HTMLVideoElement>(null)
  const segments = clip.segments
  const [cutPreview, setCutPreview] = useState(false)
  const [positionMs, setPositionMs] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState(0)
  // Historique de la découpe : chaque opération (scinder, début/fin ici, supprimer, réinitialiser) peut être annulée
  // puis rétablie. Gardé dans des références : le bouton « Annuler » du message fonctionne même après avoir quitté l'écran.
  const undoStack = useRef<Segment[][]>([])
  const redoStack = useRef<Segment[][]>([])
  const current = useRef(segments); current.current = segments
  const [, setVersion] = useState(0)
  const bump = () => setVersion(v => v + 1)
  const change = (next: Segment[], message?: string) => {
    if (next === current.current) return // opération sans effet (position hors du segment)
    undoStack.current = [...undoStack.current.slice(-39), current.current]
    redoStack.current = []
    onSegmentsChange(next); bump()
    if (message) store.toast(message, { label: 'Annuler', run: undo })
  }
  function undo() {
    const prev = undoStack.current.pop()
    if (!prev) return
    redoStack.current = [...redoStack.current, current.current]
    onSegmentsChange(prev); current.current = prev; bump()
  }
  const redo = () => {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current = [...undoStack.current, current.current]
    onSegmentsChange(next); current.current = next; bump()
  }
  const speed = clipSpeed(clip)
  /** Volume du lecteur = volume du son d'origine dans le montage (ambiance pour une illustration). */
  const volume = clipSourceVolume(clip)
  // Lecture à la vitesse choisie ; la hauteur de la voix est conservée par le navigateur.
  useEffect(() => {
    const v = ref.current
    if (!v) return
    const apply = () => { v.playbackRate = speed; v.preservesPitch = true; v.volume = volume }
    apply()
    v.addEventListener('loadedmetadata', apply)
    return () => v.removeEventListener('loadedmetadata', apply)
  }, [speed, url, volume])
  const sel = Math.min(Math.max(0, selected), Math.max(0, segments.length - 1))
  const segsRef = useRef(segments); segsRef.current = segments
  const cutRef = useRef(cutPreview); cutRef.current = cutPreview

  // Suivi de la position ; en « Lire la découpe », on saute les portions supprimées.
  useEffect(() => {
    const v = ref.current
    if (!v) return
    let raf = 0
    const tick = () => {
      const ms = v.currentTime * 1000
      if (cutRef.current && !v.paused) {
        const segs = segsRef.current
        const i = segs.findIndex(s => ms >= s.startMs - 30 && ms < s.endMs)
        if (i < 0) {
          const next = segs.find(s => s.startMs > ms)
          if (next) v.currentTime = next.startMs / 1000
          else { v.pause(); setCutPreview(false) }
        }
      }
      setPositionMs(Math.round(v.currentTime * 1000))
      if (positionRef) positionRef.current = v.currentTime * 1000
      setPlaying(!v.paused)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [url])

  useEffect(() => {
    const v = ref.current
    if (!v || !segments.length) return
    if (cutPreview) { v.currentTime = segments[0].startMs / 1000; void v.play().catch(() => {}) }
    else v.pause()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutPreview])

  const seek = (ms: number) => { if (ref.current) ref.current.currentTime = ms / 1000; setPositionMs(ms) }
  const editing = !cutPreview
  const dur = Math.max(1, clip.sourceDurationMs)

  return (
    <>
      <FramedMedia kind="video" url={url} clip={clip} label={clip.displayName} videoRef={ref}>{overlay(positionMs)}</FramedMedia>
      <div className="row" style={{ gap: 8 }}>
        <button className="icon-btn" style={{ background: 'var(--track)' }} aria-label={playing ? 'Pause' : 'Lecture'}
          onClick={() => { const v = ref.current; if (!v) return; if (v.paused) void v.play().catch(() => {}); else v.pause() }}>
          {playing ? <IcPause size={20} /> : <IcPlay size={20} />}
        </button>
        <span className="body-sm muted grow">{clipSpeed(clip) !== 1 ? `Lecture à la vitesse du montage (${speedLabel(clipSpeed(clip))})` : 'Touchez la barre pour vous placer'}</span>
      </div>
      <SegmentBar durationMs={dur} segments={segments} selected={sel} positionMs={positionMs}
        onTap={ms => { if (!cutPreview) seek(ms); const i = SegmentOps.indexAt(segments, ms); if (i >= 0) setSelected(i) }} />
      <div className="row body-sm muted">
        <span className="grow">Position {formatMs(positionMs)} / {formatMs(clip.sourceDurationMs)}</span>
        <span>Conservé {formatMs(keptSourceMs(clip))}{clipSpeed(clip) !== 1 ? ` · ${speedLabel(clipSpeed(clip))} → ${formatMs(editedDurationMs(clip))}` : ''}</span>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn-outline grow" style={{ height: 44, borderRadius: 12, background: 'var(--surface-high)', border: 0, padding: '0 6px' }} disabled={!editing}
          onClick={() => {
            const n = SegmentOps.split(segments, positionMs)
            if (n.length === segments.length) { store.toast('Impossible de scinder ici : placez-vous dans un segment, pas trop près de son début ou de sa fin.'); return }
            change(n, `Vidéo scindée à ${formatMs(positionMs)}.`); setSelected(Math.max(0, SegmentOps.indexAt(n, positionMs)))
          }}>
          <IcScissors size={16} /> Scinder ici
        </button>
        <button className="btn-outline grow" style={{ height: 44, borderRadius: 12, padding: '0 6px' }} disabled={!editing || !segments.length}
          onClick={() => change(SegmentOps.setStart(segments, sel, positionMs))}>Début ici</button>
        <button className="btn-outline grow" style={{ height: 44, borderRadius: 12, padding: '0 6px' }} disabled={!editing || !segments.length}
          onClick={() => change(SegmentOps.setEnd(segments, sel, positionMs, clip.sourceDurationMs))}>Fin ici</button>
      </div>
      <button className="btn block" disabled={!segments.length} onClick={() => setCutPreview(!cutPreview)}>
        {cutPreview ? 'Revenir à la vidéo complète' : 'Lire la découpe'}
      </button>
      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        <button className="btn-text" disabled={!editing || !undoStack.current.length} onClick={undo} aria-label="Annuler la dernière modification de la découpe">↶ Annuler</button>
        <button className="btn-text" disabled={!editing || !redoStack.current.length} onClick={redo} aria-label="Rétablir la modification annulée">↷ Rétablir</button>
        <span className="grow" />
        <button className="btn-text" disabled={!editing}
          onClick={() => { change([{ startMs: 0, endMs: clip.sourceDurationMs }], 'Découpe réinitialisée.'); setSelected(0) }}>Réinitialiser la découpe</button>
      </div>
      <h3 className="title-sm muted">Segments conservés</h3>
      {!segments.length && <p style={{ color: 'var(--error)', margin: 0 }}>Aucun segment : ce clip sera ignoré à l'export.</p>}
      {segments.map((s, i) => (
        <div key={`${s.startMs}-${i}`} className="row" role="button" tabIndex={0}
          style={{ background: i === sel ? 'var(--surface-high)' : 'var(--surface)', borderRadius: 10, padding: '0 4px 0 12px', minHeight: 44, cursor: 'pointer' }}
          onClick={() => { setSelected(i); if (editing) seek(s.startMs) }}
          onKeyDown={e => { if (e.key === 'Enter') { setSelected(i); if (editing) seek(s.startMs) } }}>
          <span className="body-md grow">Segment {i + 1} · {formatMs(s.startMs)} → {formatMs(s.endMs)}</span>
          <button className="icon-btn muted" disabled={!editing} aria-label={`Supprimer le segment ${i + 1}`}
            onClick={e => { e.stopPropagation(); change(SegmentOps.remove(segments, i), `Segment ${i + 1} supprimé.`) }}><IcDelete /></button>
        </div>
      ))}
    </>
  )
}

function SegmentBar({ durationMs, segments, selected, positionMs, onTap }: { durationMs: number; segments: Segment[]; selected: number; positionMs: number; onTap: (ms: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const pick = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    onTap(Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * durationMs))
  }
  return (
    <div ref={ref} role="slider" aria-label="Barre de découpe" aria-valuemin={0} aria-valuemax={durationMs} aria-valuenow={positionMs} tabIndex={0}
      style={{ position: 'relative', height: 44, borderRadius: 10, overflow: 'hidden', background: 'var(--track)', cursor: 'pointer', touchAction: 'none' }}
      onPointerDown={e => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); pick(e.clientX) }}
      onPointerMove={e => { if (e.buttons) pick(e.clientX) }}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft') onTap(Math.max(0, positionMs - 100))
        if (e.key === 'ArrowRight') onTap(Math.min(durationMs, positionMs + 100))
      }}>
      {segments.map((s, i) => (
        <div key={i} style={{
          position: 'absolute', top: 0, bottom: 0, left: `${(s.startMs / durationMs) * 100}%`, width: `max(1px, ${((s.endMs - s.startMs) / durationMs) * 100}%)`,
          background: i === selected ? 'var(--accent)' : 'var(--kept)', borderLeft: '2px solid var(--track)',
        }} />
      ))}
      <div style={{ position: 'absolute', top: 0, bottom: 0, width: 3, marginLeft: -1.5, left: `${(positionMs / durationMs) * 100}%`, background: '#fff' }} />
    </div>
  )
}

function CaptionsEditor({ captions, clipDurationMs, onChange, onFocus, playhead }: {
  captions: Caption[]; clipDurationMs: number; onChange: (c: Caption[]) => void; onFocus: (id: number) => void
  /** Vidéo : position de lecture dans le média monté (null hors de la partie conservée). */
  playhead?: () => number | null
}) {
  return (
    <>
      <p className="body-sm muted" style={{ margin: 0 }}>
        Bandeau façon journal télévisé. Il apparaît au moment choisi, compté dans la partie conservée du média. Dans l'aperçu, il s'affiche quand la lecture atteint ce moment, ou dès que vous le modifiez.
        {playhead && " Le plus simple : arrêtez la vidéo au bon moment puis touchez « Apparaît ici », et de même « Disparaît ici »."}
      </p>
      {captions.map(c => (
        <CaptionCard key={c.id} caption={c} clipDurationMs={clipDurationMs} playhead={playhead}
          onUpdate={u => { onFocus(u.id); onChange(captions.map(x => (x.id === u.id ? u : x))) }}
          onDelete={() => onChange(captions.filter(x => x.id !== c.id))} />
      ))}
      <button className="btn-outline block" style={{ height: 44 }} disabled={clipDurationMs < 1000}
        onClick={() => {
          // Vidéo arrêtée dans la partie conservée : la légende part de là ; sinon à 1 s.
          const here = playhead?.()
          const start = here != null && here < clipDurationMs - 1000 ? Math.round(here / 100) * 100 : clipDurationMs > 3000 ? 1000 : 0
          const added: Caption = { id: nextId(), name: 'Prénom Nom', role: 'Fonction', startMs: start, durationMs: Math.min(5000, clipDurationMs - start) }
          onFocus(added.id)
          onChange([...captions, added])
        }}>Ajouter une légende</button>
    </>
  )
}

/**
 * Réglage d'un temps de légende : curseur par pas de 0,5 s (moins sensible au doigt) et boutons − / + au dixième
 * de seconde (appui long = répétition) pour l'ajustement fin.
 */
function TimeAdjust({ label, text, value, min, max, onChange }: { label: string; text: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const latest = useRef({ value, onChange })
  latest.current = { value, onChange }
  const timer = useRef<number | null>(null)
  const stop = () => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null } }
  useEffect(() => stop, [])
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)) * 10) / 10
  const nudge = (d: number) => { const { value: v, onChange: f } = latest.current; const n = clamp(v + d); if (n !== v) f(n) }
  const press = (d: number) => {
    stop(); nudge(d)
    const repeat = () => { nudge(d); timer.current = window.setTimeout(repeat, 110) }
    timer.current = window.setTimeout(repeat, 450)
  }
  const disabled = max - min < 0.05
  const btn = (d: number, sign: string, aria: string) => (
    <button type="button" className="icon-btn time-step" aria-label={aria} disabled={disabled || (d < 0 ? value <= min : value >= max)}
      onPointerDown={e => { e.preventDefault(); press(d) }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); nudge(d) } }}
      onContextMenu={e => e.preventDefault()}>{sign}</button>
  )
  return (
    <div className="col" style={{ gap: 4 }}>
      <span>{text}</span>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        {btn(-0.1, '−', `${label} : moins 0,1 seconde`)}
        <div className="grow" style={{ minWidth: 0 }}>
          <Slider label={label} value={value} min={min} max={Math.max(max, min + 0.1)} step={0.5} onChange={v => onChange(clamp(v))} />
        </div>
        {btn(0.1, '+', `${label} : plus 0,1 seconde`)}
      </div>
    </div>
  )
}

function CaptionCard({ caption, clipDurationMs, playhead, onUpdate, onDelete }: { caption: Caption; clipDurationMs: number; playhead?: () => number | null; onUpdate: (c: Caption) => void; onDelete: () => void }) {
  const maxStartS = Math.max(0, (clipDurationMs - 500) / 1000)
  const startS = Math.min(maxStartS, Math.max(0, caption.startMs / 1000))
  const maxDurS = Math.min(30, (clipDurationMs - caption.startMs) / 1000)
  const durS = Math.min(Math.max(0.5, maxDurS), Math.max(0.5, caption.durationMs / 1000))
  const fmt = (n: number) => n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return (
    <div className="card outlined column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <Field label="Nom" id={`cn-${caption.id}`}><input id={`cn-${caption.id}`} className="input" value={caption.name} onChange={e => onUpdate({ ...caption, name: e.target.value })} /></Field>
      <Field label="Fonction" id={`cr-${caption.id}`}><input id={`cr-${caption.id}`} className="input" value={caption.role} onChange={e => onUpdate({ ...caption, role: e.target.value })} /></Field>
      <TimeAdjust label="Apparition" text={`Apparition à ${fmt(startS)} s`} value={startS} min={0} max={maxStartS} onChange={v => {
        const ns = Math.round(v * 1000)
        onUpdate({ ...caption, startMs: ns, durationMs: Math.max(500, Math.min(caption.durationMs, clipDurationMs - ns)) })
      }} />
      <TimeAdjust label="Durée d'affichage de la légende" text={`Durée d'affichage : ${fmt(durS)} s`} value={durS} min={0.5} max={Math.max(0.5, maxDurS)}
        onChange={v => onUpdate({ ...caption, durationMs: Math.round(v * 1000) })} />
      {playhead && (
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn-outline grow" style={{ height: 44 }} onClick={() => {
            const at = playhead()
            if (at == null) { store.toast('Placez la lecture dans une partie conservée de la vidéo.'); return }
            const ns = Math.min(Math.round(at / 100) * 100, Math.max(0, clipDurationMs - 500))
            const end = caption.startMs + caption.durationMs
            // La fin est gardée si elle reste après le nouveau début ; sinon durée d'avant, dans la limite du média.
            const dur = end - ns >= 500 ? end - ns : Math.max(500, Math.min(caption.durationMs, clipDurationMs - ns))
            onUpdate({ ...caption, startMs: ns, durationMs: dur })
          }}>Apparaît ici</button>
          <button className="btn-outline grow" style={{ height: 44 }} onClick={() => {
            const at = playhead()
            if (at == null) { store.toast('Placez la lecture dans une partie conservée de la vidéo.'); return }
            const end = Math.min(Math.round(at / 100) * 100, clipDurationMs)
            if (end - caption.startMs < 500) { store.toast("La fin doit venir au moins 0,5 s après l'apparition de la légende."); return }
            onUpdate({ ...caption, durationMs: end - caption.startMs })
          }}>Disparaît ici</button>
        </div>
      )}
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={onDelete}><IcDelete size={20} /> Supprimer la légende</button>
    </div>
  )
}

/** Logo en miniature sur ce média : simple interrupteur, le rendu est visible dans l'aperçu. */
function LogoOnClip({ clip }: { clip: Clip }) {
  const project = useApp(s => s.project)
  const all = project.clips.every(c => c.showLogo)
  return (
    <>
      <div className="toggle-row" style={{ minHeight: 56 }}>
        <div className="col grow" style={{ gap: 0 }}>
          <span className="title-md">Logo en miniature sur ce média</span>
          <span className="body-sm muted">En bas à droite, pendant toute sa durée</span>
        </div>
        <Switch label="Logo en miniature sur ce média" checked={clip.showLogo} onChange={v => store.setClipLogo(clip.id, v)} />
      </div>
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => store.setLogoOnAllClips(!all)}>
        {all ? 'Retirer le logo de tous les médias' : 'Mettre le logo sur tous les médias du projet'}
      </button>
    </>
  )
}

/** Carton façon JT : intertitre ou citation, dans le style et la charte du projet. */
function CartonEditScreen({ clip, style, colors, onBack }: { clip: Clip; style: CardStyle; colors: KitColors; onBack: () => void }) {
  const seconds = Math.round(clip.photoDurationMs / 1000)
  const set = (text: string, author: string, quote: boolean) => store.setCarton(clip.id, text, author, quote)
  return (
    <div className="screen">
      <TopBar wide title={clip.cartonQuote ? 'Carton · citation' : 'Carton · intertitre'} onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col sticky" style={{ gap: 10 }}>
            <div className="frame16x9">
              <PainterCanvas width={960} height={540} label="Aperçu du carton" deps={[clip.cartonText, clip.cartonAuthor, clip.cartonQuote, style, colors]}
                draw={ctx => drawCarton(ctx, 960, 540, style, clip.cartonText, clip.cartonAuthor, clip.cartonQuote, colors)} />
            </div>
            <p className="body-sm muted" style={{ margin: 0 }}>Style « {cardStyleLabel(style)} » et couleurs de la charte du projet.</p>
          </section>
          <section className="col" style={{ gap: 14 }}>
            <div className="row" role="radiogroup" style={{ gap: 0, border: '1px solid var(--outline)', borderRadius: 999, overflow: 'hidden' }}>
              {([[false, 'Intertitre'], [true, 'Citation']] as const).map(([q, label]) => (
                <button key={label} role="radio" aria-checked={clip.cartonQuote === q} className="grow"
                  style={{ height: 40, border: 0, background: clip.cartonQuote === q ? 'var(--primary-container)' : 'transparent', color: clip.cartonQuote === q ? '#DCE6FF' : 'var(--ink)', fontWeight: 500 }}
                  onClick={() => set(clip.cartonText, clip.cartonAuthor, q)}>{clip.cartonQuote === q ? '✓ ' : ''}{label}</button>
              ))}
            </div>
            <p className="body-sm muted" style={{ margin: 0 }}>
              {clip.cartonQuote ? "Une phrase forte d'une interview, mise en avant à l'écran." : 'Annonce une nouvelle partie. Les intertitres deviennent aussi des chapitres YouTube.'}
            </p>
            <Field label={clip.cartonQuote ? 'Citation' : 'Intertitre'} id="carton-text">
              {clip.cartonQuote
                ? <textarea id="carton-text" className="textarea" rows={3} value={clip.cartonText} onChange={e => set(e.target.value.slice(0, 180), clip.cartonAuthor, true)} />
                : <input id="carton-text" className="input" value={clip.cartonText} onChange={e => set(e.target.value.slice(0, 50), clip.cartonAuthor, false)} />}
            </Field>
            {clip.cartonQuote && (
              <Field label="Auteur (ex. Marie Le Goff, patronne pêcheuse)" id="carton-author">
                <input id="carton-author" className="input" value={clip.cartonAuthor} onChange={e => set(clip.cartonText, e.target.value.slice(0, 50), true)} />
              </Field>
            )}
            <div className="col" style={{ gap: 0 }}>
              <span>Durée : {seconds} s</span>
              <Slider label="Durée du carton" value={seconds} min={2} max={8} onChange={v => store.updateClip({ ...clip, photoDurationMs: v * 1000 })} />
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}

/**
 * Média affiché dans le cadre 16:9 avec son cadrage (même calcul que l'export).
 * On peut faire glisser l'image pour choisir la partie visible quand elle dépasse du cadre.
 */
function FramedMedia({ kind, url, clip, label, videoRef, children, still }: {
  kind: 'image' | 'video'; url: string | null; clip: Clip; label: string; videoRef?: React.RefObject<HTMLVideoElement>; children?: React.ReactNode
  /** Vidéo affichée comme une image fixe (début du premier segment), pour régler le cadrage. */
  still?: boolean
}) {
  const framing = clipFraming(clip)
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; f: Framing; rw: number; rh: number } | null>(null)
  const r = dims ? framedRect(dims.w, dims.h, 16, 9, framing) : { dx: 0, dy: 0, dw: 16, dh: 9 }
  const style: React.CSSProperties = {
    position: 'absolute', left: `${(r.dx / 16) * 100}%`, top: `${(r.dy / 9) * 100}%`,
    width: `${(r.dw / 16) * 100}%`, height: `${(r.dh / 9) * 100}%`, objectFit: 'fill', maxWidth: 'none',
  }
  const movable = r.dw > 16.01 || r.dh > 9.01
  return (
    <div ref={frame} className="frame16x9" style={{ touchAction: movable ? 'none' : 'auto', cursor: movable ? 'grab' : 'default' }}
      onPointerDown={e => {
        if (!movable || !frame.current) return
        const b = frame.current.getBoundingClientRect()
        drag.current = { x: e.clientX, y: e.clientY, f: framing, rw: (r.dw / 16) * b.width, rh: (r.dh / 9) * b.height }
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        const d = drag.current
        if (!d) return
        const cl = (v: number) => Math.min(1, Math.max(0, v))
        store.setClipFraming(clip.id, { ...d.f, cx: cl(d.f.cx - (e.clientX - d.x) / d.rw), cy: cl(d.f.cy - (e.clientY - d.y) / d.rh) })
      }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      {url && kind === 'image' && <img src={url} alt={label} style={style} draggable={false} onLoad={e => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />}
      {url && kind === 'video' && <video ref={videoRef} src={url} playsInline preload="auto" style={style}
        onLoadedMetadata={e => {
          const v = e.currentTarget
          setDims({ w: v.videoWidth, h: v.videoHeight })
          if (still) v.currentTime = Math.min(v.duration || 0, ((clip.segments[0]?.startMs ?? 0) + 500) / 1000)
        }} />}
      {children}
    </div>
  )
}

/** Cadrage d'une photo ou d'une vidéo : image entière ou plein cadre, zoom, position. */
function FramingEditor({ clip }: { clip: Clip }) {
  const f = clipFraming(clip)
  const set = (patch: Partial<Framing>) => store.setClipFraming(clip.id, { ...f, ...patch })
  const url = useMediaUrl(clip.mediaId)
  return (
    <div className="col" style={{ gap: 12 }}>
      {/* Aperçu collé aux réglages (et qui reste visible pendant qu'on les fait défiler) : on voit l'image en zoomant. */}
      <div className="framing-preview">
        <FramedMedia kind={isVideo(clip) ? 'video' : 'image'} url={url} clip={clip} label={`Cadrage de ${clip.displayName}`} still />
      </div>
      <div className="row" role="radiogroup" style={{ gap: 0, border: '1px solid var(--outline)', borderRadius: 999, overflow: 'hidden' }}>
        {([['fit', 'Image entière'], ['fill', 'Plein cadre']] as const).map(([m, l], i) => (
          <button key={m} role="radio" aria-checked={f.mode === m} className="grow"
            style={{ height: 40, border: 0, borderLeft: i ? '1px solid var(--outline)' : 0, background: f.mode === m ? 'var(--primary-container)' : 'transparent', color: f.mode === m ? '#DCE6FF' : 'var(--ink)', fontWeight: 500 }}
            onClick={() => set({ mode: m })}>{f.mode === m ? '✓ ' : ''}{l}</button>
        ))}
      </div>
      <p className="body-sm muted" style={{ margin: 0 }}>
        {f.mode === 'fit' ? "Toute l'image est visible, avec des bandes noires si elle n'est pas au format 16:9." : 'L\'image remplit tout le cadre 16:9 ; les bords qui dépassent sont coupés.'}
      </p>
      <div className="col" style={{ gap: 0 }}>
        <div className="row"><span className="grow">Zoom</span><span className="semi">{Math.round(f.zoom * 100)} %</span></div>
        <Slider label="Zoom" value={f.zoom} min={1} max={4} step={0.05} onChange={v => set({ zoom: v })} />
      </div>
      {/* Position : seulement quand l'image dépasse du cadre (zoom au-delà de 100 % ou plein cadre). */}
      {(f.zoom > 1.001 || f.mode === 'fill') && (
        <>
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="col" style={{ gap: 0 }}>
              <span className="body-sm muted">Position horizontale</span>
              <Slider label="Position horizontale" value={f.cx} min={0} max={1} step={0.01} onChange={v => set({ cx: v })} />
            </div>
            <div className="col" style={{ gap: 0 }}>
              <span className="body-sm muted">Position verticale</span>
              <Slider label="Position verticale" value={f.cy} min={0} max={1} step={0.01} onChange={v => set({ cy: v })} />
            </div>
          </div>
          <p className="body-sm muted" style={{ margin: 0 }}>Faites glisser l'image dans l'aperçu pour choisir la partie visible.</p>
        </>
      )}
      {!isDefaultFraming(f) && <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => store.setClipFraming(clip.id, DEFAULT_FRAMING)}>Réinitialiser le cadrage</button>}
    </div>
  )
}

/** Vitesse d'une vidéo : ralenti ou accéléré, son à hauteur normale. */
function SpeedEditor({ clip }: { clip: Clip }) {
  const speed = clipSpeed(clip)
  return (
    <>
      <div className="chips" role="radiogroup" aria-label="Vitesse de la vidéo">
        {SPEEDS.map(v => (
          <button key={v} role="radio" aria-checked={speed === v} className={`chip${speed === v ? ' sel' : ''}`} onClick={() => store.setClipSpeed(clip.id, v)}>
            {speedLabel(v)}
          </button>
        ))}
      </div>
      <p className="body-sm muted" style={{ margin: 0 }}>
        Durée dans le montage : {formatMs(editedDurationMs(clip))}
        {speed !== 1 && ` (au lieu de ${formatMs(keptSourceMs(clip))})`}.{' '}
        {clip.type === 'INTERVIEW'
          ? 'La voix garde sa hauteur normale ; au-delà de ×1,5 elle devient difficile à comprendre.'
          : "Illustration : la musique continue normalement ; le son d'ambiance suit la vitesse, sans changer de hauteur."}
      </p>
    </>
  )
}

/** Son d'ambiance d'une illustration : le son d'origine reste en fond, sous la musique. */
function AmbienceEditor({ clip }: { clip: Clip }) {
  const level = clipSourceVolume(clip)
  const on = level > 0
  return (
    <>
      <div className="toggle-row" style={{ minHeight: 56 }}>
        <div className="col grow" style={{ gap: 0 }}>
          <span className="title-md">Son d'ambiance</span>
          <span className="body-sm muted">Son d'origine gardé en fond, sous la musique</span>
        </div>
        <Switch label="Son d'ambiance" checked={on} onChange={v => store.setAmbience(clip.id, v ? DEFAULT_AMBIENCE : 0)} />
      </div>
      {on && (
        <div className="col" style={{ gap: 0 }}>
          <div className="row"><span className="grow">Niveau</span><span className="semi">{Math.round(level * 100)} %</span></div>
          <Slider label="Niveau du son d'ambiance" value={Math.round(level * 100)} min={5} max={50} step={5} onChange={v => store.setAmbience(clip.id, v / 100)} />
        </div>
      )}
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => { store.setAmbience(clip.id, level, true); store.toast(on ? `Ambiance à ${Math.round(level * 100)} % sur toutes les illustrations.` : "Son d'ambiance coupé sur toutes les illustrations.") }}>
        {on ? `Appliquer ${Math.round(level * 100)} % à toutes les illustrations` : "Couper l'ambiance de toutes les illustrations"}
      </button>
    </>
  )
}

/** Famille (couleur) de chaque section de réglages d'un média. */
const MEDIA_FAMILY: Record<string, FoldFamily> = { legendes: 'habillage', logo: 'habillage', son: 'son', cadrage: 'image', vitesse: 'image' }

const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`

function soundSummary(clip: Clip): string {
  if (clip.type === 'INTERVIEW') return 'Interview · voix gardée, musique coupée'
  return clipSourceVolume(clip) > 0 ? `Illustration · ambiance ${Math.round(clipSourceVolume(clip) * 100)} %` : 'Illustration · son coupé'
}

function framingSummary(clip: Clip): string {
  const f = clipFraming(clip)
  if (isDefaultFraming(f)) return 'Image entière'
  return `${f.mode === 'fill' ? 'Plein cadre' : 'Image entière'}${f.zoom > 1.001 ? ` · zoom ${Math.round(f.zoom * 100)} %` : ''}`
}

/** Type d'une vidéo : illustration (musique, ambiance) ou interview (voix gardée, musique coupée). */
function TypeEditor({ clip }: { clip: Clip }) {
  return (
    <>
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="title-md grow">Type</span>
        {(['ILLUSTRATION', 'INTERVIEW'] as const).map(t => <TypeTag key={t} type={t} selected={clip.type === t} onClick={() => store.setClipType(clip.id, t)} />)}
      </div>
      <p className="body-sm muted" style={{ margin: 0 }}>
        {clip.type === 'INTERVIEW' ? "Interview : son d'origine conservé, musique coupée en douceur."
          : clipSourceVolume(clip) > 0 ? `Illustration : accompagnée par la musique, son d'origine gardé en fond (${Math.round(clipSourceVolume(clip) * 100)} %) pour l'ambiance.`
            : "Illustration : son d'origine coupé, accompagnée par la musique."}
      </p>
    </>
  )
}
