// Rédaction automatique : l'appli demande au programme Google Apps Script (automation/apps-script/Code.gs)
// de rédiger l'article d'une fiche avec Claude et de créer le brouillon WordPress.
// Les clés secrètes (API Claude, WordPress) restent dans Apps Script ; l'appli ne garde que l'adresse
// du programme et la clé partagée, dans le stockage de ce navigateur.

import { getSetting, setSetting } from '../store/db'
import type { ArticleText } from '../article/brief'
import type { Role } from '../auth/session'
import { AUTH_EXPIRED, loadSession } from '../auth/session'

const URL_KEY = 'redactionUrl'
const SECRET_KEY = 'redactionSecret'

/** Accès au programme : la clé de l'appli (appareil de l'owner) ou le jeton de la session (owner ou reporter). */
export interface RedactionConfig { url: string; secret?: string; token?: string }

export async function getRedactionConfig(): Promise<RedactionConfig | null> {
  const [url, secret, session] = await Promise.all([getSetting<string>(URL_KEY), getSetting<string>(SECRET_KEY), loadSession()])
  if (!url) return null
  if (secret) return { url, secret }
  return session ? { url, token: session.token } : null
}

/** Adresse du programme (sans clé) : connue par le lien d'invitation ou saisie à la connexion. */
export const getServerUrl = () => getSetting<string>(URL_KEY).then(u => u ?? null)
export const setServerUrl = (url: string) => setSetting(URL_KEY, url.trim())
export const hasAppSecret = () => getSetting<string>(SECRET_KEY).then(s => !!s)

export async function setRedactionConfig(c: { url: string; secret: string }) {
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
export async function call<T>(c: RedactionConfig, body: object, timeoutMs: number): Promise<T> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const r = await fetch(c.url, { method: 'POST', body: JSON.stringify({ ...body, secret: c.secret, token: c.token }), signal: ac.signal, redirect: 'follow' })
    const text = await r.text()
    let data: { ok?: boolean; error?: string; auth?: boolean } & T
    try { data = JSON.parse(text) } catch {
      throw new Error("Réponse inattendue du programme de rédaction : vérifiez qu'il est déployé en « Application Web » accessible à « Tout le monde ».")
    }
    // Jeton refusé (session expirée, compte désactivé) : retour à l'écran de connexion.
    if (!data.ok && data.auth && c.token && !c.secret) window.dispatchEvent(new Event(AUTH_EXPIRED))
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
/** base : article actuel à compléter (au lieu d'une rédaction à partir de zéro). */
export const requestArticle = (c: RedactionConfig, jsonId: string, state?: Record<string, unknown> | null, oldVideoId?: string | null, base?: ArticleText) =>
  call<RedactionResult>(c, { action: 'rediger', jsonId, state: state ?? undefined, oldVideoId: oldVideoId ?? undefined, base }, 6 * 60_000)

/** Rédaction seule pour relecture : l'article revient dans l'appli, rien n'est publié. base : article actuel à compléter. */
export const requestDraft = (c: RedactionConfig, jsonId: string, state?: Record<string, unknown> | null, base?: ArticleText) =>
  call<RedactionResult>(c, { action: 'rediger_seul', jsonId, state: state ?? undefined, base }, 6 * 60_000)

/** Article modifié à la main : republication (WordPress sans changer le statut, Google Doc, vidéo YouTube), sans Claude. */
export const requestRepublish = (c: RedactionConfig, jsonId: string, article: ArticleText, state?: Record<string, unknown> | null, oldVideoId?: string | null) =>
  call<RedactionResult & { oldVideoPrivate?: boolean }>(c, { action: 'republier', jsonId, article, state: state ?? undefined, oldVideoId: oldVideoId ?? undefined }, 4 * 60_000)

// ---------------------------------------------------------------------------------------------
// Catégories et étiquettes du site WordPress (lues par le programme), gardées dans ce navigateur
// ---------------------------------------------------------------------------------------------

export interface WpCategory { id: number; name: string; parent: number; count: number }
export interface WpTaxonomy { categories: WpCategory[]; tags: { name: string; count: number }[]; fetchedAt: number }
const TAX_KEY = 'wpTaxonomy'

/** Dernière liste connue (sans appel réseau). */
export const cachedTaxonomy = () => getSetting<WpTaxonomy>(TAX_KEY).then(t => t ?? null)

/** Relit les catégories et étiquettes du site (programme Apps Script d'une version récente). */
let inflight: Promise<WpTaxonomy> | null = null
export function fetchTaxonomy(c: RedactionConfig): Promise<WpTaxonomy> {
  // Plusieurs blocs de l'écran peuvent la demander en même temps : un seul appel.
  inflight ??= readTaxonomy(c).finally(() => { inflight = null })
  return inflight
}

async function readTaxonomy(c: RedactionConfig): Promise<WpTaxonomy> {
  const r = await call<{ categories?: WpCategory[]; tags?: { name: string; count: number }[] }>(c, { action: 'taxonomie' }, 60_000)
  if (!Array.isArray(r.categories)) throw new Error('Le programme de rédaction ne sait pas encore lire les catégories : recollez la nouvelle version de Code.gs puis redéployez.')
  const t: WpTaxonomy = { categories: r.categories, tags: r.tags ?? [], fetchedAt: Date.now() }
  await setSetting(TAX_KEY, t)
  return t
}

/** Catégories dans l'ordre de l'arborescence du site (sous-catégories sous leur parente), avec leur niveau. */
export function categoryTree(list: WpCategory[]): { cat: WpCategory; depth: number }[] {
  const out: { cat: WpCategory; depth: number }[] = []
  const ids = new Set(list.map(c => c.id))
  const walk = (parent: number, depth: number) => {
    for (const c of list.filter(x => (ids.has(x.parent) ? x.parent : 0) === parent && x.id !== parent).sort((a, b) => a.name.localeCompare(b.name, 'fr'))) {
      out.push({ cat: c, depth }); if (depth < 5) walk(c.id, depth + 1)
    }
  }
  walk(0, 0)
  return out
}

// ---------------------------------------------------------------------------------------------
// Textes des génériques proposés par Claude
// ---------------------------------------------------------------------------------------------

export interface CardTexts {
  debut: { etiquette: string; titre: string; sous_titre: string; auteur: string; date: string; lieu: string }
  fin: { etiquette: string; titre: string; sous_titre: string; credits: { role: string; nom: string }[] }
}

/** source : article publié (ou fiche) résumé par l'appli. */
export async function requestCardTexts(c: RedactionConfig, source: object): Promise<CardTexts> {
  const r = await call<Partial<CardTexts>>(c, { action: 'generique', source }, 2 * 60_000)
  if (!r.debut || !r.fin) throw new Error('Le programme de rédaction ne sait pas encore écrire les génériques : recollez la nouvelle version de Code.gs puis redéployez.')
  return { debut: r.debut, fin: r.fin }
}

/** Citations proposées par Claude pour chaque interview (même ordre que la liste envoyée). */
export async function requestQuoteIdeas(c: RedactionConfig, interviews: { personne: string; paroles: string }[]): Promise<string[][]> {
  const r = await call<{ interviews?: { n: number; citations: string[] }[] }>(c, { action: 'citations', interviews }, 2 * 60_000).catch((e: unknown) => {
    if (e instanceof Error && /Fiche non précisée/.test(e.message)) return {} as { interviews?: { n: number; citations: string[] }[] }
    throw e
  })
  if (!Array.isArray(r.interviews)) throw new Error('Le programme de rédaction ne sait pas encore choisir les citations : recollez la nouvelle version de Code.gs puis redéployez.')
  return interviews.map((_, i) => r.interviews!.find(x => x.n === i + 1)?.citations ?? [])
}

/**
 * Questions de Claude pour compléter la fiche (assistant étape 3), d'après tout ce qui est connu : fiche (avec transcriptions et
 * réponses déjà données), article rédigé s'il existe, questions déjà posées (répondues ou ignorées) à ne pas reposer.
 */
export async function requestQuestions(c: RedactionConfig, fiche: object, article: object | null, deja: string[]): Promise<string[]> {
  const r = await call<{ questions?: string[] }>(c, { action: 'questions', fiche, article, deja }, 2 * 60_000).catch((e: unknown) => {
    if (e instanceof Error && /Fiche non précisée/.test(e.message)) return {} as { questions?: string[] }
    throw e
  })
  if (!Array.isArray(r.questions)) throw new Error('Le programme de rédaction ne sait pas encore proposer de questions : recollez la nouvelle version de Code.gs puis redéployez.')
  return r.questions.filter(q => typeof q === 'string' && q.trim()).map(q => q.trim())
}

/** Sous-titres relus par Claude (noms propres, mots mal entendus) d'après le contexte ; même nombre de lignes. */
export async function requestSubtitleFix(c: RedactionConfig, lignes: string[], contexte: object): Promise<string[]> {
  const out: string[] = []
  // Par paquets de 150 lignes : réponses courtes, sans dépasser le temps d'exécution d'Apps Script.
  for (let i = 0; i < lignes.length; i += 150) {
    const part = lignes.slice(i, i + 150)
    const r = await call<{ lignes?: string[] }>(c, { action: 'sous_titres', lignes: part, contexte }, 3 * 60_000).catch((e: unknown) => {
      // Ancienne version du programme : l'action est inconnue et la requête est prise pour une fiche sans numéro.
      if (e instanceof Error && /Fiche non précisée/.test(e.message)) return {} as { lignes?: string[] }
      throw e
    })
    if (!Array.isArray(r.lignes)) throw new Error('Le programme de rédaction ne sait pas encore corriger les sous-titres : recollez la nouvelle version de Code.gs puis redéployez.')
    out.push(...part.map((t, k) => (typeof r.lignes![k] === 'string' && r.lignes![k].trim() ? r.lignes![k] : t)))
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Connexion (comptes de la feuille de l'owner)
// ---------------------------------------------------------------------------------------------

export interface LoginResult { token: string; role: Role; name: string; login: string }

/** Vérifie identifiant et mot de passe auprès du programme ; renvoie le jeton de session. */
export const requestLogin = (url: string, login: string, password: string) =>
  call<LoginResult>({ url }, { action: 'connexion', login, password }, 45_000)

// ---------------------------------------------------------------------------------------------
// Statut WordPress des articles, textes pour les réseaux sociaux
// ---------------------------------------------------------------------------------------------

export interface WpStatus { wpPostId: number; status: string; date: string | null; link: string | null; village: boolean }

/** Statut WordPress (brouillon, programmé, en ligne…) et présence sur « Village en images ». */
export const requestStatuses = async (c: RedactionConfig, articles: { wpPostId: number; jsonId?: string }[]) =>
  (await call<{ articles: WpStatus[] }>(c, { action: 'statut_articles', articles }, 60_000)).articles

export interface SocialTexts { facebook: string; instagram: string; hashtags: string[] }
/** Textes Facebook et Instagram rédigés par Claude, dans le style de la plume de l'article. */
export const requestSocial = (c: RedactionConfig, source: object) => call<SocialTexts>(c, { action: 'reseaux', source }, 2 * 60_000)

/** Validation : mise en ligne, programmation (date ISO) ou retour en brouillon de l'article dans WordPress. */
export const requestStatusChange = (c: RedactionConfig, req: { wpPostId: number; jsonId?: string; status: 'publish' | 'future' | 'draft'; date?: string }) =>
  call<{ article: WpStatus | null; villageError: string | null }>(c, { action: 'changer_statut', ...req }, 2 * 60_000)
