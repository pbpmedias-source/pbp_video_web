// Niveau d'utilisation de l'IA (page « Éthique IA » du site) : un phare en bas de chaque article, « IA » dans la lanterne
// dès que l'IA intervient, et 1 à 3 faisceaux de chaque côté selon sa part. Niveau 4 par défaut, modifiable dans l'appli.
import type { ArticleBrief } from './brief'

export type AiLevel = 1 | 2 | 3 | 4

export const AI_LEVELS: { n: AiLevel; name: string; meaning: string; detail: string }[] = [
  { n: 1, name: 'Fait main', meaning: "Aucune IA. Texte, titres, légendes, montage et sous-titres sont réalisés par l'équipe.",
    detail: "Article réalisé entièrement par l'équipe, sans IA." },
  { n: 2, name: 'Plume relue', meaning: "Texte rédigé par une plume IA à partir des informations du reporter, relu par l'équipe. Photos et montage faits par l'équipe.",
    detail: "Texte rédigé par une plume IA à partir des informations de notre reporter, relu par l'équipe. Photos et montage faits par l'équipe." },
  { n: 3, name: 'Montage assisté', meaning: "Comme le niveau 2, avec une aide de l'IA sur les images (description, titres proposés, montage), validée par l'équipe.",
    detail: "Texte rédigé par une plume IA et relu par l'équipe ; aide de l'IA sur les images (descriptions, titres, montage), validée avant publication." },
  { n: 4, name: 'Part non relue', meaning: "Au moins un élément publié sans relecture, par exemple des sous-titres générés par l'IA.",
    detail: "Au moins un élément est publié sans relecture, par exemple des sous-titres générés par l'IA ; le reste de l'article est relu par l'équipe." },
]

export const DEFAULT_AI_LEVEL: AiLevel = 4
export const aiLevelOf = (b: Pick<ArticleBrief, 'aiLevel'> | null | undefined): AiLevel => b?.aiLevel ?? DEFAULT_AI_LEVEL
export const aiLevelInfo = (n: AiLevel) => AI_LEVELS[n - 1]

/** Ce qui est envoyé au programme de rédaction (fiche et article) : niveau, nom, phrase de détail. */
export function aiLevelPayload(b: ArticleBrief) {
  const n = aiLevelOf(b)
  return { niveau: n, nom: aiLevelInfo(n).name, detail: (b.aiDetail ?? '').trim() || aiLevelInfo(n).detail }
}

/** Phare (SVG 200×140) : lanterne éteinte au niveau 1, « IA » et 1 à 3 faisceaux de chaque côté aux niveaux 2 à 4. */
export function phareSvg(n: AiLevel): string {
  const on = n > 1
  const cx = 100, cy = 38
  const beams: string[] = []
  const angles = n === 2 ? [0] : n === 3 ? [-11, 11] : n === 4 ? [-20, 0, 20] : []
  for (const side of [1, -1]) {
    for (const deg of angles) {
      const a = (deg * Math.PI) / 180
      const x0 = cx + side * 15, len = 74, hw = 8.5
      const pt = (d: number, w: number) => [x0 + side * (d * Math.cos(a) - w * Math.sin(a)), cy + d * Math.sin(a) + w * Math.cos(a)]
      const p = [pt(0, -2), pt(len, -hw), pt(len, hw), pt(0, 2)].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
      beams.push(`<polygon points="${p}" fill="#FFB347" fill-opacity="0.85"/>`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140" width="200" height="140" role="img" aria-label="Phare de l'IA, niveau ${n} sur 4">`
    + beams.join('')
    // Toit, lanterne, galerie
    + `<path d="M88 26 Q100 12 112 26 Z" fill="#72037D"/><rect x="99" y="10" width="2" height="6" fill="#72037D"/>`
    + `<rect x="86" y="26" width="28" height="24" rx="2" fill="${on ? '#FF8E0A' : '#B9B4C2'}" stroke="#2A0630" stroke-width="2"/>`
    + (on ? `<text x="100" y="44" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="15" fill="#2A0630">IA</text>` : '')
    + `<rect x="81" y="50" width="38" height="5" rx="1" fill="#2A0630"/>`
    // Tour à bandes, porte, rochers
    + `<path d="M86 55 L114 55 L121 128 L79 128 Z" fill="#FFFFFF" stroke="#2A0630" stroke-width="2"/>`
    + `<path d="M87.6 72 L112.4 72 L114.1 90 L85.9 90 Z" fill="#72037D"/><path d="M84.3 106 L115.7 106 L117.4 124 L82.6 124 Z" fill="#72037D"/>`
    + `<rect x="96" y="114" width="8" height="12" rx="4" fill="#2A0630"/>`
    + `<path d="M66 132 Q80 122 92 128 Q104 121 116 127 Q126 122 136 132 Z" fill="#2A0630"/>`
    + `</svg>`
}
