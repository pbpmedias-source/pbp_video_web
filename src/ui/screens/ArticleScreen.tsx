// Onglet « Article » d'un projet : fiche d'informations pour l'article du site, pré-remplie avec le montage,
// envoyée dans Google Drive (JSON pour la rédaction automatique + Google Doc lisible) ou copiée pour une IA.
import { useEffect, useState } from 'react'
import type { ArticleBrief, BriefPerson, BriefQuote } from '../../article/brief'
import { ARTICLE_FORMATS, ARTICLE_LENGTHS, briefFileName, briefHtml, briefJson, briefMarkdown, missingFields, prefillBrief, refreshBrief } from '../../article/brief'
import { nextId } from '../../model/model'
import { store, useApp } from '../../store/app'
import { describeDriveError, docUrl, folderUrl, sendBriefToDrive } from '../../google/drive'
import { prepareAuth } from '../../youtube/auth'
import { Field, TopBar } from '../components/common'
import { IcAdd, IcCheck, IcCopy, IcDelete } from '../icons'

export function ArticleScreen({ onBack }: { onBack: () => void }) {
  const project = useApp(s => s.project)
  // Première ouverture : fiche pré-remplie ; ensuite, on complète avec les nouveautés du montage.
  useEffect(() => {
    store.setArticle(project.article ? refreshBrief(project.article, project) : prefillBrief(project))
    void prepareAuth()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const b = project.article
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showMissing, setShowMissing] = useState(false)
  if (!b) return null
  const set = (patch: Partial<ArticleBrief>) => store.setArticle({ ...b, ...patch })
  const missing = missingFields(b)

  const send = async () => {
    setShowMissing(true)
    if (missing.length) { setError(`À compléter avant l'envoi : ${missing.join(' et ')}.`); return }
    setError(null); setSending(true)
    try {
      const md = briefMarkdown(b, project)
      const r = await sendBriefToDrive(briefFileName(b), briefJson(b, project), briefHtml(md), project.id, b.drive)
      store.setArticle({ ...b, drive: r })
      store.toast('Fiche envoyée dans Google Drive.')
    } catch (e) { setError(describeDriveError(e)) }
    finally { setSending(false) }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(briefMarkdown(b, project)); store.toast('Fiche copiée : collez-la dans votre IA.') }
    catch { store.toast('Copie impossible dans ce navigateur.') }
  }

  return (
    <div className="screen">
      <TopBar wide title="Fiche article" subtitle="Informations pour l'article du site, rédigé par l'IA" onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col" style={{ gap: 12 }}>
            <p className="body-sm muted" style={{ margin: 0 }}>
              Pré-remplie avec le montage (générique, légendes, citations, vidéo YouTube). L'IA n'utilise que ce qui est écrit ici : soyez précis sur les faits, les noms et les chiffres.
            </p>
            <h2 className="title-md">L'essentiel</h2>
            <TextInput label="Sujet (titre provisoire) *" value={b.subject} invalid={showMissing && !b.subject.trim()} onChange={v => set({ subject: v })} />
            <TextInput label="Angle : le message principal de l'article" value={b.angle} onChange={v => set({ angle: v })} />
            <TextArea label="Faits essentiels * (qui, quoi, quand, où, pourquoi, comment)" rows={6} value={b.facts} invalid={showMissing && !b.facts.trim()} onChange={v => set({ facts: v })}
              helper="Une information par ligne suffit, inutile de rédiger." />
            <div className="grid-2" style={{ gap: 8 }}>
              <TextInput label="Date" value={b.date} onChange={v => set({ date: v })} />
              <TextInput label="Lieu" value={b.place} onChange={v => set({ place: v })} />
            </div>

            <h2 className="title-md" style={{ marginTop: 8 }}>Personnes</h2>
            {b.people.map(x => <PersonCard key={x.id} person={x} onChange={u => set({ people: b.people.map(p => (p.id === u.id ? u : p)) })} onDelete={() => set({ people: b.people.filter(p => p.id !== x.id) })} />)}
            <button className="btn-outline block" style={{ height: 44 }} onClick={() => set({ people: [...b.people, { id: nextId(), name: '', role: '', says: '' }] })}><IcAdd size={18} /> Ajouter une personne</button>

            <h2 className="title-md" style={{ marginTop: 8 }}>Citations exactes</h2>
            {b.quotes.length === 0 && <p className="body-sm muted" style={{ margin: 0 }}>Les cartons « citation » du montage apparaissent ici automatiquement.</p>}
            {b.quotes.map(x => <QuoteCard key={x.id} quote={x} onChange={u => set({ quotes: b.quotes.map(q => (q.id === u.id ? u : q)) })} onDelete={() => set({ quotes: b.quotes.filter(q => q.id !== x.id) })} />)}
            <button className="btn-outline block" style={{ height: 44 }} onClick={() => set({ quotes: [...b.quotes, { id: nextId(), text: '', author: '' }] })}><IcAdd size={18} /> Ajouter une citation</button>

            <h2 className="title-md" style={{ marginTop: 8 }}>Pour aller plus loin</h2>
            <TextArea label="Contexte, historique, chiffres" rows={4} value={b.context} onChange={v => set({ context: v })} />
            <TextArea label="Sources et liens (un par ligne)" rows={3} value={b.sources} onChange={v => set({ sources: v })} />
          </section>

          <section className="col sticky" style={{ gap: 12 }}>
            <h2 className="title-md">Publication</h2>
            <Field label="Format de l'article" id="art-format">
              <select id="art-format" className="select" value={b.format} onChange={e => set({ format: e.target.value as ArticleBrief['format'] })}>
                {ARTICLE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </Field>
            <div className="chips" role="radiogroup" aria-label="Longueur">
              {ARTICLE_LENGTHS.map(l => <button key={l.id} role="radio" aria-checked={b.length === l.id} className={`chip${b.length === l.id ? ' sel' : ''}`} onClick={() => set({ length: l.id })}>{l.label}</button>)}
            </div>
            <div className="grid-2" style={{ gap: 8 }}>
              <TextInput label="Catégorie WordPress" value={b.category} onChange={v => set({ category: v })} />
              <TextInput label="Signature" value={b.author} onChange={v => set({ author: v })} />
            </div>
            <TextInput label="Étiquettes (séparées par des virgules)" value={b.keywords} onChange={v => set({ keywords: v })} />
            <TextInput label="Vidéo à intégrer (lien YouTube)" value={b.videoUrl} onChange={v => set({ videoUrl: v })} />
            <TextArea label="Consignes pour l'IA (facultatif)" rows={3} value={b.instructions} onChange={v => set({ instructions: v })}
              helper="Ex. : ton chaleureux, mettre en avant l'association, finir par les horaires d'ouverture." />

            {error && <div className="notice">{error}</div>}
            {b.drive && (
              <div className="notice ok">
                Envoyée le {new Date(b.drive.sentAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}, statut « à rédiger ».{' '}
                <a href={docUrl(b.drive.docId)} target="_blank" rel="noopener">Ouvrir la fiche</a> · <a href={folderUrl(b.drive.folderId)} target="_blank" rel="noopener">Dossier Drive</a>
              </div>
            )}
            <button className="btn lg block" disabled={sending} onClick={() => void send()}>
              {sending ? 'Envoi…' : b.drive ? <><IcCheck size={18} /> Mettre à jour dans Google Drive</> : 'Envoyer dans Google Drive'}
            </button>
            <button className="btn-outline block" onClick={() => void copy()}><IcCopy size={18} /> Copier la fiche (pour coller dans une IA)</button>
            <p className="body-sm muted" style={{ margin: 0 }}>
              Dans le dossier « Mon Montage – Articles » : un fichier .json lu par la rédaction automatique, et un Google Doc lisible. Un nouvel envoi met à jour les mêmes fichiers.
            </p>
          </section>
        </div>
      </main>
    </div>
  )
}

function TextInput({ label, value, onChange, invalid }: { label: string; value: string; onChange: (v: string) => void; invalid?: boolean }) {
  const id = `a-${label.replace(/\W+/g, '-').slice(0, 30)}`
  return (
    <Field label={label} id={id}>
      <input id={id} className="input" value={value} onChange={e => onChange(e.target.value)} style={invalid ? { borderColor: 'var(--error)' } : undefined} />
    </Field>
  )
}

function TextArea({ label, value, onChange, rows, helper, invalid }: { label: string; value: string; onChange: (v: string) => void; rows: number; helper?: string; invalid?: boolean }) {
  const id = `a-${label.replace(/\W+/g, '-').slice(0, 30)}`
  return (
    <Field label={label} id={id} helper={helper}>
      <textarea id={id} className="textarea" rows={rows} value={value} onChange={e => onChange(e.target.value)} style={invalid ? { borderColor: 'var(--error)' } : undefined} />
    </Field>
  )
}

function PersonCard({ person, onChange, onDelete }: { person: BriefPerson; onChange: (p: BriefPerson) => void; onDelete: () => void }) {
  return (
    <div className="card outlined column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <div className="grid-2" style={{ gap: 8 }}>
        <TextInput label="Nom" value={person.name} onChange={v => onChange({ ...person, name: v })} />
        <TextInput label="Fonction" value={person.role} onChange={v => onChange({ ...person, role: v })} />
      </div>
      <TextArea label="Ce qu'elle dit ou fait (résumé)" rows={2} value={person.says} onChange={v => onChange({ ...person, says: v })} />
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={onDelete}><IcDelete size={18} /> Retirer</button>
    </div>
  )
}

function QuoteCard({ quote, onChange, onDelete }: { quote: BriefQuote; onChange: (q: BriefQuote) => void; onDelete: () => void }) {
  return (
    <div className="card outlined column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <TextArea label="Citation, mot pour mot" rows={2} value={quote.text} onChange={v => onChange({ ...quote, text: v })} />
      <TextInput label="Auteur" value={quote.author} onChange={v => onChange({ ...quote, author: v })} />
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={onDelete}><IcDelete size={18} /> Retirer</button>
    </div>
  )
}
