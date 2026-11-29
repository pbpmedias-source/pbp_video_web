// Onglet « Article » d'un projet : fiche d'informations pour l'article du site, pré-remplie avec le montage,
// envoyée dans Google Drive (JSON pour la rédaction automatique + Google Doc lisible) ou copiée pour une IA.
import { useEffect, useState } from 'react'
import type { ArticleBrief, BriefPerson, BriefQuote, GalleryPhoto } from '../../article/brief'
import { WRITER_PROFILES, ARTICLE_FORMATS, ARTICLE_LENGTHS, MAX_GALLERY, briefMarkdown, missingFields, prefillBrief, refreshBrief } from '../../article/brief'
import { isCarton, isVideo, nextId } from '../../model/model'
import { store, useApp } from '../../store/app'
import { describeDriveError, docUrl, folderUrl } from '../../google/drive'
import { importGalleryFiles, sendBriefWithGallery } from '../../article/send'
import { prepareAuth } from '../../youtube/auth'
import type { RedactionConfig } from '../../automation/redaction'
import { getRedactionConfig } from '../../automation/redaction'
import type { PipelineProgress, PipelineStep } from '../../article/pipeline'
import { needsYouTube, NeedsAuth, runPipeline } from '../../article/pipeline'
import { AuthError, connect, connectedEmail, describeAuthError, getAccessToken, hasYouTubeToken } from '../../youtube/auth'
import { driveToken, hasDriveToken } from '../../google/drive'
import { BottomSheet, Field, FilePickButton, MediaThumbnail, TopBar } from '../components/common'
import { IcAdd, IcCheck, IcClose, IcCopy, IcDelete, IcImage, IcStar } from '../icons'

export function ArticleScreen({ onBack }: { onBack: () => void }) {
  const project = useApp(s => s.project)
  // Première ouverture : fiche pré-remplie ; ensuite, on complète avec les nouveautés du montage.
  useEffect(() => {
    store.setArticle(project.article ? refreshBrief(project.article, project) : prefillBrief(project))
    void prepareAuth()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const b = project.article
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showMissing, setShowMissing] = useState(false)
  const [config, setConfig] = useState<RedactionConfig | null>(null)
  const [progress, setProgress] = useState<PipelineProgress | null>(null)
  const [awaitingAuth, setAwaitingAuth] = useState<null | 'youtube' | 'drive'>(null)
  const [showSetup, setShowSetup] = useState(false)
  const redacting = progress !== null
  useEffect(() => { void getRedactionConfig().then(setConfig) }, [])
  // Fermer la page interromprait l'export, l'envoi YouTube ou la rédaction : le navigateur demande confirmation.
  useEffect(() => {
    if (!progress) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [progress])
  if (!b) return null
  const set = (patch: Partial<ArticleBrief>) => store.setArticle({ ...b, ...patch })
  const missing = missingFields(b)

  /** Envoie (ou met à jour) la fiche dans Drive ; renvoie la fiche à jour, ou null en cas d'erreur. */
  const pushToDrive = async (): Promise<ArticleBrief | null> => {
    setShowMissing(true)
    if (missing.length) { setError(`À compléter avant l'envoi : ${missing.join(' et ')}.`); return null }
    setError(null)
    try {
      const next = await sendBriefWithGallery(b, project)
      store.setArticle(next)
      return next
    } catch (e) { setError(describeDriveError(e)); return null }
  }
  const send = async () => {
    setSending(true)
    try { if (await pushToDrive()) store.toast('Fiche envoyée dans Google Drive.') } finally { setSending(false) }
  }
  /**
   * Chaîne complète : export et envoi YouTube (non répertoriée) si besoin, lien dans la fiche, fiche dans Drive,
   * rédaction et brouillon WordPress. La première autorisation Google manquante est demandée tout de suite
   * (le navigateur n'en accepte qu'une par appui) ; une autre éventuelle le sera par « Autoriser … et continuer ».
   */
  const redact = async (authFirst?: 'youtube' | 'drive') => {
    if (!config) return
    setShowMissing(true)
    if (missing.length) { setError(`À compléter avant la rédaction : ${missing.join(' et ')}.`); return }
    setError(null); setAwaitingAuth(null)
    setProgress({ step: needsYouTube() ? (project.lastExport ? 'youtube' : 'export') : 'drive', pct: null })
    try {
      // Une seule fenêtre Google par appui : celle dont la chaîne aura besoin en premier.
      const first = authFirst ?? (needsYouTube() && !hasYouTubeToken() ? 'youtube' : !hasDriveToken() ? 'drive' : null)
      if (first === 'youtube') { if (connectedEmail()) await getAccessToken(true); else await connect() }
      if (first === 'drive') await driveToken()
      const r = await runPipeline(config, setProgress)
      store.toast(r.wpEditUrl ? 'Vidéo sur YouTube et brouillon créé dans WordPress.' : 'Article rédigé dans Google Drive.')
    } catch (e) {
      if (e instanceof NeedsAuth) setAwaitingAuth(e.service)
      else setError(e instanceof AuthError ? describeAuthError(e) : e instanceof Error ? e.message : String(e))
    } finally { setProgress(null) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(briefMarkdown(b, project)); store.toast('Fiche copiée : collez-la dans votre IA.') }
    catch { store.toast('Copie impossible dans ce navigateur.') }
  }

  return (
    <div className="screen">
      <TopBar wide title="Fiche article" subtitle="Informations pour l'article du site, rédigé par l'IA" onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col" style={{ gap: 12 }}>
            <p className="body-sm muted" style={{ margin: 0 }}>
              Pré-remplie avec le montage (générique, légendes, citations, vidéo YouTube). L'IA n'utilise que ce qui est écrit ici : soyez précis sur les faits, les noms et les chiffres.
            </p>
            <h2 className="title-md">L'essentiel</h2>
            <TextInput label="Sujet (titre provisoire) *" value={b.subject} invalid={showMissing && !b.subject.trim()} onChange={v => set({ subject: v })} />
            <TextInput label="Angle : le message principal de l'article" value={b.angle} onChange={v => set({ angle: v })} />
            <TextArea label="Faits essentiels * (qui, quoi, quand, où, pourquoi, comment)" rows={6} value={b.facts} invalid={showMissing && !b.facts.trim()} onChange={v => set({ facts: v })}
              helper="Une information par ligne suffit, inutile de rédiger." />
            <div className="grid-2" style={{ gap: 8 }}>
              <TextInput label="Date" value={b.date} onChange={v => set({ date: v })} />
              <TextInput label="Lieu" value={b.place} onChange={v => set({ place: v })} />
            </div>

            <h2 className="title-md" style={{ marginTop: 8 }}>Personnes</h2>
            {b.people.map(x => <PersonCard key={x.id} person={x} onChange={u => set({ people: b.people.map(p => (p.id === u.id ? u : p)) })} onDelete={() => set({ people: b.people.filter(p => p.id !== x.id) })} />)}
            <button className="btn-outline block" style={{ height: 44 }} onClick={() => set({ people: [...b.people, { id: nextId(), name: '', role: '', says: '' }] })}><IcAdd size={18} /> Ajouter une personne</button>

            <h2 className="title-md" style={{ marginTop: 8 }}>Citations exactes</h2>
            {b.quotes.length === 0 && <p className="body-sm muted" style={{ margin: 0 }}>Les cartons « citation » du montage apparaissent ici automatiquement.</p>}
            {b.quotes.map(x => <QuoteCard key={x.id} quote={x} onChange={u => set({ quotes: b.quotes.map(q => (q.id === u.id ? u : q)) })} onDelete={() => set({ quotes: b.quotes.filter(q => q.id !== x.id) })} />)}
            <button className="btn-outline block" style={{ height: 44 }} onClick={() => set({ quotes: [...b.quotes, { id: nextId(), text: '', author: '' }] })}><IcAdd size={18} /> Ajouter une citation</button>

            <h2 className="title-md" style={{ marginTop: 8 }}>Pour aller plus loin</h2>
            <TextArea label="Contexte, historique, chiffres" rows={4} value={b.context} onChange={v => set({ context: v })} />
            <TextArea label="Sources et liens (un par ligne)" rows={3} value={b.sources} onChange={v => set({ sources: v })} />

            <GallerySection brief={b} onChange={set} />
          </section>

          <section className="col sticky" style={{ gap: 12 }}>
            <h2 className="title-md">Publication</h2>
            <Field label="Format de l'article" id="art-format">
              <select id="art-format" className="select" value={b.format} onChange={e => set({ format: e.target.value as ArticleBrief['format'] })}>
                {ARTICLE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </Field>
            <div className="chips" role="radiogroup" aria-label="Longueur">
              {ARTICLE_LENGTHS.map(l => <button key={l.id} role="radio" aria-checked={b.length === l.id} className={`chip${b.length === l.id ? ' sel' : ''}`} onClick={() => set({ length: l.id })}>{l.label}</button>)}
            </div>
            <div className="grid-2" style={{ gap: 8 }}>
              <TextInput label="Catégorie WordPress" value={b.category} onChange={v => set({ category: v })} />
              <TextInput label="Signature" value={b.author} onChange={v => set({ author: v })} />
            </div>
            <TextInput label="Étiquettes (séparées par des virgules)" value={b.keywords} onChange={v => set({ keywords: v })} />
            <TextInput label="Vidéo à intégrer (lien YouTube)" value={b.videoUrl} onChange={v => set({ videoUrl: v })} />
            <TextArea label="Consignes pour l'IA (facultatif)" rows={3} value={b.instructions} onChange={v => set({ instructions: v })}
              helper="Ex. : ton chaleureux, mettre en avant l'association, finir par les horaires d'ouverture." />

            <span className="field-label">Profil de rédaction</span>
            <div className="chips" role="radiogroup" aria-label="Profil de rédaction">
              {WRITER_PROFILES.map(w => (
                <button key={w.id} role="radio" aria-checked={(b.writer ?? 'auto') === w.id} title={w.description}
                  className={`chip${(b.writer ?? 'auto') === w.id ? ' sel' : ''}`} onClick={() => set({ writer: w.id })}>{w.label}</button>
              ))}
            </div>
            <span className="body-sm muted">{WRITER_PROFILES.find(w => w.id === (b.writer ?? 'auto'))!.description}.</span>

            {error && <div className="notice">{error}</div>}
            {b.redaction && (
              <div className="notice ok" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span><b>Article rédigé</b> ({b.redaction.profile}) le {new Date(b.redaction.at).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} : « {b.redaction.title} »</span>
                <span>
                  {b.redaction.wpEditUrl && <><a href={b.redaction.wpEditUrl} target="_blank" rel="noopener">Ouvrir le brouillon WordPress</a> · </>}
                  <a href={b.redaction.docUrl} target="_blank" rel="noopener">Article (Google Doc)</a>
                </span>
                {b.redaction.wpError && <span style={{ color: '#FFD2AE' }}>WordPress : {b.redaction.wpError}</span>}
                {b.redaction.ytUpdated && <span>Vidéo YouTube mise à jour : titre de l'article, chapô en description.</span>}
                {b.redaction.ytError && <span style={{ color: '#FFD2AE' }}>YouTube : {b.redaction.ytError}</span>}
                {b.redaction.missing.length > 0 && <span>À compléter avant publication : {b.redaction.missing.join(' ; ')}</span>}
              </div>
            )}
            {b.drive && (
              <div className="notice ok">
                Envoyée le {new Date(b.drive.sentAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}, statut « à rédiger ».{' '}
                <a href={docUrl(b.drive.docId)} target="_blank" rel="noopener">Ouvrir la fiche</a> · <a href={folderUrl(b.drive.folderId)} target="_blank" rel="noopener">Dossier Drive</a>
              </div>
            )}
            {config ? (
              <>
                {awaitingAuth ? (
                  <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span>{awaitingAuth === 'youtube' ? "Une autorisation YouTube est nécessaire pour envoyer la vidéo." : 'Une autorisation Google Drive est nécessaire pour envoyer la fiche.'} La suite reprend automatiquement.</span>
                    <button className="btn block" onClick={() => void redact(awaitingAuth)}>{awaitingAuth === 'youtube' ? 'Autoriser YouTube et continuer' : 'Autoriser Google Drive et continuer'}</button>
                  </div>
                ) : (
                  <button className="btn lg block" disabled={redacting || sending} onClick={() => void redact()}>
                    {redacting ? 'Traitement en cours…' : b.redaction ? "Rédiger à nouveau l'article (brouillon WordPress)" : needsYouTube() ? 'Publier sur YouTube, puis rédiger l\'article' : "Rédiger l'article et créer le brouillon WordPress"}
                  </button>
                )}
                {!redacting && !awaitingAuth && needsYouTube() && (
                  <span className="body-sm muted">La vidéo sera {project.lastExport ? '' : 'exportée puis '}envoyée sur YouTube en non répertoriée ; son lien sera intégré à l'article.</span>
                )}
                {progress && <PipelineSteps progress={progress} withYouTube={progress.step === 'export' || progress.step === 'youtube' || !!project.youtube} withExport={progress.step === 'export'} />}
                <button className="btn-outline block" disabled={sending || !!redacting} onClick={() => void send()}>
                  {sending ? 'Envoi…' : b.drive ? <><IcCheck size={18} /> Mettre à jour la fiche dans Google Drive</> : 'Envoyer seulement la fiche dans Google Drive'}
                </button>
              </>
            ) : (
              <>
                {/* Bouton toujours visible : s'il manque la configuration, il explique quoi faire. */}
                <button className="btn lg block" onClick={() => setShowSetup(true)}>
                  {needsYouTube() ? "Publier sur YouTube, puis rédiger l'article" : "Rédiger l'article et créer le brouillon WordPress"}
                </button>
                {showSetup && (
                  <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <b>Rédaction automatique pas encore reliée à l'appli.</b>
                    <span>1. Mettez en place le programme Google Apps Script (guide « automation/README.md » du dépôt pbp_video_web : clé Claude, WordPress, déploiement).</span>
                    <span>2. Puis dans Mes projets › Réglages généraux › <b>Rédaction automatique</b> : collez l'adresse du programme et la clé, et touchez « Enregistrer et tester ».</span>
                    <span>Le bouton lancera ensuite tout : vidéo sur YouTube, fiche dans Drive, article et brouillon WordPress.</span>
                  </div>
                )}
                <button className="btn-outline block" disabled={sending} onClick={() => void send()}>
                  {sending ? 'Envoi…' : b.drive ? <><IcCheck size={18} /> Mettre à jour la fiche dans Google Drive</> : 'Envoyer seulement la fiche dans Google Drive'}
                </button>
              </>
            )}
            <button className="btn-outline block" onClick={() => void copy()}><IcCopy size={18} /> Copier la fiche (pour coller dans une IA)</button>
            <p className="body-sm muted" style={{ margin: 0 }}>
              Dans le dossier « Mon Montage – Articles » : un fichier .json lu par la rédaction automatique, et un Google Doc lisible. Un nouvel envoi met à jour les mêmes fichiers.
            </p>
          </section>
        </div>
      </main>
    </div>
  )
}

function TextInput({ label, value, onChange, invalid }: { label: string; value: string; onChange: (v: string) => void; invalid?: boolean }) {
  const id = `a-${label.replace(/\W+/g, '-').slice(0, 30)}`
  return (
    <Field label={label} id={id}>
      <input id={id} className="input" value={value} onChange={e => onChange(e.target.value)} style={invalid ? { borderColor: 'var(--error)' } : undefined} />
    </Field>
  )
}

function TextArea({ label, value, onChange, rows, helper, invalid }: { label: string; value: string; onChange: (v: string) => void; rows: number; helper?: string; invalid?: boolean }) {
  const id = `a-${label.replace(/\W+/g, '-').slice(0, 30)}`
  return (
    <Field label={label} id={id} helper={helper}>
      <textarea id={id} className="textarea" rows={rows} value={value} onChange={e => onChange(e.target.value)} style={invalid ? { borderColor: 'var(--error)' } : undefined} />
    </Field>
  )
}

function PersonCard({ person, onChange, onDelete }: { person: BriefPerson; onChange: (p: BriefPerson) => void; onDelete: () => void }) {
  return (
    <div className="card outlined column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <div className="grid-2" style={{ gap: 8 }}>
        <TextInput label="Nom" value={person.name} onChange={v => onChange({ ...person, name: v })} />
        <TextInput label="Fonction" value={person.role} onChange={v => onChange({ ...person, role: v })} />
      </div>
      <TextArea label="Ce qu'elle dit ou fait (résumé)" rows={2} value={person.says} onChange={v => onChange({ ...person, says: v })} />
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={onDelete}><IcDelete size={18} /> Retirer</button>
    </div>
  )
}

function QuoteCard({ quote, onChange, onDelete }: { quote: BriefQuote; onChange: (q: BriefQuote) => void; onDelete: () => void }) {
  return (
    <div className="card outlined column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <TextArea label="Citation, mot pour mot" rows={2} value={quote.text} onChange={v => onChange({ ...quote, text: v })} />
      <TextInput label="Auteur" value={quote.author} onChange={v => onChange({ ...quote, author: v })} />
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={onDelete}><IcDelete size={18} /> Retirer</button>
    </div>
  )
}

const STEP_LABELS: Record<PipelineStep, string> = {
  export: 'Export de la vidéo (1080p)',
  youtube: 'Envoi sur YouTube (non répertoriée)',
  drive: 'Fiche et lien vidéo dans Google Drive',
  writing: 'Rédaction par Claude et brouillon WordPress',
}

/** Étapes de la chaîne, avec la progression de l'étape en cours. */
function PipelineSteps({ progress, withYouTube, withExport }: { progress: PipelineProgress; withYouTube: boolean; withExport: boolean }) {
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
              <span className="body-md grow" style={{ color: status === 0 ? 'var(--muted)' : 'var(--ink)', fontWeight: status === 1 ? 600 : 400 }}>{STEP_LABELS[st]}</span>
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

/**
 * Galerie photo en fin d'article : photos du montage et/ou autres photos, dans l'ordre (la première sert d'image à la une).
 * Les légendes et textes alternatifs sont rédigés par Claude d'après les photos.
 */
function GallerySection({ brief, onChange }: { brief: ArticleBrief; onChange: (p: Partial<ArticleBrief>) => void }) {
  const project = useApp(s => s.project)
  const gallery = brief.gallery ?? []
  const [picking, setPicking] = useState(false)
  const [importing, setImporting] = useState(false)
  const montagePhotos = project.clips.filter(c => !isVideo(c) && !isCarton(c))
  const inGallery = new Set(gallery.map(g => g.mediaId))
  const room = MAX_GALLERY - gallery.length
  const setGallery = (g: GalleryPhoto[]) => onChange({ gallery: g })
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= gallery.length) return
    const g = [...gallery]; const [x] = g.splice(i, 1); g.splice(j, 0, x); setGallery(g)
  }
  const toggle = (mediaId: string, name: string) => {
    if (inGallery.has(mediaId)) setGallery(gallery.filter(g => g.mediaId !== mediaId))
    else if (room > 0) setGallery([...gallery, { id: nextId(), mediaId, name }])
  }
  const addFiles = async (files: File[]) => {
    setImporting(true)
    try {
      const { added, refused } = await importGalleryFiles(files, room)
      setGallery([...(brief.gallery ?? []), ...added])
      if (refused.length) store.toast(`Non ajoutées : ${refused.join(', ')}.`)
    } finally { setImporting(false) }
  }
  return (
    <>
      <h2 className="title-md" style={{ marginTop: 8 }}>Galerie photo</h2>
      <p className="body-sm muted" style={{ margin: 0 }}>
        Publiée en fin d'article ; la première photo devient l'image à la une. Les légendes sont rédigées par Claude d'après les photos. {gallery.length}/{MAX_GALLERY}.
      </p>
      {gallery.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
          {gallery.map((g, i) => (
            <div key={g.id} className="col" style={{ gap: 4 }}>
              <div style={{ position: 'relative', aspectRatio: '4/3' }}>
                <MediaThumbnail mediaId={g.mediaId} isVideo={false} width="100%" height="100%" />
                {i === 0 && <span className="badge" style={{ position: 'absolute', left: 4, top: 4, background: '#000000A0', color: '#fff' }}><IcStar size={11} /> À la une</span>}
                <button className="icon-btn sm" aria-label={`Retirer ${g.name}`} onClick={() => setGallery(gallery.filter(x => x.id !== g.id))}
                  style={{ position: 'absolute', right: 2, top: 2, width: 28, height: 28, background: '#000000A0', color: '#fff' }}><IcClose size={16} /></button>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 0 }}>
                <button className="icon-btn sm muted" disabled={i === 0} aria-label="Avant" onClick={() => move(i, -1)}>‹</button>
                <span className="label-sm muted">{i + 1}</span>
                <button className="icon-btn sm muted" disabled={i === gallery.length - 1} aria-label="Après" onClick={() => move(i, 1)}>›</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="grid-2">
        <button className="btn-outline" style={{ height: 44 }} disabled={room <= 0 || montagePhotos.length === 0} onClick={() => setPicking(true)}>
          <IcImage size={18} /> Photos du montage
        </button>
        <FilePickButton className="btn-outline" accept="image/*" multiple onFiles={f => void addFiles(f)}>
          <IcAdd size={18} /> {importing ? 'Ajout…' : 'Autres photos'}
        </FilePickButton>
      </div>
      {montagePhotos.length === 0 && <span className="body-sm muted">Aucune photo dans le montage : utilisez « Autres photos ».</span>}
      <Field label="Crédit photo (facultatif)" id="photo-credit">
        <input id="photo-credit" className="input" placeholder="Photos : Prénom Nom" value={brief.photoCredit ?? ''} onChange={e => onChange({ photoCredit: e.target.value.slice(0, 80) })} />
      </Field>
      {picking && (
        <BottomSheet onDismiss={() => setPicking(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 4px' }}>Photos du montage</h2>
          <p className="body-sm muted" style={{ margin: '0 8px 10px' }}>Touchez une photo pour l'ajouter ou la retirer de la galerie.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8, maxHeight: '55vh', overflowY: 'auto', padding: '0 4px' }}>
            {montagePhotos.map(c => {
              const sel = inGallery.has(c.mediaId)
              return (
                <button key={c.id} onClick={() => toggle(c.mediaId, c.displayName)} aria-pressed={sel}
                  style={{ position: 'relative', aspectRatio: '4/3', padding: 0, border: sel ? '3px solid var(--accent)' : '1px solid var(--outline)', borderRadius: 12, overflow: 'hidden', background: 'none' }}>
                  <MediaThumbnail mediaId={c.mediaId} isVideo={false} width="100%" height="100%" radius={0} />
                  {sel && <span style={{ position: 'absolute', right: 4, top: 4, width: 24, height: 24, borderRadius: 12, background: 'var(--accent)', color: 'var(--on-accent)', display: 'grid', placeItems: 'center' }}><IcCheck size={14} /></span>}
                </button>
              )
            })}
          </div>
          <button className="btn block" style={{ marginTop: 14 }} onClick={() => setPicking(false)}>Terminé</button>
        </BottomSheet>
      )}
    </>
  )
}
