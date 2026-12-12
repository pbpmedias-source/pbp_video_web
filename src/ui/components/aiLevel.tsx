// Niveau d'utilisation de l'IA : choix du phare (1 à 4) et phrase de détail, affichés en bas de l'article publié.
import type { ArticleBrief } from '../../article/brief'
import { AI_LEVELS, aiLevelInfo, aiLevelOf, phareSvg, type AiLevel } from '../../article/aiLevel'

/** Phare (pictogramme) d'un niveau. */
export function Phare({ level, width = 120 }: { level: AiLevel; width?: number }) {
  return <span className="phare" style={{ width, display: 'inline-block', lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: phareSvg(level).replace('width="200" height="140"', 'width="100%" height="auto"') }} />
}

/** Bloc tel qu'en bas de l'article : titre, phare, détail, échelle des quatre niveaux. */
export function PhareBlock({ brief }: { brief: ArticleBrief }) {
  const n = aiLevelOf(brief)
  const detail = (brief.aiDetail ?? '').trim() || aiLevelInfo(n).detail
  return (
    <div className="phare-block">
      <p><strong>Utilisation de l'IA : niveau {n} sur 4</strong> ({aiLevelInfo(n).name})</p>
      <Phare level={n} />
      <p className="ap-small">{detail}</p>
      <p className="ap-small">{AI_LEVELS.map((l, i) => <span key={l.n}>{i > 0 && ' · '}{l.n === n ? <strong>{l.n} {l.name}</strong> : `${l.n} ${l.name}`}</span>)}</p>
    </div>
  )
}

export function AiLevelField({ brief: b, onChange }: { brief: ArticleBrief; onChange: (p: Partial<ArticleBrief>) => void }) {
  const n = aiLevelOf(b)
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="field-label">Utilisation de l'IA (phare en bas de l'article)</span>
      <div className="ai-levels" role="radiogroup" aria-label="Niveau d'utilisation de l'IA">
        {AI_LEVELS.map(l => (
          <button key={l.n} role="radio" aria-checked={n === l.n} className={`ai-level${n === l.n ? ' sel' : ''}`} onClick={() => onChange({ aiLevel: l.n })}>
            <Phare level={l.n} width={64} />
            <span className="label-md">{l.n} · {l.name}</span>
          </button>
        ))}
      </div>
      <span className="body-sm muted">{aiLevelInfo(n).meaning}{b.aiLevel ? '' : ' Niveau 4 par défaut.'}</span>
      <label className="col" style={{ gap: 4 }}>
        <span className="field-label">Phrase sous le phare (facultatif)</span>
        <textarea className="textarea" rows={2} value={b.aiDetail ?? ''} placeholder={aiLevelInfo(n).detail} onChange={e => onChange({ aiDetail: e.target.value })} />
      </label>
    </div>
  )
}
