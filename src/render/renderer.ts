// Rendu du montage en MP4 H.264 + AAC dans le navigateur (portage de ProjectPreparer, CompositionFactory
// et VideoRenderer). Chaque image est composée sur un canvas puis encodée avec WebCodecs ; le son est
// mixé à part (voix des interviews + musique avec sa courbe de volume) puis encodé en AAC.

import { ArrayBufferTarget, FileSystemWritableFileStreamTarget, Muxer } from 'mp4-muxer'
import type { Branding, Clip, Project } from '../model/model'
import { clipFraming, cueAt, subtitleSettings, clipSourceVolume, framedRect, hasMedia as clipHasMedia, kitFor } from '../model/model'
import { timeStretch } from './timeStretch'
import * as db from '../store/db'
import type { KitColors } from './painter'
import { drawCaption, drawCarton, drawEndCard, drawSubtitle, drawTitleCard, drawWatermark, kitColors, loadCardFonts } from './painter'
import { generateMusic } from './musicLibrary'
import { decodeAudio, decodeImage, loadImageUrl, openFrameSource, resample } from './media'
import type { FrameSource } from './media'
import type { TimelineItem } from './timeline'
import { audioGain, EdgeShape, MusicEnvelope, planTimeline } from './timeline'

/** Paramètres de sortie : 16:9, 30 images/s. */
export interface OutputSpec { width: number; height: number; videoBitrate: number; fps: number; /** 9:16 pour les réseaux sociaux */ vertical?: boolean }
export const EXPORT_SPEC: OutputSpec = { width: 1920, height: 1080, videoBitrate: 12_000_000, fps: 30 } // recommandation YouTube 1080p30 + marge
export const PREVIEW_SPEC: OutputSpec = { width: 854, height: 480, videoBitrate: 2_500_000, fps: 30 }
/** Vertical 9:16 (Reels, Shorts, TikTok). */
export const VERTICAL_SPEC: OutputSpec = { width: 1080, height: 1920, videoBitrate: 10_000_000, fps: 30, vertical: true }

const SAMPLE_RATE = 48000
const AUDIO_BITRATE = 192_000

export interface RenderCallbacks {
  signal: AbortSignal
  onStep: (step: string) => void
  /** Pourcentage d'encodage et durée totale du montage. */
  onProgress: (pct: number, totalMs: number) => void
}

export class RenderError extends Error {}

export function describeError(e: unknown): string {
  if (e instanceof RenderError) return e.message
  if (e instanceof DOMException && e.name === 'QuotaExceededError') return "Espace de stockage insuffisant dans le navigateur. Supprimez d'anciens projets puis réessayez."
  if (e instanceof RangeError) return 'Mémoire insuffisante. Fermez les autres onglets puis réessayez.'
  return e instanceof Error ? e.message : String(e)
}

/** Le navigateur sait-il encoder la vidéo et le son ? (affiché avant l'export). */
export async function encoderSupport(spec: OutputSpec): Promise<{ video: string | null; audio: 'aac' | 'opus' | null }> {
  if (typeof VideoEncoder === 'undefined') return { video: null, audio: null }
  return { video: await pickVideoCodec(spec), audio: await pickAudioCodec() }
}

async function pickVideoCodec(spec: OutputSpec): Promise<string | null> {
  // High, Main puis Baseline ; niveau 4.0 (1080p30) ou 3.1 pour l'aperçu.
  const level = spec.height > 720 ? '28' : '1f'
  for (const profile of ['6400', '4d00', '42e0', '4200']) {
    const codec = `avc1.${profile}${level}`
    for (const hw of ['prefer-hardware', 'no-preference'] as const) {
      try {
        const r = await VideoEncoder.isConfigSupported({ codec, width: spec.width, height: spec.height, bitrate: spec.videoBitrate, framerate: spec.fps, hardwareAcceleration: hw, avc: { format: 'avc' } })
        if (r.supported) return codec
      } catch { /* configuration refusée */ }
    }
  }
  return null
}

async function pickAudioCodec(): Promise<'aac' | 'opus' | null> {
  if (typeof AudioEncoder === 'undefined') return null
  const test = async (codec: string) => {
    try { return (await AudioEncoder.isConfigSupported({ codec, sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: AUDIO_BITRATE })).supported } catch { return false }
  }
  if (await test('mp4a.40.2')) return 'aac'
  if (await test('opus')) return 'opus'
  return null
}

type Canvas = OffscreenCanvas | HTMLCanvasElement
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

function makeCanvas(w: number, h: number): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c
}
const ctx2d = (c: Canvas) => c.getContext('2d') as Ctx

/** Logo de la charte, sinon logo PBP Médias fourni avec l'application. */
export async function loadLogo(logoMediaId: string | null, maxSide: number): Promise<ImageBitmap | null> {
  if (logoMediaId) {
    const b = await db.getMedia(logoMediaId)
    if (b) { try { return await decodeImage(b, maxSide, maxSide) } catch { /* logo illisible : logo par défaut */ } }
  }
  try { return await loadImageUrl(`${import.meta.env.BASE_URL}img/logo_pbp_medias.png`) } catch { return null }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export async function renderProject(project: Project, branding: Branding, spec: OutputSpec, cb: RenderCallbacks): Promise<Blob> {
  const { signal } = cb
  const check = () => { if (signal.aborted) throw new DOMException('Annulé', 'AbortError') }
  const timeline = planTimeline(project)
  if (!timeline.items.some(i => i.kind === 'photo' || i.kind === 'video')) {
    throw new RenderError("Ajoutez au moins une photo ou une vidéo (ou vérifiez qu'il reste un segment).")
  }
  const { width: W, height: H, fps } = spec

  // Encodeurs disponibles sur ce navigateur.
  const videoCodec = await pickVideoCodec(spec)
  if (!videoCodec) throw new RenderError("Ce navigateur ne sait pas encoder en H.264. Utilisez Chrome, Edge ou Safari à jour.")
  const audioCodec = await pickAudioCodec()

  // Médias supprimés depuis la création du projet : on le dit clairement.
  const missing: string[] = []
  for (const c of project.clips) if (clipHasMedia(c) && !(await db.hasMedia(c.mediaId))) missing.push(c.displayName)
  if (missing.length) throw new RenderError(`Média introuvable : ${missing.join(', ')}. Retirez-le du montage ou remplacez-le.`)

  // Le MP4 est écrit dans le navigateur puis gardé dans le projet : il faut environ 2× sa taille.
  const estimated = (timeline.totalMs / 1000) * (spec.videoBitrate + AUDIO_BITRATE) / 8
  const est = await db.storageEstimate()
  if (est && est.quota > 0 && est.quota - est.usage < estimated * 2 + 50e6) {
    throw new RenderError(`Espace de stockage insuffisant : environ ${Math.round((estimated * 2 + 50e6) / 1e6)} Mo libres sont nécessaires dans le navigateur.`)
  }

  // ---------- Génériques, cartons, logo ----------
  cb.onStep('Préparation des génériques…')
  await loadCardFonts()
  check()
  const kit = kitFor(branding, project)
  const colors: KitColors = kitColors(kit)
  const logo = await loadLogo(kit.logoMediaId, Math.round(H / 2))
  let background: ImageBitmap | null = null
  if (project.cardBackgroundMediaId) {
    const b = await db.getMedia(project.cardBackgroundMediaId)
    if (b) { try { background = await decodeImage(b, W * 2, H * 2) } catch { background = null } }
  }
  const still = new Map<string, Canvas>()
  // Vertical : génériques et cartons dessinés en 16:9 à la largeur de l'image, posés au centre sur un fond flouté.
  const vertical = !!spec.vertical
  const CW = W, CH = vertical ? Math.round(W * 9 / 16) : H
  const place = (c: Canvas) => (vertical ? portraitCard(c, W, H) : c)
  if (project.titleCard.enabled) {
    const c = makeCanvas(CW, CH); drawTitleCard(ctx2d(c), CW, CH, project.cardStyle, project.titleCard, logo, background, colors); still.set('title', place(c))
  }
  if (project.endCard.enabled) {
    const c = makeCanvas(CW, CH); drawEndCard(ctx2d(c), CW, CH, project.cardStyle, project.endCard, logo, background, colors); still.set('end', place(c))
  }
  background?.close()
  for (const clip of project.clips) {
    if (clip.type !== 'CARTON') continue
    const c = makeCanvas(CW, CH); drawCarton(ctx2d(c), CW, CH, project.cardStyle, clip.cartonText, clip.cartonAuthor, clip.cartonQuote, colors)
    still.set(`carton-${clip.id}`, place(c))
  }
  let watermark: Canvas | null = null
  if (logo && project.clips.some(c => c.showLogo)) { watermark = makeCanvas(W, H); drawWatermark(ctx2d(watermark), W, H, logo) }
  logo?.close()
  const captionCache = new Map<string, Canvas>()
  const captionCanvas = (name: string, role: string) => {
    const k = `${name}\u0000${role}`
    let c = captionCache.get(k)
    if (!c) { c = makeCanvas(W, H); drawCaption(ctx2d(c), W, H, name, role, colors); captionCache.set(k, c) }
    return c
  }
  // Sous-titres incrustés (vidéos transcrites), selon le format de l'export.
  const subSet = subtitleSettings(project)
  const subtitlesOn = vertical ? subSet.vertical : subSet.horizontal
  const subtitleCache = new Map<string, Canvas>()
  const subtitleCanvas = (text: string) => {
    let c = subtitleCache.get(text)
    if (!c) {
      if (subtitleCache.size > 40) subtitleCache.clear() // mémoire maîtrisée sur les longues interviews
      c = makeCanvas(W, H); drawSubtitle(ctx2d(c), W, H, text); subtitleCache.set(text, c)
    }
    return c
  }
  check()

  // ---------- Son ----------
  let audio: Float32Array[] | null = null
  if (audioCodec) {
    cb.onStep('Préparation du son…')
    audio = await mixAudio(project, timeline.items, timeline.totalMs, timeline.interviewRanges, check)
  }
  check()

  // ---------- Fichier de sortie ----------
  let opfsName: string | null = null
  let target: ArrayBufferTarget | FileSystemWritableFileStreamTarget
  let writable: FileSystemWritableFileStream | null = null
  let opfsHandle: FileSystemFileHandle | null = null
  try {
    // Écriture au fil de l'eau sur le disque du navigateur (pas de limite de mémoire) quand c'est possible.
    const root = await navigator.storage?.getDirectory?.()
    if (root && 'createWritable' in FileSystemFileHandle.prototype) {
      opfsName = `rendu-${Date.now()}.mp4`
      opfsHandle = await root.getFileHandle(opfsName, { create: true })
      writable = await opfsHandle.createWritable()
    }
  } catch { writable = null; opfsHandle = null }
  target = writable ? new FileSystemWritableFileStreamTarget(writable) : new ArrayBufferTarget()

  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    audio: audio ? { codec: audioCodec === 'aac' ? 'aac' : 'opus', numberOfChannels: 2, sampleRate: SAMPLE_RATE } : undefined,
    fastStart: writable ? false : 'in-memory',
    firstTimestampBehavior: 'offset',
  })

  let encodeError: unknown = null
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: e => { encodeError = e },
  })
  videoEncoder.configure({ codec: videoCodec, width: W, height: H, bitrate: spec.videoBitrate, framerate: fps, bitrateMode: 'variable', latencyMode: 'quality', avc: { format: 'avc' } })

  let audioEncoder: AudioEncoder | null = null
  if (audio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: e => { encodeError = e },
    })
    audioEncoder.configure({ codec: audioCodec === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: AUDIO_BITRATE })
  }
  let audioPos = 0 // échantillons déjà envoyés
  const AUDIO_BLOCK = 4096
  const pushAudioUntil = (sampleIndex: number) => {
    if (!audio || !audioEncoder) return
    const total = audio[0].length
    const end = Math.min(total, sampleIndex)
    while (audioPos < end) {
      const n = Math.min(AUDIO_BLOCK, total - audioPos)
      const data = new Float32Array(n * 2)
      data.set(audio[0].subarray(audioPos, audioPos + n), 0)
      data.set(audio[1].subarray(audioPos, audioPos + n), n)
      const ad = new AudioData({ format: 'f32-planar', sampleRate: SAMPLE_RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((audioPos / SAMPLE_RATE) * 1e6), data })
      audioEncoder.encode(ad)
      ad.close()
      audioPos += n
    }
  }

  // ---------- Images ----------
  const frame = makeCanvas(W, H)
  const fctx = ctx2d(frame)
  const totalFrames = Math.max(1, Math.round((timeline.totalMs * fps) / 1000))
  const count = timeline.items.length
  const isZoom = project.transition.style === 'ZOOM'
  // Zoom lent sur les photos : sens alterné d'une photo à l'autre (avant, arrière…).
  const photoRank = new Map<number, number>()
  if (project.kenBurns) timeline.items.forEach(it => { if (it.kind === 'photo' && !photoRank.has(it.clip.id)) photoRank.set(it.clip.id, photoRank.size) })
  let frameIndex = 0
  cb.onProgress(0, timeline.totalMs)

  try {
    for (let index = 0; index < count; index++) {
      const item = timeline.items[index]
      const first = Math.round((item.startMs * fps) / 1000)
      const last = Math.round(((item.startMs + item.durationMs) * fps) / 1000)
      const shape = EdgeShape.forItem(project.transition, index, count, item.durationMs)

      // Source de l'élément, ouverte au début et libérée à la fin : mémoire maîtrisée.
      let photo: ImageBitmap | null = null
      let video: FrameSource | null = null
      if (item.kind === 'photo') {
        const blob = await db.getMedia(item.clip.mediaId)
        if (!blob) throw new RenderError(`Photo introuvable : ${item.clip.displayName}`)
        // Un peu plus grande que le cadre si elle est zoomée : l'image reste nette.
        photo = await decodeImage(blob, project.kenBurns ? Math.round(W * 1.1) : W, project.kenBurns ? Math.round(H * 1.1) : H)
      } else if (item.kind === 'video') {
        const blob = await db.getMedia(item.clip.mediaId)
        if (!blob) throw new RenderError(`Vidéo introuvable : ${item.clip.displayName}`)
        try { video = await openFrameSource(blob, item.segment.startMs, item.segment.endMs) }
        catch { throw new RenderError(`La vidéo « ${item.clip.displayName} » ne peut pas être lue par ce navigateur.`) }
      }

      try {
        for (let f = first; f < last; f++) {
          check()
          if (encodeError) throw encodeError
          const globalMs = (f * 1000) / fps
          const local = globalMs - item.startMs
          const amount = shape ? shape.amount(local) : 0

          fctx.save()
          fctx.fillStyle = '#000'
          fctx.fillRect(0, 0, W, H)
          // Ordre : mise à l'échelle → zoom d'entrée → bandeau → logo en miniature → fondu.
          if (isZoom && amount > 0) {
            const s = 1 + 0.12 * amount
            fctx.translate(W / 2, H / 2); fctx.scale(s, s); fctx.translate(-W / 2, -H / 2)
          }
          if (item.kind === 'photo' && project.kenBurns) kenBurns(fctx, local / item.durationMs, photoRank.get(item.clip.id) ?? 0, W, H)
          await drawBase(fctx, item, still, photo, video, local, W, H, vertical)
          fctx.restore()

          if (item.kind === 'photo' || item.kind === 'video') {
            for (const c of item.captions) {
              if (local < c.startMs || local > c.endMs) continue
              const a = Math.min(1, Math.max(0, Math.min((local - c.startMs) / 300, (c.endMs - local) / 300)))
              if (a <= 0) continue
              fctx.globalAlpha = a
              fctx.drawImage(captionCanvas(c.name, c.role), 0, 0)
              fctx.globalAlpha = 1
            }
            if (watermark && item.clip.showLogo) fctx.drawImage(watermark, 0, 0)
            if (subtitlesOn && item.kind === 'video' && item.clip.subtitles?.length) {
              const cue = cueAt(item.clip.subtitles, item.segment.startMs + local * item.speed)
              if (cue?.text.trim()) fctx.drawImage(subtitleCanvas(cue.text), 0, 0)
            }
          }
          if (!isZoom && amount > 0) {
            // Fondu : couleur × (1 − a) [+ a vers le blanc], soit un voile noir ou blanc d'opacité a.
            fctx.fillStyle = project.transition.style === 'FLASH_WHITE' ? `rgba(255,255,255,${amount})` : `rgba(0,0,0,${amount})`
            fctx.fillRect(0, 0, W, H)
          }

          const vf = new VideoFrame(frame, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) })
          videoEncoder.encode(vf, { keyFrame: f % (fps * 2) === 0 })
          vf.close()
          frameIndex++
          pushAudioUntil(Math.round(((f + 1) / fps) * SAMPLE_RATE))
          while (videoEncoder.encodeQueueSize > 4) await sleep(2)
          if (frameIndex % 5 === 0) cb.onProgress(Math.min(99, Math.round((frameIndex / totalFrames) * 100)), timeline.totalMs)
        }
      } finally {
        photo?.close()
        video?.close()
      }
    }
    pushAudioUntil(Number.MAX_SAFE_INTEGER)
    await videoEncoder.flush()
    if (audioEncoder) await audioEncoder.flush()
    if (encodeError) throw encodeError
    muxer.finalize()
    cb.onProgress(100, timeline.totalMs)

    if (writable && opfsHandle) {
      await writable.close()
      const file = await opfsHandle.getFile()
      // Copie en mémoire « disque » du navigateur puis suppression du fichier temporaire.
      const blob = new Blob([file], { type: 'video/mp4' })
      return blob
    }
    return new Blob([(target as ArrayBufferTarget).buffer], { type: 'video/mp4' })
  } catch (e) {
    try { await writable?.abort() } catch { /* déjà fermé */ }
    throw e
  } finally {
    try { if (videoEncoder.state !== 'closed') videoEncoder.close() } catch { /* */ }
    try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close() } catch { /* */ }
    if (opfsName) scheduleOpfsCleanup(opfsName)
  }
}

/** Le fichier temporaire est supprimé un peu plus tard (le Blob renvoyé peut encore le lire). */
function scheduleOpfsCleanup(name: string) {
  setTimeout(async () => {
    try { const root = await navigator.storage.getDirectory(); await root.removeEntry(name) } catch { /* rien à nettoyer */ }
  }, 10 * 60 * 1000)
}

/** Nettoie les fichiers temporaires laissés par un rendu interrompu (appelé au démarrage). */
export async function cleanupTempRenders() {
  try {
    const root = await navigator.storage?.getDirectory?.()
    if (!root) return
    // @ts-expect-error : keys() n'est pas encore dans les types DOM de TypeScript
    for await (const name of root.keys() as AsyncIterable<string>) if (name.startsWith('rendu-')) await root.removeEntry(name)
  } catch { /* sans importance */ }
}

/**
 * Effet « Ken Burns » : zoom lent de 8 % sur la durée de la photo, avec un léger glissement, avant pour une photo,
 * arrière pour la suivante. progress : 0 au début de la photo, 1 à la fin.
 */
function kenBurns(ctx: Ctx, progress: number, rank: number, W: number, H: number) {
  const t = Math.min(1, Math.max(0, progress))
  const zoomIn = rank % 2 === 0
  const s = zoomIn ? 1 + 0.08 * t : 1.08 - 0.08 * t
  // Glissement de 1,5 % de la largeur (vers la droite ou la gauche selon la photo), dans la marge laissée par le zoom.
  const drift = ((rank % 4 < 2 ? 1 : -1) * 0.015 * W) * (zoomIn ? t : 1 - t)
  ctx.translate(W / 2 + drift, H / 2); ctx.scale(s, s); ctx.translate(-W / 2, -H / 2)
}

/** Carte 16:9 au centre d'une image verticale, sur un fond tiré d'elle-même (agrandi, flouté, assombri). */
function portraitCard(card: Canvas, W: number, H: number): Canvas {
  const out = makeCanvas(W, H)
  const c = ctx2d(out)
  const cw = card.width, ch = card.height
  const s = Math.max(W / cw, H / ch)
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H)
  c.save()
  c.filter = 'blur(48px) brightness(0.55)'
  c.drawImage(card, (W - cw * s) / 2, (H - ch * s) / 2, cw * s, ch * s)
  c.restore()
  c.drawImage(card, 0, Math.round((H - ch) / 2), W, Math.round(ch * W / cw))
  return out
}

/** Cadrage d'un média : en vertical, toujours plein cadre (recadré), centré sur le point choisi dans son cadrage. */
const frameFor = (clip: Clip, vertical: boolean) => {
  const f = clipFraming(clip)
  return vertical ? { ...f, mode: 'fill' as const } : f
}

async function drawBase(ctx: Ctx, item: TimelineItem, still: Map<string, Canvas>, photo: ImageBitmap | null, video: FrameSource | null, local: number, W: number, H: number, vertical = false) {
  switch (item.kind) {
    case 'title': ctx.drawImage(still.get('title')!, 0, 0); break
    case 'end': ctx.drawImage(still.get('end')!, 0, 0); break
    case 'carton': ctx.drawImage(still.get(`carton-${item.clip.id}`)!, 0, 0); break
    // Cadrage du média : image entière ou plein cadre, zoom et position (comme Presentation SCALE_TO_FIT par défaut).
    case 'photo': if (photo) { const r = framedRect(photo.width, photo.height, W, H, frameFor(item.clip, vertical)); ctx.drawImage(photo, r.dx, r.dy, r.dw, r.dh) } break
    case 'video': if (video) {
      const r = framedRect(video.width || W, video.height || H, W, H, frameFor(item.clip, vertical))
      await video.draw(ctx, item.segment.startMs + local * item.speed, r.dx, r.dy, r.dw, r.dh)
    } break
  }
}

/**
 * Piste son finale (stéréo 48 kHz) : voix des interviews (avec fondus des transitions et anti-clics)
 * + musique répétée sur toute la durée, pilotée par la courbe de volume (coupure/sourdine pendant les interviews).
 * Le son d'origine des illustrations est gardé en fond pour l'ambiance (réglable par vidéo, 0 = coupé).
 */
async function mixAudio(project: Project, items: TimelineItem[], totalMs: number, interviews: [number, number][], check: () => void): Promise<Float32Array[]> {
  const n = Math.max(1, Math.round((totalMs / 1000) * SAMPLE_RATE))
  const L = new Float32Array(n), R = new Float32Array(n)
  const count = items.length
  const decoded = new Map<string, AudioBuffer | null>()

  for (let index = 0; index < count; index++) {
    const item = items[index]
    // Interviews : voix à 100 %. Illustrations : son d'origine en fond, au niveau d'ambiance choisi (15 % par défaut).
    if (item.kind !== 'video') continue
    const volume = clipSourceVolume(item.clip)
    if (volume <= 0) continue
    let buf = decoded.get(item.clip.mediaId)
    if (buf === undefined) {
      const blob = await db.getMedia(item.clip.mediaId)
      buf = blob ? await decodeAudio(blob, SAMPLE_RATE) : null
      decoded.set(item.clip.mediaId, buf)
    }
    check()
    if (!buf) continue
    const gain = audioGain(project.transition, index, count, item.durationMs)
    let src0 = buf.getChannelData(0), src1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : src0
    let from = Math.round((item.segment.startMs / 1000) * SAMPLE_RATE)
    const at = Math.round((item.startMs / 1000) * SAMPLE_RATE)
    const len = Math.round((item.durationMs / 1000) * SAMPLE_RATE)
    if (item.speed !== 1) {
      // Vitesse modifiée : le passage est accéléré ou ralenti sans changer la hauteur de la voix.
      const end = Math.min(src0.length, Math.round((item.segment.endMs / 1000) * SAMPLE_RATE))
      const [a, b] = timeStretch([src0.subarray(from, end), src1.subarray(from, end)], item.speed)
      src0 = a; src1 = b; from = 0
      check()
    }
    for (let i = 0; i < len; i++) {
      const s = from + i, d = at + i
      if (s >= src0.length || d >= n) break
      const g = gain((i / SAMPLE_RATE) * 1000) * volume
      L[d] += src0[s] * g
      R[d] += src1[s] * g
    }
  }
  decoded.clear()

  const music = project.music
  if (music.volume > 0 && totalMs > 0) {
    let channels: Float32Array[] | null = null
    if (music.customMediaId) {
      const blob = await db.getMedia(music.customMediaId)
      const buf = blob ? await decodeAudio(blob, SAMPLE_RATE) : null
      if (!buf || buf.duration < 1) throw new RenderError("La musique importée est illisible. Choisissez-en une autre dans la liste.")
      channels = [buf.getChannelData(0), buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)]
    } else {
      const m = await generateMusic(music.track)
      const buf = await resample(m.channels, m.sampleRate, SAMPLE_RATE)
      channels = [buf.getChannelData(0), buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)]
    }
    check()
    const env = new MusicEnvelope(interviews, totalMs, music.volume, music.muteDuringInterviews ? 0 : 0.12)
    const mlen = channels[0].length
    const minTail = Math.round(0.2 * SAMPLE_RATE)
    let offset = 0
    // Musique répétée pour couvrir toute la durée (chaque reprise repart du début).
    while (n - offset >= minTail) {
      const len = Math.min(mlen, n - offset)
      for (let i = 0; i < len; i++) {
        const d = offset + i
        const g = env.gainAtMs((d / SAMPLE_RATE) * 1000)
        L[d] += channels[0][i] * g
        R[d] += channels[1][i] * g
      }
      offset += len
    }
  }

  for (let i = 0; i < n; i++) {
    if (L[i] > 1) L[i] = 1; else if (L[i] < -1) L[i] = -1
    if (R[i] > 1) R[i] = 1; else if (R[i] < -1) R[i] = -1
  }
  return [L, R]
}
