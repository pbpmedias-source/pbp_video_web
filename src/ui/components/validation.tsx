// Gestion de la publication : validation de l'article (mise en ligne, programmation, retour en brouillon), aperçu et
// liens vers WordPress. Le texte se corrige dans l'écran Article ; ici, on décide de sa mise en ligne.
import { useEffect, useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { changeWpStatus, refreshWpStatus, wpPostIdOf } from '../../article/wpStatus'
import { pendingChanges } from '../screens/ArticleActions'
import { store, useApp } from '../../store/app'
import { ArticlePreview } from './articlePreview'
import { BottomSheet, Field } from './common'
import { useKeepAwake } from './keepAwake'

/** Valeur d'un champ date-heure local (« 2026-12-08T18:00 »). */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

export function ValidationPanel({ brief: b }: { brief: ArticleBrief }) {
  const role = useApp(s => s.role)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const [planning, setPlanning] = useState(false)
  const [when, setWhen] = useState(() => { const d = new Date(Date.now() + 86400000); d.setHours(8, 0, 0, 0); return localInput(d) })
  useKeepAwake(!!busy)
  useEffect(() => { void refreshWpStatus().catch(() => undefined) }, [])
  const r = b.redaction
  if (!r || role !== 'owner') return null
  const wp = r.wp
  const wpPostId = wpPostIdOf(b)
  const ch = pendingChanges(b)
  const unpublished = ch.content || ch.media

  const run = async (label: string, status: 'publish' | 'future' | 'draft', date?: Date, ok?: string) => {
    setError(null); setBusy(label)
    try {
      const villageError = await changeWpStatus(status, date)
      store.toast(ok ?? 'Statut mis à jour.')
      if (villageError) setError(`« Village en images » non mis à jour : ${villageError}`)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }
  const publishNow = () => {
    if (!window.confirm(`Mettre en ligne « ${b.subject} » sur le site maintenant ?${unpublished ? '\n\nAttention : des corrections faites dans l\'appli ne sont pas encore republiées.' : ''}`)) return
    void run('Mise en ligne…', 'publish', undefined, 'Article en ligne sur le site.')
  }
  const draftBack = () => {
    if (!window.confirm('Retirer l\'article du site (il repasse en brouillon dans WordPress) ?')) return
    void run('Retrait…', 'draft', undefined, 'Article retiré du site (brouillon).')
  }
  const preview_link = wp?.link ? (wp.status === 'publish' ? wp.link : `${wp.link}${wp.link.includes('?') ? '&' : '?'}preview=true`) : null

  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-lg semi">Validation</span>
      {r.draft ? (
        <span className="body-sm muted">Article rédigé mais pas encore envoyé dans WordPress : relisez-le puis « Publier » dans l'écran Article.</span>
      ) : !wpPostId ? (
        <span className="body-sm muted">Article absent de WordPress (WordPress non configuré ou erreur lors de la publication).</span>
      ) : (
        <>
          {unpublished && <div className="notice info">Des corrections faites dans l'appli ne sont pas encore dans WordPress : « Ouvrir l'article et republier » d'abord.</div>}
          {error && <div className="notice">{error}</div>}
          {(!wp || wp.status === 'draft' || wp.status === 'pending') && (
            <>
              <button className="btn lg block" disabled={!!busy} onClick={publishNow}>{busy === 'Mise en ligne…' ? busy : 'Valider et mettre en ligne'}</button>
              <button className="btn-outline block" disabled={!!busy} onClick={() => setPlanning(true)}>{busy === 'Programmation…' ? busy : 'Programmer la mise en ligne…'}</button>
            </>
          )}
          {wp?.status === 'future' && (
            <>
              <button className="btn lg block" disabled={!!busy} onClick={publishNow}>{busy === 'Mise en ligne…' ? busy : 'Mettre en ligne maintenant'}</button>
              <button className="btn-outline block" disabled={!!busy} onClick={() => setPlanning(true)}>Changer la date</button>
              <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={!!busy} onClick={draftBack}>Annuler la programmation (brouillon)</button>
            </>
          )}
          {wp?.status === 'publish' && (
            <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={!!busy} onClick={draftBack}>{busy === 'Retrait…' ? busy : 'Retirer du site (repasser en brouillon)'}</button>
          )}
          <span className="body-sm muted">La mise en ligne peut aussi se faire dans WordPress : l'appli en tient compte (la page « Village en images » suit dans l'heure).</span>
        </>
      )}
      <div className="grid-2">
        <button className="btn-outline" style={{ height: 44 }} disabled={!r.content} onClick={() => setPreview(true)}>Aperçu</button>
        {preview_link
          ? <a className="btn-outline" style={{ height: 44, textDecoration: 'none' }} href={preview_link} target="_blank" rel="noopener">{wp?.status === 'publish' ? 'Voir sur le site' : 'Voir dans WordPress'}</a>
          : r.wpEditUrl ? <a className="btn-outline" style={{ height: 44, textDecoration: 'none' }} href={r.wpEditUrl} target="_blank" rel="noopener">Ouvrir dans WordPress</a> : <span />}
      </div>
      {r.wpEditUrl && preview_link && <a className="body-sm" href={r.wpEditUrl} target="_blank" rel="noopener">Modifier dans WordPress</a>}
      {preview && r.content && <ArticlePreview brief={b} onClose={() => setPreview(false)} />}
      {planning && (
        <BottomSheet onDismiss={() => setPlanning(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 8px' }}>Programmer la mise en ligne</h2>
          <div className="col" style={{ gap: 10, padding: '0 8px' }}>
            <Field label="Date et heure de mise en ligne" id="plan-date">
              <input id="plan-date" type="datetime-local" className="input" value={when} min={localInput(new Date(Date.now() + 120000))} onChange={e => setWhen(e.target.value)} />
            </Field>
            <span className="body-sm muted">L'article reste invisible jusque-là ; WordPress le met en ligne tout seul à l'heure dite.</span>
            <button className="btn block" disabled={!!busy || !when} onClick={() => {
              const d = new Date(when)
              setPlanning(false)
              void run('Programmation…', 'future', d, `Mise en ligne programmée le ${d.toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.`)
            }}>Programmer</button>
          </div>
        </BottomSheet>
      )}
    </div>
  )
}
