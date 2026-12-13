// Niveau d'utilisation de l'IA : choix du phare (1 à 4) et phrase de détail, affichés en bas de l'article publié.
import type { ArticleBrief } from '../../article/brief'
import { AI_LEVELS, aiLevelInfo, aiLevelOf, phareSvg, type AiLevel } from '../../article/aiLevel'

/** Phare (pictogramme) d'un niveau. */
export function Phare({ level, width = 120 }: { level: AiLevel; width?: number }) {
  return <span className="phare" style={{ width, display: 'inline-block', lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: phareSvg(level).replace('width="200" height="140"', 'width="100%" height="auto"') }} />
}

/** Fin d'article, comme sur le site : phare à gauche ; signature de la plume, mention de relecture et niveau à droite. */
export function PhareBlock({ brief, signature, notice }: { brief: ArticleBrief; signature?: string; notice?: string }) {
  const n = aiLevelOf(brief)
  return (
    <div className="phare-block">
      <div className="phare-row">
        <Phare level={n} width={96} />
        <div className="phare-text">
          {signature && <p><em>{signature}</em></p>}
          {notice && <p className="ap-small">{notice}</p>}
          <p><strong>Utilisation de l'IA : niveau {n} sur 4</strong> ({aiLevelInfo(n).name})</p>
        </div>
      </div>
    </div>
  )
}

export function AiLevelField({ brief: b, onChange }: { brief: ArticleBrief; onChange: (p: Partial<ArticleBrief>) => void }) {
  const n = aiLevelOf(b)
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="field-label">Utilisation de l'IA (phare avec la plume en fin d'article)</span>
      <div className="ai-levels" role="radiogroup" aria-label="Niveau d'utilisation de l'IA">
        {AI_LEVELS.map(l => (
          <button key={l.n} role="radio" aria-checked={n === l.n} className={`ai-level${n === l.n ? ' sel' : ''}`} onClick={() => onChange({ aiLevel: l.n })}>
            <Phare level={l.n} width={64} />
            <span className="label-md">{l.n} · {l.name}</span>
          </button>
        ))}
      </div>
      <span className="body-sm muted">{aiLevelInfo(n).meaning}{b.aiLevel ? '' : ' Niveau 4 par défaut.'}</span>
    </div>
  )
}
