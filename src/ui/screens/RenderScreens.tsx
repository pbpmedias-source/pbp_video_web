// Aperçu et export (portage de RenderScreens.kt).
import { useEffect, useState } from 'react'
import { formatShort } from '../../model/model'
import type { RenderState } from '../../store/app'
import { store, useApp } from '../../store/app'
import { EXPORT_SPEC, encoderSupport } from '../../render/renderer'
import { Dialog, TopBar } from '../components/common'
import { IcCheck, IcDownload, IcYouTube } from '../icons'

type Working = Extract<RenderState, { kind: 'working' }>

/** Empêche la mise en veille de l'écran pendant un rendu (si le navigateur le permet). */
function useKeepScreenOn(active: boolean) {
  useEffect(() => {
    if (!active) return
    let lock: WakeLockSentinel | null = null
    let alive = true
    const ask = async () => { try { const l = await navigator.wakeLock?.request('screen'); if (alive) lock = l ?? null; else void l?.release() } catch { /* refusé */ } }
    void ask()
    const onVis = () => { if (document.visibilityState === 'visible') void ask() }
    document.addEventListener('visibilitychange', onVis)
    return () => { alive = false; document.removeEventListener('visibilitychange', onVis); void lock?.release() }
  }, [active])
}

/** Anneau de progression façon maquette (indéterminé tant que le pourcentage n'est pas connu). */
function ProgressRing({ state }: { state: Working }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const p = state.progress
  const r = 88, c = 2 * Math.PI * r
  const remaining = remainingLabel(state, now)
  return (
    <div style={{ position: 'relative', width: 200, height: 200, flex: 'none' }}>
      <svg width="200" height="200" viewBox="0 0 200 200" className={p === null ? 'spin-slow' : undefined} style={p === null ? { animation: 'spin 1.4s linear infinite' } : undefined}>
        <circle cx="100" cy="100" r={r} fill="none" stroke="var(--track)" strokeWidth="12" />
        <circle cx="100" cy="100" r={r} fill="none" stroke="var(--accent)" strokeWidth="12" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={p === null ? c * 0.72 : c * (1 - p / 100)} transform="rotate(-90 100 100)" style={{ transition: 'stroke-dashoffset .3s' }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ font: '700 48px/1 var(--font-title)' }}>{p !== null ? `${p} %` : '…'}</span>
        {remaining && <span className="body-sm muted" style={{ marginTop: 6 }}>{remaining}</span>}
      </div>
    </div>
  )
}

function remainingLabel(s: Working, now: number): string | null {
  const p = s.progress
  if (p === null || s.stage !== 1 || p < 3 || !s.encodeStartMs) return null
  const remainingS = ((now - s.encodeStartMs) * (100 - p)) / p / 1000
  return remainingS < 60 ? "moins d'une minute" : `environ ${Math.floor((remainingS + 30) / 60)} min restante(s)`
}

function StepsCard({ stage, isPreview }: { stage: number; isPreview: boolean }) {
  const labels = ['Préparation des médias et génériques', 'Montage, musique et encodage']
  if (!isPreview) labels.push("Enregistrement dans l'appli")
  return (
    <div className="card column" style={{ padding: '8px 14px', gap: 0, maxWidth: 520 }}>
      {labels.map((l, i) => {
        const status = i < stage ? 2 : i === stage ? 1 : 0
        return (
          <div key={l} className="row" style={{ minHeight: 44 }}>
            {status === 2
              ? <span style={{ width: 24, height: 24, borderRadius: 12, background: 'var(--success)', color: '#0B1F18', display: 'grid', placeItems: 'center', flex: 'none' }}><IcCheck size={16} /></span>
              : <span style={{ width: 24, height: 24, borderRadius: 12, border: status === 1 ? '3px solid var(--accent)' : '2px solid var(--outline)', flex: 'none' }} />}
            <span className="body-md" style={{ color: status === 0 ? 'var(--muted)' : 'var(--ink)', fontWeight: status === 1 ? 600 : 400 }}>{l}</span>
          </div>
        )
      })}
    </div>
  )
}

function InfoCard() {
  return (
    <div className="card column" style={{ padding: 14, gap: 6, borderRadius: 14, maxWidth: 520 }}>
      <span className="title-sm">Ce que vous voyez sera exporté</span>
      <span className="body-sm muted">Rendu rapide en 480p avec le même moteur que l'export : enchaînement, découpes, musique et bandeaux sont identiques à la vidéo finale.</span>
    </div>
  )
}

function FailedBlock({ title, message, onRetry, onBack, backLabel = 'Retour' }: { title: string; message: string; onRetry: () => void; onBack: () => void; backLabel?: string }) {
  return (
    <div className="col center" style={{ alignItems: 'center', gap: 16, paddingTop: 40 }}>
      <h2 className="title-md">{title}</h2>
      <p className="muted" style={{ margin: 0, maxWidth: 520 }}>{message}</p>
      <button className="btn" onClick={onRetry}>Réessayer</button>
      <button className="btn-text" onClick={onBack}>{backLabel}</button>
    </div>
  )
}

/** Avertit si le navigateur ne sait pas encoder en H.264 / AAC (avant de lancer quoi que ce soit). */
function SupportNotice() {
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    void encoderSupport(EXPORT_SPEC).then(s => {
      if (!s.video) setMsg("Ce navigateur ne sait pas encoder la vidéo en H.264. Utilisez Chrome ou Edge à jour (ordinateur ou Android), ou Safari 17 et plus.")
      else if (s.audio === 'opus') setMsg("Ce navigateur n'encode pas le son en AAC : il sera encodé en Opus. YouTube l'accepte, mais pour un MP4 AAC standard, utilisez Chrome sur Android, Windows ou Mac, ou Safari.")
      else if (!s.audio) setMsg("Ce navigateur ne sait pas encoder le son : la vidéo sera muette.")
    })
  }, [])
  return msg ? <div className="notice" style={{ maxWidth: 520 }}>{msg}</div> : null
}

/** Aperçu : rendu rapide 480p par le MÊME moteur que l'export, puis lecture. */
export function PreviewScreen({ onBack, onExport }: { onBack: () => void; onExport: () => void }) {
  const state = useApp(s => s.previewState)
  useEffect(() => { store.startPreview(); return () => store.cancelPreviewIfRunning() }, [])
  useKeepScreenOn(state.kind === 'working')
  return (
    <div className="screen">
      <TopBar title="Aperçu du montage" onBack={onBack} />
      <main className="content" style={{ alignItems: 'center', gap: 16, paddingTop: 8 }}>
        {state.kind === 'working' && <>
          <div style={{ height: 8 }} />
          <ProgressRing state={state} />
          <span className="title-md center">{state.step}</span>
          <StepsCard stage={state.stage} isPreview />
          <InfoCard />
          <SupportNotice />
        </>}
        {state.kind === 'previewReady' && <>
          <video key={state.version} className="player" src={state.url} controls autoPlay playsInline />
          <InfoCard />
          <button className="btn lg block" style={{ maxWidth: 520 }} onClick={onExport}>Tout est bon : exporter en 1080p</button>
          <button className="btn-text" onClick={onBack}>Retour</button>
        </>}
        {state.kind === 'failed' && <FailedBlock title="L'aperçu a échoué" message={state.message} onRetry={() => store.startPreview()} onBack={onBack} />}
      </main>
    </div>
  )
}

export function ExportScreen({ onBack, onYouTube }: { onBack: () => void; onYouTube: () => void }) {
  const state = useApp(s => s.exportState)
  const vertical = useApp(s => s.exportVertical)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const working = state.kind === 'working'
  useKeepScreenOn(working)
  // Fermer l'onglet pendant l'export perdrait la vidéo : le navigateur demande confirmation.
  useEffect(() => {
    if (!working) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [working])
  const back = () => (working ? setConfirmCancel(true) : onBack())

  return (
    <div className="screen">
      <TopBar title={vertical ? 'Export vertical 9:16' : 'Export MP4'} onBack={back} />
      <main className="content" style={{ alignItems: 'center', gap: 20, paddingTop: 24 }}>
        {state.kind === 'working' && <>
          <ProgressRing state={state} />
          <div className="col center" style={{ alignItems: 'center' }}>
            <span className="title-md">{state.step}</span>
            <span className="body-sm muted">H.264 {vertical ? '1080×1920 (Reels, Shorts, TikTok)' : '1920×1080'} · AAC{state.totalMs > 0 ? ` · ${formatShort(state.totalMs)}` : ''}</span>
          </div>
          <StepsCard stage={state.stage} isPreview={false} />
          <span className="body-sm muted center">Gardez cette page ouverte et au premier plan pendant l'export.</span>
          <SupportNotice />
          <button className="btn-outline block" style={{ maxWidth: 520 }} onClick={() => setConfirmCancel(true)}>Annuler</button>
        </>}
        {state.kind === 'exported' && <ExportedBlock state={state} onBack={onBack} onYouTube={onYouTube} />}
        {state.kind === 'failed' && <FailedBlock title="L'export a échoué" message={state.message} onRetry={() => store.startExport(vertical)} onBack={onBack} backLabel="Retour à la publication" />}
        {state.kind === 'idle' && <>
          <span className="title-md" style={{ marginTop: 40 }}>MP4 · H.264 1080p · AAC</span>
          <SupportNotice />
          <button className="btn" onClick={() => store.startExport()}>Exporter le MP4</button>
        </>}
      </main>
      {confirmCancel && (
        <Dialog onDismiss={() => setConfirmCancel(false)} title="Annuler l'export ?"
          actions={<>
            <button className="btn-text" onClick={() => setConfirmCancel(false)}>Continuer</button>
            <button className="btn-text" onClick={() => { store.cancelRender(); setConfirmCancel(false); onBack() }}>Annuler l'export</button>
          </>}>
          <p style={{ margin: 0 }}>La vidéo en cours de création sera perdue.</p>
        </Dialog>
      )}
    </div>
  )
}

function ExportedBlock({ state, onBack, onYouTube }: { state: Extract<RenderState, { kind: 'exported' }>; onBack: () => void; onYouTube: () => void }) {
  const role = useApp(st => st.role)
  const vertical = useApp(st => st.exportVertical)
  const [playing, setPlaying] = useState(false)
  const share = async () => {
    try {
      const blob = await (await fetch(state.url)).blob()
      const file = new File([blob], state.fileName, { type: 'video/mp4' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: state.fileName })
      else store.toast("Le partage de fichiers n'est pas disponible ici : téléchargez la vidéo.")
    } catch (e) { if ((e as DOMException)?.name !== 'AbortError') store.toast('Partage impossible.') }
  }
  return (
    <>
      <div style={{ marginTop: 16, width: 72, height: 72, borderRadius: 36, background: 'var(--success)', color: '#0B1F18', display: 'grid', placeItems: 'center' }}><IcCheck size={44} /></div>
      <h2 className="headline-sm center">Vidéo enregistrée !</h2>
      <span className="muted center" style={{ overflowWrap: 'anywhere' }}>Gardée dans l'appli · {state.fileName}</span>
      <span className="body-sm muted center">MP4 · H.264 1920×1080 · AAC, prêt pour YouTube.</span>
      {playing && <video className="player" src={state.url} controls autoPlay playsInline style={{ maxWidth: 720 }} />}
      <div className="col" style={{ width: '100%', maxWidth: 520, gap: 12 }}>
        {role === 'owner' && !vertical && <button className="btn lg block" onClick={onYouTube}><IcYouTube size={20} /> Publier sur YouTube</button>}
        <a className="btn-outline block" href={state.url} download={state.fileName} style={{ textDecoration: 'none' }}><IcDownload size={18} /> Télécharger la vidéo</a>
        <button className="btn-outline block" onClick={() => void share()}>Partager…</button>
        {!playing && <button className="btn-outline block" onClick={() => setPlaying(true)}>Ouvrir la vidéo</button>}
        <button className="btn-text" style={{ alignSelf: 'center' }} onClick={onBack}>Retour à la publication</button>
      </div>
    </>
  )
}
