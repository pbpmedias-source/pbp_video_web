// Changement de vitesse du son SANS changer la hauteur de la voix (méthode WSOLA) :
// on découpe le son en petites fenêtres qui se chevauchent, prises plus ou moins espacées selon la vitesse,
// et chaque fenêtre est calée sur la précédente (recherche de la meilleure ressemblance) pour éviter les échos.

const N = 2048 // fenêtre : ~43 ms à 48 kHz (adaptée à la parole)
const HS = N / 2 // pas de sortie (50 % de recouvrement : la somme des fenêtres de Hann vaut 1)
const SEARCH = 480 // ± 10 ms de recherche de calage
const STEP = 4 // recherche grossière, affinée ensuite à l'échantillon près
const L = 1024 // longueur comparée

let hann: Float32Array | null = null
function window(): Float32Array {
  if (!hann) {
    hann = new Float32Array(N)
    for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N) // Hann périodique
  }
  return hann
}

/** Renvoie les canaux joués `speed` fois plus vite (0,25 à 4), même hauteur de son. */
export function timeStretch(channels: Float32Array[], speed: number): Float32Array[] {
  const inLen = channels[0]?.length ?? 0
  if (speed === 1 || inLen === 0) return channels
  const outLen = Math.max(1, Math.floor(inLen / speed))
  if (inLen < N + 2 * SEARCH) {
    // Son trop court pour la méthode : simple rééchantillonnage linéaire.
    return channels.map(c => {
      const o = new Float32Array(outLen)
      for (let i = 0; i < outLen; i++) { const x = i * speed, j = Math.floor(x), f = x - j; o[i] = (c[j] ?? 0) * (1 - f) + (c[j + 1] ?? c[j] ?? 0) * f }
      return o
    })
  }
  const w = window()
  const ha = HS * speed // pas de lecture dans le son d'origine
  // Signal mono pour le calage (le même décalage est appliqué à tous les canaux).
  const mono = new Float32Array(inLen)
  for (const c of channels) for (let i = 0; i < inLen; i++) mono[i] += c[i] / channels.length
  const outs = channels.map(() => new Float32Array(outLen + N))
  const maxPos = inLen - N
  let prev = 0

  const score = (pos: number, target: number, step: number) => {
    let s = 0
    for (let i = 0; i < L; i += step) s += mono[pos + i] * mono[target + i]
    return s
  }

  for (let k = 0; k * HS < outLen; k++) {
    const ideal = Math.min(maxPos, Math.round(k * ha))
    let best = ideal
    const target = prev + HS // suite naturelle de la fenêtre précédente
    if (k > 0 && target + L <= inLen) {
      let bestScore = -Infinity
      for (let d = -SEARCH; d <= SEARCH; d += STEP) {
        const pos = ideal + d
        if (pos < 0 || pos > maxPos) continue
        const sc = score(pos, target, STEP)
        if (sc > bestScore) { bestScore = sc; best = pos }
      }
      const coarse = best
      bestScore = -Infinity
      for (let d = -STEP + 1; d < STEP; d++) {
        const pos = coarse + d
        if (pos < 0 || pos > maxPos) continue
        const sc = score(pos, target, 1)
        if (sc > bestScore) { bestScore = sc; best = pos }
      }
    }
    const at = k * HS
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c], dst = outs[c]
      for (let i = 0; i < N; i++) dst[at + i] += src[best + i] * w[i]
    }
    prev = best
  }
  // La toute première demi-fenêtre n'a pas de voisine : on la complète pour ne pas démarrer en fondu.
  for (let c = 0; c < channels.length; c++) for (let i = 0; i < HS; i++) outs[c][i] = channels[c][i] ?? 0
  return outs.map(o => o.subarray(0, outLen))
}
