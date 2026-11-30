// Musique de fond et transitions (portage de MusicScreen.kt et TransitionsScreen.kt).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ClipType, TransitionStyle } from '../../model/model'
import { MUSIC_TRACKS, TRANSITION_STYLES } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import { musicWavBlob } from '../../render/musicLibrary'
import { MusicEnvelope, planTimeline } from '../../render/timeline'
import { blockColor, FilePickButton, Slider, Switch, TopBar } from '../components/common'
import { IcAdd, IcCheck, IcPause, IcPlay } from '../icons'

export function MusicScreen({ onBack }: { onBack: () => void }) {
  const project = useApp(s => s.project)
  const music = project.music
  const audio = useRef<HTMLAudioElement | null>(null)
  /** Clé de ce qui est en écoute : id du morceau ou « custom ». */
  const [playingKey, setPlayingKey] = useState<string | null>(null)
  const [loadingKey, setLoadingKey] = useState<string | null>(null)

  useEffect(() => {
    const a = new Audio(); a.loop = true; audio.current = a
    return () => { a.pause(); a.removeAttribute('src') }
  }, [])
  useEffect(() => { if (audio.current) audio.current.volume = music.volume }, [music.volume])

  const toggle = async (key: string, getUrl: () => Promise<string | null>) => {
    const a = audio.current!
    if (playingKey === key) { a.pause(); setPlayingKey(null); return }
    setPlayingKey(key); setLoadingKey(key)
    try {
      const url = await getUrl()
      if (!url) throw new Error('illisible')
      a.src = url; a.volume = music.volume
      await a.play()
    } catch { setPlayingKey(null); store.toast("Lecture impossible.") }
    finally { setLoadingKey(null) }
  }
  const trackUrls = useRef(new Map<string, string>())
  const trackUrl = async (id: typeof MUSIC_TRACKS[number]['id']) => {
    let u = trackUrls.current.get(id)
    if (!u) { u = URL.createObjectURL(await musicWavBlob(id)); trackUrls.current.set(id, u) }
    return u
  }

  return (
    <div className="screen">
      <TopBar title="Musique de fond" onBack={onBack} />
      <main className="content" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 6 }}>
          <span className="label-lg muted">Choisir une musique · libres de droits</span>
          {MUSIC_TRACKS.map(t => (
            <TrackRow key={t.id} title={t.label} subtitle={t.description}
              selected={!music.customMediaId && music.track === t.id} playing={playingKey === t.id} loading={loadingKey === t.id}
              onSelect={() => store.setMusicTrack(t.id)} onPlay={() => void toggle(t.id, () => trackUrl(t.id))} />
          ))}
          {music.customMediaId && (
            <TrackRow title={music.customName.trim() || 'Musique importée'} subtitle="Importée depuis l'appareil" selected playing={playingKey === 'custom'} loading={loadingKey === 'custom'}
              onSelect={() => {}} onPlay={() => void toggle('custom', () => mediaUrl(music.customMediaId!))} />
          )}
          <FilePickButton className="btn-outline block" accept="audio/*" onFiles={f => void store.setCustomMusic(f[0])}>
            <IcAdd size={18} /> Importer une musique de l'appareil
          </FilePickButton>
        </div>

        <div className="col" style={{ gap: 0 }}>
          <div className="row"><span className="grow">Volume de la musique</span><span className="semi">{Math.round(music.volume * 100)} %</span></div>
          <Slider label="Volume de la musique" value={music.volume} min={0} max={1} step={0.01} onChange={v => store.setMusicVolume(v)} />
        </div>

        <div className="toggle-row" style={{ minHeight: 56 }}>
          <div className="col grow" style={{ gap: 0 }}>
            <span>Couper pendant les interviews</span>
            <span className="body-sm muted">Sinon atténuée à 12 % sous la voix</span>
          </div>
          <Switch label="Couper pendant les interviews" checked={music.muteDuringInterviews} onChange={v => store.setMuteDuringInterviews(v)} />
        </div>

        <div className="card outlined column" style={{ padding: 16, gap: 10 }}>
          <h2 className="title-sm">Volume de la musique sur votre montage</h2>
          <MusicEnvelopeChart />
          <p className="body-sm muted" style={{ margin: 0 }}>
            Fondus de 0,8 s : la musique s'efface juste avant que la voix commence et revient après. Elle est répétée si elle est plus courte que le montage.
          </p>
        </div>
      </main>
    </div>
  )
}

function TrackRow({ title, subtitle, selected, playing, loading, onSelect, onPlay }: { title: string; subtitle: string; selected: boolean; playing: boolean; loading: boolean; onSelect: () => void; onPlay: () => void }) {
  return (
    <div className={`option${selected ? ' sel' : ''}`} style={{ padding: '4px 6px 4px 12px', cursor: 'pointer' }} onClick={onSelect} role="radio" aria-checked={selected} tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}>
      <span className="radio" />
      <div className="col grow" style={{ gap: 0, padding: '6px 0' }}>
        <span className="body-lg semi ellipsis">{title}</span>
        <span className="body-sm muted ellipsis">{subtitle}</span>
      </div>
      <button className="icon-btn" onClick={e => { e.stopPropagation(); onPlay() }} aria-label={playing ? "Arrêter l'écoute" : `Écouter ${title}`}
        style={{ width: 40, height: 40, background: playing ? 'var(--accent)' : 'var(--track)', color: playing ? 'var(--on-accent)' : 'var(--ink)', opacity: loading ? 0.6 : 1 }}>
        {playing ? <IcPause size={18} /> : <IcPlay size={18} />}
      </button>
    </div>
  )
}

/**
 * Schéma calculé à partir du VRAI montage : la courbe est l'enveloppe appliquée à l'export,
 * la frise dessous montre les éléments (bleu : génériques et illustrations, ambre : photos, orange : interviews).
 */
function MusicEnvelopeChart() {
  const project = useApp(s => s.project)
  const data = useMemo(() => {
    const tl = planTimeline(project)
    const env = new MusicEnvelope(tl.interviewRanges, tl.totalMs, 1, project.music.muteDuringInterviews ? 0 : 0.12)
    const N = 240
    const curve = tl.totalMs <= 0 ? [] : Array.from({ length: N + 1 }, (_, i) => env.gainAtMs((tl.totalMs * i) / N))
    return { tl, curve }
  }, [project])
  if (data.tl.totalMs <= 0) return <p className="body-sm muted" style={{ margin: 0 }}>Ajoutez des médias pour voir la courbe.</p>
  const total = data.tl.totalMs
  const pts = data.curve.map((g, i) => `${((i / (data.curve.length - 1)) * 1000).toFixed(1)},${(56 - 52 * g).toFixed(1)}`).join(' ')
  return (
    <>
      <svg viewBox="0 0 1000 60" preserveAspectRatio="none" style={{ width: '100%', height: 60, display: 'block' }} role="img" aria-label="Courbe du volume de la musique : elle baisse pendant les interviews">
        <polyline points={pts} fill="none" stroke="var(--music)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div style={{ position: 'relative', height: 26 }}>
        {data.tl.items.map((it, i) => {
          const type: ClipType | null = it.kind === 'photo' ? 'PHOTO' : it.kind === 'video' ? it.clip.type : null
          return <div key={i} style={{ position: 'absolute', top: 0, bottom: 0, borderRadius: 4, background: blockColor(type),
            left: `${(it.startMs / total) * 100}%`, width: `calc(${(it.durationMs / total) * 100}% - 2px)`, minWidth: 1 }} />
        })}
      </div>
    </>
  )
}

// ---------- Transitions ----------

const FRAME_A = '#3C5C99', FRAME_B = '#5B4636'

export function TransitionsScreen({ onBack, onPreview }: { onBack: () => void; onPreview: () => void }) {
  const t = useApp(s => s.project.transition)
  const kenBurns = useApp(s => !!s.project.kenBurns)
  const options: [number, string][] = [[300, 'Rapide'], [600, 'Normale'], [1000, 'Lente']]
  return (
    <div className="screen">
      <TopBar title="Transitions" subtitle="Un seul style, appliqué à tout le projet" onBack={onBack} />
      <main className="content" style={{ gap: 16 }}>
        <div className="grid-2">
          {TRANSITION_STYLES.map(s => {
            const sel = t.style === s.id
            return (
              <button key={s.id} onClick={() => store.setTransitionStyle(s.id)} aria-pressed={sel}
                style={{ position: 'relative', border: 0, borderRadius: 16, padding: 12, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8,
                  background: sel ? 'var(--surface-high)' : 'var(--surface)', boxShadow: sel ? 'inset 0 0 0 2px var(--accent)' : 'none' }}>
                <StylePicto style={s.id} />
                <span className="body-md semi">{s.label}</span>
                <span className="body-sm muted" style={{ minHeight: 36 }}>{s.description}</span>
                {sel && <span style={{ position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12, background: 'var(--accent)', color: 'var(--on-accent)', display: 'grid', placeItems: 'center' }}><IcCheck size={14} /></span>}
              </button>
            )
          })}
        </div>
        <div className="col" style={{ gap: 8 }}>
          <div className="row"><span className="grow">Durée de la transition</span><span className="semi">{(t.durationMs / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1 })} s</span></div>
          <div className="row" role="radiogroup" style={{ gap: 0, border: '1px solid var(--outline)', borderRadius: 999, overflow: 'hidden', opacity: t.style === 'NONE' ? 0.45 : 1 }}>
            {options.map(([ms, label], i) => (
              <button key={ms} role="radio" aria-checked={t.durationMs === ms} disabled={t.style === 'NONE'} className="grow"
                style={{ height: 40, border: 0, borderLeft: i ? '1px solid var(--outline)' : 0, background: t.durationMs === ms ? 'var(--primary-container)' : 'transparent', color: t.durationMs === ms ? '#DCE6FF' : 'var(--ink)', fontWeight: 500 }}
                onClick={() => store.setTransitionDuration(ms)}>{t.durationMs === ms ? '✓ ' : ''}{label}</button>
            ))}
          </div>
        </div>
        <div className="row top" style={{ border: '1px solid var(--outline-variant)', borderRadius: 14, padding: 14, gap: 12 }}>
          <span style={{ color: 'var(--link)', fontWeight: 700, width: 20, textAlign: 'center' }} aria-hidden>i</span>
          <span className="body-sm" style={{ color: '#C4CCD8' }}>
            Appliquée entre chaque média, après le générique de début et avant celui de fin. Le son suit l'image : pas de coupure sèche dans la voix.
          </span>
        </div>
        <div className="card column" style={{ gap: 8, padding: 14 }}>
          <div className="toggle-row">
            <div className="col grow" style={{ gap: 2 }}>
              <span className="body-md semi">Zoom lent sur les photos</span>
              <span className="body-sm muted">Effet « Ken Burns » : chaque photo s'approche ou s'éloigne doucement (8 %) pendant qu'elle est à l'écran, en alternance. Le montage paraît plus vivant.</span>
            </div>
            <Switch label="Zoom lent sur les photos" checked={kenBurns} onChange={v => store.setKenBurns(v)} />
          </div>
          <KenBurnsPicto on={kenBurns} />
        </div>
        <button className="btn-outline block" style={{ height: 52 }} onClick={onPreview}><IcPlay size={18} /> Voir dans l'aperçu</button>
      </main>
    </div>
  )
}

/** Démonstration animée du zoom lent (cadre qui s'approche doucement). */
function KenBurnsPicto({ on }: { on: boolean }) {
  return (
    <div style={{ height: 70, borderRadius: 8, overflow: 'hidden', background: FRAME_A, opacity: on ? 1 : 0.45 }} aria-hidden>
      <div style={{ width: '100%', height: '100%', background: `radial-gradient(circle at 60% 45%, #FFB45A 0 14%, transparent 15%), linear-gradient(180deg, ${FRAME_A} 0 60%, ${FRAME_B} 60% 100%)`,
        animation: on ? 'kenburns 4s ease-in-out infinite alternate' : 'none' }} />
    </div>
  )
}

/** Petit schéma « image A → image B » illustrant chaque style. */
function StylePicto({ style }: { style: TransitionStyle }) {
  const box: React.CSSProperties = { width: '100%', height: 60, borderRadius: 8, overflow: 'hidden', display: 'flex', gap: 2 }
  switch (style) {
    case 'NONE': return <div style={box}><div style={{ flex: 1, background: FRAME_A }} /><div style={{ flex: 1, background: FRAME_B }} /></div>
    case 'FADE_BLACK': return <div style={{ ...box, background: `linear-gradient(90deg, ${FRAME_A} 0 18%, #000 50%, ${FRAME_B} 82% 100%)` }} />
    case 'FLASH_WHITE': return <div style={{ ...box, background: `linear-gradient(90deg, ${FRAME_A} 0 28%, #fff 50%, ${FRAME_B} 72% 100%)` }} />
    case 'ZOOM': return (
      <div style={box}>
        <div style={{ flex: 0.4, background: FRAME_A }} />
        <div style={{ flex: 0.6, background: FRAME_B, display: 'grid', placeItems: 'center' }}>
          <div style={{ width: '56%', height: '56%', border: '1.5px solid #ffffffbf', borderRadius: 3 }} />
        </div>
      </div>
    )
  }
}
