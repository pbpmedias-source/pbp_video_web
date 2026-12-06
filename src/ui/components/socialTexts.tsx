// Textes de partage Facebook et Instagram de l'article, rédigés par sa plume (Claude), modifiables, à copier ou partager.
import { useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { articleFromBrief } from '../../article/pipeline'
import { getRedactionConfig, requestSocial } from '../../automation/redaction'
import { store } from '../../store/app'
import { Field } from './common'
import { IcCopy, IcEdit } from '../icons'

export function SocialTexts({ brief: b }: { brief: ArticleBrief }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const social = b.social
  const set = (patch: Partial<NonNullable<ArticleBrief['social']>>) => {
    const cur = store.get().project.article
    if (cur) store.setArticle({ ...cur, social: { facebook: '', instagram: '', hashtags: '', at: Date.now(), ...(cur.social ?? {}), ...patch } })
  }
  const link = b.redaction?.wp?.link ?? ''
  const write = async () => {
    setError(null); setBusy(true)
    try {
      const c = await getRedactionConfig()
      if (!c) throw new Error('Rédaction automatique non reliée (Réglages généraux).')
      const a = articleFromBrief(b)
      const r = await requestSocial(c, {
        plume: b.redaction?.profile || 'Laura', lien: link, titre: a.titre, chapo: a.chapo, texte: b.redaction?.content?.corps ?? '',
        categorie: a.categorie, lieu: b.place, date: b.date,
      })
      set({ facebook: r.facebook, instagram: r.instagram, hashtags: r.hashtags.map(h => `#${h}`).join(' '), at: Date.now() })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); store.toast(`Texte ${what} copié : collez-le dans l'application.`) }
    catch { store.toast('Copie impossible dans ce navigateur.') }
  }
  const instagramFull = social ? `${social.instagram.trim()}\n\n${social.hashtags.trim()}`.trim() : ''

  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-lg semi">Réseaux sociaux</span>
      <span className="body-sm muted">
        Textes de partage écrits par la plume de l'article, d'après l'article seulement.{!link && " L'adresse de l'article sera connue une fois l'article publié dans WordPress : rédigez-les de préférence après."}
      </span>
      {error && <div className="notice">{error}</div>}
      <button className={social ? 'btn-outline block' : 'btn block'} disabled={busy} onClick={() => void write()}>
        <IcEdit size={18} /> {busy ? 'Rédaction…' : social ? 'Réécrire les textes Facebook et Instagram' : 'Rédiger les textes Facebook et Instagram'}
      </button>
      {social && (
        <>
          <Field label="Facebook" id="soc-fb">
            <textarea id="soc-fb" className="textarea" rows={5} value={social.facebook} onChange={e => set({ facebook: e.target.value })} />
          </Field>
          <button className="btn-outline block" onClick={() => void copy(social.facebook, 'Facebook')}><IcCopy size={16} /> Copier le texte Facebook</button>
          <Field label="Instagram (légende)" id="soc-ig" helper="Pas de lien cliquable sur Instagram : la légende renvoie au lien en bio.">
            <textarea id="soc-ig" className="textarea" rows={5} value={social.instagram} onChange={e => set({ instagram: e.target.value })} />
          </Field>
          <Field label="Mots-clés Instagram" id="soc-tags">
            <input id="soc-tags" className="input" value={social.hashtags} onChange={e => set({ hashtags: e.target.value })} />
          </Field>
          <button className="btn-outline block" onClick={() => void copy(instagramFull, 'Instagram')}><IcCopy size={16} /> Copier la légende et les mots-clés</button>
        </>
      )}
    </div>
  )
}
