// Questions de Claude pour compléter la fiche : réponses, questions ignorées, compléments déjà donnés, et bouton
// « Proposer les questions » (action Apps Script `questions`, d'après tout ce qui est connu). Partagé par l'écran Article
// (section « À compléter ») et l'assistant (étape 3).
import { useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { allQuestions, briefJson, openQuestions } from '../../article/brief'
import { getRedactionConfig, requestQuestions } from '../../automation/redaction'
import { store, useApp } from '../../store/app'
import { Field } from './common'

const qid = (q: string) => `q-${q.slice(0, 30).replace(/\W+/g, '-')}`

/** Réponses aux questions de Claude (proposées ou signalées par la rédaction), avec « Ignorer » et « Rétablir ». */
export function QuestionsPanel({ brief: b, intro }: { brief: ArticleBrief; intro?: string }) {
  const set = (patch: Partial<ArticleBrief>) => store.setArticle({ ...b, ...patch })
  const complements = b.complements ?? []
  const answerOf = (q: string) => complements.find(c => c.question === q)?.answer ?? ''
  const setAnswer = (q: string, answer: string) => set({
    complements: complements.some(c => c.question === q) ? complements.map(c => (c.question === q ? { ...c, answer } : c)) : [...complements, { question: q, answer }],
  })
  const ignoredSet = new Set(b.ignoredQuestions ?? [])
  const all = allQuestions(b)
  const shown = all.filter(q => !ignoredSet.has(q))
  const ignoredNow = all.filter(q => ignoredSet.has(q))
  const stillOpen = openQuestions(b)
  const olderAnswers = complements.filter(c => c.answer.trim() && !all.includes(c.question))
  const ignore = (q: string, on: boolean) => set({ ignoredQuestions: on ? [...(b.ignoredQuestions ?? []).filter(x => x !== q), q] : (b.ignoredQuestions ?? []).filter(x => x !== q) })
  return (
    <>
      {intro && <span className="body-sm muted">{intro}</span>}
      {shown.map(q => (
        <div key={q} className="col" style={{ gap: 2 }}>
          <Field label={q} id={qid(q)}>
            <textarea id={qid(q)} className="textarea" rows={2} placeholder="Votre réponse (laisser vide si inconnue)" value={answerOf(q)} onChange={e => setAnswer(q, e.target.value)} />
          </Field>
          {!answerOf(q).trim() && <button className="btn-text" style={{ alignSelf: 'flex-end' }} onClick={() => ignore(q, true)}>Ignorer cette question</button>}
        </div>
      ))}
      {ignoredNow.length > 0 && (
        <>
          <span className="field-label">Questions ignorées (non comptées dans le suivi)</span>
          {ignoredNow.map(q => (
            <div key={q} className="row ignored-question" style={{ gap: 8, alignItems: 'center' }}>
              <span className="body-sm muted grow">{q}</span>
              <button className="btn-text" onClick={() => ignore(q, false)}>Rétablir</button>
            </div>
          ))}
        </>
      )}
      {olderAnswers.length > 0 && (
        <>
          <span className="field-label">Compléments déjà donnés</span>
          {olderAnswers.map(c => (
            <Field key={c.question} label={c.question} id={qid(c.question)}>
              <textarea id={qid(c.question)} className="textarea" rows={2} value={c.answer} onChange={e => setAnswer(c.question, e.target.value)} />
            </Field>
          ))}
        </>
      )}
      {stillOpen.length > 1 && <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={() => set({ ignoredQuestions: [...new Set([...(b.ignoredQuestions ?? []), ...stillOpen])] })}>Ignorer les {stillOpen.length} questions sans réponse</button>}
    </>
  )
}

/**
 * « Proposer les questions » : Claude relit tout ce qui est connu (fiche, transcriptions des interviews, réponses déjà données,
 * article rédigé) et propose les questions qui manquent. Ouvert aux reporters. Les nouvelles questions remplacent les
 * précédentes propositions ; les réponses déjà données restent (compléments).
 */
export function SuggestQuestions({ brief: b, onDone }: { brief: ArticleBrief; onDone?: () => void }) {
  const project = useApp(s => s.project)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setError(null); setBusy(true)
    try {
      const config = await getRedactionConfig()
      if (!config) throw new Error("Rédaction automatique pas encore reliée à l'appli (Réglages généraux › Rédaction automatique).")
      const fiche = { ...briefJson(b, project) } as Record<string, unknown>
      delete fiche.redaction // état technique du programme : inutile pour les questions
      const c = b.redaction?.content
      const article = c ? { titre: b.subject, chapo: c.chapo, corps: c.corps.slice(0, 20000) } : null
      // Déjà posées : réponses données et questions ignorées (Claude ne les repose pas).
      const deja = [...(b.complements ?? []).filter(x => x.answer.trim()).map(x => x.question), ...(b.ignoredQuestions ?? [])]
      const questions = await requestQuestions(config, fiche, article, deja)
      const cur = store.get().project.article ?? b
      store.setArticle({ ...cur, questionIdeas: { at: Date.now(), questions } })
      store.toast(questions.length ? `${questions.length} question${questions.length > 1 ? 's' : ''} proposée${questions.length > 1 ? 's' : ''} par Claude.` : 'Claude ne voit rien à compléter.')
      onDone?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }
  return (
    <div className="col" style={{ gap: 6 }}>
      <button className="btn-outline block" disabled={busy} onClick={() => void run()}>
        {busy ? 'Claude relit tout ce qui est connu…' : b.questionIdeas ? 'Proposer de nouvelles questions' : 'Proposer les questions pour compléter'}
      </button>
      {error && <div className="notice">{error}</div>}
    </div>
  )
}
