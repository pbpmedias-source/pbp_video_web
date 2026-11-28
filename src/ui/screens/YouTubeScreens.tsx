// Publication sur YouTube : connexion, formulaire, envoi (portage de YouTubeScreens.kt).
import { useEffect, useState } from 'react'
import { formatShort } from '../../model/model'
import { store, useApp } from '../../store/app'
import { buildDescription } from '../../youtube/description'
import { connect, connectedEmail, describeAuthError, disconnect, getClientId, looksLikeClientId, prepareAuth, setClientId } from '../../youtube/auth'
import { cancelUpload, retryUpload, startUpload, useUploadState } from '../../youtube/upload'
import { Field, MediaThumbnail, Switch, TopBar } from '../components/common'
import { DEFAULT_GOOGLE_CLIENT_ID } from '../../config'
import { IcCheck, IcClose, IcCopy, IcYouTube } from '../icons'

// ---------------------------------------------------------------------------------------------
// 1. Connexion (première fois) — sur le web, il faut aussi l'ID client Google du site.
// ---------------------------------------------------------------------------------------------

export function YouTubeConnectScreen({ onBack, onConnected }: { onBack: () => void; onConnected: () => void }) {
  const [clientId, setClientIdText] = useState('')
  const [savedId, setSavedId] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState(connectedEmail())
  useEffect(() => { void getClientId().then(id => { setSavedId(id); setClientIdText(id ?? '') }); void prepareAuth() }, [])
  const idValid = looksLikeClientId(clientId)

  const login = async () => {
    setError(null); setWaiting(true)
    try {
      if (clientId.trim() !== savedId) { await setClientId(clientId.trim()); setSavedId(clientId.trim()) }
      const e = await connect()
      setEmail(e)
      onConnected()
    } catch (e) { setError(describeAuthError(e)) }
    finally { setWaiting(false) }
  }

  return (
    <div className="screen">
      <TopBar title="Publier sur YouTube" onBack={onBack} />
      <main className="content" style={{ gap: 20, paddingTop: 20 }}>
        <div style={{ alignSelf: 'center', width: 96, height: 96, borderRadius: 28, background: '#2A3550', color: 'var(--link)', display: 'grid', placeItems: 'center' }}><IcYouTube size={48} /></div>
        <div className="col center" style={{ alignItems: 'center', gap: 8 }}>
          <h1 className="headline-sm">Connectez votre chaîne</h1>
          <p className="body-md" style={{ color: '#C4CCD8', margin: 0 }}>Une seule fois : ensuite, vos montages partent sur YouTube directement depuis l'application.</p>
        </div>
        <div className="card column" style={{ padding: '6px 14px', gap: 0 }}>
          <PermissionRow icon={<IcCheck size={20} />} tint="var(--success)" text="Envoyer des vidéos sur votre chaîne" />
          <hr className="divider" style={{ background: 'var(--track)', margin: 0 }} />
          <PermissionRow icon={<IcClose size={20} />} tint="var(--muted)" text="Ne peut ni lire, ni modifier, ni supprimer vos vidéos existantes" />
          <hr className="divider" style={{ background: 'var(--track)', margin: 0 }} />
          <PermissionRow icon={<span aria-hidden style={{ fontSize: 16 }}>🔒</span>} tint="var(--muted)" text="Votre mot de passe reste chez Google, jamais dans l'application" />
        </div>
        {email && <div className="notice ok">Compte connecté : {email}. <button className="btn-text" onClick={onConnected}>Continuer</button></div>}
        {/* L'identifiant du client est intégré à l'appli : le champ ne sert qu'à le remplacer (autre projet Google). */}
        <details>
          <summary className="body-sm muted" style={{ cursor: 'pointer' }}>Paramètres avancés</summary>
          <div style={{ marginTop: 10 }}>
            <Field label="ID client Google (application Web)" id="client-id"
              helper={<>Déjà configuré pour Mon Montage : ne changez ce champ que pour utiliser un autre projet Google Cloud (origine autorisée : <b>{location.origin}</b>). Videz-le pour revenir à l'identifiant intégré.</>}>
              <input id="client-id" className="input" placeholder={DEFAULT_GOOGLE_CLIENT_ID} value={clientId === DEFAULT_GOOGLE_CLIENT_ID ? '' : clientId} onChange={e => setClientIdText(e.target.value || DEFAULT_GOOGLE_CLIENT_ID)} autoComplete="off" spellCheck={false} />
            </Field>
          </div>
        </details>
        {error && <p className="body-sm" style={{ color: 'var(--error)', margin: 0, overflowWrap: 'anywhere' }}>{error}</p>}
        <button className="btn lg block" disabled={waiting || !idValid} onClick={() => void login()}>{waiting ? 'Connexion…' : 'Se connecter avec Google'}</button>
        <p className="body-sm muted center" style={{ margin: 0 }}>Vous pourrez déconnecter le compte à tout moment, ici ou dans les réglages de votre compte Google.</p>
      </main>
    </div>
  )
}

function PermissionRow({ icon, tint, text }: { icon: React.ReactNode; tint: string; text: string }) {
  return <div className="row" style={{ minHeight: 48, padding: '6px 0' }}><span style={{ color: tint, display: 'grid', width: 20 }}>{icon}</span><span className="body-md">{text}</span></div>
}

// ---------------------------------------------------------------------------------------------
// 2. Formulaire de publication
// ---------------------------------------------------------------------------------------------

function toLocalInput(ms: number) {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0')
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` }
}

export function YouTubePublishScreen({ onBack, onChangeAccount, onPublished }: { onBack: () => void; onChangeAccount: () => void; onPublished: () => void }) {
  const project = useApp(s => s.project)
  const email = connectedEmail()
  const exp = project.lastExport
  const [title, setTitle] = useState(project.name.slice(0, 100))
  const [description, setDescription] = useState(() => buildDescription(project))
  const [scheduled, setScheduled] = useState(false)
  // Par défaut : demain à 18 h.
  const [scheduleAt, setScheduleAt] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(18, 0, 0, 0); return d.getTime() })
  const [privacy, setPrivacy] = useState('private')
  const [kids, setKids] = useState(false)
  const [wifiOnly, setWifiOnly] = useState(true)
  const [sending, setSending] = useState(false)
  useEffect(() => { void prepareAuth() }, [])
  const tooSoon = scheduleAt < Date.now() + 15 * 60_000
  const local = toLocalInput(scheduleAt)
  const setLocal = (date: string, time: string) => { const t = new Date(`${date}T${time}`).getTime(); if (!Number.isNaN(t)) setScheduleAt(t) }

  const publish = async () => {
    setSending(true)
    const publishAt = scheduled ? new Date(scheduleAt).toISOString() : null
    await startUpload(project.id, { title: title.trim(), description: description.trim(), privacy: scheduled ? 'private' : privacy, madeForKids: kids, publishAt }, { wifiOnly })
    setSending(false)
    onPublished()
  }

  const privacyOptions: [string, string][] = [['private', 'Privée'], ['unlisted', 'Non répertoriée'], ['public', 'Publique']]

  return (
    <div className="screen">
      <TopBar title="Publier sur YouTube" onBack={onBack} />
      <main className="content">
        <div className="card" style={{ padding: '8px 4px 8px 10px', borderRadius: 14 }}>
          <span style={{ width: 36, height: 36, borderRadius: 18, background: '#5A3422', color: '#FFC6A8', fontWeight: 700, display: 'grid', placeItems: 'center', flex: 'none' }}>{(email ?? '?').charAt(0).toUpperCase()}</span>
          <div className="col grow" style={{ gap: 0 }}>
            <span className="body-md semi ellipsis">{email ?? 'Compte Google'}</span>
            <span className="body-sm muted">Compte connecté</span>
          </div>
          <button className="btn-text" onClick={async () => { await disconnect(); onChangeAccount() }}>Changer</button>
        </div>

        {!exp ? (
          <>
            <p style={{ color: 'var(--error)', margin: 0 }}>Exportez d'abord la vidéo : c'est le MP4 exporté qui est envoyé.</p>
            <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={onBack}>Retour</button>
          </>
        ) : (
          <>
            <div className="row">
              <MediaThumbnail mediaId={exp.exportMediaId} isVideo width={120} height={68} />
              <div className="col" style={{ gap: 0 }}>
                <span className="body-sm semi ellipsis">{exp.fileName}</span>
                <span className="body-sm muted">{formatShort(exp.durationMs)} · 1080p · H.264</span>
                <span className="body-sm muted">Miniature : choisie par YouTube</span>
              </div>
            </div>
            <Field label={`Titre · ${title.length} / 100`} id="yt-title">
              <input id="yt-title" className="input" value={title} onChange={e => setTitle(e.target.value.slice(0, 100).replace(/[<>]/g, ''))} />
            </Field>
            <Field label="Description" id="yt-desc" helper="Pré-remplie : présentation, chapitres (légendes et intertitres) et crédits">
              <textarea id="yt-desc" className="textarea" rows={8} value={description} onChange={e => setDescription(e.target.value.slice(0, 5000).replace(/[<>]/g, ''))} />
            </Field>
            <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => setDescription(buildDescription(project))}>Régénérer depuis le projet</button>

            {/* Publication programmée */}
            <div className="toggle-row" style={{ minHeight: 52 }}>
              <div className="col grow" style={{ gap: 0 }}>
                <span>Programmer la publication</span>
                <span className="body-sm muted">Envoyée en privée, rendue publique à l'heure choisie</span>
              </div>
              <Switch label="Programmer la publication" checked={scheduled} onChange={setScheduled} />
            </div>
            {scheduled && (
              <>
                <div className="row" style={{ gap: 8 }}>
                  <input type="date" className="input grow" aria-label="Date de publication" value={local.date} onChange={e => setLocal(e.target.value, local.time)} />
                  <input type="time" className="input" style={{ width: 130 }} aria-label="Heure de publication" value={local.time} onChange={e => setLocal(local.date, e.target.value)} />
                </div>
                <span className="body-sm muted">{new Date(scheduleAt).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</span>
                {tooSoon && <span className="body-sm" style={{ color: 'var(--error)' }}>Choisissez une heure au moins 15 minutes plus tard.</span>}
              </>
            )}

            {!scheduled && (
              <>
                <span className="label-md muted">Visibilité</span>
                <div className="row" role="radiogroup" style={{ gap: 0, border: '1px solid var(--outline)', borderRadius: 999, overflow: 'hidden' }}>
                  {privacyOptions.map(([v, l], i) => (
                    <button key={v} role="radio" aria-checked={privacy === v} className="grow"
                      style={{ height: 40, border: 0, borderLeft: i ? '1px solid var(--outline)' : 0, padding: '0 4px', fontSize: 13, background: privacy === v ? 'var(--primary-container)' : 'transparent', color: privacy === v ? '#DCE6FF' : 'var(--ink)', fontWeight: 500 }}
                      onClick={() => setPrivacy(v)}>{l}</button>
                  ))}
                </div>
                <span className="body-sm muted">
                  {privacy === 'private' ? 'Privée : vous vérifiez sur YouTube avant de la rendre publique.'
                    : privacy === 'unlisted' ? 'Non répertoriée : visible seulement avec le lien.'
                      : 'Publique : visible par tous dès la fin du traitement par YouTube.'}
                </span>
              </>
            )}

            <span className="label-md muted">Public visé (obligatoire pour YouTube)</span>
            <div className="row" style={{ gap: 8 }}>
              {([[false, 'Pas pour les enfants'], [true, 'Conçue pour les enfants']] as const).map(([v, l]) => (
                <button key={l} onClick={() => setKids(v)} aria-pressed={kids === v} className="grow"
                  style={{ height: 44, borderRadius: 12, padding: '0 6px', fontSize: 13, fontWeight: 600, color: 'var(--ink)',
                    border: kids === v ? '2px solid var(--accent)' : '1px solid var(--outline)', background: kids === v ? 'var(--surface-high)' : 'transparent' }}>{l}</button>
              ))}
            </div>

            <div className="toggle-row" style={{ minHeight: 48 }}>
              <div className="col grow" style={{ gap: 0 }}>
                <span>Envoyer uniquement en Wi-Fi</span>
                <span className="body-sm muted">Respecté quand le navigateur indique le type de réseau (Chrome sur Android)</span>
              </div>
              <Switch label="Envoyer uniquement en Wi-Fi" checked={wifiOnly} onChange={setWifiOnly} />
            </div>

            <button className="btn lg block" disabled={sending || !title.trim() || (scheduled && tooSoon)} onClick={() => void publish()}>
              {scheduled ? 'Envoyer et programmer' : 'Publier'}
            </button>
          </>
        )}
      </main>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// 3. Envoi en cours / vidéo envoyée
// ---------------------------------------------------------------------------------------------

export function YouTubeUploadScreen({ onBack, onRetry }: { onBack: () => void; onRetry: () => void }) {
  const project = useApp(s => s.project)
  const state = useUploadState(project.id)

  if (state.kind === 'done') {
    const link = `https://youtu.be/${state.videoId}`
    return (
      <div className="screen">
        <TopBar title="Envoi sur YouTube" onBack={onBack} />
        <main className="content" style={{ alignItems: 'center', gap: 20, paddingTop: 32 }}>
          <div style={{ width: 88, height: 88, borderRadius: 44, background: '#163229', color: 'var(--success)', display: 'grid', placeItems: 'center' }}><IcCheck size={44} /></div>
          <h1 className="headline-sm">Vidéo envoyée !</h1>
          <p className="body-md center" style={{ color: '#C4CCD8', margin: 0, maxWidth: 480 }}>YouTube la traite encore quelques minutes : la haute définition peut apparaître un peu après.</p>
          <span className="body-sm muted">{link}</span>
          <div className="col" style={{ width: '100%', maxWidth: 520, gap: 12 }}>
            <a className="btn lg block" href={link} target="_blank" rel="noopener" style={{ textDecoration: 'none' }}>Ouvrir sur YouTube</a>
            <div className="grid-2">
              <button className="btn-outline" onClick={() => { void navigator.clipboard?.writeText(link).then(() => store.toast('Lien copié.'), () => store.toast(link)) }}><IcCopy size={18} /> Copier le lien</button>
              <button className="btn-outline" onClick={() => { if (navigator.share) void navigator.share({ url: link, title: project.name }).catch(() => {}); else void navigator.clipboard?.writeText(link).then(() => store.toast('Lien copié.')) }}>Partager</button>
            </div>
            <button className="btn-text" style={{ alignSelf: 'center' }} onClick={onBack}>Retour au montage</button>
          </div>
        </main>
      </div>
    )
  }

  if (state.kind === 'failed') {
    return (
      <div className="screen">
        <TopBar title="Envoi sur YouTube" onBack={onBack} />
        <main className="content" style={{ alignItems: 'center', gap: 16, paddingTop: 40 }}>
          <h2 className="title-md">L'envoi a échoué</h2>
          <p className="muted center" style={{ margin: 0, maxWidth: 520 }}>{state.message}</p>
          <div className="row wrap" style={{ justifyContent: 'center' }}>
            <button className="btn" onClick={() => void retryUpload(project.id)}>Reprendre</button>
            <button className="btn-outline" onClick={onRetry}>Modifier et relancer</button>
          </div>
          <button className="btn-text" onClick={onBack}>Retour au montage</button>
        </main>
      </div>
    )
  }

  const running = state.kind === 'running' ? state : null
  const fraction = running && running.total > 0 ? running.sent / running.total : null
  const r = 88, c = 2 * Math.PI * r
  return (
    <div className="screen">
      <TopBar title="Envoi sur YouTube" onBack={onBack} />
      <main className="content" style={{ alignItems: 'center', gap: 20, paddingTop: 24 }}>
        <div style={{ position: 'relative', width: 200, height: 200 }}>
          <svg width="200" height="200" viewBox="0 0 200 200" style={fraction === null ? { animation: 'spin 1.4s linear infinite' } : undefined}>
            <circle cx="100" cy="100" r={r} fill="none" stroke="var(--track)" strokeWidth="12" />
            <circle cx="100" cy="100" r={r} fill="none" stroke="var(--accent)" strokeWidth="12" strokeLinecap="round" strokeDasharray={c}
              strokeDashoffset={fraction === null ? c * 0.72 : c * (1 - fraction)} transform="rotate(-90 100 100)" />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            <span style={{ font: '700 48px/1 var(--font-title)' }}>{fraction !== null ? `${Math.floor(fraction * 100)} %` : '…'}</span>
            {running && running.total > 0 && <span className="body-sm muted" style={{ marginTop: 6 }}>{Math.floor(running.sent / 1e6)} / {Math.floor(running.total / 1e6)} Mo</span>}
          </div>
        </div>
        <span className="title-md center">« {project.name} »</span>
        {state.kind === 'waitingNetwork' && <span className="body-sm muted">En attente du réseau (Wi-Fi si demandé)…</span>}
        {state.kind === 'idle' && <span className="body-sm muted">Préparation de l'envoi…</span>}
        <div className="card" style={{ padding: 14, borderRadius: 14, alignItems: 'flex-start', maxWidth: 520 }}>
          <span style={{ color: 'var(--link)', fontWeight: 700 }} aria-hidden>i</span>
          <span className="body-sm" style={{ color: '#C4CCD8' }}>
            L'envoi continue pendant que vous montez, tant que cette page reste ouverte. En cas de coupure réseau, il reprend là où il s'était arrêté ; si la page est fermée, il reprend à la prochaine ouverture.
          </span>
        </div>
        <div className="col" style={{ width: '100%', maxWidth: 520, gap: 8 }}>
          <button className="btn-outline block" onClick={onBack}>Continuer à monter pendant l'envoi</button>
          <button className="btn-text danger" style={{ alignSelf: 'center' }} onClick={() => { void cancelUpload(project.id); onBack() }}>Annuler l'envoi</button>
        </div>
      </main>
    </div>
  )
}
