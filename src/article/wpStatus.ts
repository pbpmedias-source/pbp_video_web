// Statut WordPress de l'article d'un projet (lu par le programme) : brouillon à valider, programmé, en ligne…
import type { ArticleBrief } from './brief'
import { getRedactionConfig, requestStatuses } from '../automation/redaction'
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
