// « Avant de publier » : liste de contrôle de l'article (voir article/checklist.ts). Un point à revoir ouvre sa section.
import { useState } from 'react'
import type { ArticleBrief } from '../../article/brief'
import { publishChecklist } from '../../article/checklist'
import { videoIncluded } from '../../article/pipeline'
import { IcCheck, IcDown, IcWarning } from '../icons'

export function PublishChecklist({ brief, onReveal }: { brief: ArticleBrief; onReveal: (section: string) => void }) {
  const items = publishChecklist(brief, { videoIncluded: videoIncluded() })
  const warn = items.filter(i => i.level === 'warn')
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? items : warn
  return (
    <div className={`checklist${warn.length ? ' has-warn' : ''}`}>
      <button className="checklist-head" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
        <span className="checklist-icon" aria-hidden="true">{warn.length ? <IcWarning size={20} /> : <IcCheck size={20} />}</span>
        <span className="col grow" style={{ gap: 0 }}>
          <span className="body-md semi">Avant de publier</span>
          <span className="body-sm muted">{warn.length ? `${warn.length} point${warn.length > 1 ? 's' : ''} à vérifier (vous pouvez publier quand même)` : 'Tout est prêt'}</span>
        </span>
        <span className="fold-chevron" style={{ transform: showAll ? 'rotate(180deg)' : undefined }} aria-hidden="true"><IcDown size={20} /></span>
      </button>
      {shown.length > 0 && (
        <ul className="checklist-items">
          {shown.map(i => (
            <li key={i.id}>
              <button className={`check-item ${i.level}`} onClick={() => onReveal(i.section)}>
                <span className="check-dot" aria-hidden="true">{i.level === 'ok' ? '✓' : i.level === 'warn' ? '!' : '·'}</span>
                <span className="grow">{i.label}</span>
                {i.level === 'warn' && <span className="label-md link">Corriger</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!showAll && <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => setShowAll(true)}>Voir toutes les vérifications ({items.length})</button>}
    </div>
  )
}
