// Icônes : celles de la maquette (ui/theme/AppIcons.kt) et les icônes Material utilisées par l'appli Android.
import type { CSSProperties } from 'react'

type P = { size?: number; style?: CSSProperties; title?: string }

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function Svg({ size = 24, style, title, children }: P & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {children}
    </svg>
  )
}

// ---- Icônes de la maquette (au trait) ----
export const IcMusic = (p: P) => <Svg {...p}><g {...stroke}><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></g></Svg>
export const IcTitle = (p: P) => <Svg {...p}><g {...stroke}><path d="M4 7V5h16v2M12 5v14M9 19h6" /></g></Svg>
/** Journal (espace Article). */
export const IcArticle = (p: P) => <Svg {...p}><g {...stroke}><path d="M4 5h13v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z" /><path d="M17 9h3v9a2 2 0 0 1-2 2" /><path d="M7 9h7M7 13h7M7 16h4" /></g></Svg>
/** Sous-titres (cadre avec deux lignes de texte en bas). */
export const IcSubtitles = (p: P) => <Svg {...p}><g {...stroke}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 12.5h4M13 12.5h4M7 16h7M16 16h1" /></g></Svg>
/** Caméra (espace Vidéo). */
export const IcVideo = (p: P) => <Svg {...p}><g {...stroke}><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10.5 21 7.5v9l-5-3z" /></g></Svg>
export const IcLines = (p: P) => <Svg {...p}><g {...stroke}><path d="M5 7h14M5 12h14M5 17h9" /></g></Svg>
export const IcScissors = (p: P) => <Svg {...p}><g {...stroke}><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" /></g></Svg>
export const IcPause = (p: P) => <Svg {...p}><path fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z" /></Svg>
export const IcTransition = (p: P) => <Svg {...p}><g {...stroke}><rect x="3" y="6" width="8" height="12" rx="1.5" /><rect x="13" y="6" width="8" height="12" rx="1.5" /></g></Svg>
export const IcYouTube = (p: P) => <Svg {...p}><g {...stroke}><path d="M6 5h12q4 0 4 4v6q0 4-4 4H6q-4 0-4-4V9q0-4 4-4z" /></g><path fill="currentColor" d="M10 9.5 14.5 12 10 14.5z" /></Svg>
export const IcMore = (p: P) => <Svg {...p}><g fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></g></Svg>
export const IcGrid = (p: P) => <Svg {...p}><g {...stroke}><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></g></Svg>
export const IcSettings = (p: P) => <Svg {...p}><g {...stroke}><path d="M4 6h16M4 12h16M4 18h16" /></g><path fill="currentColor" d="M9 4h2v4H9zM14 10h2v4h-2zM6 16h2v4H6z" /></Svg>

// ---- Icônes Material (remplies) ----
export const IcAdd = (p: P) => <Svg {...p}><path fill="currentColor" d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" /></Svg>
export const IcBack = (p: P) => <Svg {...p}><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" /></Svg>
export const IcEdit = (p: P) => <Svg {...p}><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" /></Svg>
export const IcDelete = (p: P) => <Svg {...p}><path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" /></Svg>
export const IcWarning = (p: P) => <Svg {...p}><path fill="currentColor" d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" /></Svg>
/** Poignée de déplacement (six points). */
export const IcDrag = (p: P) => <Svg {...p}><path fill="currentColor" d="M9 5.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm9 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM9 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm9 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM9 18.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm9 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z" /></Svg>
export const IcUp = (p: P) => <Svg {...p}><path fill="currentColor" d="M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z" /></Svg>
export const IcDown = (p: P) => <Svg {...p}><path fill="currentColor" d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z" /></Svg>
export const IcPlay = (p: P) => <Svg {...p}><path fill="currentColor" d="M8 5v14l11-7z" /></Svg>
export const IcCheck = (p: P) => <Svg {...p}><path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" /></Svg>
export const IcClose = (p: P) => <Svg {...p}><path fill="currentColor" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></Svg>
export const IcSearch = (p: P) => <Svg {...p}><path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" /></Svg>
export const IcList = (p: P) => <Svg {...p}><path fill="currentColor" d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z" /></Svg>
export const IcStar = (p: P) => <Svg {...p}><path fill="currentColor" d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" /></Svg>
export const IcShare = (p: P) => <Svg {...p}><path fill="currentColor" d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11A2.99 2.99 0 0 0 21 5a3 3 0 1 0-5.91.7L8.04 9.81A3 3 0 1 0 6 15c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65A2.92 2.92 0 1 0 18 16.08z" /></Svg>
export const IcDownload = (p: P) => <Svg {...p}><path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" /></Svg>
export const IcImage = (p: P) => <Svg {...p}><path fill="currentColor" d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z" /></Svg>
export const IcCopy = (p: P) => <Svg {...p}><path fill="currentColor" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z" /></Svg>
