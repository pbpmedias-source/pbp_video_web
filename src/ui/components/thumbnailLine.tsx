// Gestion de la publication : miniature YouTube tirée du générique (état, aperçu, nouvel envoi).
import { useEffect, useState } from 'react'
import { useApp } from '../../store/app'
import { applyThumbnail, renderThumbnail } from '../../youtube/thumbnail'

export function ThumbnailLine() {
  const project = useApp(s => s.project)
  const yt = project.youtube
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const key = JSON.stringify([project.titleCard, project.cardStyle, project.cardBackgroundMediaId, project.kitId])
  useEffect(() => {
    let alive = true, made: string | null = null
    void renderThumbnail(project).then(b => { if (alive) { made = URL.createObjectURL(b); setUrl(made) } }).catch(() => undefined)
    return () => { alive = false; if (made) URL.revokeObjectURL(made) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (!yt) return null
  const t = yt.thumbnail
  return (
    <div className="card" style={{ alignItems: 'center', gap: 12 }}>
      {url ? <img src={url} alt="Miniature tirée du générique" style={{ width: 96, aspectRatio: '16/9', borderRadius: 6, objectFit: 'cover', flex: 'none' }} /> : <div className="thumb" style={{ width: 96, height: 54 }} />}
      <div className="col grow" style={{ gap: 4 }}>
        <span className="body-md semi">Miniature YouTube</span>
        <span className="body-sm" style={{ color: t && !t.ok ? '#FFD2AE' : undefined }}>
          {!t ? 'Tirée du générique de début, envoyée après la publication.' : t.ok ? 'Générique de début utilisé comme miniature.' : t.message}
        </span>
        <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy}
          onClick={async () => { setBusy(true); try { await applyThumbnail(project.id, yt.videoId, true) } finally { setBusy(false) } }}>
          {busy ? 'Envoi…' : t?.ok ? 'Renvoyer (générique modifié)' : 'Envoyer la miniature'}
        </button>
      </div>
    </div>
  )
}
