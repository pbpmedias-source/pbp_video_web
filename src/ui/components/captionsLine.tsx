// Piste de sous-titres (CC) de la vidéo YouTube : état (à jour, à mettre à jour…) et envoi en un clic.
import { useState } from 'react'
import { useApp } from '../../store/app'
import { applyCaptions, captionsState } from '../../youtube/captions'
import { projectCues } from '../../subtitles/srt'
import { subtitleSettings } from '../../model/model'
import { IcSubtitles } from '../icons'

export function CaptionsLine() {
  const project = useApp(s => s.project)
  const [busy, setBusy] = useState(false)
  const yt = project.youtube
  const st = captionsState(project)
  if (!yt || st.kind === 'none') return null
  const lines = projectCues(project).length
  const c = yt.captions
  const pending = st.kind !== 'ok'
  const text = st.kind === 'ok' ? `À jour sur YouTube : ${c?.lines ?? lines} ligne${(c?.lines ?? lines) > 1 ? 's' : ''}, sans renvoyer la vidéo.`
    : st.kind === 'todo' ? `${lines} ligne${lines > 1 ? 's' : ''} relue${lines > 1 ? 's' : ''}, pas encore envoyée${lines > 1 ? 's' : ''} : ajoutées à la vidéo en piste « CC », sans la renvoyer.`
    : st.kind === 'outdated' ? (lines ? 'Sous-titres corrigés depuis le dernier envoi : mettez à jour la piste (la vidéo reste la même).' : 'Plus aucun sous-titre : la piste peut être retirée de YouTube.')
    : st.kind === 'mismatch' ? "Le montage a changé depuis l'envoi de la vidéo : les horaires ne correspondraient plus. Renvoyez d'abord la vidéo (la piste suivra)."
    : st.message
  return (
    <div className={`card captions-line${pending ? ' pending' : ' ok'}`} style={{ alignItems: 'center', gap: 12 }}>
      <span className="captions-icon"><IcSubtitles size={22} /></span>
      <div className="col grow" style={{ gap: 4 }}>
        <span className="body-md semi">Sous-titres YouTube (CC) <span className="captions-tag">{pending ? 'à traiter' : 'OK'}</span></span>
        <span className="body-sm">{text}</span>
        {subtitleSettings(project).horizontal && <span className="body-sm muted">Ils sont aussi incrustés dans la vidéo 16:9 : désactivez « 16:9 » dans Sous-titres pour éviter un double affichage.</span>}
        {st.kind !== 'mismatch' && (
          <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy}
            onClick={async () => { setBusy(true); try { await applyCaptions(project.id, true) } finally { setBusy(false) } }}>
            {busy ? 'Envoi des sous-titres…' : st.kind === 'todo' ? 'Envoyer les sous-titres sur YouTube' : st.kind === 'ok' ? 'Renvoyer les sous-titres' : !lines ? 'Retirer la piste de YouTube' : 'Mettre à jour les sous-titres sur YouTube'}
          </button>
        )}
      </div>
    </div>
  )
}
