// Édition d'un média : découpe, légendes, logo (portage de ClipEditScreen.kt et TrimEditor.kt) ; édition d'un carton.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Caption, CardStyle, Clip, Segment } from '../../model/model'
import { cardStyleLabel, editedDurationMs, formatMs, isCarton, isVideo, kitFor, nextId, SegmentOps } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import type { KitColors } from '../../render/painter'
import { drawCaption, drawCarton, kitColors } from '../../render/painter'
import { Field, Slider, Switch, TopBar, TypeTag } from '../components/common'
import { PainterCanvas, useLogoUrl } from '../components/painted'
import { IcDelete, IcScissors } from '../icons'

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
  if (!clip) return null
  if (isCarton(clip)) return <CartonEditScreen clip={clip} style={project.cardStyle} colors={colors} onBack={onBack} />
  const focused = clip.captions.find(c => c.id === focusedId) ?? null
  const video = isVideo(clip)

  return (
    <div className="screen">
      <TopBar wide title={video ? 'Découpe, légendes et logo' : 'Photo, légendes et logo'} onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col sticky" style={{ gap: 14 }}>
            <h2 className="title-md ellipsis">{clip.displayName}</h2>
            {video && (
              <>
                <div className="row wrap" style={{ gap: 8 }}>
                  <span className="label-lg muted">Type</span>
                  {(['ILLUSTRATION', 'INTERVIEW'] as const).map(t => <TypeTag key={t} type={t} selected={clip.type === t} onClick={() => store.setClipType(clip.id, t)} />)}
                </div>
                <p className="body-sm muted" style={{ margin: 0 }}>
                  {clip.type === 'INTERVIEW' ? "Interview : son d'origine conservé, musique coupée en douceur." : "Illustration : son d'origine coupé, accompagnée par la musique."}
                </p>
              </>
            )}
            {video
              ? <VideoTrimEditor clip={clip} onSegmentsChange={s => store.setSegments(clip.id, s)}
                  overlay={pos => <MediaOverlay clip={clip} editedMs={SegmentOps.editedTimeAt(clip.segments, pos)} fallback={focused} logoUrl={logoUrl} colors={colors} />} />
              : <PhotoEditor clip={clip} overlay={<MediaOverlay clip={clip} editedMs={null} fallback={focused ?? clip.captions[0] ?? null} logoUrl={logoUrl} colors={colors} />}
                  onDuration={ms => store.updateClip({ ...clip, photoDurationMs: ms })} />}
            <p className="body-sm muted" style={{ margin: 0 }}>L'aperçu simule le rendu final : légende façon JT et logo en miniature à leur place réelle.</p>
          </section>
          <section className="col" style={{ gap: 14 }}>
            <hr className="divider" />
            <LogoOnClip clip={clip} />
            <hr className="divider" />
            <CaptionsEditor captions={clip.captions} clipDurationMs={editedDurationMs(clip)} onChange={c => store.setCaptions(clip.id, c)} onFocus={setFocusedId} />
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
      <div className="frame16x9">
        {url && <img src={url} alt={clip.displayName} />}
        {overlay}
      </div>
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
function VideoTrimEditor({ clip, onSegmentsChange, overlay }: { clip: Clip; onSegmentsChange: (s: Segment[]) => void; overlay: (sourcePosMs: number) => React.ReactNode }) {
  const url = useMediaUrl(clip.mediaId)
  const ref = useRef<HTMLVideoElement>(null)
  const segments = clip.segments
  const [cutPreview, setCutPreview] = useState(false)
  const [positionMs, setPositionMs] = useState(0)
  const [selected, setSelected] = useState(0)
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
      <div className="frame16x9">
        {url && <video ref={ref} src={url} controls playsInline preload="auto" />}
        {overlay(positionMs)}
      </div>
      <SegmentBar durationMs={dur} segments={segments} selected={sel} positionMs={positionMs}
        onTap={ms => { if (!cutPreview) seek(ms); const i = SegmentOps.indexAt(segments, ms); if (i >= 0) setSelected(i) }} />
      <div className="row body-sm muted">
        <span className="grow">Position {formatMs(positionMs)} / {formatMs(clip.sourceDurationMs)}</span>
        <span>Conservé {formatMs(editedDurationMs(clip))}</span>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn-outline grow" style={{ height: 44, borderRadius: 12, background: 'var(--surface-high)', border: 0, padding: '0 6px' }} disabled={!editing}
          onClick={() => { const n = SegmentOps.split(segments, positionMs); onSegmentsChange(n); setSelected(Math.max(0, SegmentOps.indexAt(n, positionMs))) }}>
          <IcScissors size={16} /> Scinder ici
        </button>
        <button className="btn-outline grow" style={{ height: 44, borderRadius: 12, padding: '0 6px' }} disabled={!editing || !segments.length}
          onClick={() => onSegmentsChange(SegmentOps.setStart(segments, sel, positionMs))}>Début ici</button>
        <button className="btn-outline grow" style={{ height: 44, borderRadius: 12, padding: '0 6px' }} disabled={!editing || !segments.length}
          onClick={() => onSegmentsChange(SegmentOps.setEnd(segments, sel, positionMs, clip.sourceDurationMs))}>Fin ici</button>
      </div>
      <button className="btn block" disabled={!segments.length} onClick={() => setCutPreview(!cutPreview)}>
        {cutPreview ? 'Revenir à la vidéo complète' : 'Lire la découpe'}
      </button>
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} disabled={!editing}
        onClick={() => { onSegmentsChange([{ startMs: 0, endMs: clip.sourceDurationMs }]); setSelected(0) }}>Réinitialiser la découpe</button>
      <h3 className="title-sm muted">Segments conservés</h3>
      {!segments.length && <p style={{ color: 'var(--error)', margin: 0 }}>Aucun segment : ce clip sera ignoré à l'export.</p>}
      {segments.map((s, i) => (
        <div key={`${s.startMs}-${i}`} className="row" role="button" tabIndex={0}
          style={{ background: i === sel ? 'var(--surface-high)' : 'var(--surface)', borderRadius: 10, padding: '0 4px 0 12px', minHeight: 44, cursor: 'pointer' }}
          onClick={() => { setSelected(i); if (editing) seek(s.startMs) }}
          onKeyDown={e => { if (e.key === 'Enter') { setSelected(i); if (editing) seek(s.startMs) } }}>
          <span className="body-md grow">Segment {i + 1} · {formatMs(s.startMs)} → {formatMs(s.endMs)}</span>
          <button className="icon-btn muted" disabled={!editing} aria-label={`Supprimer le segment ${i + 1}`}
            onClick={e => { e.stopPropagation(); onSegmentsChange(SegmentOps.remove(segments, i)) }}><IcDelete /></button>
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

function CaptionsEditor({ captions, clipDurationMs, onChange, onFocus }: { captions: Caption[]; clipDurationMs: number; onChange: (c: Caption[]) => void; onFocus: (id: number) => void }) {
  return (
    <>
      <h2 className="title-md">Légendes (bandeau façon journal télévisé)</h2>
      <p className="body-sm muted" style={{ margin: 0 }}>
        Le bandeau apparaît au moment choisi, compté dans la partie conservée du média. Dans l'aperçu, il s'affiche quand la lecture atteint ce moment, ou dès que vous le modifiez.
      </p>
      {captions.map(c => (
        <CaptionCard key={c.id} caption={c} clipDurationMs={clipDurationMs}
          onUpdate={u => { onFocus(u.id); onChange(captions.map(x => (x.id === u.id ? u : x))) }}
          onDelete={() => onChange(captions.filter(x => x.id !== c.id))} />
      ))}
      <button className="btn-outline block" style={{ height: 44 }} disabled={clipDurationMs < 1000}
        onClick={() => {
          const start = clipDurationMs > 3000 ? 1000 : 0
          const added: Caption = { id: nextId(), name: 'Prénom Nom', role: 'Fonction', startMs: start, durationMs: Math.min(5000, clipDurationMs - start) }
          onFocus(added.id)
          onChange([...captions, added])
        }}>Ajouter une légende</button>
    </>
  )
}

function CaptionCard({ caption, clipDurationMs, onUpdate, onDelete }: { caption: Caption; clipDurationMs: number; onUpdate: (c: Caption) => void; onDelete: () => void }) {
  const maxStartS = Math.max(0, (clipDurationMs - 500) / 1000)
  const startS = Math.min(maxStartS, Math.max(0, caption.startMs / 1000))
  const maxDurS = Math.min(30, (clipDurationMs - caption.startMs) / 1000)
  const durS = Math.min(Math.max(0.5, maxDurS), Math.max(0.5, caption.durationMs / 1000))
  const fmt = (n: number) => n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return (
    <div className="card outlined column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <Field label="Nom" id={`cn-${caption.id}`}><input id={`cn-${caption.id}`} className="input" value={caption.name} onChange={e => onUpdate({ ...caption, name: e.target.value })} /></Field>
      <Field label="Fonction" id={`cr-${caption.id}`}><input id={`cr-${caption.id}`} className="input" value={caption.role} onChange={e => onUpdate({ ...caption, role: e.target.value })} /></Field>
      <span>Apparition à {fmt(startS)} s</span>
      {maxStartS > 0 && (
        <Slider label="Apparition" value={startS} min={0} max={maxStartS} step={0.1} onChange={v => {
          const ns = Math.round(v * 1000)
          onUpdate({ ...caption, startMs: ns, durationMs: Math.max(500, Math.min(caption.durationMs, clipDurationMs - ns)) })
        }} />
      )}
      <span>Durée d'affichage : {fmt(durS)} s</span>
      {maxDurS > 0.6 && <Slider label="Durée d'affichage de la légende" value={durS} min={0.5} max={maxDurS} step={0.1} onChange={v => onUpdate({ ...caption, durationMs: Math.round(v * 1000) })} />}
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
