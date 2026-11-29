// Modification à la main de l'article rédigé par Claude, puis republication sans nouvelle rédaction :
// article WordPress mis à jour (sans changer son statut), Google Doc, titre et description de la vidéo YouTube.
import { useEffect, useMemo, useState } from 'react'
import type { ArticleText } from '../../article/brief'
import { htmlToText, textToHtml } from '../../article/textFormat'
import { runRepublish } from '../../article/pipeline'
import type { RedactionConfig } from '../../automation/redaction'
import { getRedactionConfig } from '../../automation/redaction'
import { store, useApp } from '../../store/app'
import { Field, MediaThumbnail, TopBar } from '../components/common'

interface Draft { titre: string; chapo: string; corps: string; signature: string; extrait: string; categorie: string; etiquettes: string; galerie: { legende: string; texte_alternatif: string }[] }

type Photo = { driveId?: string }

/** Légende d'une photo : par identifiant Drive (par position pour les articles plus anciens). */
function captionOf(a: ArticleText, photos: Photo[], i: number) {
  const list = a.galerie ?? []
  return list.some(c => c.fichier_id) ? list.find(c => c.fichier_id === photos[i].driveId) : list[i]
}

function toDraft(a: ArticleText, photos: Photo[]): Draft {
  return {
    titre: a.titre ?? '', chapo: a.chapo ?? '', corps: htmlToText(a.corps_html ?? ''), signature: a.signature ?? '',
    extrait: a.extrait ?? '', categorie: a.categorie ?? '', etiquettes: (a.etiquettes ?? []).join(', '),
    galerie: photos.map((_, i) => ({ legende: captionOf(a, photos, i)?.legende ?? '', texte_alternatif: captionOf(a, photos, i)?.texte_alternatif ?? '' })),
  }
}

function fromDraft(d: Draft, base: ArticleText, photos: Photo[]): ArticleText {
  return {
    ...base,
    titre: d.titre.trim(), chapo: d.chapo.trim(), corps_html: textToHtml(d.corps), signature: d.signature.trim(),
    extrait: d.extrait.trim(), categorie: d.categorie.trim(),
    etiquettes: d.etiquettes.split(',').map(s => s.trim()).filter(Boolean),
    galerie: d.galerie.map((g, i) => ({ legende: g.legende.trim(), texte_alternatif: g.texte_alternatif.trim(), fichier_id: photos[i].driveId })),
  }
}

export function ArticleEditScreen({ onBack }: { onBack: () => void }) {
  const brief = useApp(s => s.project.article)
  const article = brief?.redaction?.article
  // Photos réellement envoyées avec la fiche (dans l'ordre de la galerie).
  const photos = useMemo(() => (brief?.gallery ?? []).filter(g => g.driveId), [brief?.gallery])
  const initial = useMemo(() => (article ? toDraft(article, photos) : null), [article, photos])
  const [draft, setDraft] = useState<Draft | null>(initial)
  const [config, setConfig] = useState<RedactionConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { void getRedactionConfig().then(setConfig) }, [])
  const dirty = !!draft && !!initial && JSON.stringify(draft) !== JSON.stringify(initial)
  // Quitter la page avec des modifications non republiées : le navigateur demande confirmation.
  useEffect(() => {
    if (!dirty && !busy) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty, busy])

  const back = () => { if (busy) return; if (!dirty || window.confirm('Abandonner les modifications non republiées ?')) onBack() }

  if (!brief?.redaction || !article || !draft) {
    return (
      <div className="screen">
        <TopBar wide title="Modifier l'article" onBack={onBack} />
        <main className="content wide">
          <div className="notice info">
            Le texte de cet article n'est pas encore disponible dans l'appli : il a été rédigé avec une version précédente du programme.
            Mettez à jour le programme de rédaction (Code.gs), puis utilisez « Rédiger à nouveau l'article » dans Gestion de la publication ;
            le texte sera ensuite modifiable ici.
          </div>
        </main>
      </div>
    )
  }

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  const setCaption = (i: number, patch: Partial<Draft['galerie'][number]>) => set({ galerie: draft.galerie.map((g, j) => (j === i ? { ...g, ...patch } : g)) })

  const republish = async () => {
    if (!config) { setError("Rédaction automatique non reliée : Réglages généraux › Rédaction automatique."); return }
    if (!draft.titre.trim()) { setError("L'article doit avoir un titre."); return }
    setBusy(true); setError(null)
    try {
      const r = await runRepublish(config, fromDraft(draft, article, photos))
      store.toast(r.wpEditUrl && !r.wpError ? 'Article republié dans WordPress.' : 'Article mis à jour dans Google Drive.')
      if (r.wpError || r.ytError) setError([r.wpError && `WordPress : ${r.wpError}`, r.ytError && `YouTube : ${r.ytError}`].filter(Boolean).join(' · '))
      else onBack()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const r = brief.redaction
  return (
    <div className="screen">
      <TopBar wide title="Modifier l'article" subtitle="Corrections à la main, sans nouvelle rédaction" onBack={back} />
      <main className="content wide">
        <div className="split">
          <section className="col" style={{ gap: 12 }}>
            <p className="body-sm muted" style={{ margin: 0 }}>
              {r.manualAt ? `Dernière republication le ${new Date(r.manualAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. ` : ''}
              « Republier » remplace le contenu de l'article dans WordPress sans changer son statut, ainsi que le Google Doc, le titre et la description de la vidéo YouTube.
            </p>
            <Text label={`Titre (${draft.titre.length} caractères ; 100 maximum sur YouTube)`} value={draft.titre} onChange={v => set({ titre: v })} />
            <Area label="Chapô (en gras en tête d'article, et en description YouTube)" rows={4} value={draft.chapo} onChange={v => set({ chapo: v })} />
            <Area label="Texte de l'article" rows={18} value={draft.corps} onChange={v => set({ corps: v })}
              helper={<>Ligne vide = nouveau paragraphe · <b>## </b>intertitre · <b>&gt; </b>citation · <b>- </b>liste · <b>**gras**</b> · <b>*italique*</b> · [texte](https://lien)</>} />
            <Text label="Signature" value={draft.signature} onChange={v => set({ signature: v })} />
          </section>
          <section className="col" style={{ gap: 12 }}>
            <h2 className="title-md">WordPress</h2>
            <Area label="Extrait (résumé affiché dans les listes d'articles)" rows={3} value={draft.extrait} onChange={v => set({ extrait: v })} />
            <Text label="Catégorie" value={draft.categorie} onChange={v => set({ categorie: v })} />
            <Text label="Étiquettes (séparées par des virgules)" value={draft.etiquettes} onChange={v => set({ etiquettes: v })} />
            {photos.length > 0 && (
              <>
                <h2 className="title-md" style={{ marginTop: 8 }}>Galerie : légendes</h2>
                {photos.map((g, i) => (
                  <div key={g.mediaId} className="card row" style={{ gap: 10, alignItems: 'flex-start' }}>
                    <MediaThumbnail mediaId={g.mediaId} isVideo={false} width={72} height={72} />
                    <div className="col grow" style={{ gap: 8 }}>
                      <Text label={`Légende de la photo ${i + 1}${i === 0 ? ' (image à la une)' : ''}`} value={draft.galerie[i]?.legende ?? ''} onChange={v => setCaption(i, { legende: v })} />
                      <Text label="Description pour les malvoyants (texte alternatif)" value={draft.galerie[i]?.texte_alternatif ?? ''} onChange={v => setCaption(i, { texte_alternatif: v })} />
                    </div>
                  </div>
                ))}
              </>
            )}
            <div className="notice info">
              Photos et vidéo : ajoutez, retirez ou réordonnez les photos dans Gestion de l'article › Galerie photo, modifiez le montage dans
              Gestion de la vidéo, puis Gestion de la publication › <b>Mettre à jour photos et vidéo</b> : le texte est conservé.
            </div>
            <div className="notice info">
              Les retouches faites directement dans WordPress seront remplacées par cette version. Et « Mettre à jour l'article » (nouvelle rédaction par Claude à partir de la fiche) remplacera ces corrections à la main.
            </div>
            {error && <div className="notice">{error}</div>}
            <button className="btn lg block" disabled={busy || !dirty} onClick={() => void republish()}>{busy ? 'Republication en cours…' : 'Republier'}</button>
            {dirty && !busy && <button className="btn-outline block" onClick={() => setDraft(initial)}>Annuler les modifications</button>}
            {!dirty && <span className="body-sm muted">Modifiez le texte pour pouvoir le republier.</span>}
          </section>
        </div>
      </main>
    </div>
  )
}

function Text({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = `e-${label.replace(/\W+/g, '-').slice(0, 30)}`
  return <Field label={label} id={id}><input id={id} className="input" value={value} onChange={e => onChange(e.target.value)} /></Field>
}

function Area({ label, value, onChange, rows, helper }: { label: string; value: string; onChange: (v: string) => void; rows: number; helper?: React.ReactNode }) {
  const id = `e-${label.replace(/\W+/g, '-').slice(0, 30)}`
  return <Field label={label} id={id} helper={helper}><textarea id={id} className="textarea" rows={rows} value={value} onChange={e => onChange(e.target.value)} /></Field>
}
