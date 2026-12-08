// Dessin des génériques (3 styles façon journal télévisé), des cartons, des bandeaux de légende
// et du logo en incrustation — portage Canvas 2D de render/Painter.kt et render/Palette.kt.
// Les mesures sont celles de la maquette (960×540), multipliées par s = hauteur / 540.
// Les mêmes fonctions servent à l'aperçu dans l'interface et au rendu final 1920×1080.

import type { CardStyle, EndCard, TitleCard } from '../model/model'
import { creditPairs } from '../model/model'

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

// ================================ Couleurs ================================

/** Couleur ARGB 32 bits (comme les Int Android) -> chaîne CSS. */
function css(argb: number): string {
  const a = (argb >>> 24) & 0xff
  const r = (argb >>> 16) & 0xff, g = (argb >>> 8) & 0xff, b = argb & 0xff
  if (a === 0xff) return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `rgba(${r},${g},${b},${+(a / 255).toFixed(4)})`
}

/** '#RRGGBB' (ou '#RGB') -> ARGB opaque. Couleur illisible -> noir. */
function parseHex(hex: string): number {
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  if (h.length === 8) h = h.slice(2) // AARRGGBB : on garde la teinte
  const v = parseInt(h.slice(0, 6), 16)
  return (0xff000000 | (Number.isFinite(v) ? v : 0)) >>> 0
}

const WHITE = 0xffffffff
const DARK_TEXT = 0xff111111
/** Fonds des bandeaux « Flash info ». */
const BAND_BLACK = 0xff111111
const FLASH_BG = 0xff161616
const VALUE_GREY = 0xffe6ecf3

function mix(a: number, b: number, t: number): number {
  const ch = (shift: number) => {
    const v = Math.trunc(((a >>> shift) & 0xff) * (1 - t) + ((b >>> shift) & 0xff) * t)
    return Math.min(255, Math.max(0, v))
  }
  return ((0xff << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0
}

/** Luminance relative (0 = noir, 1 = blanc), comme pour les calculs de contraste. */
function luminance(c: number): number {
  const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4) }
  return 0.2126 * lin((c >>> 16) & 0xff) + 0.7152 * lin((c >>> 8) & 0xff) + 0.0722 * lin(c & 0xff)
}

/**
 * Couleurs d'une charte graphique, et teintes dérivées calculées automatiquement
 * (texte lisible sur chaque couleur, nuances claires pour les intitulés). Toutes en '#RRGGBB'.
 */
export interface KitColors {
  accent: string
  primary: string
  dark: string
  /** Texte posé sur l'accent : foncé si l'accent est clair, blanc sinon. */
  onAccent: string
  /** Texte posé sur la couleur principale. */
  onPrimary: string
  /** Texte principal (couleur principale si elle est assez foncée pour un fond blanc). */
  primaryOnWhite: string
  accentLight: string
  mutedOnDark: string
  lightOnDark: string
  mid: string
}

export function kitColors(kit: { accent: string; primary: string; dark: string }): KitColors {
  const accent = parseHex(kit.accent), primary = parseHex(kit.primary), dark = parseHex(kit.dark)
  return {
    accent: css(accent),
    primary: css(primary),
    dark: css(dark),
    onAccent: css(luminance(accent) > 0.35 ? (luminance(dark) < 0.1 ? dark : DARK_TEXT) : WHITE),
    onPrimary: css(luminance(primary) > 0.5 ? DARK_TEXT : WHITE),
    primaryOnWhite: css(luminance(primary) < 0.3 ? primary : dark),
    accentLight: css(mix(accent, WHITE, 0.35)),
    mutedOnDark: css(mix(WHITE, primary, 0.4)),
    lightOnDark: css(mix(WHITE, primary, 0.15)),
    mid: css(mix(dark, primary, 0.5)),
  }
}

/** Charte PBP Médias, relevée sur le logo. */
export const PBP_COLORS: KitColors = kitColors({ accent: '#FF8E0A', primary: '#72037D', dark: '#2A0630' })

/** Couleur CSS '#RRGGBB' -> même couleur avec une opacité (0..255), comme Paint.alpha = n. */
function withAlpha(color: string, alpha: number): string {
  return css((((alpha & 0xff) << 24) | (parseHex(color) & 0xffffff)) >>> 0)
}

// ================================ Polices ================================

/** Polices des génériques (public/fonts, licence SIL OFL). Noms propres pour ne pas croiser celles de l'interface. */
type Family = 'inter' | 'oswald' | 'anton' | 'fraunces' | 'sans'
const FONT_FILES: { family: Exclude<Family, 'sans'>; name: string; file: string; weight: string }[] = [
  { family: 'inter', name: 'Card Inter', file: 'Inter.ttf', weight: '100 900' },
  { family: 'oswald', name: 'Card Oswald', file: 'Oswald.ttf', weight: '200 700' },
  { family: 'anton', name: 'Card Anton', file: 'Anton.ttf', weight: '400' },
  { family: 'fraunces', name: 'Card Fraunces', file: 'Fraunces.ttf', weight: '100 900' },
]
const FAMILY_CSS: Record<Family, string> = {
  inter: '"Card Inter", sans-serif',
  oswald: '"Card Oswald", sans-serif',
  anton: '"Card Anton", sans-serif',
  fraunces: '"Card Fraunces", serif',
  // Équivalent de Typeface.SANS_SERIF (Roboto sur Android).
  sans: 'Roboto, Arial, Helvetica, sans-serif',
}

/**
 * Boîte englobante de la police (table « head » : yMin / yMax en unités de l'em), soit le top/bottom
 * des FontMetrics Android, utilisés par StaticLayout pour la marge haute de la 1re ligne et basse de la dernière.
 */
const fontBox = new Map<Family, { top: number; bottom: number }>()

function readHeadBox(buf: ArrayBuffer): { top: number; bottom: number } | null {
  try {
    const v = new DataView(buf)
    const numTables = v.getUint16(4)
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16
      const tag = String.fromCharCode(v.getUint8(rec), v.getUint8(rec + 1), v.getUint8(rec + 2), v.getUint8(rec + 3))
      if (tag !== 'head') continue
      const off = v.getUint32(rec + 8)
      const upem = v.getUint16(off + 18)
      const yMin = v.getInt16(off + 38), yMax = v.getInt16(off + 42)
      if (!upem) return null
      return { top: -yMax / upem, bottom: -yMin / upem }
    }
  } catch { /* police illisible : on se contentera de ascent/descent */ }
  return null
}

let fontsPromise: Promise<void> | null = null

/**
 * Charge les polices des génériques (Inter, Oswald, Anton, Fraunces) dans document.fonts
 * (ou self.fonts dans un worker). Idempotent ; se résout quand elles sont prêtes.
 */
export function loadCardFonts(): Promise<void> {
  if (fontsPromise) return fontsPromise
  const g = globalThis as unknown as { document?: { fonts?: FontFaceSet }; fonts?: FontFaceSet }
  const set = g.document?.fonts ?? g.fonts
  const base = import.meta.env?.BASE_URL ?? '/'
  fontsPromise = Promise.all(FONT_FILES.map(async f => {
    const res = await fetch(`${base}fonts/${f.file}`)
    if (!res.ok) throw new Error(`Police introuvable : ${f.file} (${res.status})`)
    const buf = await res.arrayBuffer()
    const box = readHeadBox(buf)
    if (box) fontBox.set(f.family, box)
    const face = new FontFace(f.name, buf, { weight: f.weight, style: 'normal' })
    await face.load()
    set?.add(face)
  })).then(() => undefined, err => {
    fontsPromise = null // nouvel essai possible au prochain appel
    throw err
  })
  return fontsPromise
}

// ============================ Peinture de texte ============================

/** Équivalent d'un TextPaint : police, taille (px), couleur, espacement des lettres (em). */
interface Paint { family: Family; weight: number; size: number; color: string; spacing: number }

function paint(family: Family, weight: number, size: number, color: string, spacing = 0): Paint {
  return { family, weight, size, color, spacing }
}

const hasLetterSpacing = (ctx: Ctx2D) => 'letterSpacing' in ctx

function applyPaint(ctx: Ctx2D, p: Paint) {
  ctx.font = `${p.weight} ${p.size}px ${FAMILY_CSS[p.family]}`
  if (hasLetterSpacing(ctx)) (ctx as { letterSpacing: string }).letterSpacing = `${p.spacing * p.size}px`
  ctx.fillStyle = p.color
}

function measure(ctx: Ctx2D, p: Paint, text: string): number {
  applyPaint(ctx, p)
  return ctx.measureText(text).width
}

/** ascent (négatif) / descent (positif) de la police, comme Paint.ascent() / descent(). */
function metrics(ctx: Ctx2D, p: Paint): { ascent: number; descent: number } {
  applyPaint(ctx, p)
  const m = ctx.measureText('Hg')
  const a = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent ?? p.size * 0.93
  const d = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent ?? p.size * 0.24
  return { ascent: -a, descent: d }
}
const ascent = (ctx: Ctx2D, p: Paint) => metrics(ctx, p).ascent
const descent = (ctx: Ctx2D, p: Paint) => metrics(ctx, p).descent
function lineH(ctx: Ctx2D, p: Paint) { const m = metrics(ctx, p); return m.descent - m.ascent }
function baseline(ctx: Ctx2D, top: number, height: number, p: Paint) {
  const m = metrics(ctx, p)
  return top + height / 2 - (m.descent + m.ascent) / 2
}

function drawText(ctx: Ctx2D, text: string, x: number, y: number, p: Paint) {
  if (!text) return
  applyPaint(ctx, p)
  ctx.fillText(text, x, y)
}

/** Réduit la taille jusqu'à ce que le texte tienne (sans descendre sous [minSize]). */
function fitPaint(ctx: Ctx2D, text: string, family: Family, weight: number, size: number, minSize: number, color: string, maxW: number): Paint {
  const p = paint(family, weight, size, color)
  while (p.size > minSize && measure(ctx, p, text) > maxW) p.size -= 1
  return p
}

/** Découpe en caractères sans couper une paire de substitution (emoji…). */
const chars = (t: string) => Array.from(t)

/** TextUtils.ellipsize(…, END) : texte tronqué avec « … » pour tenir dans [maxW] (vide si même « … » ne tient pas). */
function ellipsize(ctx: Ctx2D, t: string, p: Paint, maxW: number): string {
  if (measure(ctx, p, t) <= maxW) return t
  const cs = chars(t)
  let lo = 0, hi = cs.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measure(ctx, p, cs.slice(0, mid).join('') + '…') <= maxW) lo = mid
    else hi = mid - 1
  }
  if (lo === 0 && measure(ctx, p, '…') > maxW) return ''
  return cs.slice(0, lo).join('') + '…'
}

// ----- Mise en page multiligne (équivalent de StaticLayout) -----

interface TextLayout {
  lines: { text: string; width: number; baseline: number }[]
  height: number
  width: number
  center: boolean
  p: Paint
}

/** Coupe un paragraphe en lignes « gloutonnes » (stratégie SIMPLE de StaticLayout.Builder) ; renvoie l'indice de début de chaque ligne. */
function wrapParagraph(ctx: Ctx2D, para: string, p: Paint, width: number): { start: number; end: number }[] {
  // Unités insécables : un mot suivi de ses espaces, ou terminé par un trait d'union.
  const units: { start: number; end: number }[] = []
  const re = /[^\s-]*-+|[^\s-]+\s*|\s+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(para)) !== null) { if (!m[0]) { re.lastIndex++; continue } units.push({ start: m.index, end: m.index + m[0].length }) }
  const w = (a: number, b: number) => measure(ctx, p, para.slice(a, b).replace(/\s+$/, ''))
  const lines: { start: number; end: number }[] = []
  let start = 0, end = 0
  for (const u of units) {
    if (end > start && w(start, u.end) > width) { lines.push({ start, end }); start = u.start }
    end = u.end
    // Mot plus long que la ligne : coupé au caractère près.
    while (w(start, end) > width) {
      const cs = chars(para.slice(start, end))
      let n = 1, acc = cs[0]
      while (n < cs.length && measure(ctx, p, acc + cs[n]) <= width) { acc += cs[n]; n++ }
      if (start + acc.length >= end) break
      lines.push({ start, end: start + acc.length })
      start += acc.length
    }
  }
  if (end > start || lines.length === 0) lines.push({ start, end: para.length })
  return lines
}

function layout(ctx: Ctx2D, text: string, p: Paint, width: number, maxLines: number, spacing: number, center = false): TextLayout {
  width = Math.max(1, width)
  // Lignes brutes, avec le reste du paragraphe pour l'ellipse finale.
  const raw: { text: string; rest: string; lastOfText: boolean }[] = []
  const paras = text.split('\n')
  paras.forEach((para, pi) => {
    const ls = wrapParagraph(ctx, para, p, width)
    ls.forEach((l, li) => raw.push({
      text: para.slice(l.start, l.end), rest: para.slice(l.start),
      lastOfText: pi === paras.length - 1 && li === ls.length - 1,
    }))
  })
  let shown = raw
  if (raw.length > maxLines) {
    shown = raw.slice(0, maxLines)
    const last = shown[maxLines - 1]
    const rest = last.rest.replace(/\s+$/, '')
    // Dernière ligne visible : tout le reste du paragraphe, terminé par « … ».
    const e = ellipsize(ctx, rest, p, width)
    const t = e === rest ? ellipsize(ctx, rest + '…', p, width) : e
    shown[maxLines - 1] = { text: t.replace(/\s+…$/, '…'), rest: '', lastOfText: true }
  }
  // Métriques entières (FontMetricsInt) et marges de police (includePad = true), comme StaticLayout.
  const m = metrics(ctx, p)
  const fmAscent = Math.floor(m.ascent), fmDescent = Math.ceil(m.descent)
  const box = fontBox.get(p.family)
  const fmTop = box ? Math.floor(box.top * p.size) : fmAscent
  const fmBottom = box ? Math.ceil(box.bottom * p.size) : fmDescent
  let y = 0
  const lines = shown.map((l, i) => {
    const last = i === shown.length - 1
    const above = i === 0 ? Math.min(fmTop, fmAscent) : fmAscent
    const below = last ? Math.max(fmBottom, fmDescent) : fmDescent
    let extra = 0
    if (spacing !== 1 && !last) {
      const ex = (below - above) * (spacing - 1)
      extra = ex >= 0 ? Math.trunc(ex + 0.5) : -Math.trunc(-ex + 0.5)
    }
    const t = l.text.replace(/\s+$/, '')
    const line = { text: t, width: measure(ctx, p, t), baseline: y - above }
    y += below - above + extra
    return line
  })
  return { lines, height: y, width, center, p }
}

function drawLayout(ctx: Ctx2D, l: TextLayout, x: number, y: number) {
  for (const line of l.lines) {
    const lx = l.center ? x + ((l.width - Math.trunc(line.width)) >> 1) : x
    drawText(ctx, line.text, lx, y + line.baseline, l.p)
  }
}

// ============================ Outils de dessin ============================

/** Largeur/hauteur intrinsèques d'une image (HTMLImageElement, vidéo, VideoFrame, bitmap, canvas…). */
function imageSize(img: CanvasImageSource): { w: number; h: number } {
  const o = img as unknown as Record<string, unknown>
  const num = (k: string) => (typeof o[k] === 'number' ? (o[k] as number) : 0)
  if (num('naturalWidth') > 0) return { w: num('naturalWidth'), h: num('naturalHeight') }
  if (num('videoWidth') > 0) return { w: num('videoWidth'), h: num('videoHeight') }
  if (num('displayWidth') > 0) return { w: num('displayWidth'), h: num('displayHeight') }
  const wv = o.width as unknown, hv = o.height as unknown
  if (typeof wv === 'number') return { w: wv, h: typeof hv === 'number' ? hv : 0 }
  // SVGImageElement : width/height sont des SVGAnimatedLength.
  const anim = (v: unknown) => (v as { baseVal?: { value?: number } } | undefined)?.baseVal?.value ?? 0
  return { w: anim(wv), h: anim(hv) }
}

function fillRect(ctx: Ctx2D, l: number, t: number, r: number, b: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(l, t, r - l, b - t)
}

/** Photo en « remplissage » (recadrée au centre), ou fond uni. */
function background(ctx: Ctx2D, w: number, h: number, bg: CanvasImageSource | null, fallback: string) {
  const sz = bg ? imageSize(bg) : { w: 0, h: 0 }
  if (!bg || sz.w <= 0 || sz.h <= 0) { fillRect(ctx, 0, 0, w, h, fallback); return }
  const k = Math.max(w / sz.w, h / sz.h)
  const dw = sz.w * k, dh = sz.h * k
  ctx.drawImage(bg, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

function drawFit(ctx: Ctx2D, b: CanvasImageSource, x: number, y: number, bw: number, bh: number) {
  const sz = imageSize(b)
  if (sz.w <= 0 || sz.h <= 0) return
  const k = Math.min(bw / sz.w, bh / sz.h)
  const dw = sz.w * k, dh = sz.h * k
  ctx.drawImage(b, x + (bw - dw) / 2, y + (bh - dh) / 2, dw, dh)
}

/** Dessine un bandeau (rectangle, ou parallélogramme si [slantLeft]/[slantRight]) et son texte. */
function band(
  ctx: Ctx2D, text: string, p: Paint, x0: number, top: number, padL: number, padR: number, padT: number, padB: number,
  bg: string, maxW: number, slantLeft: number, slantRight: number, centerIn: number | null,
) {
  const t = ellipsize(ctx, text, p, maxW - padL - padR)
  const bw = padL + measure(ctx, p, t) + padR
  const bottom = top + padT + lineH(ctx, p) + padB
  const x = centerIn != null ? (centerIn - bw) / 2 : x0
  ctx.beginPath()
  ctx.moveTo(x + slantLeft, top); ctx.lineTo(x + bw, top)
  ctx.lineTo(x + bw - slantRight, bottom); ctx.lineTo(x, bottom); ctx.closePath()
  ctx.fillStyle = bg
  ctx.fill()
  drawText(ctx, t, x + padL, top + padT - ascent(ctx, p), p)
}

/** Bandeau de texte dont le BAS est à [bottom] ; renvoie son haut. */
function bandUp(ctx: Ctx2D, text: string, p: Paint, x: number, bottom: number, padL: number, padR: number, padT: number, padB: number, bg: string, maxW: number): number {
  const top = bottom - (padT + lineH(ctx, p) + padB)
  band(ctx, text, p, x, top, padL, padR, padT, padB, bg, maxW, 0, 0, null)
  return top
}

/** Bandeau de texte dont le HAUT est à [top] ; renvoie son bas. */
function bandDown(
  ctx: Ctx2D, text: string, p: Paint, x: number, top: number, padL: number, padR: number, padT: number, padB: number, bg: string, maxW: number,
  opts: { slantLeft?: number; slantRight?: number; centerIn?: number } = {},
): number {
  band(ctx, text, p, x, top, padL, padR, padT, padB, bg, maxW, opts.slantLeft ?? 0, opts.slantRight ?? 0, opts.centerIn ?? null)
  return top + padT + lineH(ctx, p) + padB
}

/** Prépare le contexte comme une image neuve (transparente, réglages par défaut) puis dessine. */
function frame(ctx: Ctx2D, w: number, h: number, draw: () => void) {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.direction = 'ltr'
  ctx.clearRect(0, 0, w, h)
  try { draw() } finally { ctx.restore() }
}

const blank = (t: string) => t.trim().length === 0

// =============================== Génériques ===============================

export function drawTitleCard(
  ctx: Ctx2D, w: number, h: number, style: CardStyle, card: TitleCard,
  logo: CanvasImageSource | null, background: CanvasImageSource | null, k: KitColors = PBP_COLORS,
): void {
  frame(ctx, w, h, () => {
    if (style === 'EDITION_SOIR') titleA(ctx, w, h, k, card, logo, background)
    else if (style === 'FLASH_INFO') titleB(ctx, w, h, k, card, logo, background)
    else titleC(ctx, w, h, k, card, logo, background)
  })
}

export function drawEndCard(
  ctx: Ctx2D, w: number, h: number, style: CardStyle, card: EndCard,
  logo: CanvasImageSource | null, background: CanvasImageSource | null, k: KitColors = PBP_COLORS,
): void {
  frame(ctx, w, h, () => {
    if (style === 'EDITION_SOIR') endA(ctx, w, h, k, card, logo, background)
    else if (style === 'FLASH_INFO') endB(ctx, w, h, k, card, logo, background)
    else endC(ctx, w, h, k, card, logo, background)
  })
}

// ---------- Style A · Édition du soir ----------

function titleA(c: Ctx2D, w: number, h: number, k: KitColors, card: TitleCard, logo: CanvasImageSource | null, bg: CanvasImageSource | null) {
  const s = h / 540
  background(c, w, h, bg, k.dark)
  if (bg) {
    const g = c.createLinearGradient(0, h, 0, 0)
    g.addColorStop(0, css(0xe0040a16)); g.addColorStop(0.52, css(0x59040a16)); g.addColorStop(1, css(0x40040a16))
    c.fillStyle = g
    c.fillRect(0, 0, w, h)
  }
  if (logo) drawFit(c, logo, 40 * s, 28 * s, 62 * s, 75 * s)
  if (!blank(card.date)) {
    const p = paint('oswald', 600, 15 * s, css(WHITE), 0.08)
    const tw = measure(c, p, card.date)
    const l = w - 40 * s - tw - 24 * s, t = 44 * s, r = w - 40 * s, b = 44 * s + lineH(c, p) + 12 * s
    fillRect(c, l, t, r, b, css(0x99040a16))
    drawText(c, card.date, l + 12 * s, baseline(c, t, b - t, p), p)
  }
  // Pile de bandeaux, ancrée en bas à gauche, construite de bas en haut.
  const x = 56 * s
  const maxW = w - 2 * x
  let bottom = h - 58 * s
  if (!blank(card.author)) {
    const p = paint('inter', 500, 15 * s, css(VALUE_GREY))
    drawText(c, ellipsize(c, card.author, p, maxW), x, bottom - descent(c, p), p)
    bottom -= lineH(c, p) + 12 * s
  }
  if (!blank(card.subtitle))
    bottom = bandUp(c, card.subtitle, paint('inter', 600, 21 * s, k.primaryOnWhite), x, bottom, 22 * s, 22 * s, 8 * s, 8 * s, css(WHITE), maxW)
  const title = card.title.toUpperCase()
  bottom = bandUp(c, title, fitPaint(c, title, 'oswald', 600, 52 * s, 34 * s, k.onPrimary, maxW - 44 * s),
    x, bottom, 22 * s, 22 * s, 8 * s, 10 * s, k.primary, maxW)
  if (!blank(card.tag))
    bandUp(c, card.tag.toUpperCase(), paint('oswald', 600, 17 * s, k.onAccent, 0.12), x, bottom, 14 * s, 14 * s, 5 * s, 5 * s, k.accent, maxW)
  fillRect(c, 0, h - 6 * s, w, h, k.accent)
}

function endA(c: Ctx2D, w: number, h: number, k: KitColors, card: EndCard, logo: CanvasImageSource | null, bg: CanvasImageSource | null) {
  const s = h / 540
  background(c, w, h, bg, k.dark)
  if (bg) fillRect(c, 0, 0, w, h, css(0xb8040a16))
  const x = 56 * s
  const maxW = w - 2 * x
  let top = 56 * s
  if (logo) { drawFit(c, logo, x, top, 80 * s, 96 * s); top += 96 * s + 40 * s }
  if (!blank(card.tag))
    top = bandDown(c, card.tag.toUpperCase(), paint('oswald', 600, 17 * s, k.onAccent, 0.12), x, top, 14 * s, 14 * s, 5 * s, 5 * s, k.accent, maxW)
  const title = card.title.toUpperCase()
  top = bandDown(c, title, fitPaint(c, title, 'oswald', 600, 48 * s, 32 * s, k.onPrimary, maxW - 44 * s),
    x, top, 22 * s, 22 * s, 8 * s, 10 * s, k.primary, maxW)
  if (!blank(card.subtitle))
    bandDown(c, card.subtitle, paint('inter', 600, 20 * s, k.primaryOnWhite), x, top, 22 * s, 22 * s, 8 * s, 8 * s, css(WHITE), maxW)
  // Crédits en colonnes, en bas.
  const label = paint('oswald', 600, 12 * s, k.accentLight, 0.12)
  const value = paint('inter', 500, 14 * s, css(VALUE_GREY))
  let cx = x
  const baseValue = h - 44 * s - descent(c, value)
  for (const [role, name] of creditPairs(card).slice(0, 4)) {
    const colW = Math.max(measure(c, label, role.toUpperCase()), measure(c, value, name))
    if (cx + colW > w - x) break
    if (role.length > 0) drawText(c, role.toUpperCase(), cx, baseValue - lineH(c, value) - descent(c, label), label)
    drawText(c, name, cx, baseValue, value)
    cx += colW + 48 * s
  }
  fillRect(c, 0, h - 6 * s, w, h, k.accent)
}

// ---------- Style B · Flash info ----------

function titleB(c: Ctx2D, w: number, h: number, k: KitColors, card: TitleCard, logo: CanvasImageSource | null, bg: CanvasImageSource | null) {
  const s = h / 540
  background(c, w, h, bg, css(FLASH_BG))
  if (bg) fillRect(c, 0, 0, w, h, css(0x8008080c))
  if (logo) drawFit(c, logo, w - 40 * s - 62 * s, 26 * s, 62 * s, 75 * s)
  const maxW = w - 120 * s
  let top = 250 * s
  if (!blank(card.tag))
    top = bandDown(c, card.tag.toUpperCase(), paint('anton', 400, 22 * s, k.onAccent, 0.06), 48 * s, top, 14 * s, 14 * s, 4 * s, 4 * s, k.accent, maxW)
  const title = card.title.toUpperCase()
  const tp = fitPaint(c, title, 'anton', 400, 64 * s, 40 * s, css(WHITE), maxW - 88 * s)
  top = bandDown(c, title, tp, 0, top, 48 * s, 40 * s, 6 * s, 8 * s, css(BAND_BLACK), maxW, { slantRight: 28 * s })
  if (!blank(card.subtitle))
    bandDown(c, card.subtitle.toUpperCase(), paint('inter', 800, 19 * s, k.onPrimary, 0.04), 0, top, 48 * s, 40 * s, 7 * s, 7 * s, k.primary, maxW, { slantRight: 16 * s })
  ticker(c, w, h, s, k, 'INFO', [card.date, blank(card.author) ? '' : `Un reportage de ${card.author}`, card.place])
}

function endB(c: Ctx2D, w: number, h: number, k: KitColors, card: EndCard, logo: CanvasImageSource | null, bg: CanvasImageSource | null) {
  const s = h / 540
  background(c, w, h, bg, css(FLASH_BG))
  if (bg) fillRect(c, 0, 0, w, h, css(0xb308080c))
  if (logo) drawFit(c, logo, (w - 126 * s) / 2, 52 * s, 126 * s, 152 * s)
  const maxW = w - 120 * s
  const title = card.title.toUpperCase()
  const tp = fitPaint(c, title, 'anton', 400, 56 * s, 36 * s, css(WHITE), maxW - 88 * s)
  const top = bandDown(c, title, tp, 0, 260 * s, 44 * s, 44 * s, 6 * s, 8 * s, css(BAND_BLACK), maxW, { slantLeft: 24 * s, slantRight: 24 * s, centerIn: w })
  if (!blank(card.subtitle))
    bandDown(c, card.subtitle.toUpperCase(), paint('inter', 800, 18 * s, k.onPrimary, 0.04), 0, top, 40 * s, 40 * s, 7 * s, 7 * s, k.primary, maxW,
      { slantLeft: 14 * s, slantRight: 14 * s, centerIn: w })
  ticker(c, w, h, s, k, 'CRÉDITS', creditPairs(card).map(([r, n]) => (r.length === 0 ? n : `${r} : ${n}`)))
}

function ticker(c: Ctx2D, w: number, h: number, s: number, k: KitColors, label: string, parts: string[]) {
  const top = h - 44 * s
  fillRect(c, 0, top, w, h, css(BAND_BLACK))
  const lp = paint('anton', 400, 18 * s, k.onAccent, 0.06)
  const lw = measure(c, lp, label) + 32 * s
  fillRect(c, 0, top, lw, h, k.accent)
  drawText(c, label, 16 * s, baseline(c, top, 44 * s, lp), lp)
  const text = parts.filter(p => !blank(p)).join('  •  ').toUpperCase()
  if (text.length > 0) {
    const tp = paint('inter', 600, 15 * s, css(WHITE), 0.06)
    drawText(c, ellipsize(c, text, tp, w - lw - 36 * s), lw + 18 * s, baseline(c, top, 44 * s, tp), tp)
  }
}

// ---------- Style C · Magazine ----------

function titleC(c: Ctx2D, w: number, h: number, k: KitColors, card: TitleCard, logo: CanvasImageSource | null, bg: CanvasImageSource | null) {
  const s = h / 540
  const panelW = 384 * s
  background(c, w, h, bg, k.mid)
  fillRect(c, 0, 0, panelW, h, k.dark)
  const pad = 40 * s
  const inner = Math.trunc(panelW - 2 * pad)
  if (logo) drawFit(c, logo, pad, pad, 50 * s, 60 * s)
  // Bas du panneau : auteur à gauche, date à droite.
  const foot = paint('inter', 500, 13 * s, k.mutedOnDark)
  const footY = h - 36 * s - descent(c, foot)
  if (!blank(card.author)) drawText(c, ellipsize(c, card.author, foot, inner * 0.55), pad, footY, foot)
  if (!blank(card.date)) {
    const d = ellipsize(c, card.date, foot, inner * 0.45)
    drawText(c, d, panelW - pad - measure(c, foot, d), footY, foot)
  }
  // Bloc central, centré verticalement entre le logo et le pied.
  const tag = paint('inter', 600, 13 * s, k.accent, 0.22)
  const title = layout(c, card.title, paint('fraunces', 600, 46 * s, css(WHITE)), inner, 4, 1.08)
  const sub = !blank(card.subtitle) ? layout(c, card.subtitle, paint('inter', 400, 17 * s, k.lightOnDark), inner, 3, 1.5) : null
  const blockH = (!blank(card.tag) ? lineH(c, tag) + 12 * s : 0) + title.height + 43 * s + (sub?.height ?? 0)
  const areaTop = pad + 60 * s
  const areaBottom = footY - lineH(c, foot)
  let y = areaTop + Math.max(0, (areaBottom - areaTop - blockH) / 2)
  if (!blank(card.tag)) { drawText(c, card.tag.toUpperCase(), pad, y - ascent(c, tag), tag); y += lineH(c, tag) + 12 * s }
  drawLayout(c, title, pad, y); y += title.height + 20 * s
  fillRect(c, pad, y, pad + 44 * s, y + 3 * s, k.accent); y += 23 * s
  if (sub) drawLayout(c, sub, pad, y)
}

function endC(c: Ctx2D, w: number, h: number, k: KitColors, card: EndCard, logo: CanvasImageSource | null, bg: CanvasImageSource | null) {
  const s = h / 540
  const panelW = 384 * s
  const left = w - panelW
  background(c, w, h, bg, k.mid)
  fillRect(c, left, 0, w, h, k.dark)
  const pad = 40 * s
  const x = left + pad
  const inner = Math.trunc(panelW - 2 * pad)
  let y = pad
  if (!blank(card.tag)) {
    const tag = paint('inter', 600, 13 * s, k.accent, 0.22)
    drawText(c, card.tag.toUpperCase(), x, y - ascent(c, tag), tag); y += lineH(c, tag) + 12 * s
  }
  const title = layout(c, card.title, paint('fraunces', 600, 38 * s, css(WHITE)), inner, 3, 1.1)
  drawLayout(c, title, x, y); y += title.height + 20 * s
  fillRect(c, x, y, x + 44 * s, y + 3 * s, k.accent); y += 3 * s + 22 * s
  if (!blank(card.subtitle)) {
    const sub = layout(c, card.subtitle, paint('inter', 400, 14 * s, k.lightOnDark), inner, 2, 1.4)
    drawLayout(c, sub, x, y); y += sub.height + 18 * s
  }
  const label = paint('inter', 600, 11 * s, k.mutedOnDark, 0.16)
  const value = paint('inter', 500, 16 * s, css(VALUE_GREY))
  const logoTop = h - pad - 60 * s
  for (const [role, name] of creditPairs(card)) {
    const need = (role.length > 0 ? lineH(c, label) + 2 * s : 0) + lineH(c, value)
    if (y + need > logoTop - 16 * s) break
    if (role.length > 0) { drawText(c, ellipsize(c, role.toUpperCase(), label, inner), x, y - ascent(c, label), label); y += lineH(c, label) + 2 * s }
    drawText(c, ellipsize(c, name, value, inner), x, y - ascent(c, value), value); y += lineH(c, value) + 14 * s
  }
  if (logo) drawFit(c, logo, x, logoTop, 50 * s, 60 * s)
}

// ---------- Cartons (intertitre / citation), dans le style du projet ----------

export function drawCarton(
  ctx: Ctx2D, w: number, h: number, style: CardStyle, text: string, author: string, quote: boolean, k: KitColors = PBP_COLORS,
): void {
  frame(ctx, w, h, () => {
    const c = ctx
    const s = h / 540
    const body = blank(text) ? (quote ? 'Votre citation' : 'Intertitre') : text
    if (style === 'EDITION_SOIR') {
      fillRect(c, 0, 0, w, h, k.dark)
      if (quote) quoteBlock(c, w, h, s, ['oswald', 500], ['inter', 500], body, author, k, css(WHITE), false)
      else {
        const up = body.toUpperCase()
        const p = fitPaint(c, up, 'oswald', 600, 60 * s, 34 * s, k.onPrimary, w - 156 * s)
        const bh = 10 * s + lineH(c, p) + 12 * s
        bandDown(c, up, p, 56 * s, (h - bh) / 2, 24 * s, 24 * s, 10 * s, 12 * s, k.primary, w - 112 * s)
      }
      fillRect(c, 0, h - 6 * s, w, h, k.accent)
    } else if (style === 'FLASH_INFO') {
      fillRect(c, 0, 0, w, h, css(FLASH_BG))
      if (quote) quoteBlock(c, w, h, s, ['anton', 400], ['inter', 800], body, author, k, css(WHITE), false)
      else {
        const up = body.toUpperCase()
        const p = fitPaint(c, up, 'anton', 400, 72 * s, 40 * s, css(WHITE), w - 180 * s)
        const bh = 6 * s + lineH(c, p) + 8 * s
        const top = (h - bh) / 2
        bandDown(c, up, p, 0, top, 48 * s, 44 * s, 6 * s, 8 * s, css(BAND_BLACK), w - 60 * s, { slantRight: 30 * s })
        fillRect(c, 0, top + bh, w * 0.35, top + bh + 8 * s, k.accent)
      }
    } else {
      fillRect(c, 0, 0, w, h, k.dark)
      if (quote) quoteBlock(c, w, h, s, ['fraunces', 600], ['inter', 400], body, author, k, css(WHITE), true)
      else {
        const l = layout(c, body, paint('fraunces', 600, 56 * s, css(WHITE)), Math.trunc(w * 0.8), 3, 1, true)
        const top = (h - l.height - 26 * s) / 2
        drawLayout(c, l, w * 0.1, top)
        fillRect(c, w / 2 - 22 * s, top + l.height + 20 * s, w / 2 + 22 * s, top + l.height + 23 * s, k.accent)
      }
    }
  })
}

/** Citation : grand guillemet à la couleur d'accent, texte, puis « — Auteur ». */
function quoteBlock(
  c: Ctx2D, w: number, h: number, s: number, quoteFont: [Family, number], authorFont: [Family, number],
  text: string, author: string, k: KitColors, color: string, alignCenter: boolean,
) {
  const width = Math.trunc(w * 0.72)
  const x = alignCenter ? (w - width) / 2 : 96 * s
  const mark = paint(quoteFont[0], quoteFont[1], 140 * s, withAlpha(k.accent, 90))
  const textP = paint(quoteFont[0], quoteFont[1], 40 * s, color)
  const l = layout(c, `« ${text} »`, textP, width, 5, 1.15, alignCenter)
  const authorP = paint(authorFont[0], authorFont[1], 20 * s, k.accentLight, 0.04)
  const authorH = blank(author) ? 0 : 24 * s + lineH(c, authorP)
  const top = (h - l.height - authorH) / 2
  if (!alignCenter) drawText(c, '“', x - 10 * s, top + 70 * s, mark)
  drawLayout(c, l, x, top)
  if (!blank(author)) {
    const a = `— ${author}`
    const ax = alignCenter ? (w - measure(c, authorP, a)) / 2 : x
    drawText(c, ellipsize(c, a, authorP, width), ax, top + l.height + 24 * s - ascent(c, authorP), authorP)
  }
}

// ============================ Légendes et logo ============================

/** Bandeau de légende façon JT, aux couleurs de la charte (s = hauteur / 1080). */
function captionBand(c: Ctx2D, w: number, h: number, name: string, role: string, k: KitColors) {
  // Vertical (9:16) : taille d'après la largeur, bandeau plus haut (hors des boutons des applications de réseaux sociaux).
  const portrait = h > w
  const s = portrait ? w / 1000 : h / 1080
  const left = (portrait ? 48 : 96) * s
  const maxTextW = w - 2 * left - 56 * s
  const namePaint = paint('sans', 700, 54 * s, k.onPrimary)
  const rolePaint = paint('sans', 400, 38 * s, k.primaryOnWhite)
  const nameText = ellipsize(c, blank(name) ? ' ' : name, namePaint, maxTextW)
  const roleText = ellipsize(c, role, rolePaint, maxTextW)
  const padX = 28 * s
  const nameH = 84 * s
  const roleH = blank(roleText) ? 0 : 60 * s
  const top = h * (portrait ? 0.62 : 0.72)
  const nameW = measure(c, namePaint, nameText) + 2 * padX
  const roleW = roleH > 0 ? measure(c, rolePaint, roleText) + 2 * padX : 0
  fillRect(c, left - 14 * s, top, left, top + nameH + roleH, k.accent)
  fillRect(c, left, top, left + nameW, top + nameH, withAlpha(k.primary, 0xf0))
  drawText(c, nameText, left + padX, baseline(c, top, nameH, namePaint), namePaint)
  if (roleH > 0) {
    fillRect(c, left, top + nameH, left + roleW, top + nameH + roleH, css(0xf2ffffff))
    drawText(c, roleText, left + padX, baseline(c, top + nameH, roleH, rolePaint), rolePaint)
  }
}

/** Bandeau de légende sur une image transparente (renderCaptionBitmap). */
export function drawCaption(ctx: Ctx2D, w: number, h: number, name: string, role: string, k: KitColors = PBP_COLORS): void {
  frame(ctx, w, h, () => captionBand(ctx, w, h, name, role, k))
}

/** Aperçu de la légende sur fond gris (renderCaptionPreview), toujours aux couleurs PBP. */
export function drawCaptionPreview(ctx: Ctx2D, w: number, h: number, name: string, role: string): void {
  frame(ctx, w, h, () => {
    fillRect(ctx, 0, 0, w, h, css(0xff5f6b7a))
    captionBand(ctx, w, h, name, role, PBP_COLORS)
  })
}

/**
 * Sous-titre incrusté (calque plein cadre transparent) : texte blanc sur bandes sombres, centré, 2 lignes au plus.
 * 16:9 : sous le bandeau de légende (qui s'arrête vers 85 % de la hauteur) ; 9:16 : au-dessus des boutons des applications.
 */
export function drawSubtitle(ctx: Ctx2D, w: number, h: number, text: string): void {
  frame(ctx, w, h, () => {
    const portrait = h > w
    const s = portrait ? w / 1000 : h / 1080
    const p = paint('sans', 600, (portrait ? 52 : 42) * s, '#FFFFFF')
    const maxW = w * (portrait ? 0.84 : 0.66)
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return
    // Coupure aux espaces seulement : les noms composés (Plounéour-Brignogan-Plages) restent entiers.
    const words = clean.split(' ')
    const wrap = (width: number) => {
      const out: string[] = []
      let line = ''
      for (const wd of words) {
        const next = line ? `${line} ${wd}` : wd
        if (line && measure(ctx, p, next) > width) { out.push(line); line = wd } else line = next
      }
      if (line) out.push(line)
      return out
    }
    let lines = wrap(maxW)
    // Deux lignes : largeur réduite tant qu'elles restent deux, pour des lignes équilibrées (pas de mot seul en dessous).
    if (lines.length === 2) {
      const total = measure(ctx, p, clean)
      for (let width = total / 2; width < maxW; width += maxW * 0.03) {
        const t = wrap(width)
        if (t.length === 2) { lines = t; break }
      }
    }
    if (lines.length > 2) lines = [lines[0], ellipsize(ctx, lines.slice(1).join(' '), p, maxW)]
    lines = lines.map(l => (measure(ctx, p, l) > maxW ? ellipsize(ctx, l, p, maxW) : l))
    const lh = lineH(ctx, p)
    const padX = 18 * s, padY = (portrait ? 6 : 4) * s, gap = (portrait ? 4 : 3) * s
    const rowH = lh + 2 * padY
    // 16:9 : deux lignes tiennent entre le bas du bandeau de légende (≈ 85,3 % de la hauteur) et le bord.
    const bottom = h * (portrait ? 0.8 : 0.975)
    let top = bottom - lines.length * rowH - (lines.length - 1) * gap
    for (const line of lines) {
      const tw = measure(ctx, p, line)
      const left = (w - tw) / 2
      fillRect(ctx, left - padX, top, left + tw + padX, top + rowH, 'rgba(0,0,0,0.72)')
      drawText(ctx, line, left, baseline(ctx, top, rowH, p), p)
      top += rowH + gap
    }
  })
}

/** Calque plein cadre transparent avec le logo en miniature en bas à droite (7 % de la hauteur). */
export function drawWatermark(ctx: Ctx2D, w: number, h: number, logo: CanvasImageSource): void {
  frame(ctx, w, h, () => {
    const sz = imageSize(logo)
    if (sz.w <= 0 || sz.h <= 0) return
    const portrait = h > w
    const boxH = portrait ? w * 0.1 : h * 0.07
    const boxW = boxH * sz.w / sz.h
    const margin = portrait ? w * 0.05 : h * 0.03
    ctx.globalAlpha = 230 / 255
    // Vertical : en haut à droite (le bas et la droite sont couverts par les boutons des applications).
    if (portrait) ctx.drawImage(logo, w - margin - boxW, h * 0.07, boxW, boxH)
    else ctx.drawImage(logo, w - margin - boxW, h - margin - boxH, boxW, boxH)
  })
}

// ============================ Palette du logo ============================

/** Couleurs dominantes d'un logo (pour remplir la charte en un geste), en '#RRGGBB'. Blanc, noir et transparent ignorés. */
export function dominantColors(img: CanvasImageSource, count = 4): string[] {
  const N = 48
  const g = globalThis as unknown as { document?: Document }
  let ctx: Ctx2D | null
  if (typeof OffscreenCanvas !== 'undefined') ctx = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true })
  else {
    const cv = g.document!.createElement('canvas'); cv.width = N; cv.height = N
    ctx = cv.getContext('2d', { willReadFrequently: true })
  }
  if (!ctx) return []
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, N, N)
  const data = ctx.getImageData(0, 0, N, N).data
  const buckets = new Map<number, number[]>() // clé quantifiée -> [n, r, g, b]
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], gr = data[i + 1], b = data[i + 2], a = data[i + 3]
    if (a < 200) continue
    const max = Math.max(r, gr, b), min = Math.min(r, gr, b)
    if (max > 235 && min > 225) continue // blanc
    if (max < 25) continue // noir
    const key = ((r >> 5) << 6) | ((gr >> 5) << 3) | (b >> 5)
    let acc = buckets.get(key)
    if (!acc) { acc = [0, 0, 0, 0]; buckets.set(key, acc) }
    acc[0]++; acc[1] += r; acc[2] += gr; acc[3] += b
  }
  return [...buckets.values()].sort((x, y) => y[0] - x[0]).slice(0, count)
    .map(a => css((0xff000000 | (Math.trunc(a[1] / a[0]) << 16) | (Math.trunc(a[2] / a[0]) << 8) | Math.trunc(a[3] / a[0])) >>> 0))
}
