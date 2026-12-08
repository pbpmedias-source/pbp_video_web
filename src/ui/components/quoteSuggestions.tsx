// Propositions de citations : une par interview transcrite, tirée mot pour mot de ses paroles (section « Personnes et citations »).
import { useMemo, useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { isVerbatim, localQuoteCandidates, quoteAuthor, transcriptKey } from '../../article/quotes'
import { getRedactionConfig, requestQuoteIdeas } from '../../automation/redaction'
import { nextId } from '../../model/model'
import { IcAdd } from '../icons'

export function QuoteSuggestions({ brief: b, onChange }: { brief: ArticleBrief; onChange: (p: Partial<ArticleBrief>) => void }) {
  const transcripts = b.transcripts ?? []
  const [pick, setPick] = useState<Record<string, number>>({})
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const items = useMemo(() => transcripts.map(t => {
    const key = transcriptKey(t)
    // Choix de Claude d'abord (s'ils sont toujours mot pour mot dans la transcription), puis choix sur l'appareil.
    const claude = (b.quoteIdeas?.[key] ?? []).filter(q => isVerbatim(q, t.texte))
    const local = localQuoteCandidates(t.texte)
    const candidates = [...claude, ...local.filter(l => !claude.some(c => isVerbatim(l, c) || isVerbatim(c, l)))]
    // Interview déjà citée : une citation de la liste en est tirée.
    const used = b.quotes.some(q => q.text.trim() && isVerbatim(q.text, t.texte))
    return { t, key, candidates, fromClaude: claude.length, used }
  }), [transcripts, b.quoteIdeas, b.quotes])

  const open = items.filter(x => !x.used && x.candidates.length)
  if (!items.length) return null

  const current = (x: (typeof items)[number]) => x.candidates[(pick[x.key] ?? 0) % x.candidates.length]
  const add = (list: typeof items) => onChange({ quotes: [...b.quotes, ...list.map(x => ({ id: nextId(), text: current(x), author: quoteAuthor(x.t) }))] })

  const askClaude = async () => {
    setAsking(true); setError(null)
    try {
      const config = await getRedactionConfig()
      if (!config) throw new Error("rédaction automatique pas encore reliée à l'appli (Réglages généraux › Rédaction automatique)")
      const res = await requestQuoteIdeas(config, transcripts.map(t => ({ personne: t.personne, paroles: t.texte })))
      const ideas: Record<string, string[]> = {}
      transcripts.forEach((t, i) => { ideas[transcriptKey(t)] = (res[i] ?? []).map(s => s.trim()).filter(s => isVerbatim(s, t.texte)) })
      onChange({ quoteIdeas: ideas })
      setPick({})
      if (!Object.values(ideas).some(l => l.length)) setError('Claude n\'a trouvé aucun passage citable mot pour mot.')
    } catch (e) { setError(`Choix impossible : ${e instanceof Error ? e.message : String(e)}`) }
    finally { setAsking(false) }
  }

  return (
    <div className="card outlined column quote-ideas" style={{ padding: 12, gap: 10, borderRadius: 14 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <strong className="body-md">Propositions tirées des interviews</strong>
        {open.length > 1 && <button className="btn-text" onClick={() => add(open)}><IcAdd size={18} /> Tout ajouter ({open.length})</button>}
      </div>
      {items.map(x => {
        const author = quoteAuthor(x.t)
        if (x.used) return <p key={x.key} className="body-sm muted" style={{ margin: 0 }}>✓ {author || x.t.video} : déjà citée.</p>
        if (!x.candidates.length) return <p key={x.key} className="body-sm muted" style={{ margin: 0 }}>{author || x.t.video} : paroles trop courtes pour une citation.</p>
        const i = (pick[x.key] ?? 0) % x.candidates.length
        return (
          <div key={x.key} className="column quote-idea" style={{ gap: 6 }}>
            <blockquote className="body-md" style={{ margin: 0 }}>« {x.candidates[i]} »</blockquote>
            <span className="body-sm muted">
              — {author || <em>personne inconnue (ajoutez une légende avec son nom à l'interview « {x.t.video} »)</em>}
              {i < x.fromClaude ? ' · choisie par Claude' : ''}
            </span>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn-outline" onClick={() => add([x])}><IcAdd size={18} /> Ajouter</button>
              {x.candidates.length > 1 && <button className="btn-text" onClick={() => setPick({ ...pick, [x.key]: i + 1 })}>Autre proposition ({i + 1}/{x.candidates.length})</button>}
            </div>
          </div>
        )
      })}
      <button className="btn-text" style={{ alignSelf: 'flex-start' }} disabled={asking} onClick={() => void askClaude()}>
        {asking ? 'Claude lit les interviews…' : 'Choisir les citations avec Claude'}
      </button>
      {error && <p className="body-sm" style={{ margin: 0, color: "var(--error)" }}>{error}</p>}
      <p className="body-sm muted" style={{ margin: 0 }}>Toujours recopiées mot pour mot depuis les sous-titres relus : corrigez-les dans Sous-titres si un mot est faux.</p>
    </div>
  )
}
