// Projets envoyés pour validation : un reporter envoie son projet (fichier « .monmontage » : montage, médias, fiche)
// dans le dossier « Mon Montage – À valider » du Drive de l'owner, par morceaux, via le programme Apps Script ;
// l'owner voit la liste et importe un projet dans son appli d'un appui, puis corrige et lance les publications.
import { call, getRedactionConfig } from '../automation/redaction'
import type { RedactionConfig } from '../automation/redaction'
import { createBackup, readBackupIndex, restoreBackup } from '../store/backup'
import { store } from '../store/app'

export interface Submission {
  fileId: string; name: string; size: number; projectId: string
  reporter: string; reporterName: string; title: string
  /** a_valider : envoyé ; importe : importé par l'owner. */
  statut: string; sentAt: number; importedAt: number
}

async function config(): Promise<RedactionConfig> {
  const c = await getRedactionConfig()
  if (!c) throw new Error('Connexion au serveur absente : reconnectez-vous.')
  return c
}

/** Contenu d'un morceau de fichier en base64 (sans charger tout le fichier en mémoire). */
function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => { const s = String(r.result); resolve(s.slice(s.indexOf(',') + 1)) }
    r.onerror = () => reject(r.error ?? new Error('Lecture impossible.'))
    r.readAsDataURL(blob)
  })
}

/** Attend le retour du réseau (au plus `ms`). */
export function waitOnline(ms: number): Promise<void> {
  if (navigator.onLine) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => { window.removeEventListener('online', done); clearTimeout(t); resolve() }
    const t = setTimeout(done, ms)
    window.addEventListener('online', done)
  })
}

/** Appel réessayé (réseau mobile instable, réveil du téléphone) : 6 essais espacés, après le retour du réseau. */
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown
  for (let i = 0; i < 6; i++) {
    try { return await fn() } catch (e) {
      last = e
      if (e instanceof Error && /expirée|désactivé|réservée|refusée/i.test(e.message)) throw e
      await waitOnline(60_000)
      await new Promise(r => setTimeout(r, 2000 * (i + 1)))
    }
  }
  throw last
}

export type SendStep = 'prepare' | 'send'

/**
 * Envoie un projet pour validation. Un nouvel envoi du même projet remplace le précédent dans la liste de l'owner.
 * onProgress : étape, octets envoyés, taille totale.
 */
export async function sendForValidation(projectId: string, title: string, onProgress: (step: SendStep, done: number, total: number) => void): Promise<void> {
  const c = await config()
  onProgress('prepare', 0, 0)
  await store.flushSave()
  const { file } = await createBackup(false, (d, t) => onProgress('prepare', d, t), [projectId])
  const start = await call<{ uploadId: string; chunkSize: number }>(c, { action: 'envoi_debut', projectId, title, size: file.size, appUrl: location.origin + location.pathname }, 60_000)
  const chunk = start.chunkSize || 4 * 1024 * 1024
  let offset = 0
  let fileId = ''
  while (offset < file.size) {
    onProgress('send', offset, file.size)
    const part = file.slice(offset, Math.min(file.size, offset + chunk))
    const data = await toBase64(part)
    const at = offset
    const r = await retry(() => call<{ done: boolean; received?: number; fileId?: string }>(c, { action: 'envoi_morceau', uploadId: start.uploadId, offset: at, data }, 3 * 60_000))
    if (r.done) { fileId = r.fileId ?? ''; offset = file.size; break }
    offset = typeof r.received === 'number' && r.received > at ? r.received : at + part.size
  }
  onProgress('send', file.size, file.size)
  await store.setSubmission(projectId, { sentAt: Date.now(), size: file.size, fileId })
}

/** Envois de ce reporter (ou tous, pour l'owner). */
export const mySubmissions = async () => (await call<{ envois: Submission[] }>(await config(), { action: 'mes_envois' }, 60_000)).envois

/** Projets à valider (owner). */
export const pendingSubmissions = async () => (await call<{ envois: Submission[] }>(await config(), { action: 'a_valider' }, 60_000)).envois

/** Télécharge un projet envoyé (par morceaux, via le programme). */
export async function downloadSubmission(s: Submission, onProgress: (done: number, total: number) => void): Promise<File> {
  const c = await config()
  const parts: Blob[] = []
  let offset = 0
  const step = 4 * 1024 * 1024
  while (offset < s.size) {
    onProgress(offset, s.size)
    const at = offset
    const r = await retry(() => call<{ data: string; length: number }>(c, { action: 'telecharger_morceau', fileId: s.fileId, offset: at, length: step }, 3 * 60_000))
    if (!r.length) break
    parts.push(await (await fetch(`data:application/octet-stream;base64,${r.data}`)).blob())
    offset += r.length
  }
  onProgress(s.size, s.size)
  return new File(parts, s.name, { type: 'application/octet-stream' })
}

/** Import d'un projet envoyé dans l'appli de l'owner ; l'envoi passe au statut « importé ». */
export async function importSubmission(s: Submission, file: File): Promise<void> {
  await readBackupIndex(file)
  await restoreBackup(file)
  await store.reloadAfterRestore()
  try { await call(await config(), { action: 'envoi_statut', fileId: s.fileId, statut: 'importe' }, 60_000) } catch { /* sans importance */ }
}
