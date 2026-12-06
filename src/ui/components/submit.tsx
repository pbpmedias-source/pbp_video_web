// Profil Reporter : envoi du projet à l'owner pour validation (montage, médias, fiche), avec progression et état.
import { useEffect, useState } from 'react'
import { useApp } from '../../store/app'
import type { SendStep } from '../../collab/submissions'
import { sendForValidation } from '../../collab/submissions'
import { missingFields } from '../../article/brief'
import { taille } from './backup'
import { IcCheck } from '../icons'
import { awakeHint, useKeepAwake } from './keepAwake'

const when = (t: number) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

export function SubmitPanel() {
  const project = useApp(s => s.project)
  const [progress, setProgress] = useState<{ step: SendStep; done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useKeepAwake(!!progress)
  // Fermer la page interromprait l'envoi : le navigateur demande confirmation.
  useEffect(() => {
    if (!progress) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [progress])
  const sub = project.submission
  const changedSince = !!sub && project.updatedAt > sub.sentAt + 2000
  const missing = project.article ? missingFields(project.article) : ['la fiche de l\'article']
  const empty = project.clips.length === 0 && !(project.article?.gallery ?? []).length

  const send = async () => {
    setError(null)
    setProgress({ step: 'prepare', done: 0, total: 0 })
    try {
      await sendForValidation(project.id, project.article?.subject.trim() || project.name, (step, done, total) => setProgress({ step, done, total }))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setProgress(null) }
  }
  const pct = progress && progress.step === 'send' && progress.total ? Math.floor((progress.done / progress.total) * 100) : null

  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-lg semi">Envoyer pour validation</span>
      <span className="body-sm muted">
        Le projet complet (montage, photos, vidéos, fiche de l'article) part chez l'owner, qui le relit, le corrige puis lance la rédaction et les publications
        (YouTube, site). Vous pouvez continuer à le modifier et le renvoyer : le nouvel envoi remplace le précédent.
      </span>
      {sub && !progress && (
        <div className={changedSince ? 'notice info' : 'notice ok'}>
          <IcCheck size={14} /> Envoyé le {when(sub.sentAt)} ({taille(sub.size)}).{changedSince ? ' Modifié depuis : renvoyez-le pour transmettre vos corrections.' : ''}
        </div>
      )}
      {missing.length > 0 && <span className="body-sm muted">Conseillé avant l'envoi : compléter {missing.join(' et ')} (Gestion de l'article).</span>}
      {error && <div className="notice">{error}</div>}
      {progress && (
        <div className="col" style={{ gap: 6 }}>
          <span className="body-sm">{progress.step === 'prepare' ? `Préparation du projet${progress.total ? ` (${progress.done + 1}/${progress.total})` : ''}…` : `Envoi : ${taille(progress.done)} / ${taille(progress.total)}`}</span>
          <div className={`progress${pct === null ? ' indeterminate' : ''}`}><div style={{ width: `${pct ?? 0}%` }} /></div>
          <span className="body-sm muted">{awakeHint} Gardez cette page ouverte jusqu'à la fin de l'envoi.</span>
        </div>
      )}
      <button className="btn lg block" disabled={!!progress || empty} onClick={() => void send()}>
        {progress ? 'Envoi en cours…' : sub ? 'Renvoyer pour validation' : 'Envoyer pour validation'}
      </button>
      {empty && <span className="body-sm muted">Ajoutez d'abord des médias au montage ou des photos à la galerie.</span>}
    </div>
  )
}
