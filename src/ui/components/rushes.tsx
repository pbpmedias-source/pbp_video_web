// Gestion de la vidéo (owner) : archivage des rushes du projet dans Google Drive, et récupération des médias absents.
import { useEffect, useState } from 'react'
import { store, useApp } from '../../store/app'
import type { ArchiveProgress, ProjectMedia } from '../../archive/rushes'
import { archiveRushes, missingMedia, recoverRushes, rushesToArchive } from '../../archive/rushes'
import { describeDriveError, driveToken, folderUrl } from '../../google/drive'
import { taille } from './backup'
import { awakeHint, useKeepAwake } from './keepAwake'

const when = (t: number) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

export function RushesCard() {
  const project = useApp(s => s.project)
  const [todo, setTodo] = useState<ProjectMedia[] | null>(null)
  const [missing, setMissing] = useState<ProjectMedia[]>([])
  const [progress, setProgress] = useState<ArchiveProgress | null>(null)
  const [recovering, setRecovering] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useKeepAwake(!!progress || !!recovering)
  const archive = project.archive
  const key = JSON.stringify([project.clips.map(c => c.mediaId), (project.article?.gallery ?? []).map(g => g.mediaId), project.music.customMediaId, project.cardBackgroundMediaId, archive?.files])
  useEffect(() => {
    let alive = true
    void rushesToArchive(project).then(t => { if (alive) setTodo(t) })
    void missingMedia(project).then(m => { if (alive) setMissing(m) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // Fermer la page interromprait l'envoi : le navigateur demande confirmation.
  useEffect(() => {
    if (!progress && !recovering) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [progress, recovering])

  const archiveNow = async () => {
    setError(null)
    try {
      await driveToken() // fenêtre Google éventuelle : tout de suite, pendant l'appui
      setProgress({ file: 0, files: 0, name: '', sent: 0, size: 0 })
      const r = await archiveRushes(setProgress)
      store.toast(r.sent ? `${r.sent} rush(s) archivé(s) dans Google Drive.` : 'Rushes déjà archivés : fichier projet mis à jour.')
    } catch (e) { setError(describeDriveError(e)) }
    finally { setProgress(null) }
  }
  const recover = async () => {
    setError(null)
    try {
      await driveToken()
      setRecovering('Récupération…')
      const r = await recoverRushes((d, t, name) => setRecovering(`Récupération ${d + 1}/${t} : ${name}`))
      setMissing(await missingMedia(store.get().project))
      store.toast(r.notFound.length ? `${r.recovered} média(s) récupéré(s) ; introuvable(s) dans Drive : ${r.notFound.join(', ')}.` : `${r.recovered} média(s) récupéré(s) : le montage est complet.`)
    } catch (e) { setError(describeDriveError(e)) }
    finally { setRecovering(null) }
  }

  const archivedCount = archive ? Object.keys(archive.files).length : 0
  const pct = progress && progress.size ? Math.floor((progress.sent / progress.size) * 100) : null
  const recoverable = missing.filter(m => archive?.files[m.mediaId])
  const busy = !!progress || !!recovering
  if (!archive && todo !== null && todo.length === 0 && !missing.length) return null // projet sans média

  return (
    <div className="card column" style={{ gap: 8 }}>
      <span className="body-lg semi">Rushes dans Google Drive</span>
      <span className="body-sm muted">
        {archive
          ? `Archivés le ${when(archive.at)} : ${archivedCount} fichier(s)${todo?.length ? `, ${todo.length} nouveau(x) à archiver` : ', tout est à jour'}.`
          : "Copie des fichiers d'origine (vidéos, photos, galerie, musique) et du projet dans votre Drive : vous pourrez refaire le montage après les avoir effacés du téléphone."}
      </span>
      {missing.length > 0 && (
        <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span>{missing.length} média(s) absent(s) de l'appli : {missing.slice(0, 3).map(m => m.name).join(', ')}{missing.length > 3 ? '…' : ''}.</span>
          {recoverable.length > 0
            ? <button className="btn block" disabled={busy} onClick={() => void recover()}>{recovering ?? `Récupérer ${recoverable.length} média(s) depuis Drive`}</button>
            : <span className="body-sm">Ils ne sont pas dans les rushes archivés : ajoutez-les à nouveau depuis le téléphone.</span>}
        </div>
      )}
      {error && <div className="notice">{error}</div>}
      {progress && (
        <div className="col" style={{ gap: 4 }}>
          <span className="body-sm">{progress.files ? `Fichier ${progress.file}/${progress.files} : ${progress.name} (${taille(progress.sent)} / ${taille(progress.size)})` : 'Préparation…'}</span>
          <div className={`progress${pct === null ? ' indeterminate' : ''}`}><div style={{ width: `${pct ?? 0}%` }} /></div>
          <span className="body-sm muted">{awakeHint} Gardez cette page ouverte. Les fichiers déjà envoyés sont gardés si l'envoi est coupé.</span>
        </div>
      )}
      <button className={archive && !todo?.length ? 'btn-outline block' : 'btn block'} disabled={busy} onClick={() => void archiveNow()}>
        {progress ? 'Archivage en cours…' : archive ? (todo?.length ? `Archiver ${todo.length} nouveau(x) rush(s)` : 'Mettre à jour l\'archive') : 'Archiver les rushes dans Drive'}
      </button>
      {archive && <a className="body-sm" href={folderUrl(archive.folderId)} target="_blank" rel="noopener">Ouvrir le dossier du projet dans Drive</a>}
    </div>
  )
}
