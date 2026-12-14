import type { ArticleBrief } from '../article/brief'
import { timingSignature } from '../subtitles/srt'
import { interviewTranscripts } from '../article/brief'
// État de l'application : portage web de MontageViewModel (un seul « ViewModel », abonnement React).

import { useSyncExternalStore } from 'react'
import type { BrandKit, Branding, Caption, Framing, CardStyle, Clip, ClipType, EndCard, ExportInfo, MusicTrackId, Project, Segment, SubtitleCue, SubtitleSettings, TitleCard, TransitionStyle, YouTubeInfo } from '../model/model'
import { brandingDefaultKit, clipSpeed, hasMedia as clipHasMedia, INTERVIEW_THRESHOLD_MS, isVideo, kitFor, newClip, mergeRanges, newProject, nextId, subtitleSettings, uuid } from '../model/model'
import * as db from './db'
import type { Role, Session } from '../auth/session'
import { AUTH_EXPIRED, loadSession, saveSession, serverFromLink } from '../auth/session'
import { hasAppSecret, looksLikeScriptUrl, setServerUrl } from '../automation/redaction'
import { planTimeline } from '../render/timeline'
import { videoSignature } from '../article/signatures'
import { identifyMedia, MediaImportError, stableCopy, probeMedia, probeVideoFile, usableImage } from '../render/media'
import type { OutputSpec } from '../render/renderer'
import { EXPORT_SPEC, PREVIEW_SPEC, VERTICAL_SPEC, renderProject, describeError } from '../render/renderer'

export interface ProjectSummary {
  id: string; name: string; createdAt: number; updatedAt: number; durationMs: number; clipCount: number
  firstClip: { mediaId: string; isVideo: boolean } | null
  lastExport: ExportInfo | null; youtube: YouTubeInfo | null; missingMedia: number
}

export type RenderState =
  | { kind: 'idle' }
  | { kind: 'working'; step: string; progress: number | null; stage: number; encodeStartMs: number; totalMs: number }
  | { kind: 'previewReady'; url: string; version: number }
  | { kind: 'exported'; mediaId: string; fileName: string; url: string }
  | { kind: 'failed'; message: string }

export interface AppState {
  ready: boolean
  projects: ProjectSummary[]
  project: Project
  branding: Branding
  busy: boolean
  previewState: RenderState
  exportState: RenderState
  /** Profil de l'utilisateur (null : pas encore connecté) ; account : nom affiché et identifiant. */
  role: Role | null
  account: { name: string; login: string } | null
  /** Export en cours ou terminé au format vertical 9:16. */
  exportVertical: boolean
  /** Incrémenté quand des médias reviennent (récupération Drive) : les vignettes se rechargent. */
  mediaEpoch: number
  /** Session vérifiée au démarrage (évite d'afficher l'écran de connexion un instant). */
  authReady: boolean
  /** Message bref en bas de l'écran, avec éventuellement un bouton (ex. « Annuler »). */
  message: { id: number; text: string; action?: { label: string; run: () => void } } | null
}

type Listener = () => void

/** Explication lisible d'une erreur imprévue à l'import (au lieu d'un simple « fichier illisible »). */
export async function describeImportError(e: unknown): Promise<string> {
  const name = e instanceof Error ? e.name : ''
  if (db.isQuotaError(e)) {
    const est = await db.storageEstimate()
    const used = est ? ` (${Math.round(est.usage / 1e6)} Mo utilisés sur ${Math.round(est.quota / 1e6)} Mo)` : ''
    return `espace de stockage de l'appli plein${used}. Supprimez d'anciens projets (leurs vidéos exportées sont libérées), puis réessayez.`
  }
  if (name === 'NotReadableError' || name === 'NotFoundError') {
    return "fichier inaccessible depuis la galerie. Ajoutez-le plutôt par « Fichiers du téléphone » (dossier DCIM › Camera), qui transmet le fichier d'origine. S'il est encore dans le cloud (Google Photos), ouvrez-le d'abord une fois dans la galerie."
  }
  const detail = e instanceof Error ? `${e.name}${e.message ? ` : ${e.message}` : ''}` : String(e)
  return `fichier illisible (${detail}).`
}

class AppStore {
  private state: AppState = {
    ready: false, projects: [], project: newProject(), branding: { kits: [], defaultKitId: '' }, busy: false,
    previewState: { kind: 'idle' }, exportState: { kind: 'idle' }, message: null,
    role: null, account: null, authReady: false, mediaEpoch: 0, exportVertical: false,
  }
  private listeners = new Set<Listener>()
  private editing = false
  private saveTimer: number | undefined
  private brandTimer: number | undefined
  private renderAbort: AbortController | null = null
  private renderIsPreview = false
  private lastPreviewKey: string | null = null

  constructor() {
    void (async () => {
      const branding = await db.loadBranding()
      this.set({ branding, ready: true })
      await this.loadAuth()
      // Session refusée par le programme (expirée, compte désactivé) : retour à l'écran de connexion.
      window.addEventListener(AUTH_EXPIRED, () => { void this.logout('Session expirée ou compte désactivé : reconnectez-vous.') })
      await this.refreshProjects()
      void db.requestPersistence()
      // Libère les fichiers que plus aucun projet ni aucune charte n'utilise (anciens exports, médias retirés).
      void db.collectGarbage(10 * 60_000).catch(() => undefined)
    })()
  }

  get = () => this.state
  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l) } }

  private set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach(l => l())
  }

  /** Modifie le projet ouvert ; enregistrement automatique 0,4 s après la dernière modification. */
  private updateProject(fn: (p: Project) => Project) {
    this.set({ project: fn(this.state.project) })
    if (!this.editing) return
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      void db.saveProject({ ...this.state.project, updatedAt: Date.now() })
    }, 400)
  }

  private updateBranding(fn: (b: Branding) => Branding) {
    this.set({ branding: fn(this.state.branding) })
    clearTimeout(this.brandTimer)
    this.brandTimer = window.setTimeout(() => { void db.saveBranding(this.state.branding) }, 400)
  }

  /** Enregistre tout de suite le projet ouvert (sans attendre l'enregistrement automatique). */
  async flushSave() {
    clearTimeout(this.saveTimer)
    if (this.editing) await db.saveProject({ ...this.state.project, updatedAt: Date.now() })
  }

  toast(text: string, action?: { label: string; run: () => void }) { this.set({ message: { id: Date.now(), text, action } }) }
  clearMessage() { this.set({ message: null }) }

  // ---------- Projets ----------

  /** Après la restauration d'une sauvegarde : chartes et liste des projets relues. */
  async reloadAfterRestore() {
    this.set({ branding: await db.loadBranding() })
    await this.refreshProjects()
  }

  async refreshProjects() {
    const list = await db.loadAllProjects()
    const summaries: ProjectSummary[] = []
    for (const p of list) {
      const first = p.clips.find(clipHasMedia)
      let missing = 0
      for (const c of p.clips) if (clipHasMedia(c) && !(await db.hasMedia(c.mediaId))) missing++
      summaries.push({
        id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt,
        durationMs: p.clips.length ? planTimeline(p).totalMs : 0, clipCount: p.clips.length,
        firstClip: first ? { mediaId: first.mediaId, isVideo: isVideo(first) } : null,
        lastExport: p.lastExport, youtube: p.youtube, missingMedia: missing,
      })
    }
    // Ordre de création, le plus récent en haut : ouvrir ou modifier un projet ne change pas sa place.
    summaries.sort((a, b) => b.createdAt - a.createdAt)
    this.set({ projects: summaries })
  }

  newProject(): string {
    const count = this.state.projects.length + 1
    const base = newProject()
    const p: Project = { ...base, name: `Projet ${count}`, titleCard: { ...base.titleCard, title: `Projet ${count}` }, kitId: this.state.branding.defaultKitId }
    this.editing = true
    this.set({ project: p })
    void db.saveProject(p)
    this.resetRenderStates()
    return p.id
  }

  async openProject(id: string): Promise<boolean> {
    const p = await db.loadProject(id)
    if (!p) { this.toast('Projet introuvable.'); void this.refreshProjects(); return false }
    this.editing = true
    this.set({ project: p })
    this.resetRenderStates()
    return true
  }

  /** Retour à la liste : enregistrement immédiat puis rafraîchissement. */
  async closeProject() {
    clearTimeout(this.saveTimer)
    const p = this.state.project
    this.editing = false
    this.cancelRender()
    await db.saveProject({ ...p, updatedAt: Date.now() })
    await this.refreshProjects()
  }

  renameCurrent(name: string) { this.updateProject(p => ({ ...p, name })) }

  async renameProject(id: string, name: string) {
    const p = await db.loadProject(id)
    if (p) await db.saveProject({ ...p, name: name.trim() || p.name, updatedAt: Date.now() })
    await this.refreshProjects()
  }

  async duplicateProject(id: string) {
    const src = await db.loadProject(id)
    if (src) {
      const now = Date.now()
      await db.saveProject({
        ...src, id: uuid(), name: `${src.name} (copie)`, createdAt: now, updatedAt: now, lastExport: null, verticalExport: null, youtube: null,
        article: src.article ? { ...src.article, drive: null } : null,
        clips: src.clips.map(c => ({ ...c, id: nextId(), captions: c.captions.map(k => ({ ...k, id: nextId() })) })),
      })
    }
    await this.refreshProjects()
  }

  /** Supprime le montage ; les médias que plus rien n'utilise sont libérés. */
  async deleteProject(id: string) {
    await db.deleteProjectRecord(id)
    await db.collectGarbage()
    await this.refreshProjects()
  }

  private resetRenderStates() {
    this.set({ previewState: { kind: 'idle' }, exportState: { kind: 'idle' } })
    this.lastPreviewKey = null
  }

  // ---------- Médias ----------

  async addMedia(files: File[]) {
    if (!files.length) return
    this.set({ busy: true })
    const clips: Clip[] = []
    const problems: string[] = []
    for (const f of files) {
      try {
        clips.push(await this.buildClip(f))
      } catch (e) {
        console.warn('Média ignoré', f.name, f.type, e)
        problems.push(`« ${f.name} » : ${e instanceof MediaImportError ? e.message : await describeImportError(e)}`)
      }
    }
    this.updateProject(p => ({ ...p, clips: [...p.clips, ...clips] }))
    if (problems.length === 1) this.toast(`Fichier ignoré. ${problems[0]}`)
    else if (problems.length > 1) this.toast(`${problems.length} fichiers ignorés. ${problems[0]}${problems.length > 2 ? ' (et d\'autres)' : ` ${problems[1]}`}`)
    this.set({ busy: false })
  }

  private async buildClip(picked: File): Promise<Clip> {
    // Copie fiable d'abord : toutes les vérifications et l'enregistrement se font sur elle.
    const original = await stableCopy(picked)
    const id = await identifyMedia(original)
    const kind = id?.kind ?? null
    const file = id?.file ?? original
    if (kind === 'video') {
      const info = await probeVideoFile(file)
      const d = info.durationMs
      const mediaId = await db.putMedia(file, file.name)
      return newClip({
        mediaId, mimeType: file.type || 'video/mp4', displayName: file.name,
        type: d <= INTERVIEW_THRESHOLD_MS ? 'ILLUSTRATION' : 'INTERVIEW',
        sourceDurationMs: d, segments: [{ startMs: 0, endMs: d }],
        // Interview : logo en miniature en bas à droite par défaut.
        ...(d > INTERVIEW_THRESHOLD_MS ? { showLogo: true, logoAuto: true } : {}),
      })
    }
    if (kind === 'image') {
      const img = await usableImage(file) // HEIC converti en JPEG ; images illisibles refusées
      const mediaId = await db.putMedia(img, img.name)
      return newClip({ mediaId, mimeType: img.type || 'image/jpeg', type: 'PHOTO', displayName: img.name })
    }
    throw new MediaImportError("ce n'est ni une photo ni une vidéo.")
  }

  updateClip(clip: Clip) { this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === clip.id ? clip : c)) })) }
  /** Type d'une vidéo ; en Interview, le logo en miniature est activé d'office (retiré au retour en Illustration s'il l'avait été ainsi). */
  setClipType(id: number, type: ClipType) {
    this.updateProject(p => ({ ...p, clips: p.clips.map(c => {
      if (c.id !== id || !isVideo(c) || type === 'PHOTO' || c.type === type) return c
      if (type === 'INTERVIEW' && !c.showLogo) return { ...c, type, showLogo: true, logoAuto: true }
      if (type === 'ILLUSTRATION' && c.logoAuto) return { ...c, type, showLogo: false, logoAuto: false }
      return { ...c, type }
    }) }))
  }
  setSegments(id: number, segments: Segment[]) { this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === id ? { ...c, segments } : c)) })) }
  /** Vitesse d'une vidéo : les légendes gardent leur place relative dans le clip. */
  setClipSpeed(id: number, speed: number) {
    this.updateProject(p => ({ ...p, clips: p.clips.map(c => {
      if (c.id !== id) return c
      const k = clipSpeed(c) / speed
      return { ...c, speed, captions: c.captions.map(cap => ({ ...cap, startMs: Math.round(cap.startMs * k), durationMs: Math.max(500, Math.round(cap.durationMs * k)) })) }
    }) }))
  }
  /** Son d'ambiance d'une illustration (0 à 1) ; `all` : le même niveau pour toutes les illustrations du projet. */
  setAmbience(id: number, level: number, all = false) {
    this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === id || (all && c.type === 'ILLUSTRATION') ? { ...c, ambience: level } : c)) }))
  }
  setClipFraming(id: number, framing: Framing) { this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === id ? { ...c, framing } : c)) })) }
  setCaptions(id: number, captions: Caption[]) { this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === id ? { ...c, captions } : c)) })) }

  /** Ajoute un carton (intertitre par défaut) à la fin du montage et renvoie son identifiant. */
  addCarton(): number {
    const c = newClip({ type: 'CARTON', displayName: 'Carton', photoDurationMs: 3000, cartonText: 'Intertitre' })
    this.updateProject(p => ({ ...p, clips: [...p.clips, c] }))
    return c.id
  }
  setCarton(id: number, text: string, author: string, quote: boolean) {
    this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === id ? { ...c, cartonText: text, cartonAuthor: author, cartonQuote: quote } : c)) }))
  }
  /** Retire une séquence du montage ; « Annuler » dans le message la remet à sa place. */
  removeClip(id: number) {
    const index = this.state.project.clips.findIndex(c => c.id === id)
    if (index < 0) return
    const removed = this.state.project.clips[index]
    const projectId = this.state.project.id
    this.updateProject(p => ({ ...p, clips: p.clips.filter(c => c.id !== id) }))
    this.toast('Séquence retirée du montage.', {
      label: 'Annuler',
      run: () => {
        if (this.state.project.id !== projectId || this.state.project.clips.some(c => c.id === id)) return
        this.updateProject(p => { const clips = [...p.clips]; clips.splice(Math.min(index, clips.length), 0, removed); return { ...p, clips } })
      },
    })
  }
  moveClip(id: number, delta: number) {
    this.updateProject(p => {
      const list = [...p.clips]
      const i = list.findIndex(c => c.id === id), j = i + delta
      if (i < 0 || j < 0 || j >= list.length) return p
      const [c] = list.splice(i, 1); list.splice(j, 0, c)
      return { ...p, clips: list }
    })
  }

  // ---------- Génériques et logo ----------

  setTitleCard(card: TitleCard) { this.updateProject(p => ({ ...p, titleCard: card })) }
  setEndCard(card: EndCard) { this.updateProject(p => ({ ...p, endCard: card })) }
  setCardStyle(style: CardStyle) { this.updateProject(p => ({ ...p, cardStyle: style })) }
  setClipLogo(id: number, on: boolean) { this.updateProject(p => ({ ...p, clips: p.clips.map(c => (c.id === id ? { ...c, showLogo: on, logoAuto: false } : c)) })) }
  setLogoOnAllClips(on: boolean) { this.updateProject(p => ({ ...p, clips: p.clips.map(c => ({ ...c, showLogo: on, logoAuto: false })) })) }
  async setCardBackground(file: File | null) {
    const id = file ? await db.putMedia(file, file.name) : null
    this.updateProject(p => ({ ...p, cardBackgroundMediaId: id }))
  }

  // ---------- Chartes graphiques ----------

  currentKit(): BrandKit { return kitFor(this.state.branding, this.state.project) }
  setProjectKit(kitId: string) { this.updateProject(p => ({ ...p, kitId })) }
  newKit(): string {
    const kit = { ...brandingDefaultKit(this.state.branding), id: uuid(), name: 'Nouvelle charte' }
    this.updateBranding(b => ({ ...b, kits: [...b.kits, kit] }))
    return kit.id
  }
  saveKit(kit: BrandKit) { this.updateBranding(b => ({ ...b, kits: b.kits.map(k => (k.id === kit.id ? kit : k)) })) }
  duplicateKit(id: string) {
    this.updateBranding(b => {
      const src = b.kits.find(k => k.id === id)
      return src ? { ...b, kits: [...b.kits, { ...src, id: uuid(), name: `${src.name} (copie)` }] } : b
    })
  }
  /** La dernière charte ne peut pas être supprimée ; les projets qui l'utilisaient passent à la charte par défaut. */
  deleteKit(id: string) {
    this.updateBranding(b => {
      if (b.kits.length <= 1) return b
      const kits = b.kits.filter(k => k.id !== id)
      return { kits, defaultKitId: b.defaultKitId === id ? kits[0].id : b.defaultKitId }
    })
  }
  setDefaultKit(id: string) { this.updateBranding(b => ({ ...b, defaultKitId: id })) }

  // ---------- Musique et transitions ----------

  setMusicTrack(track: MusicTrackId) { this.updateProject(p => ({ ...p, music: { ...p.music, track, customMediaId: null, customName: '' } })) }
  async setCustomMusic(file: File) {
    try {
      const info = await probeMedia(file, 'audio')
      if (info.durationMs < 1000) throw new Error('court')
      const id = await db.putMedia(file, file.name)
      this.updateProject(p => ({ ...p, music: { ...p.music, customMediaId: id, customName: file.name } }))
    } catch {
      this.toast("Ce fichier audio n'est pas lisible.")
    }
  }
  setMusicVolume(v: number) { this.updateProject(p => ({ ...p, music: { ...p.music, volume: v } })) }
  setMuteDuringInterviews(mute: boolean) { this.updateProject(p => ({ ...p, music: { ...p.music, muteDuringInterviews: mute } })) }
  setTransitionStyle(style: TransitionStyle) { this.updateProject(p => ({ ...p, transition: { ...p.transition, style } })) }
  setTransitionDuration(ms: number) { this.updateProject(p => ({ ...p, transition: { ...p.transition, durationMs: ms } })) }
  setKenBurns(on: boolean) { this.updateProject(p => ({ ...p, kenBurns: on })) }
  /**
   * Sous-titres d'une vidéo (projectId : projet visé, ignoré s'il n'est plus ouvert à la fin d'une transcription).
   * ranges : plages transcrites (absentes = inchangées). Les transcriptions des interviews sont reportées dans la fiche.
   */
  setSubtitles(id: number, cues: SubtitleCue[] | undefined, projectId = this.state.project.id, ranges?: [number, number][]) {
    if (this.state.project.id !== projectId) return
    this.updateProject(p => {
      const clips = p.clips.map(c => (c.id === id ? {
        ...c, subtitles: cues?.length ? [...cues].sort((a, b) => a.startMs - b.startMs) : undefined,
        subtitleRanges: ranges ? mergeRanges(ranges) : c.subtitleRanges,
      } : c))
      const next = { ...p, clips }
      return p.article ? { ...next, article: { ...p.article, transcripts: interviewTranscripts(next) } } : next
    })
  }
  setSubtitleSettings(patch: Partial<SubtitleSettings>) { this.updateProject(p => ({ ...p, subtitles: { ...subtitleSettings(p), ...patch } })) }

  // ---------- Aperçu et export ----------

  startPreview() {
    const key = JSON.stringify([this.state.project, this.state.branding])
    if (this.state.previewState.kind === 'previewReady' && key === this.lastPreviewKey) return
    this.launchRender(PREVIEW_SPEC, 'previewState', true, async blob => {
      this.lastPreviewKey = key
      const prev = this.state.previewState
      if (prev.kind === 'previewReady') URL.revokeObjectURL(prev.url)
      return { kind: 'previewReady', url: URL.createObjectURL(blob), version: Date.now() }
    })
  }

  /** vertical : export 9:16 pour les réseaux sociaux (gardé à part : la vidéo YouTube reste l'export 16:9). */
  startExport(vertical = false) {
    // Empreinte du montage exporté : sert à repérer les corrections faites après l'export.
    const signature = videoSignature(this.state.project, this.state.branding, vertical)
    const timing = timingSignature(this.state.project)
    this.set({ exportVertical: vertical })
    this.launchRender(vertical ? VERTICAL_SPEC : EXPORT_SPEC, 'exportState', false, async blob => {
      const d = new Date(), pad = (n: number) => String(n).padStart(2, '0')
      const name = `Montage${vertical ? '_vertical' : ''}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.mp4`
      const old = vertical ? this.state.project.verticalExport : this.state.project.lastExport
      const mediaId = await db.putMedia(new File([blob], name, { type: 'video/mp4' }), name)
      const total = planTimeline(this.state.project).totalMs
      const info = { exportMediaId: mediaId, fileName: name, exportedAt: Date.now(), durationMs: total, signature, timing }
      this.updateProject(p => (vertical ? { ...p, verticalExport: info } : { ...p, lastExport: info }))
      if (old) void db.deleteMedia(old.exportMediaId) // on ne garde que le dernier export du projet (de chaque format)
      return { kind: 'exported', mediaId, fileName: name, url: URL.createObjectURL(blob) }
    })
  }

  cancelRender() { this.renderAbort?.abort(); this.renderAbort = null }
  cancelPreviewIfRunning() { if (this.renderIsPreview && this.renderAbort) this.cancelRender() }
  resetExportState() { if (this.state.exportState.kind !== 'working') this.set({ exportState: { kind: 'idle' } }) }

  private launchRender(spec: OutputSpec, key: 'previewState' | 'exportState', isPreview: boolean, finish: (b: Blob) => Promise<RenderState>) {
    this.renderAbort?.abort()
    const abort = new AbortController()
    this.renderAbort = abort
    this.renderIsPreview = isPreview
    const snapshot = this.state.project, brand = this.state.branding
    const setState = (s: RenderState) => { if (!abort.signal.aborted) this.set({ [key]: s } as Partial<AppState>) }
    setState({ kind: 'working', step: 'Préparation…', progress: null, stage: 0, encodeStartMs: 0, totalMs: 0 })
    void (async () => {
      try {
        const label = isPreview ? "Rendu de l'aperçu (480p)" : 'Encodage de la vidéo'
        let started = 0
        const blob = await renderProject(snapshot, brand, spec, {
          signal: abort.signal,
          onStep: step => setState({ kind: 'working', step, progress: null, stage: 0, encodeStartMs: 0, totalMs: 0 }),
          onProgress: (pct, totalMs) => {
            if (!started) started = Date.now()
            setState({ kind: 'working', step: label, progress: pct, stage: 1, encodeStartMs: started, totalMs })
          },
        })
        if (abort.signal.aborted) return
        if (!isPreview) setState({ kind: 'working', step: "Enregistrement dans l'appli", progress: 100, stage: 2, encodeStartMs: started, totalMs: 0 })
        const done = await finish(blob)
        setState(done)
      } catch (e) {
        if (abort.signal.aborted) { this.set({ [key]: { kind: 'idle' } } as Partial<AppState>); return }
        console.error('Rendu échoué', e)
        setState({ kind: 'failed', message: describeError(e) })
      } finally {
        if (this.renderAbort === abort) this.renderAbort = null
      }
    })()
  }

  /** Assistant de publication : démarré (startedAt) et repères des étapes (clé → date ; null efface le repère). */
  startAssistant() { this.updateProject(p => (p.assistant ? p : { ...p, assistant: { startedAt: Date.now(), marks: {} } })) }
  markAssistant(key: string, on = true) {
    this.updateProject(p => {
      const marks = { ...(p.assistant?.marks ?? {}) }
      if (on) marks[key] = Date.now(); else delete marks[key]
      return { ...p, assistant: { startedAt: p.assistant?.startedAt ?? Date.now(), marks } }
    })
  }

  /** Fiche article du projet ouvert. */
  setArticle(article: ArticleBrief) {
    this.updateProject(p => {
      // Le projet prend le nom de l'article : son titre (commun à la fiche et à l'article publié).
      const prev = p.article
      let name = p.name
      if (article.subject.trim() && article.subject !== prev?.subject) name = article.subject.trim()
      return { ...p, article, name: name.slice(0, 80) }
    })
  }

  /** Après un envoi YouTube réussi : mémorise la vidéo dans le projet (ouvert ou non). */
  // ---------- Comptes ----------

  /** Profil au démarrage : clé de l'appli sur cet appareil = owner ; sinon la session enregistrée. */
  async loadAuth() {
    const fromLink = serverFromLink()
    if (fromLink && looksLikeScriptUrl(fromLink)) await setServerUrl(fromLink)
    const [secret, session] = await Promise.all([hasAppSecret(), loadSession()])
    if (secret) this.set({ role: 'owner', account: { name: 'Owner (clé de l\'appli sur cet appareil)', login: 'owner' }, authReady: true })
    else if (session) this.set({ role: session.role, account: { name: session.name, login: session.login }, authReady: true })
    else this.set({ role: null, account: null, authReady: true })
  }

  async setSession(s: Session) {
    await saveSession(s)
    this.set({ role: s.role, account: { name: s.name, login: s.login } })
  }

  /** Déconnexion : les projets restent sur l'appareil ; la clé de l'appli (owner) n'est pas effacée ici. */
  async logout(message?: string) {
    await saveSession(null)
    if (await hasAppSecret()) return
    this.set({ role: null, account: null })
    if (message) this.toast(message)
  }

  /** Médias revenus dans l'appli : les vignettes et aperçus se rechargent. */
  mediaChanged() { this.set({ mediaEpoch: this.state.mediaEpoch + 1 }) }

  /** Dossier Drive du projet ouvert. */
  setDriveFolder(projectId: string, id: string) {
    if (this.state.project.id === projectId) this.updateProject(p => ({ ...p, driveFolderId: id }))
  }

  /** Rushes archivés dans Drive (projet ouvert). */
  setArchive(projectId: string, archive: NonNullable<Project['archive']>) {
    if (this.state.project.id === projectId) this.updateProject(p => ({ ...p, archive }))
  }

  /** Après un envoi pour validation réussi : mémorisé dans le projet (ouvert ou non). */
  async setSubmission(projectId: string, info: NonNullable<Project['submission']>) {
    if (this.editing && this.state.project.id === projectId) this.updateProject(p => ({ ...p, submission: info }))
    else {
      const p = await db.loadProject(projectId)
      if (p) await db.saveProject({ ...p, submission: info })
    }
    await this.refreshProjects()
  }

  /** Résultat de l'envoi de la miniature YouTube (projet ouvert ou non). */
  async setYouTubeThumbnail(projectId: string, thumbnail: NonNullable<YouTubeInfo['thumbnail']>) {
    if (this.editing && this.state.project.id === projectId) { this.updateProject(p => (p.youtube ? { ...p, youtube: { ...p.youtube, thumbnail } } : p)); return }
    const p = await db.loadProject(projectId)
    if (p?.youtube) await db.saveProject({ ...p, youtube: { ...p.youtube, thumbnail } })
  }

  async setYouTubeCaptions(projectId: string, captions: NonNullable<YouTubeInfo['captions']>) {
    if (this.editing && this.state.project.id === projectId) { this.updateProject(p => (p.youtube ? { ...p, youtube: { ...p.youtube, captions } } : p)); return }
    const p = await db.loadProject(projectId)
    if (p?.youtube) await db.saveProject({ ...p, youtube: { ...p.youtube, captions } })
  }

  async setYouTubeInfo(projectId: string, info: YouTubeInfo) {
    // La vidéo envoyée est le dernier export : on reprend son empreinte.
    // La miniature déjà envoyée pour cette même vidéo est gardée.
    const keep = (p: Project) => (info.thumbnail ?? (p.youtube?.videoId === info.videoId ? p.youtube?.thumbnail : undefined))
    const same = (p: Project) => p.youtube?.videoId === info.videoId
    // Horaires : ceux de l'export envoyé (noté à l'export), sinon ceux du montage actuel.
    const yt = (p: Project): YouTubeInfo => ({
      ...info, signature: info.signature ?? p.lastExport?.signature, thumbnail: keep(p),
      captions: info.captions ?? (same(p) ? p.youtube?.captions : undefined),
      timing: info.timing ?? (same(p) ? p.youtube?.timing : undefined) ?? p.lastExport?.timing ?? timingSignature(p),
    })
    if (this.editing && this.state.project.id === projectId) this.updateProject(p => ({ ...p, youtube: yt(p) }))
    else {
      const p = await db.loadProject(projectId)
      if (p) await db.saveProject({ ...p, youtube: yt(p) })
    }
    await this.refreshProjects()
  }
}

export const store = new AppStore()

export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()))
}
