// Session de l'utilisateur : profil Owner ou Reporter, obtenu en se connectant (identifiant + mot de passe vérifiés
// par le programme Apps Script, d'après la feuille « Mon Montage – Comptes » de l'owner). Le jeton est gardé dans ce
// navigateur ; il ne contient aucun mot de passe. Un appareil qui a la clé de l'appli (réglage historique) est owner.
import { getSetting, setSetting } from '../store/db'

export type Role = 'owner' | 'reporter'
export interface Session { token: string; login: string; name: string; role: Role; at: number }

const SESSION_KEY = 'session'
export const loadSession = () => getSetting<Session>(SESSION_KEY).then(s => s ?? null)
export const saveSession = (s: Session | null) => setSetting(SESSION_KEY, s)

/** Événement émis quand le programme refuse le jeton (session expirée, compte désactivé). */
export const AUTH_EXPIRED = 'monmontage:session-expiree'

/** Lien d'invitation pour un reporter : l'appli avec l'adresse du programme (pas de secret dedans). */
export const invitationLink = (serverUrl: string) =>
  `${location.origin}${location.pathname}?serveur=${encodeURIComponent(serverUrl.trim())}`

/** Adresse du programme reçue par un lien d'invitation (?serveur=…), retirée ensuite de la barre d'adresse. */
export function serverFromLink(): string | null {
  try {
    const u = new URL(location.href)
    const v = u.searchParams.get('serveur')
    if (!v) return null
    u.searchParams.delete('serveur')
    history.replaceState(history.state, '', u.pathname + (u.search ? u.search : '') + u.hash)
    return v.trim()
  } catch { return null }
}
