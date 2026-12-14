// Écran d'ouverture « Mes projets » et bibliothèque (portage de ProjectsScreen.kt et LibraryScreen.kt).
import { useEffect, useMemo, useState } from 'react'
import { brandingDefaultKit, formatShort } from '../../model/model'
import type { ProjectSummary } from '../../store/app'
import { store, useApp } from '../../store/app'
import { BottomSheet, Dialog, DurationBadge, IconTile, MediaThumbnail, RenameDialog, SheetAction, TopBar, relative, useNow } from '../components/common'
import { BackupPanel, RestoreButton, taille } from '../components/backup'
import type { Submission } from '../../collab/submissions'
import { downloadSubmission, importSubmission, pendingSubmissions } from '../../collab/submissions'
import { IcAdd, IcCheck, IcDelete, IcDownload, IcEdit, IcGrid, IcLines, IcList, IcMore, IcSearch, IcSettings, IcTransition, IcWarning, IcYouTube } from '../icons'
import { useKeepAwake } from '../components/keepAwake'

const RECENT_COUNT = 4

export function ProjectsScreen({ onOpen, onSettings, onLibrary, onYouTube, onAssistant }: { onOpen: () => void; onSettings: () => void; onLibrary: () => void; onYouTube: () => void; onAssistant: () => void }) {
  const projects = useApp(s => s.projects)
  const role = useApp(s => s.role)
  const account = useApp(s => s.account)
  const branding = useApp(s => s.branding)
  const ready = useApp(s => s.ready)
  const [menuFor, setMenuFor] = useState<ProjectSummary | null>(null)
  useNow()
  useEffect(() => { void store.refreshProjects() }, [])
  const recents = projects.slice(0, RECENT_COUNT)

  return (
    <div className="screen">
      <main className="content projects" style={{ paddingTop: 'calc(20px + var(--safe-top))' }}>
        <div className="col" style={{ padding: '0 4px', gap: 4 }}>
          <h1 className="headline-md">Mes projets</h1>
          <span className="body-sm muted">
            {projects.length === 0 ? "Aucun montage pour l'instant" : `${projects.length} montage(s) · enregistrés sur cet appareil`}
          </span>
          {account && <span className="label-md muted">{account.name} · {role === 'owner' ? 'Owner' : 'Reporter'}</span>}
        </div>
        {role === 'owner' && <PendingSubmissions onOpen={onOpen} />}
        <button className="btn lg block" onClick={() => { store.newProject(); store.startAssistant(); onAssistant() }} disabled={!ready}>
          <IcAdd /> Nouveau projet avec l'assistant
        </button>
        <button className="btn-outline block" onClick={() => { store.newProject(); onOpen() }} disabled={!ready}>
          Nouveau projet sans assistant
        </button>
        {projects.length > 0 && (
          <div className="row" style={{ padding: '4px 0 0 4px' }}>
            <span className="label-lg muted grow">Derniers projets créés</span>
            <button className="btn-text" onClick={onLibrary}>Tout voir ({projects.length})</button>
          </div>
        )}
        <div className="project-list">
          {recents.map(p => (
            <ProjectCard key={p.id} p={p} onOpen={async () => { if (await store.openProject(p.id)) onOpen() }} onMenu={() => setMenuFor(p)} />
          ))}
        </div>
        {projects.length > 0 && (
          <button className="btn-outline block" onClick={onLibrary}>Toute la bibliothèque · {projects.length} projet(s)</button>
        )}
        <RestoreButton className="btn-outline block"><IcAdd size={18} /> Importer un projet (fichier .monmontage)</RestoreButton>
        <button className="card outlined" onClick={onSettings} style={{ marginTop: 8 }}>
          <IconTile icon={<IcSettings size={20} />} bg="var(--title-bg)" tint="var(--link)" />
          <div className="col grow">
            <span className="body-lg semi">Réglages généraux</span>
            <span className="body-sm muted ellipsis">
              Charte par défaut : {branding.kits.length ? brandingDefaultKit(branding).name : '…'} · {branding.kits.length} charte(s)
            </span>
          </div>
          <span className="label-lg link">Modifier</span>
        </button>
      </main>
      <ProjectMenus menuFor={menuFor} onDismiss={() => setMenuFor(null)} onOpen={onOpen} onYouTube={role === 'owner' ? onYouTube : undefined} onAssistant={onAssistant} />
    </div>
  )
}

function statusText(p: ProjectSummary) {
  if (p.youtube) return `Publié ${relative(p.youtube.publishedAt)}`
  if (p.lastExport) return `Exporté ${relative(p.lastExport.exportedAt)}`
  return `Modifié ${relative(p.updatedAt)}`
}

export function StatusBadge({ p }: { p: ProjectSummary }) {
  let bg: string, fg: string, label: string, icon: React.ReactNode = null
  if (p.missingMedia > 0) { bg = '#3A2614'; fg = '#FFB27A'; label = `${p.missingMedia} média(s) introuvable(s)`; icon = <IcWarning size={12} /> }
  else if (p.youtube) { bg = '#2A3550'; fg = '#DCE6FF'; label = 'Sur YouTube'; icon = <IcYouTube size={12} /> }
  else if (p.lastExport) { bg = '#163229'; fg = 'var(--success)'; label = 'Exporté' }
  else { bg = 'var(--track)'; fg = '#C4CCD8'; label = 'Brouillon' }
  return <span className="badge" style={{ background: bg, color: fg }}>{icon}{label}</span>
}

export function ProjectCard({ p, onOpen, onMenu }: { p: ProjectSummary; onOpen: () => void; onMenu: () => void }) {
  return (
    <div className="card clickable" style={{ padding: '10px 4px 10px 10px', cursor: 'pointer' }} onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onOpen() }} aria-label={`Ouvrir ${p.name}`}>
      {p.firstClip
        ? <MediaThumbnail mediaId={p.firstClip.mediaId} isVideo={p.firstClip.isVideo} width={104} height={58}><DurationBadge text={formatShort(p.durationMs)} /></MediaThumbnail>
        : <div className="thumb" style={{ width: 104, height: 58 }}><DurationBadge text={formatShort(p.durationMs)} /></div>}
      <div className="col grow" style={{ gap: 5 }}>
        <span className="body-lg semi ellipsis">{p.name}</span>
        <span className="body-sm muted">{statusText(p)}</span>
        <StatusBadge p={p} />
      </div>
      <button className="icon-btn muted" onClick={e => { e.stopPropagation(); onMenu() }} aria-label={`Options du projet ${p.name}`}><IcMore /></button>
    </div>
  )
}

function GridProjectCard({ p, onOpen, onMenu }: { p: ProjectSummary; onOpen: () => void; onMenu: () => void }) {
  return (
    <div className="card clickable column" style={{ padding: 8, gap: 6, borderRadius: 14, cursor: 'pointer' }} onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onOpen() }} aria-label={`Ouvrir ${p.name}`}>
      <div style={{ width: '100%', aspectRatio: '16/9' }}>
        {p.firstClip
          ? <MediaThumbnail mediaId={p.firstClip.mediaId} isVideo={p.firstClip.isVideo} width="100%" height="100%" radius={9}><DurationBadge text={formatShort(p.durationMs)} /></MediaThumbnail>
          : <div className="thumb" style={{ width: '100%', height: '100%', borderRadius: 9 }}><DurationBadge text={formatShort(p.durationMs)} /></div>}
      </div>
      <div className="row top" style={{ gap: 4 }}>
        <div className="col grow" style={{ gap: 4 }}>
          <span className="body-md semi ellipsis">{p.name}</span>
          <span className="label-sm muted ellipsis">{statusText(p)}</span>
          <StatusBadge p={p} />
        </div>
        <button className="icon-btn sm muted" onClick={e => { e.stopPropagation(); onMenu() }} aria-label={`Options du projet ${p.name}`}><IcMore /></button>
      </div>
    </div>
  )
}

/** Options d'un projet (ouvrir, renommer, dupliquer, supprimer) : utilisées par l'accueil et la bibliothèque. */
export function ProjectMenus({ menuFor, onDismiss, onOpen, onYouTube, onAssistant }: { menuFor: ProjectSummary | null; onDismiss: () => void; onOpen: () => void; onYouTube?: () => void; onAssistant?: () => void }) {
  const [renameFor, setRenameFor] = useState<ProjectSummary | null>(null)
  const [deleteFor, setDeleteFor] = useState<ProjectSummary | null>(null)
  const [backupFor, setBackupFor] = useState<ProjectSummary | null>(null)
  const p = menuFor
  return (
    <>
      {p && (
        <BottomSheet onDismiss={onDismiss}>
          <div className="row" style={{ padding: '0 4px 12px' }}>
            {p.firstClip ? <MediaThumbnail mediaId={p.firstClip.mediaId} isVideo={p.firstClip.isVideo} width={72} height={40} /> : <div className="thumb" style={{ width: 72, height: 40 }} />}
            <div className="col">
              <span className="title-md">{p.name}</span>
              <span className="body-sm muted">{formatShort(p.durationMs)} · {p.clipCount} média(s) · {relative(p.updatedAt)}</span>
            </div>
          </div>
          <SheetAction icon={<IcLines size={20} />} label="Ouvrir le montage" onClick={async () => { onDismiss(); if (await store.openProject(p.id)) onOpen() }} />
          {onAssistant && <SheetAction icon={<IcCheck size={20} />} label="Ouvrir avec l'assistant de publication" onClick={async () => { onDismiss(); if (await store.openProject(p.id)) onAssistant() }} />}
          {onYouTube && p.clipCount > 0 && (
            <SheetAction icon={<IcYouTube size={20} />} label={p.lastExport ? 'Publier sur YouTube' : 'Exporter et publier sur YouTube'}
              onClick={async () => { onDismiss(); if (await store.openProject(p.id)) onYouTube() }} />
          )}
          <SheetAction icon={<IcEdit size={20} />} label="Renommer" onClick={() => { onDismiss(); setRenameFor(p) }} />
          <SheetAction icon={<IcTransition size={20} />} label="Dupliquer" onClick={() => { onDismiss(); void store.duplicateProject(p.id) }} />
          <SheetAction icon={<IcDownload size={20} />} label="Sauvegarder ce projet (fichier)" onClick={() => { onDismiss(); setBackupFor(p) }} />
          <hr className="divider" />
          <SheetAction icon={<IcDelete size={20} />} label="Supprimer le projet" danger onClick={() => { onDismiss(); setDeleteFor(p) }} />
        </BottomSheet>
      )}
      {backupFor && (
        <BottomSheet onDismiss={() => setBackupFor(null)}>
          <h2 className="title-md" style={{ padding: '0 8px 4px' }}>Sauvegarder « {backupFor.name} »</h2>
          <p className="body-sm muted" style={{ margin: '0 8px 10px' }}>
            Un fichier « .monmontage » avec le montage, la fiche et l'article, les photos, les vidéos et la charte du projet. À garder dans Drive ou à importer sur un autre appareil
            (Mes projets › Importer un projet). Les clés et comptes ne sont pas inclus.
          </p>
          <div style={{ padding: '0 8px' }}><BackupPanel projectIds={[backupFor.id]} /></div>
        </BottomSheet>
      )}
      {renameFor && (
        <RenameDialog current={renameFor.name} onDismiss={() => setRenameFor(null)} onConfirm={n => { void store.renameProject(renameFor.id, n); setRenameFor(null) }} />
      )}
      {deleteFor && (
        <Dialog
          onDismiss={() => setDeleteFor(null)}
          icon={<IcDelete />}
          title={`Supprimer « ${deleteFor.name} » ?`}
          actions={<>
            <button className="btn-text" onClick={() => setDeleteFor(null)}>Annuler</button>
            <button className="btn danger" onClick={() => { void store.deleteProject(deleteFor.id); setDeleteFor(null) }}>Supprimer</button>
          </>}
        >
          <p className="body-md" style={{ margin: 0 }}>Le montage (ordre, découpes, légendes, réglages) sera définitivement effacé.</p>
          <p className="body-sm muted" style={{ margin: 0 }}>
            Les photos et vidéos de votre appareil ne sont pas touchées. Les copies gardées par l'appli et la vidéo exportée de ce projet sont libérées.
          </p>
        </Dialog>
      )}
    </>
  )
}

// ---------- Bibliothèque ----------

type LibFilter = 'ALL' | 'DRAFT' | 'EXPORTED' | 'YOUTUBE'
const FILTERS: { id: LibFilter; label: string }[] = [
  { id: 'ALL', label: 'Tous' }, { id: 'DRAFT', label: 'Brouillons' }, { id: 'EXPORTED', label: 'Exportés' }, { id: 'YOUTUBE', label: 'YouTube' },
]
type LibSort = 'UPDATED' | 'NAME' | 'CREATED' | 'DURATION'
const SORTS: { id: LibSort; label: string }[] = [
  { id: 'UPDATED', label: 'modifiés récemment' }, { id: 'NAME', label: 'nom (A → Z)' }, { id: 'CREATED', label: 'créés récemment' }, { id: 'DURATION', label: 'durée' },
]
const matches = (p: ProjectSummary, f: LibFilter) =>
  f === 'ALL' ? true : f === 'DRAFT' ? !p.lastExport && !p.youtube : f === 'EXPORTED' ? !!p.lastExport && !p.youtube : !!p.youtube
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Mn}+/gu, '')

function readPref<T extends string>(key: string, fallback: T): T {
  try { return (sessionStorage.getItem(key) as T) || fallback } catch { return fallback }
}
function writePref(key: string, v: string) { try { sessionStorage.setItem(key, v) } catch { /* sans importance */ } }

/** Tous les projets : recherche, filtres, tri, grille ou liste. */
export function LibraryScreen({ onBack, onOpen, onYouTube }: { onBack: () => void; onOpen: () => void; onYouTube: () => void }) {
  const projects = useApp(s => s.projects)
  const role = useApp(s => s.role)
  const [query, setQuery] = useState<string>(() => readPref<string>('lib.q', ''))
  const [filter, setFilter] = useState<LibFilter>(() => readPref('lib.f', 'ALL'))
  const [sort, setSort] = useState<LibSort>(() => readPref('lib.s', 'CREATED'))
  const [grid, setGrid] = useState(() => readPref('lib.g', '1') === '1')
  const [menuFor, setMenuFor] = useState<ProjectSummary | null>(null)
  useNow()
  useEffect(() => { void store.refreshProjects() }, [])
  useEffect(() => { writePref('lib.q', query); writePref('lib.f', filter); writePref('lib.s', sort); writePref('lib.g', grid ? '1' : '0') }, [query, filter, sort, grid])

  const shown = useMemo(() => {
    const q = normalize(query.trim())
    const list = projects.filter(p => matches(p, filter) && (!q || normalize(p.name).includes(q)))
    switch (sort) {
      case 'UPDATED': return [...list].sort((a, b) => b.updatedAt - a.updatedAt)
      case 'NAME': return [...list].sort((a, b) => normalize(a.name).localeCompare(normalize(b.name), 'fr'))
      case 'CREATED': return [...list].sort((a, b) => b.createdAt - a.createdAt)
      case 'DURATION': return [...list].sort((a, b) => b.durationMs - a.durationMs)
    }
  }, [projects, query, filter, sort])
  const totalMin = Math.floor(projects.reduce((a, p) => a + p.durationMs, 0) / 60000)
  const open = async (id: string) => { if (await store.openProject(id)) onOpen() }

  return (
    <div className="screen">
      <TopBar wide title="Bibliothèque" subtitle={`${projects.length} projet(s) · ${totalMin} min de montage`} onBack={onBack} backLabel="Retour à mes projets" />
      <main className="content wide">
        <div className="search">
          <IcSearch />
          <input className="input" type="search" placeholder="Rechercher un projet" value={query} onChange={e => setQuery(e.target.value)} aria-label="Rechercher un projet" />
        </div>
        <div className="chips" role="group" aria-label="Filtres">
          {FILTERS.map(f => (
            <button key={f.id} className={`chip${filter === f.id ? ' sel' : ''}`} onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}>
              {f.label} · {projects.filter(p => matches(p, f.id)).length}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 4 }}>
          <label className="row grow" style={{ gap: 8 }}>
            <span className="body-md">Trier :</span>
            <select className="select" style={{ width: 'auto', padding: '8px 12px', fontSize: 14 }} value={sort} onChange={e => setSort(e.target.value as LibSort)}>
              {SORTS.map(o => <option key={o.id} value={o.id}>{o.label.charAt(0).toUpperCase() + o.label.slice(1)}</option>)}
            </select>
          </label>
          <button className="icon-btn" onClick={() => setGrid(true)} aria-label="Affichage en grille" aria-pressed={grid} style={{ color: grid ? 'var(--link)' : 'var(--muted)' }}><IcGrid /></button>
          <button className="icon-btn" onClick={() => setGrid(false)} aria-label="Affichage en liste" aria-pressed={!grid} style={{ color: !grid ? 'var(--link)' : 'var(--muted)' }}><IcList /></button>
        </div>
        {shown.length === 0 && <p className="muted" style={{ padding: 16, margin: 0 }}>{projects.length === 0 ? "Aucun projet pour l'instant." : 'Aucun projet ne correspond.'}</p>}
        {grid ? (
          <div className="lib-grid">
            {shown.map(p => <GridProjectCard key={p.id} p={p} onOpen={() => void open(p.id)} onMenu={() => setMenuFor(p)} />)}
          </div>
        ) : (
          <div className="project-list">
            {shown.map(p => <ProjectCard key={p.id} p={p} onOpen={() => void open(p.id)} onMenu={() => setMenuFor(p)} />)}
          </div>
        )}
      </main>
      <ProjectMenus menuFor={menuFor} onDismiss={() => setMenuFor(null)} onOpen={onOpen} onYouTube={role === 'owner' ? onYouTube : undefined} />
    </div>
  )
}

// ---------- Projets envoyés par les reporters (owner) ----------

function PendingSubmissions({ onOpen }: { onOpen: () => void }) {
  const [list, setList] = useState<Submission[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<{ id: string; text: string } | null>(null)
  useKeepAwake(!!busy)
  const projects = useApp(s => s.projects)
  const load = async () => {
    setError(null)
    try { setList((await pendingSubmissions()).filter(s => s.statut === 'a_valider')) }
    catch (e) { const m = e instanceof Error ? e.message : String(e); if (!/Connexion au serveur absente/.test(m)) setError(m); setList([]) }
  }
  useEffect(() => { void load() }, [])
  if (!list || (!list.length && !error)) return null
  const open = async (s: Submission) => {
    const existing = projects.find(p => p.id === s.projectId)
    if (existing && !window.confirm(`Vous avez déjà « ${existing.name} » sur cet appareil : il sera remplacé par la version envoyée par ${s.reporterName} (vos modifications sur ce projet seront perdues). Importer ?`)) return
    setBusy({ id: s.fileId, text: 'Téléchargement…' })
    try {
      const file = await downloadSubmission(s, (d, t) => setBusy({ id: s.fileId, text: `Téléchargement ${taille(d)} / ${taille(t)}…` }))
      setBusy({ id: s.fileId, text: 'Import…' })
      await importSubmission(s, file)
      store.toast(`« ${s.title} » importé : relisez, corrigez puis publiez.`)
      setList(l => (l ?? []).filter(x => x.fileId !== s.fileId))
      if (s.projectId && await store.openProject(s.projectId)) onOpen()
    } catch (e) { store.toast(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }
  return (
    <div className="card column" style={{ gap: 10, borderColor: 'var(--accent)' }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="body-lg semi">Projets à valider</span>
        {list.length > 0 && <span className="badge" style={{ background: 'var(--accent)', color: 'var(--on-accent)', fontWeight: 700 }}>{list.length}</span>}
        <span className="grow" />
        <button className="btn-text" onClick={() => void load()}>Actualiser</button>
      </div>
      {error && <div className="notice">{error}</div>}
      {list.map(s => (
        <div key={s.fileId} className="row" style={{ gap: 10, alignItems: 'center' }}>
          <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
            <span className="body-md semi ellipsis">{s.title}</span>
            <span className="body-sm muted">{s.reporterName} · {relative(s.sentAt)} · {taille(s.size)}</span>
          </div>
          <button className="btn" style={{ height: 40, borderRadius: 12, padding: '0 14px' }} disabled={!!busy} onClick={() => void open(s)}>
            {busy?.id === s.fileId ? busy.text : 'Ouvrir'}
          </button>
        </div>
      ))}
      <span className="body-sm muted">« Ouvrir » importe le projet sur cet appareil (montage, photos, vidéos, fiche) ; vous le relisez, le corrigez puis lancez les publications.</span>
    </div>
  )
}
