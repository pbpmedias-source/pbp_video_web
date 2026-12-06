// Statut WordPress de l'article d'un projet (lu par le programme) : brouillon à valider, programmé, en ligne…
import type { ArticleBrief } from './brief'
import { getRedactionConfig, requestStatusChange, requestStatuses } from '../automation/redaction'
import { store } from '../store/app'

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Libellé du statut WordPress. */
export function wpStatusLabel(wp: NonNullable<NonNullable<ArticleBrief['redaction']>['wp']>): string {
  switch (wp.status) {
    case 'publish': return `En ligne${wp.date ? ` depuis le ${when(wp.date)}` : ''}`
    case 'future': return `Programmé pour le ${wp.date ? when(wp.date) : '…'}`
    case 'draft': return 'Brouillon : à relire et valider dans WordPress'
    case 'pending': return 'En attente de relecture dans WordPress'
    case 'private': return 'Privé (visible des seuls comptes connectés)'
    case 'trash': return 'Mis à la corbeille dans WordPress'
    default: return 'Introuvable dans WordPress'
  }
}

/** Relit le statut de l'article du projet ouvert et le garde dans la fiche. */
export async function refreshWpStatus(): Promise<void> {
  const b = store.get().project.article
  const r = b?.redaction
  const wpPostId = Number((r?.state as { wp_post_id?: number } | null | undefined)?.wp_post_id)
  if (!b || !r || r.draft || !wpPostId) return
  const c = await getRedactionConfig()
  if (!c) return
  const [s] = await requestStatuses(c, [{ wpPostId, jsonId: b.drive?.jsonId }])
  if (!s) return
  const latest = store.get().project.article
  if (!latest?.redaction) return
  store.setArticle({ ...latest, redaction: { ...latest.redaction, wp: { status: s.status, date: s.date, link: s.link, village: s.village, checkedAt: Date.now() } } })
}

/** Article WordPress du projet ouvert (numéro), s'il a été publié depuis l'appli. */
export const wpPostIdOf = (b: ArticleBrief | null | undefined) =>
  Number((b?.redaction?.state as { wp_post_id?: number } | null | undefined)?.wp_post_id) || 0

/**
 * Valide l'article depuis l'appli : en ligne maintenant, programmé à une date, ou repassé en brouillon.
 * Renvoie un message à afficher si « Village en images » n'a pas pu être mis à jour.
 */
export async function changeWpStatus(status: 'publish' | 'future' | 'draft', date?: Date): Promise<string | null> {
  const b = store.get().project.article
  const wpPostId = wpPostIdOf(b)
  if (!b || !wpPostId) throw new Error("L'article n'est pas encore dans WordPress : publiez-le d'abord depuis l'écran Article.")
  const c = await getRedactionConfig()
  if (!c) throw new Error('Rédaction automatique non reliée (Réglages généraux).')
  const r = await requestStatusChange(c, { wpPostId, jsonId: b.drive?.jsonId, status, date: date?.toISOString() })
  const latest = store.get().project.article
  if (latest?.redaction && r.article) {
    store.setArticle({ ...latest, redaction: { ...latest.redaction, wp: { status: r.article.status, date: r.article.date, link: r.article.link, village: r.article.village, checkedAt: Date.now() } } })
  }
  return r.villageError
}
