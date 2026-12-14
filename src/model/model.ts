import type { ArticleBrief } from '../article/brief'
// Modèle de données de Mon Montage (portage web de model/Models.kt).
// Les médias ne sont pas des URI Android : chaque fichier importé est copié dans le stockage
// du navigateur (voir store/media.ts) et désigné par un identifiant `mediaId`.

export type ClipType = 'PHOTO' | 'ILLUSTRATION' | 'INTERVIEW' | 'CARTON'

export const CLIP_TYPE_LABEL: Record<ClipType, string> = {
  PHOTO: 'Photo',
  ILLUSTRATION: 'Illustration',
  INTERVIEW: 'Interview',
  CARTON: 'Carton',
}

/** Portion conservée d'une vidéo source, en millisecondes. */
export interface Segment { startMs: number; endMs: number }
export const segDuration = (s: Segment) => s.endMs - s.startMs

/** Légende « bandeau JT ». Temps exprimés dans la durée MONTÉE du clip (après découpe). */
export interface Caption { id: number; name: string; role: string; startMs: number; durationMs: number }

export interface Clip {
  id: number
  /** Identifiant du fichier dans le stockage local (vide pour un carton). */
  mediaId: string
  mimeType: string
  type: ClipType
  displayName: string
  sourceDurationMs: number
  segments: Segment[]
  photoDurationMs: number
  captions: Caption[]
  showLogo: boolean
  /** Logo mis d'office (vidéo Interview) : retiré si la vidéo repasse en Illustration ; faux dès un réglage à la main. */
  logoAuto?: boolean
  cartonText: string
  cartonAuthor: string
  cartonQuote: boolean
  /** Vitesse de lecture d'une vidéo (1 = normale). Absente dans les projets anciens. */
  speed?: number
  /** Illustration : niveau du son d'origine gardé en fond pour l'ambiance (0 = coupé). Absent = 15 %. */
  ambience?: number
  /** Cadrage d'une photo ou d'une vidéo dans le cadre 16:9. Absent = image entière. */
  framing?: Framing
  /** Sous-titres de la vidéo (transcription sur l'appareil, corrigée à la main), en temps de la vidéo d'origine. */
  subtitles?: SubtitleCue[]
  /** Plages de la vidéo d'origine déjà transcrites [début, fin] en ms (une nouvelle découpe peut en demander d'autres). */
  subtitleRanges?: [number, number][]
}

/** Une ligne de sous-titre : temps en ms dans la vidéo d'origine (la découpe et la vitesse sont appliquées au rendu). */
export interface SubtitleCue { id: number; startMs: number; endMs: number; text: string }

/** Incrustation des sous-titres dans les exports (absent = verticale seulement, là où l'on regarde sans le son). */
export interface SubtitleSettings { horizontal: boolean; vertical: boolean; model?: 'rapide' | 'precis'; /** transcription automatique des interviews */ auto?: boolean }
export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = { horizontal: false, vertical: true, model: 'rapide', auto: true }

/**
 * Parties conservées d'une vidéo pas encore transcrites (morceaux d'au moins 1 s). Anciennes transcriptions sans plages :
 * considérées comme complètes.
 */
export function untranscribedRanges(c: Clip): [number, number][] {
  if (c.subtitles?.length && !c.subtitleRanges) return []
  const done = c.subtitleRanges ?? []
  const out: [number, number][] = []
  for (const s of c.segments) {
    let pieces: [number, number][] = [[s.startMs, s.endMs]]
    for (const [a, b] of done) pieces = pieces.flatMap(([x, y]): [number, number][] => (b <= x || a >= y ? [[x, y]] : [...(a > x ? [[x, a] as [number, number]] : []), ...(b < y ? [[b, y] as [number, number]] : [])]))
    out.push(...pieces.filter(([x, y]) => y - x >= 1000))
  }
  return out
}

/** Fusionne des plages [début, fin] (triées, sans chevauchement). */
export function mergeRanges(r: [number, number][]): [number, number][] {
  const s = [...r].sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const [a, b] of s) { const last = out[out.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]) }
  return out
}
export const subtitleSettings = (p: { subtitles?: SubtitleSettings | null }): SubtitleSettings => ({ ...DEFAULT_SUBTITLE_SETTINGS, ...(p.subtitles ?? {}) })

/** Sous-titre affiché au temps `sourceMs` de la vidéo d'origine. */
export const cueAt = (cues: SubtitleCue[] | undefined, sourceMs: number) => cues?.find(c => sourceMs >= c.startMs && sourceMs < c.endMs) ?? null

/**
 * Cadrage : « fit » = image entière (bandes noires si besoin), « fill » = remplit le cadre 16:9.
 * zoom ≥ 1 agrandit encore ; (cx, cy) = point de l'image (0 à 1) placé au centre du cadre.
 */
export interface Framing { mode: 'fit' | 'fill'; zoom: number; cx: number; cy: number }
export const DEFAULT_FRAMING: Framing = { mode: 'fit', zoom: 1, cx: 0.5, cy: 0.5 }
export const clipFraming = (c: Clip): Framing => c.framing ?? DEFAULT_FRAMING
export const isDefaultFraming = (f: Framing) => f.mode === 'fit' && f.zoom === 1 && f.cx === 0.5 && f.cy === 0.5

/** Rectangle où dessiner une image de taille sw × sh dans un cadre W × H, selon le cadrage. */
export function framedRect(sw: number, sh: number, W: number, H: number, f: Framing = DEFAULT_FRAMING) {
  const base = f.mode === 'fill' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh)
  const s = base * Math.max(1, f.zoom)
  const dw = sw * s, dh = sh * s
  // Le point choisi va au centre, sans laisser de bord vide quand l'image dépasse le cadre.
  const place = (size: number, frame: number, c: number) =>
    size <= frame ? (frame - size) / 2 : Math.min(0, Math.max(frame - size, frame / 2 - c * size))
  return { dx: place(dw, W, f.cx), dy: place(dh, H, f.cy), dw, dh }
}

export const DEFAULT_AMBIENCE = 0.15
/** Volume du son d'origine d'une vidéo dans le montage : 100 % pour une interview, ambiance pour une illustration. */
export const clipSourceVolume = (c: Clip) =>
  c.type === 'INTERVIEW' ? 1 : c.type === 'ILLUSTRATION' ? Math.min(1, Math.max(0, c.ambience ?? DEFAULT_AMBIENCE)) : 0

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
export const clipSpeed = (c: Clip) => (isVideo(c) && c.speed && c.speed > 0 ? c.speed : 1)
export const speedLabel = (v: number) => `×${v.toLocaleString('fr-FR')}`

export const DEFAULT_PHOTO_MS = 4000
export const INTERVIEW_THRESHOLD_MS = 30000

export const isVideo = (c: Clip) => c.type === 'ILLUSTRATION' || c.type === 'INTERVIEW'
export const isCarton = (c: Clip) => c.type === 'CARTON'
export const hasMedia = (c: Clip) => !isCarton(c)
/** Durée conservée dans la source (avant changement de vitesse). */
export const keptSourceMs = (c: Clip) => c.segments.reduce((a, s) => a + segDuration(s), 0)
/** Durée du clip dans le montage (vitesse comprise). */
export const editedDurationMs = (c: Clip) =>
  isVideo(c) ? Math.round(keptSourceMs(c) / clipSpeed(c)) : c.photoDurationMs

export type CardStyle = 'EDITION_SOIR' | 'FLASH_INFO' | 'MAGAZINE'
export const CARD_STYLES: { id: CardStyle; label: string; description: string }[] = [
  { id: 'EDITION_SOIR', label: 'Édition du soir', description: 'Bandeaux façon journal de 20 h' },
  { id: 'FLASH_INFO', label: 'Flash info', description: 'Bandeaux en biais et bandeau défilant' },
  { id: 'MAGAZINE', label: 'Magazine', description: 'Panneau latéral, ton documentaire' },
]
export const cardStyleLabel = (s: CardStyle) => CARD_STYLES.find(c => c.id === s)!.label

export interface TitleCard {
  enabled: boolean; tag: string; title: string; subtitle: string; author: string
  date: string; place: string; durationMs: number
}

export interface EndCard {
  enabled: boolean; tag: string; title: string; subtitle: string
  /** Une ligne par crédit, « Rôle : Nom ». */
  credits: string; durationMs: number
}

/** Crédits remplis uniquement, sous forme [rôle, nom]. */
export function creditPairs(card: EndCard): [string, string][] {
  const out: [string, string][] = []
  for (const line of card.credits.split('\n')) {
    const i = line.indexOf(':')
    if (i < 0) { const t = line.trim(); if (t) out.push(['', t]) }
    else {
      const role = line.slice(0, i).trim(); const name = line.slice(i + 1).trim()
      if (name) out.push([role, name])
    }
  }
  return out
}

/** Charte graphique : logo + 3 couleurs (format '#RRGGBB'). logoMediaId null = logo PBP Médias fourni. */
export interface BrandKit { id: string; name: string; logoMediaId: string | null; accent: string; primary: string; dark: string }
export const DEFAULT_KIT_ID = 'pbp-medias'
export const defaultKit = (): BrandKit => ({
  id: DEFAULT_KIT_ID, name: 'PBP Médias', logoMediaId: null, accent: '#FF8E0A', primary: '#72037D', dark: '#2A0630',
})

export interface Branding { kits: BrandKit[]; defaultKitId: string }
export const defaultBranding = (): Branding => ({ kits: [defaultKit()], defaultKitId: DEFAULT_KIT_ID })
export const brandingDefaultKit = (b: Branding) => b.kits.find(k => k.id === b.defaultKitId) ?? b.kits[0]
export const kitFor = (b: Branding, p: Project) => b.kits.find(k => k.id === p.kitId) ?? brandingDefaultKit(b)

export type MusicTrackId = 'douce' | 'energique' | 'pop' | 'electro' | 'funk' | 'cinematique' | 'lofi' | 'rock'
export const MUSIC_TRACKS: { id: MusicTrackId; label: string; description: string }[] = [
  { id: 'douce', label: 'Douce', description: 'Nappes et arpège, calme · 80 BPM' },
  { id: 'energique', label: 'Énergique', description: 'Rythmée, basse pulsée · 120 BPM' },
  { id: 'pop', label: 'Pop solaire', description: 'Mélodie qui reste en tête, claps · 120 BPM' },
  { id: 'electro', label: 'Électro', description: 'Nappes pulsées, montée de batterie · 128 BPM' },
  { id: 'funk', label: 'Funk', description: 'Basse groovy, guitare rythmique, cuivres · 112 BPM' },
  { id: 'cinematique', label: 'Cinématique', description: 'Cordes amples, émotion · 64 BPM' },
  { id: 'lofi', label: 'Lo-fi', description: 'Détendue, accords jazz · 72 BPM' },
  { id: 'rock', label: 'Rock', description: 'Guitares saturées, batterie franche · 128 BPM' },
]

export interface MusicSettings {
  track: MusicTrackId
  /** Musique importée : prioritaire sur `track` quand elle est définie. */
  customMediaId: string | null
  customName: string
  volume: number
  /** true : coupée pendant les interviews ; false : atténuée à 12 %. */
  muteDuringInterviews: boolean
}
export const musicLabel = (m: MusicSettings) =>
  m.customMediaId ? (m.customName.trim() || 'Musique importée') : MUSIC_TRACKS.find(t => t.id === m.track)!.label

export type TransitionStyle = 'NONE' | 'FADE_BLACK' | 'FLASH_WHITE' | 'ZOOM'
export const TRANSITION_STYLES: { id: TransitionStyle; label: string; description: string }[] = [
  { id: 'NONE', label: 'Aucune', description: 'Coupe franche, sans effet' },
  { id: 'FADE_BLACK', label: 'Fondu au noir', description: "L'image s'éteint puis la suivante apparaît" },
  { id: 'FLASH_WHITE', label: 'Flash blanc', description: 'Bref éclair lumineux, dynamique' },
  { id: 'ZOOM', label: 'Zoom doux', description: "L'image suivante entre en léger zoom" },
]
export const transitionLabel = (s: TransitionStyle) => TRANSITION_STYLES.find(t => t.id === s)!.label
export interface TransitionSettings { style: TransitionStyle; durationMs: number }

/** Dernier export : le MP4 est gardé dans le stockage du navigateur (exportMediaId). */
/** signature : empreinte du montage au moment de l'export (pour savoir s'il a été modifié depuis). */
export interface ExportInfo { exportMediaId: string; fileName: string; exportedAt: number; durationMs: number; signature?: string
  /** Empreinte des horaires du montage exporté (piste de sous-titres YouTube). */
  timing?: string }
/** signature : empreinte du montage de la vidéo envoyée sur YouTube. */
export interface YouTubeInfo {
  videoId: string; privacy: string; publishedAt: number; signature?: string
  /** Miniature tirée du générique : envoyée (ok) ou refusée (message, ex. chaîne non vérifiée). */
  thumbnail?: { ok: boolean; message?: string; at: number }
  /** Piste de sous-titres (CC) envoyée à YouTube : résultat, empreinte des sous-titres envoyés, n° de la piste. */
  captions?: { ok: boolean; message?: string; at: number; signature?: string; trackId?: string; lines?: number }
  /** Empreinte des horaires du montage envoyé (les sous-titres sont calés dessus). */
  timing?: string
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  clips: Clip[]
  music: MusicSettings
  transition: TransitionSettings
  cardStyle: CardStyle
  titleCard: TitleCard
  endCard: EndCard
  /** Photo d'arrière-plan des génériques (null = fond uni). */
  cardBackgroundMediaId: string | null
  /** Charte du projet (null = charte par défaut). */
  kitId: string | null
  /** Léger zoom lent sur les photos (effet « Ken Burns »), alterné avant / arrière d'une photo à l'autre. */
  kenBurns?: boolean
  /** Sous-titres incrustés : dans quels exports (voir SubtitleSettings). */
  subtitles?: SubtitleSettings | null
  lastExport: ExportInfo | null
  youtube: YouTubeInfo | null
  /** Dernier envoi pour validation (profil Reporter) : date, taille, fichier reçu par l'owner. */
  submission?: { sentAt: number; size: number; fileId: string } | null
  /** Dernier export vertical 9:16 (Reels, Shorts, TikTok). */
  verticalExport?: ExportInfo | null
  /** Dossier Google Drive du projet (fiche, article, photos, Rushes, Sauvegardes). */
  driveFolderId?: string | null
  /** Rushes archivés dans Google Drive : dossier du projet, fichier Drive de chaque média, fichier projet léger. */
  archive?: { folderId: string; files: Record<string, string>; at: number; projectFileId?: string } | null
  /** Fiche d'informations pour l'article du site (absente tant qu'elle n'a pas été ouverte). */
  article?: ArticleBrief | null
  /**
   * Assistant de publication (7 étapes) : date de démarrage et actions faites depuis l'assistant ou étapes marquées
   * « faites » à la main (clé → date). L'étape en cours est déduite de l'état du projet.
   */
  assistant?: { startedAt: number; marks?: Record<string, number> } | null
}

let idCounter = Date.now() * 1000
export const nextId = () => idCounter++
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

export function today(): string {
  return new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
}

export function newProject(): Project {
  const now = Date.now()
  return {
    id: uuid(), name: 'Nouveau projet', createdAt: now, updatedAt: now, clips: [],
    music: { track: 'douce', customMediaId: null, customName: '', volume: 0.7, muteDuringInterviews: true },
    transition: { style: 'ZOOM', durationMs: 600 },
    cardStyle: 'EDITION_SOIR',
    titleCard: { enabled: true, tag: 'REPORTAGE', title: 'Titre du reportage', subtitle: '', author: '', date: today(), place: '', durationMs: 5000 },
    endCard: {
      enabled: true, tag: 'À BIENTÔT', title: "Merci d'avoir regardé",
      subtitle: 'Retrouvez tous nos reportages sur la chaîne',
      credits: 'Images et montage : \nMusique : Mon Montage', durationMs: 5000,
    },
    cardBackgroundMediaId: null, kitId: null, lastExport: null, youtube: null,
  }
}

export function newClip(partial: Partial<Clip> & Pick<Clip, 'type'>): Clip {
  return {
    id: nextId(), mediaId: '', mimeType: '', displayName: '', sourceDurationMs: 0, segments: [],
    photoDurationMs: DEFAULT_PHOTO_MS, captions: [], showLogo: false, cartonText: '', cartonAuthor: '',
    cartonQuote: false, ...partial,
  }
}

/** 83 456 ms -> "1:23.4" */
export function formatMs(ms: number): string {
  const s = Math.max(0, Math.round(ms))
  const m = Math.floor(s / 60000), sec = Math.floor(s / 1000) % 60, d = Math.floor(s / 100) % 10
  return `${m}:${String(sec).padStart(2, '0')}.${d}`
}
/** "1:23" (sans dixième). */
export const formatShort = (ms: number) => formatMs(ms).replace(/\.\d$/, '')

/** Opérations de découpe : une vidéo = liste ordonnée de segments conservés. */
export const SegmentOps = {
  MIN_MS: 300,
  indexAt(segments: Segment[], posMs: number) {
    return segments.findIndex(s => posMs >= s.startMs && posMs <= s.endMs)
  },
  split(segments: Segment[], posMs: number): Segment[] {
    return segments.flatMap(s =>
      posMs > s.startMs + this.MIN_MS && posMs < s.endMs - this.MIN_MS
        ? [{ startMs: s.startMs, endMs: posMs }, { startMs: posMs, endMs: s.endMs }] : [s])
  },
  setStart(segments: Segment[], index: number, posMs: number): Segment[] {
    const s = segments[index]; if (!s) return segments
    const min = index > 0 ? segments[index - 1].endMs : 0
    if (posMs < min || posMs > s.endMs - this.MIN_MS) return segments
    return segments.map((x, i) => (i === index ? { ...x, startMs: posMs } : x))
  },
  setEnd(segments: Segment[], index: number, posMs: number, sourceDurationMs: number): Segment[] {
    const s = segments[index]; if (!s) return segments
    const max = index < segments.length - 1 ? segments[index + 1].startMs : sourceDurationMs
    if (posMs > max || posMs < s.startMs + this.MIN_MS) return segments
    return segments.map((x, i) => (i === index ? { ...x, endMs: posMs } : x))
  },
  /** Temps dans le montage (vitesse comprise) d'une position de la source, ou null si elle est coupée. */
  editedTimeAt(segments: Segment[], sourcePosMs: number, speed = 1): number | null {
    let offset = 0
    for (const s of segments) {
      if (sourcePosMs >= s.startMs && sourcePosMs <= s.endMs) return (offset + (sourcePosMs - s.startMs)) / speed
      offset += segDuration(s)
    }
    return null
  },
  remove(segments: Segment[], index: number): Segment[] { return segments.filter((_, i) => i !== index) },
}
