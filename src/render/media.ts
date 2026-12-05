// Lecture des médias dans le navigateur (équivalent de MediaUtils.kt) :
// durée, miniatures, images redimensionnées, et lecture image par image des vidéos.
//
// Vidéos : décodage WebCodecs (rapide, image exacte) à partir de la table d'échantillons du MP4/MOV,
// lue avec mp4box. Si le format ou le codec n'est pas pris en charge, repli sur un élément <video>
// que l'on positionne image par image (plus lent, mais universel).

// @ts-expect-error : mp4box n'a pas de types publiés
import * as MP4BoxNs from 'mp4box'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MP4Box: any = (MP4BoxNs as any).default ?? MP4BoxNs

export interface ProbeInfo { durationMs: number; width: number; height: number }

/** Durée et dimensions d'un fichier, ou erreur s'il est illisible. */
export function probeMedia(blob: Blob, kind: 'video' | 'audio' | 'image', timeoutMs = 30000): Promise<ProbeInfo> {
  if (kind === 'image') {
    return createImageBitmap(blob).then(b => { const r = { durationMs: 0, width: b.width, height: b.height }; b.close(); return r })
  }
  return new Promise((resolve, reject) => {
    const el = document.createElement(kind)
    const url = URL.createObjectURL(blob)
    const done = (fn: () => void) => { el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); fn() }
    const timer = setTimeout(() => done(() => reject(new Error('Délai dépassé'))), timeoutMs)
    el.preload = 'metadata'
    el.muted = true
    el.onloadedmetadata = () => {
      clearTimeout(timer)
      const d = el.duration
      const v = el as HTMLVideoElement
      done(() => (Number.isFinite(d) && d > 0
        ? resolve({ durationMs: Math.round(d * 1000), width: v.videoWidth ?? 0, height: v.videoHeight ?? 0 })
        : reject(new Error('Durée inconnue'))))
    }
    el.onerror = () => { clearTimeout(timer); done(() => reject(new Error('Fichier illisible'))) }
    el.src = url
  })
}

/** Erreur d'import avec une explication lisible pour l'utilisateur. */
export class MediaImportError extends Error {}

const VIDEO_EXT = /\.(mp4|m4v|mov|qt|3gp|3g2|webm|mkv|avi)$/i
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i

/**
 * Photo ou vidéo ? D'après le type annoncé par le navigateur, sinon d'après l'extension :
 * certains navigateurs ne donnent aucun type pour les .mov ou les .heic.
 */
export function guessKind(file: File): 'video' | 'image' | null {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('image/')) return 'image'
  if (VIDEO_EXT.test(file.name)) return 'video'
  if (IMAGE_EXT.test(file.name)) return 'image'
  return null
}

/**
 * Copie fiable d'un fichier choisi par l'utilisateur. Sur Android, le sélecteur de médias peut fournir un fichier
 * encore en cours de téléchargement (Google Photos) ou de conversion par le système : une lecture peut alors échouer
 * au hasard. On relit donc le fichier par blocs de 8 Mo, chaque bloc étant réessayé, et on travaille sur la copie.
 */
export async function stableCopy(file: File, onProgress?: (fraction: number) => void): Promise<File> {
  const CHUNK = 8 * 1024 * 1024
  const parts: ArrayBuffer[] = []
  for (let pos = 0; pos < file.size; pos += CHUNK) {
    let lastError: unknown = null
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        parts.push(await file.slice(pos, Math.min(file.size, pos + CHUNK)).arrayBuffer())
        lastError = null
        break
      } catch (e) {
        lastError = e
        await new Promise(r => setTimeout(r, 500 * (attempt + 1))) // le fichier n'est peut-être pas encore prêt
      }
    }
    if (lastError) throw lastError
    onProgress?.(Math.min(1, (pos + CHUNK) / file.size))
  }
  if (file.size === 0) throw new MediaImportError('fichier vide (encore en cours de téléchargement ?).')
  return new File(parts, file.name, { type: file.type, lastModified: file.lastModified })
}

/** Reconnaît le format d'après les premiers octets du fichier (signature), quand ni le type ni l'extension ne le disent. */
async function sniff(file: Blob): Promise<{ kind: 'video' | 'image'; type: string } | null> {
  const b = new Uint8Array(await file.slice(0, 32).arrayBuffer())
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', type: 'image/jpeg' }
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return { kind: 'image', type: 'image/png' }
  if (ascii(0, 3) === 'GIF') return { kind: 'image', type: 'image/gif' }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'image', type: 'image/webp' }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 11) === 'AVI') return { kind: 'video', type: 'video/x-msvideo' }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'video', type: 'video/webm' }
  if (ascii(4, 8) === 'ftyp') {
    // Même conteneur pour les photos HEIC/AVIF et les vidéos MP4/MOV : la « marque » les distingue.
    const brand = ascii(8, 12)
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1|avif|avis)$/.test(brand)) return { kind: 'image', type: brand.startsWith('avi') ? 'image/avif' : 'image/heic' }
    return { kind: 'video', type: brand.startsWith('qt') ? 'video/quicktime' : 'video/mp4' }
  }
  return null
}

/**
 * Photo ou vidéo, avec un fichier dont le type est renseigné. Le sélecteur de photos d'Android fournit parfois
 * des fichiers sans type ni extension (« 1000012345 ») : on reconnaît alors le format à sa signature.
 */
export async function identifyMedia(file: File): Promise<{ kind: 'video' | 'image'; file: File } | null> {
  const known = guessKind(file)
  if (known && file.type) return { kind: known, file }
  const s = await sniff(file).catch(() => null)
  const kind = known ?? s?.kind ?? null
  if (!kind) return null
  const type = file.type || s?.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg')
  return { kind, file: new File([file], file.name, { type, lastModified: file.lastModified }) }
}

/** Durée, dimensions et codec d'un MP4/MOV, lus dans l'en-tête sans décoder l'image ; null si ce n'est pas un MP4/MOV. */
async function mp4Info(blob: Blob): Promise<{ durationMs: number; width: number; height: number; codec: string } | null> {
  const moov = await readMoov(blob)
  if (!moov) return null
  const file = MP4Box.createFile()
  let info: any = null
  file.onReady = (i: any) => { info = i }
  file.onError = () => { /* null plus bas */ }
  const ab = moov as ArrayBuffer & { fileStart: number }
  ab.fileStart = 0
  file.appendBuffer(ab)
  file.flush()
  const track = info?.videoTracks?.[0]
  if (!track) return null
  const durationS = track.movie_duration && info.timescale ? track.movie_duration / info.timescale
    : track.duration && track.timescale ? track.duration / track.timescale
      : info.duration / info.timescale
  const rot = rotationOf(track.matrix)
  const w = track.video?.width ?? track.track_width, h = track.video?.height ?? track.track_height
  const swap = rot === 90 || rot === 270
  return { durationMs: Math.round(durationS * 1000), width: swap ? h : w, height: swap ? w : h, codec: String(track.codec ?? '') }
}

/** Le navigateur sait-il décoder ce codec (WebCodecs, ou lecture par <video>) ? */
async function canDecode(codec: string, width: number, height: number): Promise<boolean> {
  if (typeof VideoDecoder !== 'undefined') {
    try { if ((await VideoDecoder.isConfigSupported({ codec, codedWidth: width || 1920, codedHeight: height || 1080 })).supported) return true } catch { /* codec inconnu */ }
  }
  const v = document.createElement('video')
  return v.canPlayType(`video/mp4; codecs="${codec}"`) !== ''
}

function codecProblem(codec: string): string {
  const c = codec.toLowerCase()
  if (c.startsWith('hvc1') || c.startsWith('hev1')) {
    // hvc1.2.* = profil « Main 10 » : vidéo 10 bits, en pratique la vidéo HDR (HDR10+) des téléphones.
    const hdr = /^(hvc1|hev1)\.2\./.test(c)
    return (hdr ? 'vidéo HDR (HEVC 10 bits, « HDR10+ »)' : 'vidéo en HEVC (H.265)') +
      ", format que ce navigateur ne sait pas lire. Pour les prochaines vidéos, réglez l'appareil photo : sur Samsung, ⚙ › Options vidéo avancées › désactivez « Vidéos HDR10+ » et « Vidéos haute efficacité » ; sur iPhone, Réglages › Appareil photo › Formats › « Le plus compatible »."
  }
  if (c.startsWith('dvh1') || c.startsWith('dvhe')) {
    return "vidéo en Dolby Vision, format que ce navigateur ne sait pas lire. Désactivez la vidéo HDR / Dolby Vision dans l'appareil photo, ou utilisez Safari."
  }
  if (c.startsWith('av01')) return 'vidéo en AV1, format que ce navigateur ne sait pas lire.'
  return `vidéo au format ${codec || 'inconnu'}, que ce navigateur ne sait pas lire.`
}

/**
 * Vérifie qu'une vidéo est utilisable et renvoie sa durée. On lit d'abord l'en-tête MP4/MOV (rapide, même pour
 * un très gros fichier) ; pour les autres formats, on demande au lecteur vidéo du navigateur.
 */
export async function probeVideoFile(file: Blob): Promise<ProbeInfo> {
  let mp4: Awaited<ReturnType<typeof mp4Info>> = null
  try { mp4 = await mp4Info(file) } catch { mp4 = null }
  if (mp4 && mp4.durationMs > 0) {
    if (!(await canDecode(mp4.codec, mp4.width, mp4.height))) throw new MediaImportError(codecProblem(mp4.codec))
    return { durationMs: mp4.durationMs, width: mp4.width, height: mp4.height }
  }
  try {
    return await probeMedia(file, 'video', 60000)
  } catch (e) {
    throw new MediaImportError((e as Error).message === 'Délai dépassé'
      ? "la vidéo n'a pas pu être lue à temps (fichier encore dans le cloud ? téléchargez-le d'abord sur l'appareil)."
      : 'format vidéo que ce navigateur ne sait pas lire.')
  }
}

/** Vérifie qu'une photo est décodable (les HEIC ne le sont pas dans Chrome). */
export async function probeImageFile(file: File): Promise<void> {
  // Vérification légère avec <img> (sans décoder toute l'image : les photos de 50 Mpx et plus
  // saturaient la mémoire de certains téléphones), puis, à défaut, décodage complet.
  try { await loadImgElement(file).then(revokeImg); return } catch { /* essai suivant */ }
  try { await probeMedia(file, 'image') } catch {
    throw new MediaImportError(/\.(heic|heif)$/i.test(file.name) || /hei[cf]/.test(file.type)
      ? "photo HEIC, format que ce navigateur ne sait pas lire. Utilisez Safari, ou réglez l'appareil photo sur « Plus compatible » (JPEG)."
      : 'image illisible.')
  }
}

const isHeicFile = (f: File) => /\.(heic|heif)$/i.test(f.name) || /hei[cf]/i.test(f.type)

/**
 * Photo utilisable par l'appli : telle quelle si le navigateur sait la lire ; une photo HEIC (iPhone, « photos haute
 * efficacité » Samsung), que Chrome ne lit pas, est convertie en JPEG sur l'appareil (convertisseur chargé à la demande).
 */
export async function usableImage(file: File): Promise<File> {
  try { await probeImageFile(file); return file } catch (e) {
    if (!isHeicFile(file)) throw e
  }
  let jpeg: Blob
  try {
    const { heicTo } = await import('heic-to')
    jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 })
  } catch (e) {
    console.warn('Conversion HEIC impossible', e)
    throw new MediaImportError(navigator.onLine === false
      ? "photo HEIC : la conversion en JPEG demande une connexion Internet la première fois. Réessayez une fois connecté."
      : "photo HEIC que l'appli n'a pas réussi à convertir. Réglez l'appareil photo sur « Plus compatible » (JPEG), ou envoyez-la en JPEG.")
  }
  const out = new File([jpeg], file.name.replace(/\.(heic|heif)$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified })
  await probeImageFile(out)
  return out
}

/** Image décodée (orientation EXIF appliquée par le navigateur), réduite pour tenir dans maxW × maxH. */
export async function decodeImage(blob: Blob, maxW: number, maxH: number): Promise<ImageBitmap> {
  let full: ImageBitmap
  try { full = await createImageBitmap(blob, { imageOrientation: 'from-image' }) } catch (e) {
    // Repli : certains navigateurs mobiles refusent createImageBitmap sur une très grande photo, mais <img> y arrive.
    const img = await loadImgElement(blob).catch(() => { throw e })
    try {
      const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight)
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale))
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      return await createImageBitmap(c)
    } finally { revokeImg(img) }
  }
  const scale = Math.min(1, maxW / full.width, maxH / full.height)
  if (scale >= 1) return full
  const w = Math.max(1, Math.round(full.width * scale)), h = Math.max(1, Math.round(full.height * scale))
  const small = await createImageBitmap(full, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
  full.close()
  return small
}

/** Image chargée par un élément <img> (le navigateur applique l'orientation EXIF). */
function loadImgElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => (img.naturalWidth > 0 ? resolve(img) : reject(new Error('Image vide')))
    img.onerror = () => { URL.revokeObjectURL(img.src); reject(new Error('Image illisible')) }
    img.src = URL.createObjectURL(blob)
  })
}
const revokeImg = (img: HTMLImageElement) => URL.revokeObjectURL(img.src)

/** Photo réduite pour le web (côté le plus long ≤ maxSide), en JPEG : pour la galerie de l'article. */
export async function toWebJpeg(blob: Blob, maxSide = 2048, quality = 0.85): Promise<Blob> {
  const bmp = await decodeImage(blob, maxSide, maxSide)
  const c = document.createElement('canvas')
  c.width = bmp.width; c.height = bmp.height
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  bmp.close()
  return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error('Conversion JPEG impossible'))), 'image/jpeg', quality))
}

export async function loadImageUrl(url: string): Promise<ImageBitmap> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Image introuvable : ${url}`)
  return createImageBitmap(await r.blob())
}

const thumbCache = new Map<string, Promise<string | null>>()

/** Miniature (data: JPEG) d'une photo ou de la 1re seconde d'une vidéo, mise en cache par identifiant. */
export function thumbnail(key: string, getBlob: () => Promise<Blob | null>, isVideoFile: boolean, size = 320): Promise<string | null> {
  const k = `${key}:${size}`
  let p = thumbCache.get(k)
  if (!p) {
    p = (async () => {
      const blob = await getBlob()
      if (!blob) return null
      try {
        const canvas = document.createElement('canvas')
        let src: CanvasImageSource, w: number, h: number
        if (isVideoFile) {
          const v = await videoAt(blob, 1)
          src = v; w = v.videoWidth; h = v.videoHeight
        } else {
          const b = await decodeImage(blob, size * 2, size * 2)
          src = b; w = b.width; h = b.height
        }
        const scale = Math.min(1, size / Math.max(w, h))
        canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale))
        canvas.getContext('2d')!.drawImage(src, 0, 0, canvas.width, canvas.height)
        if (src instanceof ImageBitmap) src.close()
        if (src instanceof HTMLVideoElement) { URL.revokeObjectURL(src.src); src.removeAttribute('src'); src.load() }
        return canvas.toDataURL('image/jpeg', 0.8)
      } catch { return null }
    })()
    thumbCache.set(k, p)
    // Échec (média absent ou illisible) : pas gardé, pour réessayer une fois le média revenu (récupération Drive).
    void p.then(r => { if (!r && thumbCache.get(k) === p) thumbCache.delete(k) })
  }
  return p
}

/** Élément <video> positionné à `seconds` (ou à sa fin si la vidéo est plus courte). */
function videoAt(blob: Blob, seconds: number): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.preload = 'auto'
    v.onloadedmetadata = () => { v.currentTime = Math.min(seconds, Math.max(0, v.duration - 0.1)) }
    v.onseeked = () => resolve(v)
    v.onerror = () => reject(new Error('Vidéo illisible'))
    v.src = URL.createObjectURL(blob)
  })
}

// ---------------------------------------------------------------------------------------------
// Lecture image par image pour le rendu.
// ---------------------------------------------------------------------------------------------

/** Source d'images d'une vidéo : on demande des temps croissants, elle renvoie l'image affichée à ce temps. */
export interface FrameSource {
  /** Largeur/hauteur affichées (rotation comprise). */
  readonly width: number
  readonly height: number
  /** Dessine l'image visible au temps `ms` de la source dans le rectangle (rotation appliquée). */
  draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, ms: number, dx: number, dy: number, dw: number, dh: number): Promise<void>
  close(): void
}

/** Ouvre une vidéo pour lire la plage [startMs, endMs] dans l'ordre. */
export async function openFrameSource(blob: Blob, startMs: number, endMs: number): Promise<FrameSource> {
  if (typeof VideoDecoder !== 'undefined') {
    try {
      const s = await WebCodecsSource.open(blob, startMs, endMs)
      if (s) return s
    } catch (e) { console.warn('Décodage WebCodecs impossible, repli sur <video>', e) }
  }
  return SeekSource.open(blob)
}

interface Sample { offset: number; size: number; cts: number; dts: number; duration: number; is_sync: boolean; timescale: number }

/**
 * Lit les boîtes « ftyp » et « moov » (au début ou à la fin du fichier) sans lire les données vidéo,
 * et les met bout à bout : mp4box y trouve la table des échantillons (positions absolues dans le fichier).
 */
async function readMoov(blob: Blob): Promise<ArrayBuffer | null> {
  let pos = 0
  let ftyp: ArrayBuffer | null = null
  while (pos + 8 <= blob.size) {
    const head = new DataView(await blob.slice(pos, pos + 16).arrayBuffer())
    let size = head.getUint32(0)
    const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7))
    if (size === 1) size = Number(head.getBigUint64(8))
    else if (size === 0) size = blob.size - pos
    if (size < 8) return null
    if (type === 'ftyp' && size < 4096) ftyp = await blob.slice(pos, pos + size).arrayBuffer()
    if (type === 'moov') {
      const moov = await blob.slice(pos, pos + size).arrayBuffer()
      if (!ftyp) return moov
      const out = new Uint8Array(ftyp.byteLength + moov.byteLength)
      out.set(new Uint8Array(ftyp), 0)
      out.set(new Uint8Array(moov), ftyp.byteLength)
      return out.buffer
    }
    pos += size
  }
  return null
}

function rotationOf(matrix: number[] | Int32Array | undefined): number {
  if (!matrix || matrix.length < 4) return 0
  const a = matrix[0] / 65536, b = matrix[1] / 65536
  const deg = Math.round((Math.atan2(b, a) * 180) / Math.PI)
  return ((deg % 360) + 360) % 360
}

class WebCodecsSource implements FrameSource {
  width = 0
  height = 0
  private decoder!: VideoDecoder
  private frames: VideoFrame[] = []
  private samples: Sample[] = []
  private next = 0 // prochain échantillon à envoyer au décodeur
  private lastSample = 0
  private error: unknown = null
  private codedW = 0
  private codedH = 0
  private rotation = 0
  private current: VideoFrame | null = null

  static async open(blob: Blob, startMs: number, endMs: number): Promise<WebCodecsSource | null> {
    const moov = await readMoov(blob)
    if (!moov) return null
    const file = MP4Box.createFile()
    let info: any = null
    file.onReady = (i: any) => { info = i }
    file.onError = () => { /* géré plus bas */ }
    const ab = moov as ArrayBuffer & { fileStart: number }
    ab.fileStart = 0
    file.appendBuffer(ab)
    file.flush()
    const track = info?.videoTracks?.[0]
    if (!track) return null
    const trak = file.getTrackById(track.id)
    const samples: Sample[] = trak?.samples ?? []
    if (!samples.length) return null // MP4 fragmenté : repli
    const entry = trak.mdia.minf.stbl.stsd.entries[0]
    const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C
    let description: Uint8Array | undefined
    if (box) {
      const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN)
      box.write(stream)
      description = new Uint8Array(stream.buffer, 8) // sans l'en-tête de la boîte
    }
    const config: VideoDecoderConfig = {
      codec: track.codec.startsWith('vp08') ? 'vp8' : track.codec,
      codedWidth: track.track_width ? entry.width : entry.width,
      codedHeight: entry.height,
      description,
      optimizeForLatency: false,
    }
    const support = await VideoDecoder.isConfigSupported(config)
    if (!support.supported) return null

    const s = new WebCodecsSource()
    s.samples = samples
    s.codedW = entry.width; s.codedH = entry.height
    s.rotation = rotationOf(track.matrix)
    const swap = s.rotation === 90 || s.rotation === 270
    s.width = swap ? s.codedH : s.codedW
    s.height = swap ? s.codedW : s.codedH
    s.decoder = new VideoDecoder({
      output: f => { s.frames.push(f) },
      error: e => { s.error = e },
    })
    s.decoder.configure(config)
    // Départ : l'image-clé qui précède le début du segment.
    const ts = samples[0].timescale
    const startTs = (startMs / 1000) * ts
    let k = 0
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].cts > startTs) break
      if (samples[i].is_sync) k = i
    }
    s.next = k
    const endTs = (endMs / 1000) * ts
    let last = samples.length - 1
    for (let i = k; i < samples.length; i++) if (samples[i].cts > endTs) { last = Math.min(samples.length - 1, i + 8); break }
    s.lastSample = last
    s.blob = blob
    return s
  }

  private blob!: Blob
  private chunk: { start: number; end: number; data: Uint8Array } | null = null

  /** Lit les données d'un échantillon par blocs de 4 Mo (évite de charger toute la vidéo en mémoire). */
  private async bytes(sm: Sample): Promise<Uint8Array> {
    const c = this.chunk
    if (c && sm.offset >= c.start && sm.offset + sm.size <= c.end) return c.data.subarray(sm.offset - c.start, sm.offset - c.start + sm.size)
    const end = Math.min(this.blob.size, Math.max(sm.offset + sm.size, sm.offset + 4 * 1024 * 1024))
    const data = new Uint8Array(await this.blob.slice(sm.offset, end).arrayBuffer())
    this.chunk = { start: sm.offset, end, data }
    return data.subarray(0, sm.size)
  }

  private async feed(): Promise<boolean> {
    if (this.next > this.lastSample) {
      if (this.decoder.state === 'configured' && this.next === this.lastSample + 1) { this.next++; await this.decoder.flush() }
      return false
    }
    const sm = this.samples[this.next++]
    const data = await this.bytes(sm)
    this.decoder.decode(new EncodedVideoChunk({
      type: sm.is_sync ? 'key' : 'delta',
      timestamp: Math.round((sm.cts * 1e6) / sm.timescale),
      duration: Math.round((sm.duration * 1e6) / sm.timescale),
      data,
    }))
    return true
  }

  /** Image affichée au temps `ms` : la dernière dont l'horodatage est ≤ ms. */
  private async frameAt(ms: number): Promise<VideoFrame | null> {
    const us = ms * 1000
    for (;;) {
      if (this.error) throw this.error
      this.frames.sort((a, b) => a.timestamp - b.timestamp)
      // On avance jusqu'à la plus récente image dont l'horodatage est ≤ temps demandé.
      while (this.frames.length && this.frames[0].timestamp <= us + 500) {
        this.current?.close()
        this.current = this.frames.shift()!
      }
      // Une image postérieure est déjà décodée : l'image courante est la bonne.
      if (this.frames.length) {
        if (!this.current) this.current = this.frames.shift()!
        return this.current
      }
      // Pas encore assez d'images : on envoie des échantillons au décodeur.
      if (this.decoder.decodeQueueSize > 8) { await new Promise(r => setTimeout(r, 1)); continue }
      const more = await this.feed()
      if (!more) {
        if (this.decoder.decodeQueueSize > 0) { await new Promise(r => setTimeout(r, 2)); continue }
        return this.current // fin de la vidéo : on garde la dernière image
      }
    }
  }

  async draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, ms: number, dx: number, dy: number, dw: number, dh: number) {
    const f = await this.frameAt(ms)
    if (!f) return
    drawRotated(ctx, f, this.rotation, dx, dy, dw, dh)
  }

  close() {
    this.current?.close(); this.current = null
    this.frames.forEach(f => f.close()); this.frames = []
    try { if (this.decoder.state !== 'closed') this.decoder.close() } catch { /* déjà fermé */ }
  }
}

function drawRotated(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, src: CanvasImageSource, rotation: number, dx: number, dy: number, dw: number, dh: number) {
  if (!rotation) { ctx.drawImage(src, dx, dy, dw, dh); return }
  ctx.save()
  ctx.translate(dx + dw / 2, dy + dh / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  const swap = rotation === 90 || rotation === 270
  const w = swap ? dh : dw, h = swap ? dw : dh
  ctx.drawImage(src, -w / 2, -h / 2, w, h)
  ctx.restore()
}

/** Repli : <video> positionné image par image (le navigateur applique lui-même la rotation). */
class SeekSource implements FrameSource {
  width = 0
  height = 0
  private v!: HTMLVideoElement
  private url = ''
  private lastMs = -1

  static async open(blob: Blob): Promise<SeekSource> {
    const s = new SeekSource()
    s.url = URL.createObjectURL(blob)
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.preload = 'auto'
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => resolve()
      v.onerror = () => reject(new Error('Cette vidéo ne peut pas être lue par le navigateur.'))
      v.src = s.url
    })
    s.v = v; s.width = v.videoWidth; s.height = v.videoHeight
    return s
  }

  async draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, ms: number, dx: number, dy: number, dw: number, dh: number) {
    // À 30 i/s, une vidéo à 25 ou 30 i/s n'a pas toujours une nouvelle image : on évite les repositionnements inutiles.
    if (Math.abs(ms - this.lastMs) >= 1) {
      const t = Math.min(ms / 1000, Math.max(0, this.v.duration - 0.001))
      if (Math.abs(this.v.currentTime - t) > 0.0005) {
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); resolve() }
          const timer = setTimeout(done, 3000)
          this.v.addEventListener('seeked', done, { once: true })
          this.v.currentTime = t
        })
      }
      this.lastMs = ms
    }
    ctx.drawImage(this.v, dx, dy, dw, dh)
  }

  close() { this.v.removeAttribute('src'); this.v.load(); URL.revokeObjectURL(this.url) }
}

/** Décode la piste son d'un fichier (vidéo ou audio) au taux demandé ; null si aucune piste son. */
export async function decodeAudio(blob: Blob, sampleRate: number): Promise<AudioBuffer | null> {
  try {
    const ctx = new OfflineAudioContext(2, 1, sampleRate)
    return await ctx.decodeAudioData(await blob.arrayBuffer())
  } catch {
    return null
  }
}

/** Ré-échantillonne des canaux PCM vers `rate` (via le moteur audio du navigateur). */
export async function resample(channels: Float32Array[], fromRate: number, rate: number): Promise<AudioBuffer> {
  const len = channels[0].length
  const ctx = new OfflineAudioContext(channels.length, Math.ceil((len * rate) / fromRate), rate)
  const buf = ctx.createBuffer(channels.length, len, fromRate)
  channels.forEach((c, i) => buf.copyToChannel(c, i))
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.connect(ctx.destination)
  src.start()
  return ctx.startRendering()
}
