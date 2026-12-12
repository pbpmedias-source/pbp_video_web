// Portage web de youtube/YouTubeAuth.kt.
//
// Autorisation Google (Google Identity Services, modèle « jeton ») limitée à :
//  - youtube.upload : envoyer des vidéos ;
//  - youtube.force-ssl : gérer les sous-titres (piste CC) des vidéos envoyées (seul ce scope de YouTube le permet) ;
//  - email : afficher quel compte est connecté.
// Aucun mot de passe ni jeton n'est stocké : le jeton d'une heure reste en mémoire seulement,
// et Google garde l'accord ; après expiration ou rechargement de la page, un nouveau jeton est
// demandé (une fenêtre Google s'ouvre brièvement, il faut donc un clic de l'utilisateur).
//
// Différence avec Android : l'application Android est reconnue par Google grâce à son nom de paquet
// et à son empreinte SHA-1 (client « Android »). Une page web utilise un client OAuth
// « Application Web » dont « l'origine JavaScript autorisée » est l'adresse du site ; il n'y a pas
// de secret. Son identifiant n'est pas écrit dans le code : l'utilisateur le saisit une fois
// (réglage `youtubeClientId`).

import { getSetting, setSetting } from '../store/db'
import { DEFAULT_GOOGLE_CLIENT_ID } from '../config'

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/userinfo.email',
]
const UPLOAD_SCOPE = SCOPES[0]
const CAPTIONS_SCOPE = SCOPES[1]
const GSI_SRC = 'https://accounts.google.com/gsi/client'
const EMAIL_KEY = 'youtube.email'
const CLIENT_ID_KEY = 'youtubeClientId'
/** Un jeton est considéré comme expiré une minute avant son échéance réelle. */
const EXPIRY_MARGIN_MS = 60_000

// ---------- Types minimaux de Google Identity Services (pas de paquet @types installé) ----------

export interface GisTokenResponse {
  access_token?: string
  expires_in?: number | string
  scope?: string
  error?: string
  error_description?: string
}
interface GisErrorObject { type?: string; message?: string }
interface GisTokenClient { requestAccessToken(overrides?: Record<string, unknown>): void }
export interface GisOAuth2 {
  initTokenClient(config: {
    client_id: string
    scope: string
    callback: (r: GisTokenResponse) => void
    error_callback?: (e: GisErrorObject) => void
    prompt?: string
    login_hint?: string
    /** false : ne pas cumuler avec les accès déjà accordés (Google refuse YouTube + Drive dans une même demande). */
    include_granted_scopes?: boolean
  }): GisTokenClient
  hasGrantedAllScopes(r: GisTokenResponse, ...scopes: string[]): boolean
  revoke(token: string, done?: () => void): void
}
declare global {
  interface Window { google?: { accounts?: { oauth2?: GisOAuth2 } } }
}

/** Erreur d'autorisation, avec un code lisible par describeAuthError. */
export class AuthError extends Error {
  constructor(public code: string, message?: string) { super(message ?? code); this.name = 'AuthError' }
}

// ---------- Identifiant du client OAuth (réglage) ----------

let clientIdCache: string | null | undefined

export async function getClientId(): Promise<string | null> {
  if (clientIdCache === undefined) {
    const v = await getSetting<string>(CLIENT_ID_KEY).catch(() => undefined)
    clientIdCache = v && v.trim() ? v.trim() : DEFAULT_GOOGLE_CLIENT_ID || null
  }
  return clientIdCache
}

export async function setClientId(id: string): Promise<void> {
  const v = id.trim()
  if (v !== clientIdCache) { token = null } // autre client : l'ancien jeton ne vaut plus
  clientIdCache = v || DEFAULT_GOOGLE_CLIENT_ID || null
  await setSetting(CLIENT_ID_KEY, v)
}

/** Forme attendue d'un identifiant de client Web Google. */
export const looksLikeClientId = (id: string) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(id.trim())

// ---------- Chargement de la bibliothèque Google ----------

let gsiPromise: Promise<GisOAuth2> | null = null

export function loadGsi(): Promise<GisOAuth2> {
  const ready = window.google?.accounts?.oauth2
  if (ready) return Promise.resolve(ready)
  if (!gsiPromise) {
    gsiPromise = new Promise<GisOAuth2>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = GSI_SRC
      s.async = true
      s.onload = () => {
        const o = window.google?.accounts?.oauth2
        if (o) resolve(o); else reject(new AuthError('load_failed'))
      }
      s.onerror = () => reject(new AuthError('load_failed'))
      document.head.appendChild(s)
    }).catch(e => { gsiPromise = null; throw e })
  }
  return gsiPromise
}

/**
 * À appeler à l'ouverture de l'écran YouTube : charge la bibliothèque Google et l'identifiant du client
 * à l'avance, pour que le clic sur « Se connecter » ouvre la fenêtre Google sans délai
 * (sinon le navigateur peut la bloquer, faute de lien direct avec le clic).
 */
export async function prepareAuth(): Promise<void> {
  await Promise.all([getClientId(), loadGsi().catch(() => undefined)])
}

// ---------- Jeton (en mémoire seulement) ----------

let token: { value: string; expiresAt: number; captions: boolean } | null = null
let pending: Promise<string> | null = null

const validToken = () => (token && Date.now() < token.expiresAt - EXPIRY_MARGIN_MS ? token.value : null)
/** Un jeton YouTube valide est-il déjà en mémoire (aucune fenêtre Google nécessaire) ? */
export const hasYouTubeToken = () => validToken() !== null

function requestToken(prompt: '' | 'consent' | 'select_account'): Promise<string> {
  if (pending) return pending
  pending = (async () => {
    const clientId = await getClientId()
    if (!clientId) throw new AuthError('no_client_id')
    const oauth2 = await loadGsi()
    return new Promise<string>((resolve, reject) => {
      let client: GisTokenClient
      try {
        client = oauth2.initTokenClient({
          client_id: clientId,
          scope: SCOPES.join(' '),
          include_granted_scopes: false,
          callback: r => {
            if (r.error || !r.access_token) {
              reject(new AuthError(r.error || 'unknown', r.error_description))
              return
            }
            // Accord partiel (cases décochées dans l'écran Google) : l'envoi serait refusé.
            if (!oauth2.hasGrantedAllScopes(r, UPLOAD_SCOPE)) { reject(new AuthError('scope_missing')); return }
            const seconds = Number(r.expires_in) || 3600
            // Sous-titres : accord facultatif (case décochable) ; sans lui, la piste CC ne peut pas être envoyée.
            token = { value: r.access_token, expiresAt: Date.now() + seconds * 1000, captions: oauth2.hasGrantedAllScopes(r, CAPTIONS_SCOPE) }
            resolve(r.access_token)
          },
          error_callback: e => reject(new AuthError(e.type || 'unknown', e.message)),
        })
      } catch (e) {
        reject(new AuthError('invalid_client', e instanceof Error ? e.message : String(e)))
        return
      }
      const hint = connectedEmail()
      client.requestAccessToken({ prompt, ...(hint && prompt === '' ? { login_hint: hint } : {}) })
    })
  })().finally(() => { pending = null })
  return pending
}

/**
 * Jeton d'accès pour l'API YouTube. Réutilise le jeton en mémoire tant qu'il reste plus d'une minute.
 * Sinon : si `interactive` (appel depuis un clic), redemande un jeton à Google — une fenêtre s'ouvre
 * brièvement, sans écran d'accord si celui-ci existe déjà ; sinon, erreur demandant de se reconnecter.
 */
export async function getAccessToken(interactive = false): Promise<string> {
  const t = validToken()
  if (t) return t
  if (!interactive) throw new AuthError('needs_reconnect')
  return requestToken('')
}

/**
 * Jeton qui permet de gérer les sous-titres. Un jeton obtenu avant cet accord (ou avec la case décochée) n'y suffit pas :
 * depuis un clic, un nouveau jeton est demandé (Google affiche l'accord manquant une fois).
 */
export async function getCaptionsToken(interactive = false): Promise<string> {
  const t = validToken()
  if (t && token?.captions) return t
  if (!interactive) throw new AuthError(t ? 'captions_scope_missing' : 'needs_reconnect')
  const v = await requestToken(t ? 'consent' : '')
  if (!token?.captions) throw new AuthError('captions_scope_missing')
  return v
}

/** Jeton refusé par le serveur (401) : on l'oublie pour en demander un neuf. */
export function invalidateToken(value?: string) {
  if (!value || token?.value === value) token = null
}

async function fetchEmail(accessToken: string): Promise<string | null> {
  try {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } })
    if (!r.ok) return null
    const j = await r.json() as { email?: string }
    return j.email?.trim() || null
  } catch { return null }
}

// ---------- Compte connecté ----------

export function connectedEmail(): string | null {
  try { return localStorage.getItem(EMAIL_KEY) } catch { return null }
}

function saveEmail(email: string | null) {
  try {
    if (email) localStorage.setItem(EMAIL_KEY, email); else localStorage.removeItem(EMAIL_KEY)
  } catch { /* stockage indisponible (navigation privée) : on ne retient simplement pas le compte */ }
}

/**
 * Connexion (à appeler depuis un clic) : choix du compte et accord Google, puis renvoie l'adresse
 * du compte connecté.
 */
export async function connect(): Promise<string> {
  token = null
  const t = await requestToken(connectedEmail() ? '' : 'select_account')
  const email = (await fetchEmail(t)) ?? 'Compte Google connecté'
  saveEmail(email)
  return email
}

/** Déconnexion : révoque l'accès de l'application à ce compte, puis l'oublie. */
export async function disconnect(): Promise<void> {
  const t = token?.value
  token = null
  saveEmail(null)
  if (!t) return // sans jeton en mémoire, impossible de révoquer ici (voir myaccount.google.com/permissions)
  await new Promise<void>(resolve => {
    const o = window.google?.accounts?.oauth2
    if (o) { try { o.revoke(t, () => resolve()) } catch { resolve() }; return }
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`, { method: 'POST' })
      .catch(() => undefined).then(() => resolve())
  })
}

/** Message clair pour les erreurs de connexion les plus fréquentes. */
export function describeAuthError(e: unknown): string {
  const code = e instanceof AuthError ? e.code : ''
  const detail = e instanceof Error ? e.message : String(e ?? '')
  switch (code) {
    case 'no_client_id':
      return "Identifiant du client Google manquant : collez l'identifiant du client OAuth « Application Web » créé dans la console Google Cloud."
    case 'needs_reconnect':
      return 'Session Google expirée : reconnectez votre compte YouTube.'
    case 'load_failed':
      return navigator.onLine === false
        ? 'Pas de connexion Internet.'
        : 'Impossible de charger le service de connexion Google (bloqueur de publicités ou de traceurs ?).'
    case 'popup_failed_to_open':
      return 'La fenêtre de connexion Google a été bloquée par le navigateur : autorisez les fenêtres pop-up pour ce site, puis réessayez.'
    case 'popup_closed':
      return "Connexion annulée. Si Google a affiché une erreur (origin_mismatch, invalid_client…), vérifiez dans la console Google Cloud que l'adresse de ce site (" +
        location.origin + ") figure dans les « Origines JavaScript autorisées » du client OAuth et que l'identifiant collé est le bon."
    case 'access_denied':
      return "Accès refusé. Si l'application est « en test » chez Google, ajoutez votre adresse Gmail dans les utilisateurs test."
    case 'scope_missing':
      return "L'autorisation d'envoyer des vidéos n'a pas été accordée : reconnectez-vous et cochez « Envoyer des vidéos sur votre chaîne »."
    case 'captions_scope_missing':
      return "L'autorisation de gérer les sous-titres de vos vidéos n'a pas été accordée : touchez à nouveau le bouton et cochez la case « Afficher, modifier et supprimer… vos vidéos YouTube » dans la fenêtre Google."
    case 'invalid_client':
    case 'unauthorized_client':
      return "Identifiant du client Google refusé : vérifiez qu'il s'agit bien d'un client OAuth de type « Application Web »."
    case 'origin_mismatch':
    case 'redirect_uri_mismatch':
      return `Configuration Google incomplète : ajoutez ${location.origin} aux « Origines JavaScript autorisées » du client OAuth dans la console Google Cloud.`
    case 'invalid_scope':
      return "Champs d'application refusés : ajoutez youtube.upload et userinfo.email dans « Accès aux données » de la console Google Cloud."
  }
  if (navigator.onLine === false) return 'Pas de connexion Internet.'
  return detail && detail !== code ? detail : 'Connexion impossible.'
}
