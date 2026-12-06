// Envoi des fiches « Article » dans Google Drive.
// Autorisation limitée au champ « drive.file » : l'appli ne voit et ne modifie QUE les fichiers qu'elle a
// elle-même créés (le dossier « Mon Montage – Articles » et son contenu), jamais le reste du Drive.
// Même client OAuth « Application Web » que pour YouTube ; jeton gardé en mémoire uniquement.

import { getSetting, setSetting } from '../store/db'
import { AuthError, getClientId, loadGsi } from '../youtube/auth'

const SCOPE = 'https://www.googleapis.com/auth/drive.file'
const FOLDER_NAME = 'Mon Montage – Articles'
const FOLDER_KEY = 'driveArticlesFolderId'
const API = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'

let token: { value: string; expiresAt: number } | null = null
/** Un jeton Drive valide est-il déjà en mémoire (aucune fenêtre Google nécessaire) ? */
export const hasDriveToken = () => !!token && Date.now() < token.expiresAt - 60_000

/** Jeton Drive (à appeler depuis un clic : une fenêtre Google peut s'ouvrir). */
export async function driveToken(): Promise<string> {
  if (token && Date.now() < token.expiresAt - 60_000) return token.value
  const clientId = await getClientId()
  if (!clientId) throw new AuthError('no_client_id')
  const oauth2 = await loadGsi()
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      // Demande séparée : Google refuse de cumuler drive.file avec youtube.upload déjà accordé.
      include_granted_scopes: false,
      callback: r => {
        if (r.error || !r.access_token) { reject(new AuthError(r.error || 'unknown', r.error_description)); return }
        if (!oauth2.hasGrantedAllScopes(r, SCOPE)) { reject(new AuthError('drive_scope_missing')); return }
        token = { value: r.access_token, expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000 }
        resolve(r.access_token)
      },
      error_callback: e => reject(new AuthError(e.type || 'unknown', e.message)),
    })
    client.requestAccessToken({ prompt: '' })
  })
}

class DriveError extends Error { constructor(public status: number, message: string) { super(message) } }

async function call(url: string, init: RequestInit = {}): Promise<any> {
  const t = await driveToken()
  const r = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } })
  if (r.status === 401) token = null
  if (!r.ok) {
    let msg = ''
    try { msg = (await r.json())?.error?.message ?? '' } catch { /* corps vide */ }
    throw new DriveError(r.status, msg || `Erreur Google Drive (${r.status})`)
  }
  return r.status === 204 ? null : r.json()
}

/** Corps « multipart/related » : métadonnées JSON + contenu. */
function multipart(metadata: object, content: string | Blob, contentType: string): { body: Blob; type: string } {
  const boundary = `mm${Math.random().toString(36).slice(2)}`
  const charset = typeof content === 'string' ? '; charset=UTF-8' : '' // les images sont envoyées telles quelles
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${contentType}${charset}\r\n\r\n`, content, `\r\n--${boundary}--`,
  ])
  return { body, type: `multipart/related; boundary=${boundary}` }
}

/** Dossier des fiches : celui déjà créé par l'appli, sinon on le crée. */
async function articlesFolder(): Promise<string> {
  const saved = await getSetting<string>(FOLDER_KEY)
  if (saved) {
    try {
      const f = await call(`${API}/${saved}?fields=id,trashed`)
      if (f && !f.trashed) return saved
    } catch (e) { if (!(e instanceof DriveError) || e.status !== 404) throw e }
  }
  const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)
  const found = await call(`${API}?q=${q}&fields=files(id)&spaces=drive`)
  let id: string = found?.files?.[0]?.id
  if (!id) id = (await call(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }) })).id
  await setSetting(FOLDER_KEY, id)
  return id
}

/** Crée le fichier, ou le met à jour s'il existe encore (même identifiant : l'automatisation le retrouve). */
async function upsert(existingId: string | undefined, meta: Record<string, unknown>, content: string, contentType: string, parent: string): Promise<string> {
  if (existingId) {
    try {
      const { body, type } = multipart({ name: meta.name, description: meta.description, appProperties: meta.appProperties }, content, contentType)
      const r = await call(`${UPLOAD}/${existingId}?uploadType=multipart&fields=id,trashed`, { method: 'PATCH', headers: { 'Content-Type': type }, body })
      if (r && !r.trashed) return r.id
    } catch (e) { if (!(e instanceof DriveError) || e.status !== 404) throw e }
  }
  const { body, type } = multipart({ ...meta, parents: [parent] }, content, contentType)
  return (await call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': type }, body })).id
}

export interface DriveSendResult { jsonId: string; docId: string; folderId: string; sentAt: number }

/**
 * Envoie la fiche : `<nom>.json` (données pour l'automatisation, propriété statut=a_rediger)
 * et `<nom>` en Google Doc (version lisible). Un nouvel envoi met à jour les mêmes fichiers.
 */
export async function sendBriefToDrive(name: string, json: object, html: string, projectId: string, previous?: { jsonId: string; docId: string; folderId?: string } | null, projectFolderId?: string): Promise<DriveSendResult> {
  const folderId = projectFolderId ?? await articlesFolder()
  // Fiche envoyée avant le rangement par projet : ses fichiers rejoignent le dossier du projet.
  if (previous && previous.folderId !== folderId) {
    for (const id of [previous.jsonId, previous.docId]) { try { await moveToFolder(id, folderId) } catch { /* fichier disparu : recréé plus bas */ } }
  }
  const props = { appProperties: { monmontage: 'article', projectId, statut: 'a_rediger' } }
  const jsonId = await upsert(previous?.jsonId, { name: `${name}.json`, mimeType: 'application/json', description: 'Fiche article Mon Montage (données pour la rédaction automatique)', ...props },
    JSON.stringify(json, null, 2), 'application/json', folderId)
  const docId = await upsert(previous?.docId, { name, mimeType: 'application/vnd.google-apps.document', description: 'Fiche article Mon Montage (version lisible)', ...props },
    html, 'text/html', folderId)
  return { jsonId, docId, folderId, sentAt: Date.now() }
}

/**
 * Photo de la galerie dans le dossier des fiches : réutilise le fichier déjà envoyé s'il existe encore,
 * sinon envoie l'image (JPEG réduit pour le web) et renvoie son identifiant Drive.
 */
export async function ensureGalleryPhoto(existingId: string | undefined, name: string, getJpeg: () => Promise<Blob>, projectFolderId?: string): Promise<string> {
  const folderId = projectFolderId ?? await articlesFolder()
  if (existingId) {
    try {
      const f = await call(`${API}/${existingId}?fields=id,trashed,parents`)
      if (f && !f.trashed) {
        if (!(f.parents ?? []).includes(folderId)) { try { await moveToFolder(existingId, folderId) } catch { /* reste où elle est */ } }
        return existingId
      }
    } catch (e) { if (!(e instanceof DriveError) || e.status !== 404) throw e }
  }
  const { body, type } = multipart({ name, mimeType: 'image/jpeg', parents: [folderId], description: 'Photo de galerie Mon Montage' }, await getJpeg(), 'image/jpeg')
  return (await call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': type }, body })).id
}

/** Photo de galerie déjà envoyée par l'appli : nom et contenu (pour la remettre dans l'appli si elle y a disparu). */
export async function downloadGalleryPhoto(id: string): Promise<{ name: string; blob: Blob } | null> {
  let meta: { name?: string; trashed?: boolean }
  try { meta = await call(`${API}/${id}?fields=name,trashed`) } catch (e) {
    if (e instanceof DriveError && e.status === 404) return null
    throw e
  }
  if (meta.trashed) return null
  const t = await driveToken()
  const r = await fetch(`${API}/${id}?alt=media`, { headers: { Authorization: `Bearer ${t}` } })
  if (!r.ok) throw new DriveError(r.status, `Photo illisible dans Google Drive (${r.status})`)
  const blob = await r.blob()
  return { name: meta.name || 'photo.jpg', blob: blob.type ? blob : new Blob([blob], { type: 'image/jpeg' }) }
}

// ---------------------------------------------------------------------------------------------
// Rushes des projets : dossiers et envoi de gros fichiers (vidéos) par morceaux
// ---------------------------------------------------------------------------------------------

/** Le fichier (ou dossier) créé par l'appli existe-t-il encore (pas à la corbeille) ? */
export async function driveFileAlive(id: string): Promise<boolean> {
  try { const f = await call(`${API}/${id}?fields=id,trashed`); return !!f && !f.trashed } catch (e) {
    if (e instanceof DriveError && e.status === 404) return false
    throw e
  }
}

/** Dossier créé par l'appli : celui déjà connu s'il existe encore, sinon un nouveau. */
export async function ensureFolder(name: string, parentId: string | null, knownId?: string | null): Promise<string> {
  if (knownId && await driveFileAlive(knownId)) return knownId
  const meta: Record<string, unknown> = { name, mimeType: 'application/vnd.google-apps.folder' }
  if (parentId) meta.parents = [parentId]
  return (await call(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) })).id
}

/** Range un fichier créé par l'appli dans un autre dossier (retiré de ses dossiers actuels). */
export async function moveToFolder(fileId: string, folderId: string) {
  const f = await call(`${API}/${fileId}?fields=id,parents`)
  const old = (f.parents ?? []).filter((p: string) => p !== folderId)
  if (!old.length && (f.parents ?? []).includes(folderId)) return
  await call(`${API}/${fileId}?addParents=${folderId}${old.length ? `&removeParents=${old.join(',')}` : ''}&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' })
}

const PROJECTS_KEY = 'driveProjectsFolderId'
/** Dossier racine « Mon Montage – Projets » : un sous-dossier par projet (fiche, article, photos, Rushes, Sauvegardes). */
export async function projectsRoot(): Promise<string> {
  const id = await ensureFolder('Mon Montage – Projets', null, await getSetting<string>(PROJECTS_KEY))
  await setSetting(PROJECTS_KEY, id)
  return id
}

/** Dossier d'un projet (créé au besoin, renommé si le projet a changé de nom). */
export async function projectFolder(name: string, knownId?: string | null): Promise<string> {
  if (knownId) {
    try {
      const f = await call(`${API}/${knownId}?fields=id,name,trashed`)
      if (f && !f.trashed) {
        if (f.name !== name) await call(`${API}/${knownId}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
        return knownId
      }
    } catch (e) { if (!(e instanceof DriveError) || e.status !== 404) throw e }
  }
  return ensureFolder(name, await projectsRoot())
}

/** Sous-dossier d'un dossier de projet (« Rushes », « Sauvegardes ») : retrouvé parmi ceux créés par l'appli, sinon créé. */
export async function subFolder(parentId: string, name: string): Promise<string> {
  const q = `'${parentId}' in parents and name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  const r = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`)
  return r.files?.[0]?.id ?? ensureFolder(name, parentId)
}

const RUSHES_KEY = 'driveRushesFolderId'
/** Dossier racine « Mon Montage – Rushes » (un sous-dossier par projet). */
export async function rushesRoot(): Promise<string> {
  const id = await ensureFolder('Mon Montage – Rushes', null, await getSetting<string>(RUSHES_KEY))
  await setSetting(RUSHES_KEY, id)
  return id
}

/**
 * Envoi d'un fichier, même très gros, par morceaux de 8 Mo (envoi reprenable de Google Drive) ; chaque morceau est
 * réessayé en cas de coupure réseau. onBytes : octets déjà envoyés.
 */
export async function uploadLarge(blob: Blob, name: string, parentId: string, onBytes?: (sent: number) => void): Promise<string> {
  const t = await driveToken()
  const type = blob.type || 'application/octet-stream'
  const start = await fetch(`${UPLOAD}?uploadType=resumable&fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify({ name, parents: [parentId], mimeType: type }),
  })
  if (start.status === 401) token = null
  const session = start.headers.get('Location')
  if (!start.ok || !session) throw new DriveError(start.status, `Google Drive refuse l'envoi de « ${name} » (${start.status}).`)
  if (blob.size === 0) {
    const r = await fetch(session, { method: 'PUT', body: blob })
    return (await r.json()).id
  }
  const CHUNK = 8 * 1024 * 1024
  let offset = 0
  let failures = 0
  while (offset < blob.size) {
    const end = Math.min(blob.size, offset + CHUNK)
    let res: Response
    try {
      res = await fetch(session, { method: 'PUT', headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${blob.size}` }, body: blob.slice(offset, end) })
      if (res.status >= 500) throw new Error('serveur')
    } catch {
      // Coupure réseau ou erreur passagère : on patiente, puis on demande à Drive où il en est.
      if (++failures > 8) throw new Error(`Envoi de « ${name} » interrompu (réseau). Relancez l'envoi : les fichiers déjà envoyés sont gardés.`)
      // Réseau coupé (veille, changement Wi-Fi / 4G) : on attend son retour avant de réessayer.
      if (!navigator.onLine) await new Promise<void>(res => { const f = () => { window.removeEventListener('online', f); res() }; window.addEventListener('online', f); setTimeout(f, 60_000) })
      await new Promise(r => setTimeout(r, 2000 * failures))
      try {
        const q = await fetch(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${blob.size}` } })
        if (q.status === 200 || q.status === 201) { onBytes?.(blob.size); return (await q.json()).id }
        if (q.status === 308) { const range = q.headers.get('Range'); offset = range ? Number(range.split('-')[1]) + 1 : 0 }
      } catch { /* réseau toujours coupé : nouvel essai */ }
      continue
    }
    failures = 0
    if (res.status === 200 || res.status === 201) { onBytes?.(blob.size); return (await res.json()).id }
    if (res.status !== 308) throw new DriveError(res.status, `Envoi de « ${name} » refusé par Google Drive (${res.status}).`)
    const range = res.headers.get('Range')
    offset = range ? Number(range.split('-')[1]) + 1 : end
    onBytes?.(offset)
  }
  throw new Error(`Envoi de « ${name} » incomplet.`)
}

/** Contenu d'un fichier créé par l'appli (null s'il n'existe plus). */
export async function downloadDriveFile(id: string): Promise<Blob | null> {
  if (!(await driveFileAlive(id))) return null
  const t = await driveToken()
  const r = await fetch(`${API}/${id}?alt=media`, { headers: { Authorization: `Bearer ${t}` } })
  if (!r.ok) throw new DriveError(r.status, `Fichier illisible dans Google Drive (${r.status}).`)
  return r.blob()
}

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`
export const docUrl = (id: string) => `https://docs.google.com/document/d/${id}/edit`

export function describeDriveError(e: unknown): string {
  if (e instanceof AuthError) {
    if (e.code === 'no_client_id') return "Identifiant du client Google manquant : renseignez-le une fois dans Réglages généraux › Compte YouTube."
    if (e.code === 'drive_scope_missing') return "L'accès au Drive n'a pas été accordé : réessayez et cochez l'autorisation Google Drive."
    if (e.code === 'popup_failed_to_open') return 'La fenêtre Google a été bloquée : autorisez les fenêtres pop-up pour ce site.'
    if (e.code === 'popup_closed') return 'Connexion Google annulée.'
    if (e.code === 'access_denied') return "Accès refusé : vérifiez que votre compte figure dans les utilisateurs test de l'application Google."
    if (e.code === 'invalid_scope') return "Ajoutez le champ d'application « drive.file » dans Google Auth Platform › Accès aux données."
  }
  if (e instanceof DriveError) {
    if (e.status === 403 && /has not been used|disabled/i.test(e.message)) return "L'API Google Drive n'est pas activée : console Google Cloud › API et services › Bibliothèque › « Google Drive API » › Activer."
    if (e.status === 403 && /quota|storage/i.test(e.message)) return 'Espace Google Drive plein.'
    return e.message
  }
  if (navigator.onLine === false) return 'Pas de connexion Internet.'
  return e instanceof Error ? e.message : String(e)
}
