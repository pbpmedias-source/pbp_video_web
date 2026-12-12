// Écran Article d'un projet : un seul écran pour la première publication et les corrections.
//  - avant publication : la fiche (pré-remplie avec le montage) puis « Publier l'article » ;
//  - après : l'article publié (titre, chapô, texte, extrait, champs communs avec la fiche, légendes des photos),
//    « Republier mes modifications » (sans nouvelle rédaction) ou « Relancer la rédaction » (Claude réécrit).
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { ArticleBrief, BriefPerson, BriefQuote, GalleryPhoto } from '../../article/brief'
import { openQuestions, WRITER_PROFILES, writerInfo, ARTICLE_FORMATS, ARTICLE_LENGTHS, MAX_GALLERY, prefillBrief, refreshBrief } from '../../article/brief'
import { migrateBrief } from '../../article/pipeline'
import { refreshWpStatus } from '../../article/wpStatus'
import type { WpTaxonomy } from '../../automation/redaction'
import { cachedTaxonomy, categoryTree, fetchTaxonomy, getRedactionConfig } from '../../automation/redaction'
import { ArticleActions, PublishedStatus, articleSituation, followUpFamily } from './ArticleActions'
import { ArticlePreview } from '../components/articlePreview'
import { SocialTexts } from '../components/socialTexts'
import { QuoteSuggestions } from '../components/quoteSuggestions'
import { AiLevelField } from '../components/aiLevel'
import { aiLevelOf } from '../../article/aiLevel'
import { FoldSection, useFoldState, type FoldFamily } from '../components/foldSection'

/** Famille (couleur) de chaque section repliable. */
const SECTION_FAMILY: Record<string, FoldFamily> = {
  completer: 'contenu', texte: 'contenu',
  essentiel: 'contenu', classement: 'classement',
  medias: 'medias', reseaux: 'medias',
  faits: 'claude', personnes: 'claude', redaction: 'claude',
  situation: 'suivi', etat: 'suivi',
}
import { isCarton, isVideo, nextId } from '../../model/model'
import { store, useApp } from '../../store/app'
import { importGalleryFiles, missingPublishedPhotos, recoverPublishedPhotos } from '../../article/send'
import { describeDriveError } from '../../google/drive'
import { prepareAuth } from '../../youtube/auth'
import { BottomSheet, Field, MediaThumbnail, SheetAction, Switch, TopBar } from '../components/common'
import { IcAdd, IcCheck, IcClose, IcDelete, IcImage, IcLines, IcStar } from '../icons'

/** Sur Android, la galerie peut transmettre des fichiers que Chrome refuse de lire : on propose aussi « Fichiers ». */
const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

export function ArticleScreen({ onBack }: { onBack: () => void }) {
  const project = useApp(s => s.project)
  // Première ouverture : fiche pré-remplie ; ensuite, on complète avec les nouveautés du montage
  // (et on reprend le texte des articles publiés avec une version précédente).
  useEffect(() => {
    store.setArticle(migrateBrief(project.article ? refreshBrief(project.article, project) : prefillBrief(project)))
    void prepareAuth()
    if (store.get().role === 'owner') void refreshWpStatus().catch(() => undefined) // statut WordPress à jour
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const b = project.article
  const [showMissing, setShowMissing] = useState(false)
  const [preview, setPreview] = useState(false)
  const role = useApp(s => s.role)
  // Sections ouvertes par défaut : la fiche (avant rédaction) ou le texte de l'article (après).
  const published = !!project.article?.redaction
  const folds = useFoldState(published ? 'article' : 'fiche', published ? ['situation', 'completer', 'texte'] : ['essentiel', 'faits'])
  // Situation de l'article (rédigé ou publié) : état, modifications en attente et boutons Publier / Republier / Relancer.
  const { summary: situationSummary, needsAction, state: followUp } = articleSituation(b)
  // Une action attend (publier, republier, relancer) : la section s'ouvre à l'arrivée sur l'écran.
  const situationShown = useRef(false)
  useEffect(() => {
    if (situationShown.current || !needsAction) return
    situationShown.current = true
    if (!folds.isOpen('situation')) folds.reveal(['situation'])
  }, [needsAction]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return null
  const set = (patch: Partial<ArticleBrief>) => store.setArticle({ ...b, ...patch })
  const r = b.redaction
  const content = r?.content
  const setContent = (patch: Partial<NonNullable<typeof content>>) => r && content && store.setArticle({ ...b, redaction: { ...r, content: { ...content, ...patch } } })
  // Titres proposés par Claude (titre d'origine et variantes), sauf celui déjà choisi.
  const titleIdeas = r?.article ? [r.article.titre, ...(r.article.variantes_titre ?? [])]
    .map(t => (t ?? '').trim()).filter((t, i, all) => t && t !== b.subject.trim() && all.indexOf(t) === i) : []
  // Informations manquantes signalées par Claude, et réponses déjà données (transmises dans la fiche).
  const complements = b.complements ?? []
  const answerOf = (q: string) => complements.find(c => c.question === q)?.answer ?? ''
  const setAnswer = (q: string, answer: string) => set({
    complements: complements.some(c => c.question === q) ? complements.map(c => (c.question === q ? { ...c, answer } : c)) : [...complements, { question: q, answer }],
  })
  // Messages de la rédaction (plume remplacée, compte WordPress absent) : affichés comme informations, pas comme questions.
  const isNote = (m: string) => /^(Plume remplacée|Compte WordPress de la plume)/i.test(m)
  const plumeNotes = (r?.missing ?? []).filter(isNote)
  const ignoredSet = new Set(b.ignoredQuestions ?? [])
  const allQuestions = (r?.missing ?? []).filter(m => !isNote(m))
  const missingNow = allQuestions.filter(m => !ignoredSet.has(m))
  const ignoredNow = allQuestions.filter(m => ignoredSet.has(m))
  const stillOpen = openQuestions(b)
  const ignore = (q: string, on: boolean) => set({ ignoredQuestions: on ? [...(b.ignoredQuestions ?? []).filter(x => x !== q), q] : (b.ignoredQuestions ?? []).filter(x => x !== q) })
  // Plume utilisée par la dernière rédaction (sinon celle choisie dans la fiche).
  const plumeLabel = r?.profile || (b.writer && b.writer !== 'auto' ? b.writer : '')
  const olderAnswers = complements.filter(c => c.answer.trim() && !allQuestions.includes(c.question))

  // Sections repliables : regroupées par usage, ouvertes au clic (résumé d'une ligne quand elles sont fermées).
  const gallery = b.gallery ?? []
  const withVideo = b.withVideo !== false
  const tagCount = b.keywords.split(',').map(t => t.trim()).filter(Boolean).length
  const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`
  const formatLabel = ARTICLE_FORMATS.find(f => f.id === b.format)?.label ?? b.format
  const lengthLabel = ARTICLE_LENGTHS.find(l => l.id === b.length)?.label ?? ''
  const writerLabel = !b.writer || b.writer === 'auto' ? 'plume automatique' : `plume ${b.writer}`
  const firstLine = (t: string) => t.split('\n').map(x => x.trim()).find(Boolean) ?? ''
  const sec = (id: string, title: string, summary: ReactNode, children: ReactNode, accent?: boolean) => (
    <FoldSection key={id} id={id} family={id === 'etat' ? followUpFamily(followUp) : SECTION_FAMILY[id]} title={title} summary={summary} accent={accent} open={folds.isOpen(id)} onToggle={() => folds.toggle(id)}>{children}</FoldSection>
  )
  const invalid = () => { setShowMissing(true); folds.reveal(['essentiel', 'texte', 'faits']) }
  /** Liste de contrôle : ouvre la section à corriger et la fait défiler à l'écran. */
  const reveal = (id: string) => {
    folds.reveal([id])
    setTimeout(() => document.getElementById(`fold-${id}`)?.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }
  const actionsBlock = <ArticleActions brief={b} onInvalid={invalid} onReveal={reveal} />

  const titleFields = (
    <>
      <TextInput label={r ? `Titre *${plumeLabel ? ` · plume : ${plumeLabel}` : ''}` : 'Sujet (titre provisoire) *'} value={b.subject} invalid={showMissing && !b.subject.trim()} onChange={v => set({ subject: v })} />
      {plumeNotes.map(n => <span key={n} className="body-sm" style={{ color: '#FFD2AE' }}>{n}</span>)}
      {titleIdeas.length > 0 && (
        <div className="col" style={{ gap: 6 }}>
          <span className="body-sm muted">Autres titres proposés par Claude (touchez pour choisir) :</span>
          {titleIdeas.map(t => (
            <button key={t} className="chip" style={{ height: 'auto', minHeight: 36, padding: '8px 12px', textAlign: 'left', whiteSpace: 'normal', lineHeight: 1.3 }} onClick={() => set({ subject: t })}>{t}</button>
          ))}
        </div>
      )}
    </>
  )
  const classementFields = (
    <>
      <CategoryField value={b.category} onChange={v => set({ category: v })} published={!!r} />
      <TextInput label="Étiquettes (séparées par des virgules)" value={b.keywords} onChange={v => set({ keywords: v })} />
      <SiteTags value={b.keywords} onChange={v => set({ keywords: v })} />
      <TextInput label="Signature" value={b.author} onChange={v => set({ author: v })} />
      <AiLevelField brief={b} onChange={set} />
    </>
  )
  const classementSummary = [b.category || 'Sans catégorie', plural(tagCount, 'étiquette'), b.author, `IA niveau ${aiLevelOf(b)}`].filter(Boolean).join(' · ')

  const sections = {
    completer: (allQuestions.length > 0 || olderAnswers.length > 0) && sec('completer', 'À compléter',
      [stillOpen.length ? `${plural(stillOpen.length, 'question')} de Claude` : allQuestions.length ? 'Questions traitées' : 'Compléments déjà donnés',
        ignoredNow.length && `${ignoredNow.length} ignorée${ignoredNow.length > 1 ? 's' : ''}`].filter(Boolean).join(' · '), (
        <>
          <span className="body-sm muted">Informations que Claude n'a pas trouvées dans la fiche. Répondez ici, puis « Relancer la rédaction › Compléter l'article actuel » pour les intégrer. Une question sans objet peut être ignorée : elle ne compte plus dans le suivi.</span>
          {missingNow.map(q => (
            <div key={q} className="col" style={{ gap: 2 }}>
              <Field label={q} id={`q-${q.slice(0, 30).replace(/\W+/g, '-')}`}>
                <textarea id={`q-${q.slice(0, 30).replace(/\W+/g, '-')}`} className="textarea" rows={2} placeholder="Votre réponse (laisser vide si inconnue)" value={answerOf(q)} onChange={e => setAnswer(q, e.target.value)} />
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
                <Field key={c.question} label={c.question} id={`q-${c.question.slice(0, 30).replace(/\W+/g, '-')}`}>
                  <textarea id={`q-${c.question.slice(0, 30).replace(/\W+/g, '-')}`} className="textarea" rows={2} value={c.answer} onChange={e => setAnswer(c.question, e.target.value)} />
                </Field>
              ))}
            </>
          )}
          {stillOpen.length > 1 && <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={() => set({ ignoredQuestions: [...new Set([...(b.ignoredQuestions ?? []), ...stillOpen])] })}>Ignorer les {stillOpen.length} questions sans réponse</button>}
        </>
      ), stillOpen.length > 0),
    texte: content && sec('texte', "Texte de l'article", b.subject || 'Titre à saisir', (
      <>
        {titleFields}
        <button className="btn-outline block" onClick={() => setPreview(true)}>Aperçu de l'article (tel que sur le site)</button>
        <TextArea label="Chapô (en gras en tête d'article, et en description YouTube)" rows={3} value={content.chapo} onChange={v => setContent({ chapo: v })} />
        <TextArea label="Texte de l'article" rows={16} value={content.corps} onChange={v => setContent({ corps: v })}
          helper={<>Ligne vide = nouveau paragraphe · <b>## </b>intertitre · <b>&gt; </b>citation · <b>- </b>liste · <b>**gras**</b> · <b>*italique*</b> · [texte](https://lien)</>} />
        <TextArea label="Extrait (résumé affiché dans les listes d'articles)" rows={2} value={content.extrait} onChange={v => setContent({ extrait: v })} />
      </>
    )),
    essentiel: !r && sec('essentiel', "L'essentiel", b.subject || 'Sujet à saisir', (
      <>
        <p className="body-sm muted" style={{ margin: 0 }}>Pré-remplie avec le montage (générique, légendes, citations). Claude n'utilise que ce qui est écrit ici : soyez précis sur les faits, les noms et les chiffres.</p>
        {titleFields}
      </>
    )),
    classement: sec('classement', 'Classement et signature', classementSummary, (
      <>
        {r && <p className="body-sm muted" style={{ margin: 0 }}>Titre, catégorie, étiquettes, signature et légendes des photos sont communs à la fiche et à l'article publié.</p>}
        {classementFields}
      </>
    )),
    medias: sec('medias', 'Photos et vidéo',
      [plural(gallery.length, 'photo'), withVideo ? 'avec vidéo' : 'sans vidéo', b.village !== false ? 'Village en images' : 'hors Village en images'].join(' · '), (
        <>
          <VideoChoice brief={b} onChange={set} />
          <GallerySection brief={b} onChange={set} />
          <div className="toggle-row">
            <div className="col grow" style={{ gap: 0 }}>
              <span className="body-md">Afficher dans « Village en images »</span>
              <span className="body-sm muted">Titre de l'article et 6 photos au plus, sous le mois de publication, une fois l'article en ligne sur le site.</span>
            </div>
            <Switch label="Afficher dans Village en images" checked={b.village !== false} onChange={v => set({ village: v })} />
          </div>
        </>
      )),
    reseaux: content && role === 'owner' && sec('reseaux', 'Réseaux sociaux', b.social ? 'Textes Facebook et Instagram prêts' : 'Textes pour Facebook et Instagram', <SocialTexts brief={b} />),
    faits: sec('faits', r ? 'Informations pour Claude' : 'Les faits', firstLine(b.facts) || (b.transcripts?.length ? `Paroles de ${b.transcripts.length} interview${b.transcripts.length > 1 ? 's' : ''}` : 'Faits essentiels à saisir'), (
      <>
        {r && <p className="body-sm muted" style={{ margin: 0 }}>Utilisées quand Claude rédige. Après une modification, « Relancer la rédaction » complète l'article actuel ou le réécrit, au choix.</p>}
        <TextInput label="Angle : le message principal de l'article" value={b.angle} onChange={v => set({ angle: v })} />
        <TextArea label={`Faits essentiels${b.transcripts?.length ? '' : ' *'} (qui, quoi, quand, où, pourquoi, comment)`} rows={6} value={b.facts} invalid={showMissing && !b.facts.trim() && !b.transcripts?.length} onChange={v => set({ facts: v })}
          helper={b.transcripts?.length ? 'Facultatifs : les paroles des interviews ci-dessous sont déjà transmises à Claude. Ajoutez ce que la vidéo ne dit pas.' : 'Une information par ligne suffit, inutile de rédiger.'} />
        {(b.transcripts?.length ?? 0) > 0 && (
          <div className="card outlined column" style={{ gap: 6, padding: 12 }}>
            <span className="body-md semi">Paroles des interviews ({b.transcripts!.length}), transmises à Claude</span>
            <span className="body-sm muted">Tirées des sous-titres (Gestion de la vidéo › Sous-titres, où les corriger). Une nouvelle interview transcrite après la rédaction propose de la relancer.</span>
            {b.transcripts!.map((t, i) => (
              <details key={i}>
                <summary className="body-sm" style={{ cursor: 'pointer' }}>{t.personne || t.video} · {t.texte.split(' ').length} mots</summary>
                <p className="body-sm" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{t.texte}</p>
              </details>
            ))}
          </div>
        )}
        <div className="grid-2" style={{ gap: 8 }}>
          <TextInput label="Date" value={b.date} onChange={v => set({ date: v })} />
          <TextInput label="Lieu" value={b.place} onChange={v => set({ place: v })} />
        </div>
        <TextArea label="Contexte, historique, chiffres" rows={4} value={b.context} onChange={v => set({ context: v })} />
        <TextArea label="Sources et liens (un par ligne)" rows={3} value={b.sources} onChange={v => set({ sources: v })} />
      </>
    ), showMissing && !b.facts.trim() && !b.transcripts?.length),
    personnes: sec('personnes', 'Personnes et citations', `${plural(b.people.length, 'personne')} · ${plural(b.quotes.length, 'citation')}`, (
      <>
        <h3 className="title-sm">Personnes</h3>
        {b.people.map(x => <PersonCard key={x.id} person={x} onChange={u => set({ people: b.people.map(p => (p.id === u.id ? u : p)) })} onDelete={() => set({ people: b.people.filter(p => p.id !== x.id) })} />)}
        <button className="btn-outline block" style={{ height: 44 }} onClick={() => set({ people: [...b.people, { id: nextId(), name: '', role: '', says: '' }] })}><IcAdd size={18} /> Ajouter une personne</button>
        <h3 className="title-sm" style={{ marginTop: 8 }}>Citations exactes</h3>
        <QuoteSuggestions brief={b} onChange={set} />
        {b.quotes.length === 0 && <p className="body-sm muted" style={{ margin: 0 }}>Les cartons « citation » du montage apparaissent ici automatiquement.</p>}
        {b.quotes.map(x => <QuoteCard key={x.id} quote={x} onChange={u => set({ quotes: b.quotes.map(q => (q.id === u.id ? u : q)) })} onDelete={() => set({ quotes: b.quotes.filter(q => q.id !== x.id) })} />)}
        <button className="btn-outline block" style={{ height: 44 }} onClick={() => set({ quotes: [...b.quotes, { id: nextId(), text: '', author: '' }] })}><IcAdd size={18} /> Ajouter une citation</button>
      </>
    )),
    redaction: sec('redaction', 'Consignes de rédaction', [formatLabel, lengthLabel, writerLabel].filter(Boolean).join(' · '), (
      <>
        <Field label="Format de l'article" id="art-format">
          <select id="art-format" className="select" value={b.format} onChange={e => set({ format: e.target.value as ArticleBrief['format'] })}>
            {ARTICLE_FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </Field>
        <span className="field-label">Longueur</span>
        <div className="chips" role="radiogroup" aria-label="Longueur">
          {ARTICLE_LENGTHS.map(l => <button key={l.id} role="radio" aria-checked={b.length === l.id} className={`chip${b.length === l.id ? ' sel' : ''}`} onClick={() => set({ length: l.id })}>{l.label}</button>)}
        </div>
        <span className="field-label">Plume (style d'écriture virtuel, généré avec l'IA)</span>
        <div className="chips" role="radiogroup" aria-label="Plume">
          {WRITER_PROFILES.map(w => (
            <button key={w.id} role="radio" aria-checked={(b.writer ?? 'auto') === w.id} title={w.description}
              className={`chip${(b.writer ?? 'auto') === w.id ? ' sel' : ''}`} onClick={() => set({ writer: w.id })}>{w.label}</button>
          ))}
        </div>
        <span className="body-sm muted">
          {writerInfo(b.writer)?.description ?? `Ancien profil « ${b.writer} » : traduit automatiquement en plume lors de la rédaction.`}.
          {' '}Signature : « Par [plume], plume IA de PBP Médias. » ; l'article est attribué au compte WordPress de la plume.
        </span>
        <TextArea label="Consignes pour Claude (facultatif)" rows={3} value={b.instructions} onChange={v => set({ instructions: v })}
          helper="Ex. : ton chaleureux, mettre en avant l'association, finir par les horaires d'ouverture." />
      </>
    )),
    etat: r && sec('etat', r.draft ? "État de l'article" : 'Dernière publication', r.draft ? 'Rédigé, pas encore publié' : 'Détails de la dernière publication', <PublishedStatus brief={b} />),
  }

  return (
    <div className="screen">
      <TopBar wide title="Article" subtitle={r?.draft ? 'Rédigé · relisez, corrigez puis publiez' : r ? 'Publié · modifiez puis republiez' : "Fiche pour l'article du site, rédigé par Claude"} onBack={onBack} />
      <main className="content wide">
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginBottom: 8 }}>
          <button className="btn-text" onClick={() => folds.setAll([...Object.keys(sections), 'situation'])}>Tout déplier</button>
          <button className="btn-text" onClick={() => folds.setAll([])}>Tout replier</button>
        </div>
        <div className="split">
          <div className="col" style={{ gap: 10 }}>
            {r && <FoldSection key="situation" id="situation" family={followUpFamily(followUp)} title="Situation de l'article" summary={situationSummary}
              accent={needsAction} open={folds.isOpen('situation')} onToggle={() => folds.toggle('situation')}>{actionsBlock}</FoldSection>}
            {r ? <>{sections.completer}{sections.texte}</> : sections.essentiel}
            {sections.faits}{sections.personnes}{sections.redaction}
          </div>
          <div className="col" style={{ gap: 10 }}>
            {sections.medias}{sections.reseaux}
            {sections.classement}
            {!r && actionsBlock}
            {sections.etat}
          </div>
        </div>
      </main>
      {preview && b.redaction?.content && <ArticlePreview brief={b} onClose={() => setPreview(false)} />}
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

function TextArea({ label, value, onChange, rows, helper, invalid }: { label: string; value: string; onChange: (v: string) => void; rows: number; helper?: ReactNode; invalid?: boolean }) {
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


/**
 * Galerie photo en fin d'article : photos du montage et/ou autres photos, dans l'ordre (la première sert d'image à la une).
 * Les légendes et textes alternatifs sont rédigés par Claude d'après les photos.
 */
function GallerySection({ brief, onChange }: { brief: ArticleBrief; onChange: (p: Partial<ArticleBrief>) => void }) {
  const project = useApp(s => s.project)
  const gallery = brief.gallery ?? []
  const [picking, setPicking] = useState(false)
  const [importing, setImporting] = useState<string | null>(null)
  const [sourceSheet, setSourceSheet] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const filesPicker = useRef<HTMLInputElement>(null)
  const montagePhotos = project.clips.filter(c => !isVideo(c) && !isCarton(c))
  const inGallery = new Set(gallery.map(g => g.mediaId))
  const room = MAX_GALLERY - gallery.length
  const setGallery = (g: GalleryPhoto[]) => onChange({ gallery: g })
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= gallery.length) return
    const g = [...gallery]; const [x] = g.splice(i, 1); g.splice(j, 0, x); setGallery(g)
  }
  const toggle = (mediaId: string, name: string) => {
    if (inGallery.has(mediaId)) setGallery(gallery.filter(g => g.mediaId !== mediaId))
    else if (room > 0) setGallery([...gallery, { id: nextId(), mediaId, name }])
  }
  const addFiles = async (files: File[]) => {
    if (!files.length) return
    setImporting('Ajout…'); setProblems([])
    try {
      const { added, refused } = await importGalleryFiles(files, room, (done, total) => setImporting(`Ajout ${done + 1}/${total}…`))
      // Fiche relue au moment de l'ajout : d'autres modifications ont pu avoir lieu pendant l'import.
      const current = store.get().project.article?.gallery ?? []
      setGallery([...current, ...added])
      setProblems(refused)
      if (added.length) store.toast(`${added.length} photo(s) ajoutée(s)${refused.length ? `, ${refused.length} refusée(s)` : ''}.`)
    } finally { setImporting(null) }
  }
  const pick = () => (IS_ANDROID ? setSourceSheet(true) : picker.current?.click())
  // Photos de l'article publié absentes de la galerie (perdues par une ancienne version de l'appli) : récupérables dans Drive.
  const lost = missingPublishedPhotos(brief)
  const recover = async () => {
    setImporting('Récupération…')
    try {
      const { added, failed } = await recoverPublishedPhotos(lost.slice(0, Math.max(0, room)))
      setGallery([...(store.get().project.article?.gallery ?? []), ...added])
      store.toast(`${added.length} photo(s) récupérée(s)${failed ? ` ; ${failed} introuvable(s) dans Drive` : ''}.`)
    } catch (e) { store.toast(describeDriveError(e)) }
    finally { setImporting(null) }
  }
  return (
    <>
      <h3 className="title-sm" style={{ marginTop: 4 }}>Galerie photo</h3>
      <p className="body-sm muted" style={{ margin: 0 }}>
        Publiée en fin d'article ; la première photo devient l'image à la une. Les légendes sont rédigées par Claude d'après les photos. {gallery.length}/{MAX_GALLERY}.
      </p>
      {lost.length > 0 && (
        <div className="notice info" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span>{lost.length} photo(s) de l'article publié ne sont plus dans la galerie. Si vous ne les avez pas retirées vous-même, récupérez-les depuis Google Drive.</span>
          <button className="btn-outline block" disabled={!!importing || room <= 0} onClick={() => void recover()}>{importing === 'Récupération…' ? importing : `Récupérer ${lost.length} photo(s)`}</button>
        </div>
      )}
      {gallery.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
          {gallery.map((g, i) => (
            <div key={g.id} className="col" style={{ gap: 4 }}>
              <div style={{ position: 'relative', aspectRatio: '4/3' }}>
                <MediaThumbnail mediaId={g.mediaId} isVideo={false} width="100%" height="100%" />
                {i === 0 && <span className="badge" style={{ position: 'absolute', left: 4, top: 4, background: '#000000A0', color: '#fff' }}><IcStar size={11} /> À la une</span>}
                <button className="icon-btn sm" aria-label={`Retirer ${g.name}`} onClick={() => setGallery(gallery.filter(x => x.id !== g.id))}
                  style={{ position: 'absolute', right: 2, top: 2, width: 28, height: 28, background: '#000000A0', color: '#fff' }}><IcClose size={16} /></button>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 0 }}>
                <button className="icon-btn sm muted" disabled={i === 0} aria-label="Avant" onClick={() => move(i, -1)}>‹</button>
                <span className="label-sm muted">{i + 1}</span>
                <button className="icon-btn sm muted" disabled={i === gallery.length - 1} aria-label="Après" onClick={() => move(i, 1)}>›</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {brief.redaction?.content && gallery.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <span className="field-label">Légendes (rédigées par Claude ; vides pour une nouvelle photo, Claude les écrira à la republication)</span>
          {gallery.map((g, i) => (
            <div key={g.id} className="card row" style={{ gap: 10, alignItems: 'flex-start', padding: 10 }}>
              <MediaThumbnail mediaId={g.mediaId} isVideo={false} width={64} height={64} />
              <div className="col grow" style={{ gap: 6 }}>
                <input className="input" aria-label={`Légende de la photo ${i + 1}`} placeholder={`Légende de la photo ${i + 1}`} value={g.caption ?? ''}
                  onChange={e => setGallery(gallery.map(x => (x.id === g.id ? { ...x, caption: e.target.value } : x)))} />
                <input className="input" aria-label={`Description de la photo ${i + 1} pour les malvoyants`} placeholder="Description pour les malvoyants (texte alternatif)" value={g.alt ?? ''}
                  onChange={e => setGallery(gallery.map(x => (x.id === g.id ? { ...x, alt: e.target.value } : x)))} />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="grid-2">
        <button className="btn-outline" style={{ height: 44 }} disabled={room <= 0 || montagePhotos.length === 0} onClick={() => setPicking(true)}>
          <IcImage size={18} /> Photos du montage
        </button>
        <button className="btn-outline" style={{ height: 44 }} disabled={room <= 0 || !!importing} onClick={pick}>
          <IcAdd size={18} /> {importing ?? 'Autres photos'}
        </button>
      </div>
      {/* Galerie : sélecteur de photos du système. Fichiers : explorateur d'Android, qui transmet le fichier d'origine intact. */}
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={ev => { const f = Array.from(ev.target.files ?? []); ev.target.value = ''; void addFiles(f) }} />
      <input ref={filesPicker} type="file" accept="*/*" multiple hidden onChange={ev => { const f = Array.from(ev.target.files ?? []); ev.target.value = ''; void addFiles(f) }} />
      {problems.length > 0 && (
        <div className="notice" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <b>{problems.length} photo(s) non ajoutée(s)</b>
          {problems.slice(0, 6).map((p, i) => <span key={i}>{p}</span>)}
          {problems.length > 6 && <span>… et {problems.length - 6} autre(s).</span>}
          {IS_ANDROID && <span>Astuce : « Autres photos › Fichiers du téléphone » (dossier DCIM › Camera) transmet les fichiers d'origine.</span>}
          <button className="btn-text" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={() => setProblems([])}>Fermer</button>
        </div>
      )}
      {sourceSheet && (
        <BottomSheet onDismiss={() => setSourceSheet(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 8px' }}>Ajouter des photos</h2>
          <SheetAction icon={<IcImage size={20} />} label="Galerie" onClick={() => { setSourceSheet(false); picker.current?.click() }} />
          <SheetAction icon={<IcLines size={20} />} label="Fichiers du téléphone" onClick={() => { setSourceSheet(false); filesPicker.current?.click() }} />
          <p className="body-sm muted" style={{ margin: '8px 8px 0' }}>
            Si la galerie refuse des photos (« fichier inaccessible »), choisissez « Fichiers du téléphone » puis le dossier DCIM › Camera.
            Les photos HEIC sont converties en JPEG automatiquement.
          </p>
        </BottomSheet>
      )}
      {montagePhotos.length === 0 && <span className="body-sm muted">Aucune photo dans le montage : utilisez « Autres photos ».</span>}
      <Field label="Crédit photo (facultatif)" id="photo-credit">
        <input id="photo-credit" className="input" placeholder="Photos : Prénom Nom" value={brief.photoCredit ?? ''} onChange={e => onChange({ photoCredit: e.target.value.slice(0, 80) })} />
      </Field>
      {picking && (
        <BottomSheet onDismiss={() => setPicking(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 4px' }}>Photos du montage</h2>
          <p className="body-sm muted" style={{ margin: '0 8px 10px' }}>Touchez une photo pour l'ajouter ou la retirer de la galerie.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8, maxHeight: '55vh', overflowY: 'auto', padding: '0 4px' }}>
            {montagePhotos.map(c => {
              const sel = inGallery.has(c.mediaId)
              return (
                <button key={c.id} onClick={() => toggle(c.mediaId, c.displayName)} aria-pressed={sel}
                  style={{ position: 'relative', aspectRatio: '4/3', padding: 0, border: sel ? '3px solid var(--accent)' : '1px solid var(--outline)', borderRadius: 12, overflow: 'hidden', background: 'none' }}>
                  <MediaThumbnail mediaId={c.mediaId} isVideo={false} width="100%" height="100%" radius={0} />
                  {sel && <span style={{ position: 'absolute', right: 4, top: 4, width: 24, height: 24, borderRadius: 12, background: 'var(--accent)', color: 'var(--on-accent)', display: 'grid', placeItems: 'center' }}><IcCheck size={14} /></span>}
                </button>
              )
            })}
          </div>
          <button className="btn block" style={{ marginTop: 14 }} onClick={() => setPicking(false)}>Terminé</button>
        </BottomSheet>
      )}
    </>
  )
}

/** Vidéo de l'article : celle du montage (publiée sur YouTube automatiquement), un lien saisi, ou aucune. */
function VideoChoice({ brief: b, onChange }: { brief: ArticleBrief; onChange: (p: Partial<ArticleBrief>) => void }) {
  const project = useApp(s => s.project)
  const montage = project.clips.some(c => c.type !== 'CARTON')
  const included = b.withVideo !== false
  return (
    <div className="card column" style={{ gap: 8, padding: 12, borderRadius: 14 }}>
      <div className="toggle-row">
        <div className="col grow" style={{ gap: 0 }}>
          <span className="body-md semi">Vidéo dans l'article</span>
          <span className="body-sm muted">
            {!included ? 'Article publié sans vidéo.'
              : montage ? 'La vidéo du montage est publiée sur YouTube (non répertoriée) et intégrée sous le chapô.'
                : 'Aucun montage : collez un lien YouTube ci-dessous, ou laissez vide pour un article sans vidéo.'}
          </span>
        </div>
        <Switch label="Vidéo dans l'article" checked={included} onChange={v => onChange({ withVideo: v })} />
      </div>
      {included && !montage && (
        <TextInput label="Lien YouTube à intégrer (facultatif)" value={b.videoUrl} onChange={v => onChange({ videoUrl: v })} />
      )}
      {included && montage && project.youtube && <span className="body-sm muted">Vidéo sur YouTube : {b.videoUrl || `https://youtu.be/${project.youtube.videoId}`}</span>}
    </div>
  )
}

/** Catégories et étiquettes du site : liste gardée dans le navigateur, relue au plus une fois par heure. */
function useTaxonomy() {
  const [tax, setTax] = useState<WpTaxonomy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const refresh = async (force: boolean) => {
    const cached = await cachedTaxonomy()
    if (cached) setTax(cached)
    if (!force && cached && Date.now() - cached.fetchedAt < 3600_000) return
    const config = await getRedactionConfig()
    if (!config) return
    setLoading(true); setError(null)
    try { setTax(await fetchTaxonomy(config)) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setLoading(false) }
  }
  useEffect(() => { void refresh(false) }, [])
  return { tax, error, loading, refresh: () => void refresh(true) }
}

/** Catégorie WordPress : liste des catégories du site (champ libre seulement si la liste n'est pas disponible). */
function CategoryField({ value, onChange, published }: { value: string; onChange: (v: string) => void; published: boolean }) {
  const { tax, error, loading, refresh } = useTaxonomy()
  if (!tax?.categories.length) {
    return (
      <div className="col" style={{ gap: 4 }}>
        <TextInput label="Catégorie WordPress" value={value} onChange={onChange} />
        <span className="body-sm muted">
          {loading ? 'Lecture des catégories du site…' : error ?? "Catégories du site non disponibles (rédaction automatique non reliée) : saisissez une catégorie existante, à l'identique."}
          {!loading && <> <button className="btn-text" style={{ padding: 0, height: 'auto' }} onClick={refresh}>Réessayer</button></>}
        </span>
      </div>
    )
  }
  const known = tax.categories.some(c => c.name.toLowerCase() === value.trim().toLowerCase())
  return (
    <div className="col" style={{ gap: 4 }}>
      <Field label="Catégorie WordPress" id="art-category">
        <select id="art-category" className="select" value={known ? tax.categories.find(c => c.name.toLowerCase() === value.trim().toLowerCase())!.name : value.trim() ? '__inconnue' : ''}
          onChange={e => { if (e.target.value !== '__inconnue') onChange(e.target.value) }}>
          <option value="">{published ? '(aucune)' : 'Au choix de Claude, parmi celles du site'}</option>
          {value.trim() && !known && <option value="__inconnue">{value} (inconnue dans WordPress)</option>}
          {categoryTree(tax.categories).map(({ cat, depth }) => (
            <option key={cat.id} value={cat.name}>{'\u00a0\u00a0'.repeat(depth) + (depth ? '› ' : '') + cat.name}</option>
          ))}
        </select>
      </Field>
      <span className="body-sm muted">
        {value.trim() && !known ? "Cette catégorie n'existe pas sur le site : choisissez-en une dans la liste (aucune catégorie n'est créée automatiquement). " : ''}
        {tax.categories.length} catégorie(s) du site, lues {new Date(tax.fetchedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.{' '}
        <button className="btn-text" style={{ padding: 0, height: 'auto' }} disabled={loading} onClick={refresh}>{loading ? 'Actualisation…' : 'Actualiser'}</button>
      </span>
    </div>
  )
}

/** Étiquettes les plus utilisées sur le site, à ajouter ou retirer d'un toucher. */
function SiteTags({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { tax } = useTaxonomy()
  const [all, setAll] = useState(false)
  if (!tax?.tags.length) return null
  const current = value.split(',').map(t => t.trim()).filter(Boolean)
  const has = (t: string) => current.some(c => c.toLowerCase() === t.toLowerCase())
  const toggle = (t: string) => onChange((has(t) ? current.filter(c => c.toLowerCase() !== t.toLowerCase()) : [...current, t]).join(', '))
  const shown = tax.tags.slice(0, all ? 60 : 12)
  return (
    <div className="col" style={{ gap: 6 }}>
      <span className="body-sm muted">Étiquettes déjà utilisées sur le site (touchez pour ajouter ou retirer) :</span>
      <div className="chips">
        {shown.map(t => <button key={t.name} className={`chip${has(t.name) ? ' sel' : ''}`} aria-pressed={has(t.name)} onClick={() => toggle(t.name)}>{t.name}</button>)}
        {tax.tags.length > 12 && <button className="chip" onClick={() => setAll(!all)}>{all ? 'Moins' : `Plus (${Math.min(60, tax.tags.length) - 12})`}</button>}
      </div>
    </div>
  )
}
