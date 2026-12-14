// Assistant de publication : les 7 étapes d'un nouveau projet, chacune avec son état (déduit du projet) et ses actions.
// Il guide sans remplacer les écrans existants : chaque bouton ouvre l'écran voulu, dont le retour ramène ici.
// Étapes 1 et 2 dans l'ordre voulu. Profil Reporter : étapes 1 à 3 puis envoi du projet pour validation.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { StepId, StepInfo } from '../../article/assistant'
import { MARK, assistantProgress, assistantSteps, currentStep } from '../../article/assistant'
import { missingFields } from '../../article/brief'
import { syncBrief } from '../../article/pipeline'
import { refreshWpStatus } from '../../article/wpStatus'
import { applyEnd, applyTitle, cardSource, localCardTexts } from '../../article/cardTexts'
import { getRedactionConfig, requestCardTexts } from '../../automation/redaction'
import { isCarton } from '../../model/model'
import { store, useApp } from '../../store/app'
import { TopBar } from '../components/common'
import { ArticleActions, PublishedStatus } from './ArticleActions'
import { QuestionsPanel, SuggestQuestions } from '../components/questions'
import { ValidationPanel } from '../components/validation'
import { SocialTexts } from '../components/socialTexts'
import { SubmitPanel } from '../components/submit'
import { AutoStatus } from './SubtitlesScreen'
import { IcCheck } from '../icons'

export interface AssistantNav {
  onBack: () => void
  onVideo: () => void
  onArticle: () => void
  onEditClip: (id: number) => void
  onSubtitles: () => void
  onPreview: () => void
  onEditTitle: () => void
  onEditEnd: () => void
}

export function AssistantScreen(nav: AssistantNav) {
  const project = useApp(s => s.project)
  const role = useApp(s => s.role)
  // Fiche prête (créée depuis le montage si besoin), assistant démarré, statut WordPress relu si l'article est publié.
  useEffect(() => {
    syncBrief()
    store.startAssistant()
    const r = store.get().project.article?.redaction
    if (store.get().role === 'owner' && r && !r.draft) void refreshWpStatus().catch(() => undefined)
  }, [])
  const steps = assistantSteps(project, role)
  const progress = assistantProgress(project, role)
  // Étape ouverte : celle à faire, puis celle choisie par l'utilisateur.
  const [open, setOpen] = useState<StepId | null>(() => currentStep(steps))
  const b = project.article
  if (!b) return null

  return (
    <div className="screen">
      <TopBar onBack={nav.onBack} backLabel="Retour au projet" title="Assistant de publication" subtitle={project.name} />
      <main className="content" style={{ gap: 10 }}>
        <div className="assistant-progress" aria-label={progress.label}>
          {steps.map(s => <span key={s.id} className={`dot ${s.state}${s.id === progress.current && !progress.finished ? ' current' : ''}${s.optional ? ' optional' : ''}`} />)}
        </div>
        <span className="body-sm muted" style={{ padding: '0 4px' }}>
          {progress.label}. {role === 'owner' ? 'Les étapes 1 et 2 se font dans l\'ordre voulu.' : 'Profil Reporter : étapes 1 à 3, puis envoi du projet pour validation.'}
        </span>
        {steps.map(s => (
          <StepCard key={s.id} step={s} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)}>
            <StepBody id={s.id} step={s} nav={nav} />
          </StepCard>
        ))}
        {role !== 'owner' && (
          <div className="card column" style={{ gap: 8 }}>
            <span className="title-sm">Envoyer pour validation</span>
            <span className="body-sm muted">Une fois les étapes faites, envoyez le projet : l'owner relit, fait rédiger l'article et le publie.</span>
            <SubmitPanel />
          </div>
        )}
      </main>
    </div>
  )
}

function StepCard({ step: s, open, onToggle, children }: { step: StepInfo; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={`assistant-step ${s.state}${open ? ' open' : ''}`}>
      <button className="assistant-head" onClick={onToggle} aria-expanded={open}>
        <span className="assistant-num" aria-hidden>{s.state === 'done' ? <IcCheck size={16} /> : s.id}</span>
        <span className="col grow" style={{ gap: 2, textAlign: 'left' }}>
          <span className="body-lg semi">{s.title}</span>
          <span className="body-sm muted">{s.state === 'done' ? 'Fait · ' : s.state === 'partial' ? 'En cours · ' : ''}{s.summary}</span>
        </span>
        <span className="link" aria-hidden style={{ fontSize: 20 }}>{open ? '⌃' : '⌄'}</span>
      </button>
      {open && <div className="assistant-body">{children}</div>}
    </section>
  )
}

/** « Marquer comme faite » pour une étape que l'appli ne peut pas constater seule (ou à passer). */
function ManualDone({ id, step }: { id: StepId; step: StepInfo }) {
  const marks = useApp(s => s.project.assistant?.marks ?? {})
  const manual = !!marks[MARK.done(id)]
  if (step.state === 'done' && !manual) return null
  return (
    <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={() => store.markAssistant(MARK.done(id), !manual)}>
      {manual ? 'Annuler « étape faite »' : 'Marquer cette étape comme faite'}
    </button>
  )
}

function StepBody({ id, step, nav }: { id: StepId; step: StepInfo; nav: AssistantNav }) {
  const project = useApp(s => s.project)
  const role = useApp(s => s.role)
  const b = project.article!
  const r = b.redaction
  const owner = role === 'owner'

  if (id === 1) {
    const interviews = project.clips.filter(c => c.type === 'INTERVIEW')
    const media = project.clips.filter(c => !isCarton(c)).length
    return (
      <>
        <p className="body-sm muted">
          Ajoutez les photos et les vidéos. Pour chaque vidéo où quelqu'un parle, choisissez le type <b>Interview</b> et saisissez le
          nom de la personne dans sa légende : ses paroles sont transcrites sur l'appareil, pour les sous-titres et pour l'article.
        </p>
        <button className={media ? 'btn-outline block' : 'btn block'} onClick={nav.onVideo}>{media ? 'Gérer les médias' : 'Ajouter les médias'}</button>
        {interviews.map(c => {
          const named = c.captions.find(x => x.name.trim() && x.name !== 'Prénom Nom')?.name
          return (
            <button key={c.id} className="card assistant-row" onClick={() => nav.onEditClip(c.id)}>
              <span className="col grow" style={{ gap: 0, textAlign: 'left' }}>
                <span className="body-md semi">{named ?? 'Interview : nom à saisir'}</span>
                <span className="body-sm muted">{c.subtitles?.length ? `Transcrite · ${c.subtitles.length} ligne(s)` : 'Transcription à venir'}</span>
              </span>
              <span className="label-lg link">{named ? 'Ouvrir' : 'Saisir le nom'}</span>
            </button>
          )
        })}
        {interviews.length > 0 && <AutoStatus />}
        {interviews.some(c => c.subtitles?.length) && <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={nav.onSubtitles}>Relire les transcriptions (sous-titres)</button>}
        <ManualDone id={1} step={step} />
      </>
    )
  }

  if (id === 2) {
    const missing = missingFields(b)
    return (
      <>
        <p className="body-sm muted">
          Remplissez la fiche (sujet, faits, personnes, citations…). {owner ? 'Claude rédige ensuite une version 1 pour relecture : rien n\'est envoyé sur le site ni sur YouTube.' : ''}
          {' '}Une ébauche des génériques de la vidéo est tirée de la fiche{owner ? ' ou de la version 1' : ''}.
        </p>
        <button className={missing.length ? 'btn block' : 'btn-outline block'} onClick={nav.onArticle}>{missing.length ? `Remplir la fiche (${missing.join(' et ')})` : 'Relire ou compléter la fiche'}</button>
        {owner && (r
          ? <div className="notice ok">Version 1 rédigée. Relisez-la dans l'écran Article ; les questions de l'étape 3 servent à la compléter.</div>
          : <ArticleActions brief={b} onInvalid={nav.onArticle} scope="draft" />)}
        <CardsButton mark={MARK.cardsDraft} label="Créer l'ébauche des génériques" nav={nav} />
        <ManualDone id={2} step={step} />
      </>
    )
  }

  if (id === 3) return (
    <>
      <QuestionsPanel brief={b} intro="Claude relit tout ce qui est connu (fiche, transcriptions des interviews, réponses déjà données, version rédigée) et pose les questions qui manquent. Répondez à celles que vous pouvez ; ignorez celles sans objet." />
      <SuggestQuestions brief={b} />
      <ManualDone id={3} step={step} />
    </>
  )

  if (id === 4) return (
    <>
      <p className="body-sm muted">Claude complète la version 1 avec vos réponses (votre texte et vos corrections sont gardés). Puis les génériques sont refaits d'après l'article.</p>
      {!r ? <div className="notice info">Rédigez d'abord la version 1 (étape 2).</div> : <ArticleActions brief={b} onInvalid={nav.onArticle} scope="relaunch" />}
      {r && <button className="btn-outline block" onClick={nav.onArticle}>Relire l'article</button>}
      <CardsButton mark={MARK.cardsFinal} label="Refaire les génériques d'après l'article" nav={nav} disabled={!r} />
      <ManualDone id={4} step={step} />
    </>
  )

  if (id === 5) return (
    <>
      <p className="body-sm muted">Regardez l'aperçu, ajustez le montage et relisez les sous-titres. Puis publiez : la vidéo part sur YouTube en non répertoriée et l'article arrive en brouillon dans WordPress (rien n'est encore visible sur le site).</p>
      <div className="grid-2">
        <button className="btn-outline" onClick={nav.onPreview} disabled={!project.clips.length}>Aperçu de la vidéo</button>
        <button className="btn-outline" onClick={nav.onVideo}>Ajuster le montage</button>
      </div>
      {project.clips.some(c => c.subtitles?.length) && <button className="btn-outline block" onClick={nav.onSubtitles}>Relire les sous-titres</button>}
      {!r ? <div className="notice info">Rédigez d'abord l'article (étapes 2 et 4).</div>
        : r.draft ? <ArticleActions brief={b} onInvalid={nav.onArticle} onReveal={nav.onArticle} scope="publish" />
          : <PublishedStatus brief={b} />}
    </>
  )

  if (id === 6) return !r || r.draft ? <div className="notice info">Publiez d'abord l'article (étape 5).</div> : (
    <>
      <p className="body-sm muted">Relisez l'article tel qu'il apparaîtra (aperçu ou WordPress), puis mettez-le en ligne ou programmez-le. La vidéo YouTube reste non répertoriée.</p>
      <PublishedStatus brief={b} site />
      <ValidationPanel brief={b} />
      <ManualDone id={6} step={step} />
    </>
  )

  return !r || r.draft ? <div className="notice info">Disponible une fois l'article publié.</div> : (
    <>
      <SocialTexts brief={b} />
      <ManualDone id={7} step={step} />
    </>
  )
}

/** Génériques de début et de fin écrits d'après l'article (ou la fiche), appliqués d'un coup, avec « Annuler ». */
function CardsButton({ mark, label, nav, disabled }: { mark: string; label: string; nav: AssistantNav; disabled?: boolean }) {
  const project = useApp(s => s.project)
  const done = !!project.assistant?.marks?.[mark]
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const p = store.get().project
      const config = await getRedactionConfig()
      const source = cardSource(p)
      const texts = config && source ? await requestCardTexts(config, source) : localCardTexts(p)
      if (!texts) { store.toast('Remplissez d\'abord la fiche (sujet, faits).'); return }
      const before = { title: p.titleCard, end: p.endCard }
      store.setTitleCard(applyTitle(p.titleCard, texts.debut))
      store.setEndCard(applyEnd(p.endCard, texts.fin))
      store.markAssistant(mark)
      store.toast('Génériques de début et de fin remplis. Vérifiez-les dans la vidéo.', {
        label: 'Annuler', run: () => { store.setTitleCard(before.title); store.setEndCard(before.end); store.markAssistant(mark, false) },
      })
    } catch (e) {
      store.toast(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }
  return (
    <div className="col" style={{ gap: 6 }}>
      <button className={done ? 'btn-outline block' : 'btn block'} disabled={busy || disabled} onClick={() => void run()}>
        {busy ? 'Écriture des génériques…' : done ? `${label} (déjà fait : refaire)` : label}
      </button>
      {done && (
        <div className="grid-2">
          <button className="btn-text" onClick={nav.onEditTitle}>Générique de début</button>
          <button className="btn-text" onClick={nav.onEditEnd}>Générique de fin</button>
        </div>
      )}
    </div>
  )
}
