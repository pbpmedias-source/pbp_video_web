// Écran gardé allumé pendant les opérations longues (export, envois vers YouTube, Drive ou l'owner, import) :
// une page web ne peut pas travailler en arrière-plan, et la mise en veille du téléphone met la page en pause
// (Android peut même la fermer). Le « verrou d'écran » du navigateur empêche cette veille tant que la page est visible.
import { useEffect } from 'react'

const holders = new Set<symbol>()
let lock: { release: () => Promise<void> } | null = null
let asking = false

async function update() {
  const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void>; addEventListener: (e: string, f: () => void) => void }> } }).wakeLock
  if (!wl) return
  if (holders.size && !lock && !asking && document.visibilityState === 'visible') {
    asking = true
    try {
      const l = await wl.request('screen')
      lock = l
      l.addEventListener('release', () => { if (lock === l) lock = null })
    } catch { /* refusé (économie d'énergie) : sans effet */ } finally { asking = false }
    if (!holders.size) void release()
  } else if (!holders.size && lock) await release()
}

async function release() {
  const l = lock
  lock = null
  try { await l?.release() } catch { /* déjà libéré */ }
}

// Le verrou tombe quand on quitte l'onglet : il est repris au retour, si une opération est toujours en cours.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { void update() })

/** Garde l'écran allumé tant que `active` est vrai. */
export function useKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return
    const me = Symbol('opération')
    holders.add(me)
    void update()
    return () => { holders.delete(me); void update() }
  }, [active])
}

/** Le navigateur sait-il garder l'écran allumé ? */
export const canKeepAwake = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator

/** Mention à afficher pendant une opération longue. */
export const awakeHint = canKeepAwake() ? "L'écran reste allumé pendant l'opération." : 'Empêchez la mise en veille du téléphone pendant l\'opération.'
