// Sous-titres incrustés : transcription des vidéos sur l'appareil (Whisper), correction ligne par ligne,
// choix des exports où ils apparaissent. Les temps sont gardés dans la vidéo d'origine : la découpe peut changer ensuite.
import { CaptionsLine } from '../components/captionsLine'
import { useEffect, useRef, useState } from 'react'
import type { Clip, SubtitleCue } from '../../model/model'
import { cueAt, formatMs, isVideo, nextId, subtitleSettings } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import type { TranscribeProgress, WhisperQuality } from '../../subtitles/transcribe'
import { WHISPER_MODELS } from '../../subtitles/transcribe'
import { pauseAuto, retryAuto, startAutoNow, useAutoTranscription } from '../../subtitles/auto'
import type { Project } from '../../model/model'
import { prefillBrief } from '../../article/brief'
import { getRedactionConfig, requestSubtitleFix } from '../../automation/redaction'
import { Progress, Switch, TopBar } from '../components/common'
import { FoldSection, useFoldState } from '../components/foldSection'
import { useKeepAwake } from '../components/keepAwake'
import { IcDelete, IcPlay } from '../icons'

type Job = { clipIds: number[]; index: number; progress: TranscribeProgress | null }

export function SubtitlesScreen({ onBack }: { onBack: () => void }) {
  const project = useApp(s => s.project)
  const settings = subtitleSettings(project)
  const videos = project.clips.filter(isVideo)
  const interviews = videos.filter(c => c.type === 'INTERVIEW')
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cancelled = useRef(false)
  const folds = useFoldState('subtitles', [])
  useKeepAwake(job !== null)
  const quality: WhisperQuality = settings.model === 'precis' ? 'precis' : 'rapide'

  const auto = useAutoTranscription()
  const autoBusy = auto.status === 'running'
  const run = async (clips: Clip[]) => {
    if (!clips.length || job || autoBusy) return
    setError(null); cancelled.current = false
    pauseAuto(true)
    const projectId = project.id
    const { transcribeClip } = await import('../../subtitles/transcribe')
    let done = 0
    try {
      for (let i = 0; i < clips.length; i++) {
        if (cancelled.current) break
        setJob({ clipIds: clips.map(c => c.id), index: i, progress: null })
        const r = await transcribeClip(clips[i], quality, p => setJob(j => (j ? { ...j, progress: p } : j)))
        if (cancelled.current) break
        store.setSubtitles(clips[i].id, r.cues, projectId, r.ranges)
        folds.reveal([`clip-${clips[i].id}`])
        done++
      }
      if (!cancelled.current) store.toast(done > 1 ? `${done} vidéos transcrites : relisez les sous-titres.` : 'Vidéo transcrite : relisez les sous-titres.')
    } catch (e) {
      if (!cancelled.current) setError(`Transcription impossible : ${e instanceof Error ? e.message : String(e)}. Vérifiez la connexion (le modèle est téléchargé la première fois) ou essayez la qualité « Rapide ».`)
    } finally { setJob(null); pauseAuto(false) }
  }
  const stop = async () => {
    cancelled.current = true
    const { cancelTranscription } = await import('../../subtitles/transcribe')
    cancelTranscription(); setJob(null); pauseAuto(false)
  }

  return (
    <div className="screen">
      <TopBar wide title="Sous-titres" subtitle={project.name} onBack={onBack} backLabel="Retour à la vidéo" />
      <main className="content wide" style={{ gap: 12 }}>
        <p className="body-md muted" style={{ margin: 0 }}>
          Sur les réseaux sociaux, la plupart des vidéos sont regardées sans le son. Les paroles des vidéos sont transcrites
          sur ce téléphone (rien n'est envoyé), puis vous corrigez le texte avant l'export.
        </p>

        <div className="card column" style={{ gap: 4 }}>
          <span className="title-sm">Incruster les sous-titres dans</span>
          <div className="toggle-row" style={{ minHeight: 52 }}>
            <div className="col grow" style={{ gap: 0 }}>
              <span className="body-lg">La vidéo verticale 9:16</span>
              <span className="body-sm muted">Reels, Shorts, TikTok</span>
            </div>
            <Switch label="Sous-titres dans la vidéo verticale" checked={settings.vertical} onChange={v => store.setSubtitleSettings({ vertical: v })} />
          </div>
          <div className="toggle-row" style={{ minHeight: 52 }}>
            <div className="col grow" style={{ gap: 0 }}>
              <span className="body-lg">La vidéo 16:9</span>
              <span className="body-sm muted">Inutile pour YouTube : les sous-titres relus y sont envoyés en piste « CC », mise à jour sans renvoyer la vidéo</span>
            </div>
            <Switch label="Sous-titres dans la vidéo 16:9" checked={settings.horizontal} onChange={v => store.setSubtitleSettings({ horizontal: v })} />
          </div>
        </div>

        <CaptionsLine />

        <div className="card column" style={{ gap: 10 }}>
          <span className="title-sm">Transcription</span>
          <div className="chips" role="radiogroup" aria-label="Qualité de la transcription">
            {(Object.keys(WHISPER_MODELS) as WhisperQuality[]).map(q => (
              <button key={q} role="radio" aria-checked={quality === q} className={`chip${quality === q ? ' sel' : ''}`} disabled={!!job}
                onClick={() => store.setSubtitleSettings({ model: q })}>{WHISPER_MODELS[q].label}</button>
            ))}
          </div>
          <span className="body-sm muted">{WHISPER_MODELS[quality].label} : {WHISPER_MODELS[quality].size}. Gardez l'écran allumé pendant la transcription.</span>
          <div className="toggle-row" style={{ minHeight: 52 }}>
            <div className="col grow" style={{ gap: 0 }}>
              <span className="body-lg">Transcrire automatiquement les interviews</span>
              <span className="body-sm muted">Dès qu'une interview est ajoutée ou recoupée ; les paroles complètent aussi la fiche de l'article</span>
            </div>
            <Switch label="Transcrire automatiquement les interviews" checked={settings.auto !== false} onChange={v => store.setSubtitleSettings({ auto: v })} />
          </div>
          <AutoStatus />
          {job ? (
            <JobProgress job={job} clips={project.clips} onStop={() => void stop()} />
          ) : (
            <button className="btn-outline block" disabled={!interviews.length || autoBusy} onClick={() => void run(interviews)}>
              {interviews.some(c => c.subtitles?.length) ? 'Retranscrire les interviews' : 'Transcrire les interviews'} ({interviews.length})
            </button>
          )}
          {!interviews.length && <span className="body-sm muted">Aucune vidéo de type Interview : transcrivez une vidéo ci-dessous.</span>}
          {error && <div className="notice">{error}</div>}
        </div>

        {videos.length === 0 && <p className="body-md muted">Ajoutez des vidéos au montage pour les sous-titrer.</p>}
        {videos.map(c => (
          <FoldSection key={c.id} id={`clip-${c.id}`} title={c.displayName} family={c.type === 'INTERVIEW' ? 'interview' : 'illustration'}
            summary={`${c.subtitles?.length ? `${c.subtitles.length} ligne${c.subtitles.length > 1 ? 's' : ''} de sous-titres` : 'Pas de sous-titres'}`}
            open={folds.isOpen(`clip-${c.id}`)} onToggle={() => folds.toggle(`clip-${c.id}`)}>
            <ClipSubtitles clip={c} busy={!!job || autoBusy} onTranscribe={() => void run([c])} />
          </FoldSection>
        ))}
      </main>
    </div>
  )
}

/** Contexte donné à Claude pour corriger les noms : fiche de l'article, légendes, génériques, citations. */
function subtitleContext(p: Project) {
  const b = p.article ?? prefillBrief(p)
  return {
    sujet: b.subject, lieu: b.place, date: b.date, signature: b.author,
    personnes: b.people.map(x => ({ nom: x.name, fonction: x.role })),
    citations: b.quotes.map(q => ({ texte: q.text, auteur: q.author })),
    faits: b.facts.slice(0, 4000), contexte: b.context.slice(0, 3000), etiquettes: b.keywords,
    legendes: p.clips.flatMap(c => c.captions.map(x => ({ nom: x.name, fonction: x.role }))),
    generique: { titre: p.titleCard.title, sous_titre: p.titleCard.subtitle, lieu: p.titleCard.place },
    cartons: p.clips.filter(c => c.cartonText).map(c => c.cartonText),
  }
}

/** Fait relire les sous-titres d'une vidéo par Claude ; renvoie le nombre de lignes modifiées. */
async function fixWithClaude(project: Project, clip: Clip): Promise<number> {
  const config = await getRedactionConfig()
  if (!config) throw new Error("rédaction automatique pas encore reliée à l'appli (Réglages généraux › Rédaction automatique)")
  const cues = (clip.subtitles ?? []).filter(c => c.text.trim())
  if (!cues.length) return 0
  const fixed = await requestSubtitleFix(config, cues.map(c => c.text), subtitleContext(project))
  const changed = new Map<number, string>()
  cues.forEach((c, i) => { if (fixed[i] && fixed[i] !== c.text) changed.set(c.id, fixed[i]) })
  if (changed.size) {
    const before = clip.subtitles ?? []
    store.setSubtitles(clip.id, before.map(c => (changed.has(c.id) ? { ...c, text: changed.get(c.id)! } : c)), project.id)
    store.toast(`${changed.size} ligne${changed.size > 1 ? 's' : ''} corrigée${changed.size > 1 ? 's' : ''} par Claude.`, { label: 'Annuler', run: () => store.setSubtitles(clip.id, before, project.id) })
  } else store.toast('Claude n\'a rien trouvé à corriger.')
  return changed.size
}

/** État de la transcription automatique (aussi affiché dans Gestion de la vidéo). */
export function AutoStatus() {
  const auto = useAutoTranscription()
  if (auto.status === 'idle') return null
  if (auto.status === 'needsDownload') return (
    <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span>{auto.count > 1 ? `${auto.count} interviews attendent leur` : 'Une interview attend sa'} transcription : le modèle (environ 80 Mo) sera téléchargé une seule fois. Wi-Fi conseillé.</span>
      <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={startAutoNow}>Lancer la transcription</button>
    </div>
  )
  if (auto.status === 'error') return (
    <div className="notice" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span>{auto.message}. Vérifiez la connexion (le modèle est téléchargé la première fois).</span>
      <button className="btn-outline" style={{ alignSelf: 'flex-start' }} onClick={retryAuto}>Réessayer</button>
    </div>
  )
  const p = auto.progress
  const text = !p || p.phase === 'audio' ? 'lecture du son…'
    : p.phase === 'download' ? `téléchargement du modèle${p.pct != null ? ` ${p.pct} %` : '…'}`
      : `transcription${p.parts > 1 ? ` (partie ${p.part}/${p.parts})` : ''}…`
  return (
    <div className="col" style={{ gap: 6 }}>
      <span className="body-sm"><b>Transcription automatique</b> · {auto.clipName}{auto.left > 1 ? ` (+ ${auto.left - 1} en attente)` : ''} : {text}</span>
      <Progress value={p?.phase === 'download' ? p.pct : null} />
    </div>
  )
}

function JobProgress({ job, clips, onStop }: { job: Job; clips: Clip[]; onStop: () => void }) {
  const clip = clips.find(c => c.id === job.clipIds[job.index])
  const p = job.progress
  const text = !p || p.phase === 'audio' ? 'Lecture du son…'
    : p.phase === 'download' ? `Téléchargement du modèle de transcription${p.pct != null ? ` : ${p.pct} %` : '…'} (une seule fois)`
      : `Transcription en cours${p.parts > 1 ? ` (partie ${p.part}/${p.parts})` : ''}${p.device === 'wasm' ? ' · sans carte graphique, cela peut prendre plusieurs minutes' : ''}…`
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="body-md semi">{job.clipIds.length > 1 ? `Vidéo ${job.index + 1} sur ${job.clipIds.length} : ` : ''}{clip?.displayName}</span>
      <Progress value={p?.phase === 'download' ? p.pct : null} />
      <span className="body-sm muted">{text}</span>
      <button className="btn-outline" style={{ alignSelf: 'flex-start' }} onClick={onStop}>Arrêter</button>
    </div>
  )
}

/** Sous-titres d'une vidéo : lecteur (avec le sous-titre en cours), lignes modifiables, ajout et suppression. */
function ClipSubtitles({ clip, busy, onTranscribe }: { clip: Clip; busy: boolean; onTranscribe: () => void }) {
  const project = useApp(s => s.project)
  const [fixing, setFixing] = useState(false)
  const [fixError, setFixError] = useState<string | null>(null)
  const [lastFix, setLastFix] = useState<Set<number>>(new Set())
  useKeepAwake(fixing)
  const ref = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [pos, setPos] = useState(0)
  const stopAt = useRef<number | null>(null)
  useEffect(() => { let alive = true; void mediaUrl(clip.mediaId).then(u => { if (alive) setUrl(u) }); return () => { alive = false } }, [clip.mediaId])
  const cues = clip.subtitles ?? []
  const current = cueAt(cues, pos)
  const save = (next: SubtitleCue[]) => store.setSubtitles(clip.id, next)
  const update = (id: number, patch: Partial<SubtitleCue>) => save(cues.map(c => (c.id === id ? { ...c, ...patch } : c)))
  const inKept = (c: SubtitleCue) => clip.segments.some(s => c.endMs > s.startMs && c.startMs < s.endMs)
  const play = (c: SubtitleCue) => {
    const v = ref.current
    if (!v) return
    v.currentTime = c.startMs / 1000; stopAt.current = c.endMs
    void v.play().catch(() => {})
  }
  const addHere = () => {
    const at = Math.round(pos / 100) * 100
    const next = cues.find(c => c.startMs > at)
    const end = Math.min(at + 2500, next ? next.startMs : at + 2500, clip.sourceDurationMs)
    if (end - at < 400) { store.toast('Pas de place ici : déplacez la lecture entre deux lignes.'); return }
    save([...cues, { id: nextId(), startMs: at, endMs: end, text: '' }])
  }

  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="subtitle-player">
        {url && <video ref={ref} src={url} controls playsInline preload="metadata"
          onTimeUpdate={e => {
            const t = e.currentTarget.currentTime * 1000
            setPos(t)
            if (stopAt.current != null && t >= stopAt.current) { e.currentTarget.pause(); stopAt.current = null }
          }} />}
        {current?.text.trim() && <div className="subtitle-live">{current.text}</div>}
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className={cues.length ? 'btn-outline' : 'btn'} disabled={busy} onClick={onTranscribe}>{cues.length ? 'Retranscrire cette vidéo' : 'Transcrire cette vidéo'}</button>
        {cues.some(c => c.text.trim()) && (
          <button className="btn-outline" disabled={busy || fixing} onClick={async () => {
            setFixing(true); setFixError(null)
            const before = new Map(cues.map(c => [c.id, c.text]))
            try {
              await fixWithClaude(project, clip)
              const now = store.get().project.clips.find(c => c.id === clip.id)?.subtitles ?? []
              setLastFix(new Set(now.filter(c => before.has(c.id) && before.get(c.id) !== c.text).map(c => c.id)))
            } catch (e) { setFixError(`Correction impossible : ${e instanceof Error ? e.message : String(e)}`) }
            finally { setFixing(false) }
          }}>{fixing ? 'Claude relit les sous-titres…' : 'Corriger les noms avec Claude'}</button>
        )}
        <button className="btn-outline" disabled={busy || !url} onClick={addHere}>Ajouter une ligne ici ({formatMs(pos)})</button>
        {cues.length > 0 && <button className="btn-text danger" disabled={busy} onClick={() => {
          const before = cues
          save([]); store.toast('Sous-titres effacés.', { label: 'Annuler', run: () => store.setSubtitles(clip.id, before) })
        }}>Tout effacer</button>}
      </div>
      {fixError && <div className="notice">{fixError}</div>}
      {cues.length > 0 && <span className="body-sm muted">
        Touchez l'heure d'une ligne pour l'écouter. « Corriger les noms avec Claude » s'appuie sur la fiche de l'article, les légendes et le
        générique (pensez à les remplir) ; les lignes modifiées sont surlignées, à vérifier.
      </span>}
      {cues.map(c => (
        <div key={c.id} className={`cue-row${current?.id === c.id ? ' current' : ''}${inKept(c) ? '' : ' cut'}${lastFix.has(c.id) ? ' fixed' : ''}`}>
          <button className="cue-time" onClick={() => play(c)} aria-label={`Écouter de ${formatMs(c.startMs)} à ${formatMs(c.endMs)}`}>
            <IcPlay size={14} /> {formatMs(c.startMs)} → {formatMs(c.endMs)}
          </button>
          <button className="icon-btn sm muted" aria-label="Supprimer cette ligne" onClick={() => save(cues.filter(x => x.id !== c.id))}><IcDelete size={18} /></button>
          <textarea className="textarea" rows={2} value={c.text} aria-label={`Sous-titre à ${formatMs(c.startMs)}`}
            placeholder={inKept(c) ? 'Texte du sous-titre' : ''} onChange={e => update(c.id, { text: e.target.value })} />
          {lastFix.has(c.id) && <span className="body-sm cue-note" style={{ color: 'var(--music)' }}>Corrigée par Claude</span>}
          {!inKept(c) && <span className="body-sm muted cue-note">Hors de la découpe : n'apparaîtra pas.</span>}
        </div>
      ))}
    </div>
  )
}
