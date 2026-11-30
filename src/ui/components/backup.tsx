// Sauvegarde d'un projet (ou de tous) dans un fichier « .monmontage », et import d'une sauvegarde.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { store } from '../../store/app'
import { backupContents, createBackup, readBackupIndex, restoreBackup } from '../../store/backup'
import { FilePickButton, Switch } from './common'

export const taille = (n: number) => (n >= 1e9 ? `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : `${Math.max(1, Math.round(n / 1e6))} Mo`)

/** Création de la sauvegarde puis téléchargement ou partage (vers Google Drive…). projectIds absent : tous les projets. */
export function BackupPanel({ projectIds }: { projectIds?: string[] }) {
  const [withExports, setWithExports] = useState(false)
  const [size, setSize] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [made, setMade] = useState<{ file: File; url: string } | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const key = projectIds?.join(',')
  useEffect(() => {
    let alive = true
    setMade(null)
    void backupContents(withExports, projectIds).then(c => { if (alive) setSize(c.size) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withExports, key])
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url) }, [made])
  const create = async () => {
    setBusy('Préparation…'); setMessage(null)
    try {
      const r = await createBackup(withExports, (d, t) => setBusy(`Préparation ${d + 1}/${t}…`), projectIds)
      setMade({ file: r.file, url: URL.createObjectURL(r.file) })
      setMessage({ ok: true, text: `Sauvegarde prête : ${projectIds ? '' : `${r.projects} projet(s), `}${taille(r.file.size)}.${r.missing ? ` ${r.missing} média(s) introuvable(s) dans l'appli, non inclus.` : ''} Téléchargez-la, ou partagez-la vers Google Drive.` })
    } catch (e) { setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(null) }
  }
  const share = async () => {
    if (!made) return
    try {
      if (navigator.canShare?.({ files: [made.file] })) await navigator.share({ files: [made.file], title: made.file.name })
      else setMessage({ ok: false, text: "Le partage de ce fichier n'est pas possible ici : utilisez « Télécharger »." })
    } catch (e) { if ((e as DOMException)?.name !== 'AbortError') setMessage({ ok: false, text: 'Partage impossible : utilisez « Télécharger ».' }) }
  }
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="toggle-row">
        <div className="col grow" style={{ gap: 0 }}>
          <span className="body-md">Inclure {projectIds ? 'la vidéo exportée' : 'les vidéos exportées'}</span>
          <span className="body-sm muted">Inutile en général : l'export se refait en un appui.</span>
        </div>
        <Switch label="Inclure les vidéos exportées" checked={withExports} onChange={setWithExports} />
      </div>
      <button className="btn block" disabled={!!busy} onClick={() => void create()}>
        {busy ?? `Créer la sauvegarde${size !== null ? ` (environ ${taille(size)})` : ''}`}
      </button>
      {made && (
        <div className="grid-2">
          <a className="btn-outline" href={made.url} download={made.file.name} style={{ textDecoration: 'none' }}>Télécharger</a>
          <button className="btn-outline" onClick={() => void share()}>Partager (Drive…)</button>
        </div>
      )}
      {message && <div className={message.ok ? 'notice ok' : 'notice'}>{message.text}</div>}
    </div>
  )
}

/** Import d'une sauvegarde (un projet ou plusieurs) ; un projet déjà présent est remplacé après confirmation. */
export function RestoreButton({ className, children }: { className: string; children: ReactNode }) {
  const [busy, setBusy] = useState<string | null>(null)
  const restore = async (files: File[]) => {
    const f = files[0]
    if (!f) return
    try {
      const { index } = await readBackupIndex(f)
      const existing = new Set(store.get().projects.map(p => p.id))
      const replaced = index.projects.filter(p => existing.has(p.id))
      const when = new Date(index.createdAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      const what = index.projects.length === 1 ? `le projet « ${index.projects[0].name} »` : `${index.projects.length} projets`
      if (!window.confirm(`Sauvegarde du ${when} : ${what}.${replaced.length ? ` ${replaced.length === 1 && index.projects.length === 1 ? 'Ce projet existe déjà : il' : `${replaced.length} projet(s) déjà présent(s)`} sera remplacé par la version de la sauvegarde.` : ''} Importer ?`)) return
      setBusy('Import…')
      const r = await restoreBackup(f, (d, t) => setBusy(`Import ${d + 1}/${t}…`))
      await store.reloadAfterRestore()
      store.toast(`${r.projects === 1 ? `Projet « ${index.projects[0].name} » importé` : `${r.projects} projets importés`}${r.kits ? `, ${r.kits} charte(s) ajoutée(s)` : ''}.`)
    } catch (e) {
      store.toast(e instanceof DOMException && /quota/i.test(e.name + e.message) ? 'Espace de stockage plein : libérez de la place puis réessayez.' : e instanceof Error ? e.message : String(e))
    } finally { setBusy(null) }
  }
  return <FilePickButton className={className} accept="*/*" onFiles={f => void restore(f)}>{busy ?? children}</FilePickButton>
}
