// Aperçu de l'article tel qu'il apparaîtra sur le site : titre, chapô, vidéo, texte, galerie (6 colonnes réduites au
// téléphone), crédit, signature et mention IA. Construit avec les mêmes éléments que l'envoi à WordPress.
import { useEffect, useMemo, useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { articleFromBrief, videoIncluded } from '../../article/pipeline'
import { useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import { IcClose, IcPlay } from '../icons'
import { PhareBlock } from './aiLevel'

const AI_NOTICE = "Article rédigé avec l'aide de l'IA et relu par l'équipe de PBP Médias."

/** HTML du texte sans élément actif (script, cadre, formulaire) ni attribut d'évènement. */
function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  doc.body.querySelectorAll('script,style,iframe,object,embed,form,input,button,link,meta').forEach(e => e.remove())
  doc.body.querySelectorAll('*').forEach(e => {
    for (const a of [...e.attributes]) {
      if (/^on/i.test(a.name) || (/^(href|src)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name)
    }
    if (e.tagName === 'A') { e.setAttribute('target', '_blank'); e.setAttribute('rel', 'noopener') }
  })
  return doc.body.innerHTML
}

const youtubeId = (url: string) => (url.match(/(?:youtu\.be\/|v=|shorts\/)([\w-]+)/) || [])[1] ?? null

export function ArticlePreview({ brief: b, onClose }: { brief: ArticleBrief; onClose: () => void }) {
  const project = useApp(s => s.project)
  const a = useMemo(() => articleFromBrief(b), [b])
  const photos = b.gallery ?? []
  const [urls, setUrls] = useState<Record<string, string>>({})
  useEffect(() => {
    let alive = true
    void Promise.all(photos.map(async g => [g.mediaId, await mediaUrl(g.mediaId)] as const)).then(list => {
      if (alive) setUrls(Object.fromEntries(list.filter(([, u]) => u) as [string, string][]))
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos.map(g => g.mediaId).join(',')])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const videoUrl = b.withVideo === false ? '' : videoIncluded() && project.youtube ? `https://youtu.be/${project.youtube.videoId}` : b.videoUrl.trim()
  const vid = videoUrl ? youtubeId(videoUrl) : null
  const body = useMemo(() => sanitize(a.corps_html), [a.corps_html])

  return (
    <div className="article-preview" role="dialog" aria-modal="true" aria-label="Aperçu de l'article">
      <div className="article-preview-bar">
        <span className="body-md semi grow">Aperçu de l'article</span>
        <button className="icon-btn" onClick={onClose} aria-label="Fermer l'aperçu"><IcClose /></button>
      </div>
      <article className="article-preview-page">
        {a.categorie && <div className="ap-cat">{a.categorie}</div>}
        <h1>{a.titre || 'Sans titre'}</h1>
        <p className="ap-chapo"><strong>{a.chapo}</strong></p>
        {videoUrl && (
          <a className="ap-video" href={videoUrl} target="_blank" rel="noopener" aria-label="Vidéo YouTube">
            {vid ? <img src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`} alt="" onError={e => { e.currentTarget.style.display = 'none' }} /> : <span className="ap-video-empty">Vidéo YouTube (envoyée à la publication)</span>}
            <span className="ap-play"><IcPlay size={28} /></span>
          </a>
        )}
        {!videoUrl && videoIncluded() && <div className="ap-video"><span className="ap-video-empty">La vidéo du montage sera envoyée sur YouTube et intégrée ici à la publication.</span></div>}
        <div className="ap-body" dangerouslySetInnerHTML={{ __html: body }} />
        {photos.length > 0 && (
          <>
            <h2>En images</h2>
            <div className="ap-gallery">
              {photos.map(g => (
                <figure key={g.id}>
                  {urls[g.mediaId] ? <img src={urls[g.mediaId]} alt={g.alt ?? ''} /> : <div className="ap-ph" />}
                  {g.caption && <figcaption>{g.caption}</figcaption>}
                </figure>
              ))}
            </div>
            {b.photoCredit?.trim() && <p className="ap-small">{b.photoCredit.trim()}</p>}
          </>
        )}
        <p><em>{a.signature}</em></p>
        <p className="ap-small">{AI_NOTICE}</p>
        <PhareBlock brief={b} />
        {(a.etiquettes ?? []).length > 0 && <p className="ap-tags">{a.etiquettes.map(t => <span key={t}>{t}</span>)}</p>}
      </article>
    </div>
  )
}
