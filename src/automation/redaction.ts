// Rédaction automatique : l'appli demande au programme Google Apps Script (automation/apps-script/Code.gs)
// de rédiger l'article d'une fiche avec Claude et de créer le brouillon WordPress.
// Les clés secrètes (API Claude, WordPress) restent dans Apps Script ; l'appli ne garde que l'adresse
// du programme et la clé partagée, dans le stockage de ce navigateur.

import { getSetting, setSetting } from '../store/db'
import type { ArticleText } from '../article/brief'

const URL_KEY = 'redactionUrl'
const SECRET_KEY = 'redactionSecret'

export interface RedactionConfig { url: string; secret: string }

export async function getRedactionConfig(): Promise<RedactionConfig | null> {
  const [url, secret] = await Promise.all([getSetting<string>(URL_KEY), getSetting<string>(SECRET_KEY)])
  return url && secret ? { url, secret } : null
}

export async function setRedactionConfig(c: RedactionConfig) {
  await setSetting(URL_KEY, c.url.trim())
  await setSetting(SECRET_KEY, c.secret.trim())
}

export const looksLikeScriptUrl = (u: string) => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec\/?$/.test(u.trim())

export interface RedactionResult {
  title: string; profile: string; docUrl: string; docId: string
  wpPostId: number | null; wpEditUrl: string | null; wpError: string | null
  missing: string[]; unused: string[]
  /** Vidéo YouTube mise à jour (titre de l'article, chapô en description). */
  ytUpdated?: boolean; ytError?: string | null
  /** Photos placées dans la galerie WordPress (absent : programme Apps Script d'une version sans galerie). */
  galleryCount?: number
  /** Texte de l'article et état de la rédaction (absents : programme d'une version antérieure). */
  article?: ArticleText
  state?: Record<string, unknown>
}

/**
 * Appel du programme Apps Script. Corps envoyé en texte simple (sans en-tête personnalisé) :
 * le navigateur n'a alors pas besoin d'autorisation préalable (CORS) pour joindre script.google.com.
 */
async function call<T>(c: RedactionConfig, body: object, timeoutMs: number): Promise<T> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const r = await fetch(c.url, { method: 'POST', body: JSON.stringify({ ...body, secret: c.secret }), signal: ac.signal, redirect: 'follow' })
    const text = await r.text()
    let data: { ok?: boolean; error?: string } & T
    try { data = JSON.parse(text) } catch {
      throw new Error("Réponse inattendue du programme de rédaction : vérifiez qu'il est déployé en « Application Web » accessible à « Tout le monde ».")
    }
    if (!data.ok) throw new Error(data.error || 'Rédaction impossible.')
    return data
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error("Pas de réponse du programme de rédaction dans les temps. L'article est peut-être quand même en cours : vérifiez le dossier Drive dans quelques minutes.")
    if (e instanceof TypeError) throw new Error('Programme de rédaction injoignable : vérifiez son adresse et la connexion Internet.')
    throw e
  } finally {
    clearTimeout(timer)
  }
}

export const pingRedaction = (c: RedactionConfig) =>
  call<{ message: string; claude: boolean; wordpress: boolean }>(c, { action: 'ping' }, 30_000)

/** Rédige l'article de la fiche (fichier .json dans Drive) et crée le brouillon WordPress (jusqu'à quelques minutes). */
export const requestArticle = (c: RedactionConfig, jsonId: string, state?: Record<string, unknown> | null) =>
  call<RedactionResult>(c, { action: 'rediger', jsonId, state: state ?? undefined }, 6 * 60_000)

/** Article modifié à la main : republication (WordPress sans changer le statut, Google Doc, vidéo YouTube), sans Claude. */
export const requestRepublish = (c: RedactionConfig, jsonId: string, article: ArticleText, state?: Record<string, unknown> | null, oldVideoId?: string | null) =>
  call<RedactionResult & { oldVideoPrivate?: boolean }>(c, { action: 'republier', jsonId, article, state: state ?? undefined, oldVideoId: oldVideoId ?? undefined }, 4 * 60_000)

export interface VideoUpdateResult { wpUpdated: boolean; wpError: string | null; ytUpdated: boolean; ytError: string | null; oldVideoPrivate: boolean; state?: Record<string, unknown> }

/** Montage corrigé : remplace le lien vidéo dans l'article WordPress, met à jour la nouvelle vidéo, passe l'ancienne en privée. */
export const requestVideoUpdate = (c: RedactionConfig, jsonId: string, oldVideoId: string | null, state?: Record<string, unknown> | null) =>
  call<VideoUpdateResult>(c, { action: 'maj_video', jsonId, oldVideoId, state: state ?? undefined }, 2 * 60_000)
