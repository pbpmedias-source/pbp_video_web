/**
 * Les 8 musiques embarquées, composées par l'application elle-même au premier usage
 * (aucun droit d'auteur, aucun fichier audio dans le dépôt). Pop solaire, Électro et Funk
 * n'existent que dans la version web. Les 5 autres sont un portage fidèle de
 * `render/MusicLibrary.kt` (application Android) : mêmes notes, accords, tempos, timbres,
 * enveloppes, filtres, mixage et normalisation (RMS −16 dBFS), et même générateur pseudo-aléatoire
 * (`java.util.Random(42)` reproduit à l'identique) : le résultat est déterministe.
 *
 * Chaque morceau est une boucle sans couture, mono, 44,1 kHz, gardée en mémoire après la
 * première génération.
 */
import type { MusicTrackId } from '../model/model'

const SR = 44_100
export const MUSIC_SAMPLE_RATE: number = SR

export function musicDurationMs(track: MusicTrackId): number {
  switch (track) {
    case 'douce': return 24_000        // 80 BPM, 8 mesures
    case 'energique': return 16_000    // 120 BPM, 8 mesures
    case 'cinematique': return 30_000  // 64 BPM, 8 mesures
    case 'lofi': return 26_667         // 72 BPM, 8 mesures
    case 'rock': return 15_000         // 128 BPM, 8 mesures
    case 'pop': return 16_000          // 120 BPM, 8 mesures
    case 'electro': return 15_000      // 128 BPM, 8 mesures
    case 'funk': return (60_000 * 32) / 112 // 112 BPM, 8 mesures (≈ 17,1 s)
  }
}

// ---------------- Générateur pseudo-aléatoire (copie exacte de java.util.Random) ----------------

/**
 * LCG 48 bits de Java : graine = (graine × 0x5DEECE66D + 0xB) mod 2^48.
 * La graine est gardée en deux moitiés de 24 bits pour rester exacte en nombres flottants
 * (pas de BigInt, rien n'est alloué par tirage).
 */
class JavaRandom {
  private hi: number
  private lo: number
  private haveNextNextGaussian = false
  private nextNextGaussian = 0

  constructor(seed: number) {
    // Brouillage initial : (graine XOR 0x5DEECE66D) & (2^48 − 1) ; graine positive < 2^31 ici.
    const lo = (seed & 0xffffff) ^ 0xece66d
    const hi = (Math.floor(seed / 0x1000000) & 0xffffff) ^ 0x5de
    this.lo = lo
    this.hi = hi
  }

  private next(bits: number): number {
    const p = this.lo * 0xece66d + 0xb
    const carry = Math.floor(p / 0x1000000)
    const newLo = p - carry * 0x1000000
    const h = this.hi * 0xece66d + this.lo * 0x5de + carry
    this.hi = h - Math.floor(h / 0x1000000) * 0x1000000
    this.lo = newLo
    // (int)(graine >>> (48 − bits))
    const v = Math.floor((this.hi * 0x1000000 + this.lo) / 2 ** (48 - bits))
    return bits === 32 ? v | 0 : v
  }

  nextDouble(): number {
    return (this.next(26) * 134217728 + this.next(27)) * 1.1102230246251565e-16 // 2^-53
  }

  nextInt(bound: number): number {
    let r = this.next(31)
    const m = bound - 1
    if ((bound & m) === 0) return Math.floor((bound * r) / 2147483648)
    let u = r
    // Rejet comme Java : on recommence si u − r + m déborde un int signé.
    for (r = u % bound; u - r + m > 2147483647; r = u % bound) u = this.next(31)
    return r
  }

  nextGaussian(): number {
    if (this.haveNextNextGaussian) {
      this.haveNextNextGaussian = false
      return this.nextNextGaussian
    }
    let v1: number, v2: number, s: number
    do {
      v1 = 2 * this.nextDouble() - 1
      v2 = 2 * this.nextDouble() - 1
      s = v1 * v1 + v2 * v2
    } while (s >= 1 || s === 0)
    const multiplier = Math.sqrt((-2 * Math.log(s)) / s)
    this.nextNextGaussian = v2 * multiplier
    this.haveNextNextGaussian = true
    return v1 * multiplier
  }
}

// ---------------- Synthèse ----------------

const SINE = 0
const SAW = 1
const PAD = 2
const EP = 3
const TABLE = 4096
const TABLE_MASK = TABLE - 1
const f32 = Math.fround

let tablesCache: Float32Array[] | null = null

/** Tables d'onde précalculées (une période, normalisées à ±1), calculées une seule fois. */
function tables(): Float32Array[] {
  if (tablesCache) return tablesCache
  const table = (harmonics: (h: number) => number, count: number): Float32Array => {
    const t = new Float32Array(TABLE)
    for (let i = 0; i < TABLE; i++) {
      const ph = (2 * Math.PI * i) / TABLE
      let v = 0
      for (let h = 1; h <= count; h++) v += harmonics(h) * Math.sin(h * ph)
      t[i] = v
    }
    let p = 0
    for (let i = 0; i < TABLE; i++) p = Math.max(p, Math.abs(t[i]))
    for (let i = 0; i < TABLE; i++) t[i] = t[i] / p
    return t
  }
  tablesCache = [
    table((h) => (h === 1 ? 1 : 0), 1),
    table((h) => 1 / h, 10),                                        // dent de scie adoucie
    table((h) => (h === 1 ? 1 : h === 2 ? 0.18 : 0), 2),
    table((h) => (h === 1 ? 1 : h === 2 ? 0.3 : h === 3 ? 0.08 : 0), 3),
  ]
  return tablesCache
}

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12)

/** Rend la main à la boucle d'événements (l'interface reste fluide pendant la génération). */
const yieldToUi = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

interface ToneOpts {
  attack?: number
  release?: number
  wave?: number
  decay?: number
  target?: Float32Array
}

class Synth {
  readonly n: number
  readonly buf: Float32Array
  private guitarBuf: Float32Array | null = null
  private padBuf: Float32Array | null = null
  private readonly rnd = new JavaRandom(42)
  private lastYield = now()

  constructor(durationMs: number) {
    this.n = Math.round((SR * durationMs) / 1000)
    this.buf = new Float32Array(this.n)
  }

  /** Piste séparée pour la guitare, saturée avant d'être mélangée. */
  get guitar(): Float32Array {
    if (!this.guitarBuf) this.guitarBuf = new Float32Array(this.n)
    return this.guitarBuf
  }

  /** Piste séparée pour les nappes « pompées » au rythme de la grosse caisse (électro). */
  get pad(): Float32Array {
    if (!this.padBuf) this.padBuf = new Float32Array(this.n)
    return this.padBuf
  }

  /** Mélange la piste des nappes en baissant son volume à chaque temps puis en le remontant (effet « pompe »). */
  mixPumped(beatS: number, depth: number, level: number): void {
    const buf = this.buf, pad = this.pad, n = this.n
    const beatN = beatS * SR
    for (let i = 0; i < n; i++) {
      const ph = (i % beatN) / beatN
      const r = 1 - Math.min(1, ph / 0.55)
      buf[i] += f32(level * pad[i] * (1 - depth * r * r))
    }
  }

  /** Frappe de mains : trois salves de bruit rapprochées puis une courte queue. */
  clap(startS: number, amp: number): void {
    const buf = this.buf, n = this.n, rnd = this.rnd
    const start = Math.trunc(startS * SR)
    let lp = 0, lp2 = 0
    const len = Math.trunc(0.22 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      const e = t < 0.01 ? Math.exp(-t * 300) : t < 0.02 ? Math.exp(-(t - 0.01) * 300) : Math.exp(-(t - 0.02) * 22)
      const noise = rnd.nextGaussian() * 0.5
      lp += 0.45 * (noise - lp)           // passe-bande grossier (≈ 1–3 kHz)
      lp2 += 0.08 * (lp - lp2)
      buf[(start + i) % n] += f32(amp * e * (lp - lp2) * 2)
    }
  }

  /** Charleston ouvert : comme le charleston, en plus long. */
  openHat(startS: number, amp: number): void {
    const buf = this.buf, n = this.n, rnd = this.rnd
    const start = Math.trunc(startS * SR)
    let prev = 0
    const len = Math.trunc(0.3 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      const noise = rnd.nextGaussian() * 0.5
      const hp = noise - prev; prev = noise
      buf[(start + i) % n] += f32(amp * hp * Math.exp(-t * 11))
    }
  }

  /** Pause courte si le calcul monopolise le fil principal depuis plus de ~25 ms. */
  async pause(): Promise<void> {
    if (now() - this.lastYield > 25) {
      await yieldToUi()
      this.lastYield = now()
    }
  }

  /** Ajoute un son ; ce qui dépasse la fin revient au début : boucle parfaite. */
  tone(startS: number, lenS: number, freq: number, amp: number, o: ToneOpts = {}): void {
    const attack = o.attack ?? 0.01
    const release = o.release ?? 0.2
    const decay = o.decay ?? 0
    const target = o.target ?? this.buf
    const table = tables()[o.wave ?? SINE]
    const n = this.n
    const start = Math.trunc(startS * SR)
    const len = Math.trunc((lenS + release) * SR)
    const inc = (freq / SR) * TABLE
    let phase = 0
    let idx = start % n
    for (let i = 0; i < len; i++) {
      const t = i / SR
      let env = Math.min(1, t / attack)
      env *= decay > 0 ? Math.exp(-t * decay) : t > lenS ? Math.max(0, 1 - (t - lenS) / release) : 1
      target[idx] += f32(amp * env * table[(phase | 0) & TABLE_MASK])
      phase += inc
      if (phase >= TABLE) phase -= TABLE
      if (++idx === n) idx = 0
    }
  }

  kick(startS: number, amp: number): void {
    const buf = this.buf, n = this.n
    const start = Math.trunc(startS * SR)
    let phase = 0
    const len = Math.trunc(0.35 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      const f = 45 + 75 * Math.exp(-t * 25)
      phase += (2 * Math.PI * f) / SR
      buf[(start + i) % n] += f32(amp * Math.exp(-t * 9) * Math.min(1, t / 0.002) * Math.sin(phase))
    }
  }

  snare(startS: number, amp: number, soft = false): void {
    const buf = this.buf, n = this.n, rnd = this.rnd
    const start = Math.trunc(startS * SR)
    const k = soft ? 0.25 : 0.7
    const dec = soft ? 14 : 18
    let lp = 0
    const len = Math.trunc(0.25 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      const noise = rnd.nextGaussian() * 0.5
      lp += k * (noise - lp)
      const body = 0.4 * Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t * 30)
      buf[(start + i) % n] += f32(amp * (lp * Math.exp(-t * dec) + body))
    }
  }

  hat(startS: number, amp: number): void {
    const buf = this.buf, n = this.n, rnd = this.rnd
    const start = Math.trunc(startS * SR)
    let prev = 0
    const len = Math.trunc(0.06 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      const noise = rnd.nextGaussian() * 0.5
      const hp = noise - prev; prev = noise                       // passe-haut simple
      buf[(start + i) % n] += f32(amp * hp * Math.exp(-t * 60))
    }
  }

  boom(startS: number, amp: number): void {
    const buf = this.buf, n = this.n
    const start = Math.trunc(startS * SR)
    let phase = 0
    const len = Math.trunc(2.0 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      phase += (2 * Math.PI * (40 + 30 * Math.exp(-t * 4))) / SR
      buf[(start + i) % n] += f32(amp * Math.exp(-t * 1.6) * Math.min(1, t / 0.01) * Math.sin(phase))
    }
  }

  /** Saturation douce (tanh) de la guitare, puis mélange avec le reste. */
  mixGuitar(drive: number, level: number): void {
    const buf = this.buf, g = this.guitar, n = this.n
    let lp = 0
    const a = 1 - Math.exp((-2 * Math.PI * 3_000) / SR)           // adoucit les aigus de la saturation
    for (let i = 0; i < n; i++) {
      const d = Math.tanh(drive * g[i])
      lp += a * (d - lp)
      buf[i] += f32(level * lp)
    }
  }

  /** Cymbale : bruit aigu à longue décroissance. */
  crash(startS: number, amp: number): void {
    const buf = this.buf, n = this.n, rnd = this.rnd
    const start = Math.trunc(startS * SR)
    let prev = 0
    const len = Math.trunc(1.8 * SR)
    for (let i = 0; i < len; i++) {
      const t = i / SR
      const noise = rnd.nextGaussian() * 0.5
      const hp = noise - prev; prev = noise
      buf[(start + i) % n] += f32(amp * hp * Math.exp(-t * 2.2))
    }
  }

  /** Grésillement de vinyle : petits clics aléatoires. */
  crackle(perSecond: number, amp: number): void {
    const buf = this.buf, n = this.n, rnd = this.rnd
    const count = Math.trunc((perSecond * n) / SR)
    for (let c = 0; c < count; c++) {
      const at = rnd.nextInt(n)
      const a = amp * (0.3 + rnd.nextDouble())
      for (let k = 0; k < 40; k++) buf[(at + k) % n] += f32(a * Math.exp(-k / 6) * (k % 2 === 0 ? 1 : -1))
    }
  }

  /** Passe-bas une pôle, appliqué en deux passes pour un état continu au point de bouclage. */
  lowpass(cutoffHz: number): void {
    const buf = this.buf, n = this.n
    const a = 1 - Math.exp((-2 * Math.PI * cutoffHz) / SR)
    let y = 0
    for (let i = 0; i < n; i++) y += a * (buf[i] - y)
    for (let i = 0; i < n; i++) { y += a * (buf[i] - y); buf[i] = y }
  }

  /** Même niveau perçu pour tous les morceaux (RMS −16 dBFS) ; les crêtes sont arrondies en douceur. */
  finish(): Float32Array {
    const buf = this.buf, n = this.n
    let sum = 0
    for (let i = 0; i < n; i++) { const v = buf[i]; sum += v * v }
    const rms = Math.sqrt(sum / n)
    if (rms <= 0) return buf
    const k = f32(0.158 / rms)
    const knee = f32(0.7), width = f32(0.25)
    for (let i = 0; i < n; i++) {
      const v = f32(buf[i] * k)
      const a = Math.abs(v)
      if (a <= knee) buf[i] = v
      else {
        const s = f32(knee + f32(width * f32(Math.tanh(f32(f32(a - knee) / width)))))
        buf[i] = v < 0 ? -s : s
      }
    }
    return buf
  }
}

// ---------------- Morceaux ----------------

async function douce(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('douce'))
  const chords = [[48, 52, 55, 60], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]]
  const arp = [0, 1, 2, 3, 2, 1, 2, 3]
  for (let i = 0; i < chords.length; i++) {
    const ch = chords[i]
    const st = i * 6.0
    for (const m of ch) { s.tone(st, 6.0, hz(m), 0.085, { attack: 1.2, release: 1.8, wave: PAD }); await s.pause() }
    s.tone(st, 2.8, hz(ch[0] - 12), 0.16, { attack: 0.02, release: 0.5 })
    s.tone(st + 3.0, 2.8, hz(ch[0] - 12), 0.14, { attack: 0.02, release: 0.5 })
    for (let k = 0; k < 16; k++) {
      s.tone(st + k * 0.375, 0.3, hz(ch[arp[k % 8]] + 12), k % 4 === 0 ? 0.075 : 0.05, { attack: 0.004, release: 0.9, decay: 4.5 })
    }
    await s.pause()
  }
  return s.finish()
}

async function energique(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('energique'))
  const beat = 0.5
  const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]]
  for (let i = 0; i < chords.length; i++) {
    const ch = chords[i]
    const st = i * 4.0
    for (const m of ch) s.tone(st, 4.0, hz(m), 0.035, { attack: 0.3, release: 0.6, wave: SAW })
    await s.pause()
    for (let e = 0; e < 16; e++) {          // basse en croches
      const t = st + (e * beat) / 2
      s.tone(t, 0.18, hz(ch[0] - 24), e % 2 === 0 ? 0.2 : 0.13, { attack: 0.005, release: 0.05, wave: SAW, decay: 7.0 })
    }
    for (let q = 0; q < 32; q++) {          // arpège en doubles croches
      s.tone(st + (q * beat) / 4, 0.1, hz(ch[q % 3] + 12 + (q % 8 >= 6 ? 12 : 0)), 0.035, { attack: 0.002, release: 0.25, decay: 9.0 })
    }
    await s.pause()
  }
  const bars = 8
  for (let b = 0; b < bars * 4; b++) {
    const t = b * beat
    s.kick(t, 0.5)
    s.hat(t + beat / 2, 0.08)
    if (b % 2 === 1) s.snare(t, 0.16)
    await s.pause()
  }
  return s.finish()
}

async function cinematique(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('cinematique'))
  const chords = [[50, 53, 57, 62], [46, 50, 53, 58], [41, 48, 53, 57], [48, 52, 55, 60]]
  const chordLen = 7.5
  for (let i = 0; i < chords.length; i++) {
    const ch = chords[i]
    const st = i * chordLen
    for (const m of ch) {
      s.tone(st, chordLen, hz(m) * 1.0025, 0.045, { attack: 2.5, release: 2.5, wave: SAW })
      s.tone(st, chordLen, hz(m) * 0.9975, 0.045, { attack: 2.5, release: 2.5, wave: SAW })
      await s.pause()
    }
    s.tone(st, chordLen, hz(ch[0] - 12), 0.09, { attack: 2.0, release: 2.5, wave: PAD })
    s.boom(st, 0.35)
    for (let k = 0; k < 4; k++) {            // notes aiguës éparses, façon piano
      s.tone(st + k * 1.875 + 0.94, 0.5, hz(ch[(k + 1) % 4] + 24), 0.045, { attack: 0.004, release: 2.5, decay: 2.2 })
    }
    await s.pause()
  }
  s.lowpass(2_200)
  await s.pause()
  return s.finish()
}

async function lofi(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('lofi'))
  const beat = 60.0 / 72
  const swing = (beat * 2) / 3
  const chords = [
    [50, 53, 57, 60, 64], [43, 53, 57, 59, 64],
    [48, 52, 55, 59, 62], [45, 52, 55, 60, 64],
  ]
  for (let i = 0; i < chords.length; i++) {
    const ch = chords[i]
    const st = i * beat * 8
    for (let bar = 0; bar < 2; bar++) {
      const b = st + bar * beat * 4
      for (const m of ch) {            // piano électrique : temps 1 et « et » du 2
        s.tone(b, 1.5, hz(m), 0.045, { attack: 0.01, release: 1.2, wave: EP, decay: 1.2 })
        s.tone(b + beat + swing, 1.0, hz(m), 0.03, { attack: 0.01, release: 1.0, wave: EP, decay: 1.6 })
      }
      await s.pause()
      s.tone(b, 0.8, hz(ch[0] - 12), 0.2, { attack: 0.01, release: 0.3, decay: 2.5 })
      s.tone(b + 2 * beat + swing, 0.6, hz(ch[0] - 12), 0.15, { attack: 0.01, release: 0.3, decay: 3.0 })
      s.kick(b, 0.32); s.kick(b + 2 * beat + swing, 0.25)
      s.snare(b + beat, 0.09, true); s.snare(b + 3 * beat, 0.09, true)
      for (let q = 0; q < 4; q++) { s.hat(b + q * beat, 0.03); s.hat(b + q * beat + swing, 0.022) }
      await s.pause()
    }
  }
  s.crackle(9.0, 0.03)
  s.lowpass(3_500)
  await s.pause()
  return s.finish()
}

/** Rock : accords de puissance saturés en croches, basse, batterie franche (Mi – Do – Sol – Ré). */
async function rock(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('rock'))
  const beat = 60.0 / 128
  const bar = beat * 4
  const roots = [40, 36, 43, 38]          // Mi2, Do2, Sol2, Ré2
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i]
    const s0 = i * bar * 2
    for (let e = 0; e < 16; e++) {                     // 2 mesures de croches « étouffées », accent sur les temps
      const t = s0 + (e * beat) / 2
      const last = i === 3 && e >= 12                  // fin de boucle : accord tenu
      const len = last ? beat * 2 : beat * 0.42
      if (last && e > 12) continue
      const amp = e % 2 === 0 ? 0.16 : 0.11
      for (const m of [r + 12, r + 19, r + 24]) {
        s.tone(t, len, hz(m), amp, { attack: 0.003, release: 0.06, wave: SAW, decay: last ? 0.8 : 5.0, target: s.guitar })
      }
      s.tone(t, beat * 0.45, hz(r), e % 2 === 0 ? 0.22 : 0.16, { attack: 0.004, release: 0.05, wave: SAW, decay: 4.0 })
      await s.pause()
    }
    for (let k = 0; k < 8; k++) {                      // petite mélodie aiguë sur la 2e mesure
      if (k % 2 === 1) s.tone(s0 + bar + (k * beat) / 2, beat * 0.4, hz(r + 31 + (k === 3 ? 2 : 0)), 0.035, { attack: 0.005, release: 0.2, decay: 3.0 })
    }
  }
  for (let b = 0; b < 32; b++) {
    const t = b * beat
    s.kick(t, b % 2 === 0 ? 0.55 : 0.35)
    if (b % 2 === 1) s.snare(t, 0.24)
    s.hat(t, 0.06); s.hat(t + beat / 2, 0.05)
    if (b % 4 === 3) s.kick(t + beat / 2, 0.3)
    await s.pause()
  }
  s.crash(0.0, 0.12)
  s.mixGuitar(3.5, 0.5)
  await s.pause()
  return s.finish()
}

/** Pop solaire : Do – Sol – Lam – Fa, mélodie accrocheuse, accords piqués sur les contretemps, claps. */
async function pop(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('pop'))
  const beat = 0.5
  const chords = [[60, 64, 67], [59, 62, 67], [57, 60, 64], [57, 60, 65]]
  const roots = [36, 43, 45, 41]
  for (let i = 0; i < 4; i++) {
    const st = i * beat * 8
    for (let e = 0; e < 16; e++) {
      const t = st + (e * beat) / 2
      // Basse : fondamentale / octave en croches.
      s.tone(t, beat * 0.4, hz(roots[i] + (e % 4 === 2 ? 12 : 0)), e % 2 === 0 ? 0.2 : 0.14, { attack: 0.004, release: 0.05, wave: SAW, decay: 6.0 })
      // Accords piqués sur les contretemps.
      if (e % 2 === 1) for (const m of chords[i]) s.tone(t, 0.12, hz(m), 0.04, { attack: 0.002, release: 0.15, wave: EP, decay: 9.0 })
    }
    for (const m of chords[i]) s.tone(st, beat * 8, hz(m - 12), 0.022, { attack: 0.4, release: 0.6, wave: PAD })
    await s.pause()
  }
  // Mélodie (temps, note, durée en temps) : un motif par accord, qui reste en tête.
  const hook: [number, number, number][] = [
    [0, 76, 0.5], [0.5, 79, 0.5], [1, 81, 0.5], [1.5, 79, 1], [3, 76, 0.5], [3.5, 74, 0.5], [4, 72, 1], [5.5, 74, 0.5], [6, 76, 1.5],
    [8, 74, 0.5], [8.5, 79, 0.5], [9, 83, 0.5], [9.5, 81, 1], [11, 79, 0.5], [11.5, 74, 0.5], [12, 71, 1], [13.5, 74, 0.5], [14, 79, 1.5],
    [16, 76, 0.5], [16.5, 81, 0.5], [17, 84, 0.5], [17.5, 83, 1], [19, 81, 0.5], [19.5, 79, 0.5], [20, 76, 1], [21.5, 79, 0.5], [22, 81, 1.5],
    [24, 77, 0.5], [24.5, 81, 0.5], [25, 84, 0.5], [25.5, 81, 0.5], [26, 79, 1], [27.5, 77, 0.5], [28, 76, 0.5], [28.5, 74, 0.5], [29, 72, 1], [30, 77, 0.5], [30.5, 74, 0.5], [31, 79, 1],
  ]
  for (const [b, m, l] of hook) {
    s.tone(b * beat, l * beat * 0.9, hz(m), 0.06, { attack: 0.004, release: 0.12, wave: EP, decay: 2.5 })
    s.tone(b * beat, l * beat * 0.9, hz(m + 12), 0.014, { attack: 0.004, release: 0.1, decay: 4.0 })
  }
  await s.pause()
  for (let b = 0; b < 32; b++) {
    const t = b * beat
    s.kick(t, 0.5)
    if (b % 2 === 1) s.clap(t, 0.32)
    s.hat(t + beat / 2, 0.09)
    s.hat(t + beat / 4, 0.03); s.hat(t + (3 * beat) / 4, 0.03)
    await s.pause()
  }
  s.crash(0.0, 0.09)
  return s.finish()
}

/** Électro : Lam – Fa – Do – Sol, nappes pompées au rythme de la grosse caisse, arpège, montée de caisse claire en fin de boucle. */
async function electro(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('electro'))
  const beat = 60.0 / 128
  const chords = [[57, 60, 64], [57, 60, 65], [55, 60, 64], [55, 59, 62]]
  const roots = [33, 29, 36, 31]
  for (let i = 0; i < 4; i++) {
    const st = i * beat * 8
    const ch = chords[i]
    for (const m of ch) {
      s.tone(st, beat * 8, hz(m) * 1.003, 0.05, { attack: 0.02, release: 0.1, wave: SAW, target: s.pad })
      s.tone(st, beat * 8, hz(m) * 0.997, 0.05, { attack: 0.02, release: 0.1, wave: SAW, target: s.pad })
    }
    await s.pause()
    for (let e = 0; e < 16; e++) {           // basse sur les contretemps (« pompe »)
      if (e % 2 === 1) s.tone(st + (e * beat) / 2, beat * 0.4, hz(roots[i] + 12), 0.24, { attack: 0.003, release: 0.04, wave: SAW, decay: 5.0 })
    }
    for (let q = 0; q < 32; q++) {           // arpège en doubles croches
      const m = [ch[0], ch[1], ch[2], ch[1] + 12, ch[2] + 12, ch[1] + 12, ch[2], ch[1]][q % 8] + 12
      s.tone(st + (q * beat) / 4, 0.08, hz(m), q % 4 === 0 ? 0.04 : 0.028, { attack: 0.002, release: 0.08, wave: SAW, decay: 14.0 })
    }
    await s.pause()
  }
  s.mixPumped(beat, 0.85, 0.9)
  await s.pause()
  for (let b = 0; b < 32; b++) {
    const t = b * beat
    s.kick(t, 0.55)
    if (b % 2 === 1) s.clap(t, 0.28)
    s.openHat(t + beat / 2, 0.07)
    s.hat(t + beat / 4, 0.03); s.hat(t + (3 * beat) / 4, 0.03)
    await s.pause()
  }
  // Montée : caisse claire en croches puis doubles croches, de plus en plus forte, sur la dernière mesure.
  for (let k = 0; k < 4; k++) s.snare((28 + k) * beat, 0.05 + 0.02 * k)
  for (let k = 0; k < 8; k++) s.snare(30 * beat + (k * beat) / 4, 0.1 + 0.02 * k)
  s.crash(0.0, 0.11)
  return s.finish()
}

/** Funk : Mim7 – La7, basse syncopée, guitare rythmique étouffée, coups de cuivres, batterie en doubles croches. */
async function funk(): Promise<Float32Array> {
  const s = new Synth(musicDurationMs('funk'))
  const beat = 60.0 / 112
  const sx = beat / 4                          // double croche
  const bar = beat * 4
  const chords = [[52, 55, 59, 62], [52, 55, 59, 62], [57, 61, 64, 67], [57, 61, 64, 67]]
  const roots = [28, 28, 33, 33]
  // Basse : position (en doubles croches), intervalle, volume.
  const bass: [number, number, number][] = [[0, 0, 0.26], [3, 0, 0.16], [6, 12, 0.2], [8, 0, 0.24], [10, 10, 0.16], [11, 12, 0.18], [14, 7, 0.2]]
  for (let i = 0; i < 8; i++) {
    const st = i * bar
    const c = Math.floor(i / 2) % 4
    for (const [p, iv, a] of bass) s.tone(st + p * sx, sx * 1.6, hz(roots[c] + iv), a, { attack: 0.003, release: 0.04, wave: SAW, decay: 5.5 })
    // Guitare : doubles croches étouffées, accents sur les contretemps des temps 2 et 4.
    for (let q = 0; q < 16; q++) {
      const accent = q === 6 || q === 14
      const amp = accent ? 0.13 : q % 2 === 1 ? 0.045 : 0.03
      for (const m of chords[c].slice(1)) s.tone(st + q * sx, accent ? sx * 0.9 : sx * 0.3, hz(m), amp, { attack: 0.002, release: 0.03, wave: SAW, decay: accent ? 8.0 : 30.0, target: s.guitar })
    }
    // Cuivres : coup court sur le « et » du 4 de chaque mesure paire, vers l'accord suivant.
    if (i % 2 === 1) {
      const next = chords[Math.floor(((i + 1) % 8) / 2) % 4]
      for (const m of next) {
        s.tone(st + 3.5 * beat, beat * 0.35, hz(m + 12) * 1.004, 0.035, { attack: 0.015, release: 0.08, wave: SAW })
        s.tone(st + 3.5 * beat, beat * 0.35, hz(m + 12) * 0.996, 0.035, { attack: 0.015, release: 0.08, wave: SAW })
      }
    }
    await s.pause()
    // Batterie.
    s.kick(st, 0.55); s.kick(st + 7 * sx, 0.38); s.kick(st + 10 * sx, 0.45)
    s.snare(st + beat, 0.26); s.snare(st + 3 * beat, 0.26)
    s.snare(st + 9 * sx, 0.04, true); s.snare(st + 15 * sx, 0.05, true)   // notes fantômes
    for (let q = 0; q < 16; q++) s.hat(st + q * sx, q % 2 === 0 ? 0.07 : 0.035)
    await s.pause()
  }
  s.mixGuitar(2.0, 0.55)
  return s.finish()
}

// ---------------- API publique ----------------

const cache = new Map<MusicTrackId, Promise<{ sampleRate: number; channels: Float32Array[] }>>()
const wavCache = new Map<MusicTrackId, Promise<Blob>>()

/**
 * Génère la boucle (mise en cache en mémoire par morceau). Mono comme la version Android :
 * un seul canal, valeurs dans [-1, 1]. Ne pas modifier les tableaux renvoyés (partagés).
 */
export function generateMusic(track: MusicTrackId): Promise<{ sampleRate: number; channels: Float32Array[] }> {
  let p = cache.get(track)
  if (!p) {
    p = (async () => {
      await yieldToUi()
      const pcm = track === 'douce' ? await douce()
        : track === 'energique' ? await energique()
        : track === 'cinematique' ? await cinematique()
        : track === 'lofi' ? await lofi()
        : track === 'pop' ? await pop()
        : track === 'electro' ? await electro()
        : track === 'funk' ? await funk()
        : await rock()
      return { sampleRate: SR, channels: [pcm] }
    })()
    p.catch(() => cache.delete(track))
    cache.set(track, p)
  }
  return p
}

/** Encode en WAV PCM 16 bits (même en-tête et même quantification que la version Android). */
function encodeWav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const ch = channels.length
  const frames = channels[0].length
  const dataBytes = frames * ch * 2
  const out = new ArrayBuffer(44 + dataBytes)
  const dv = new DataView(out)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE')
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true)
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * ch * 2, true)
  dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true)
  str(36, 'data'); dv.setUint32(40, dataBytes, true)
  const pcm = new Int16Array(out, 44, frames * ch)
  for (let i = 0, j = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const v = channels[c][i]
      pcm[j++] = Math.trunc((v < -1 ? -1 : v > 1 ? 1 : v) * 32767)
    }
  }
  return out
}

/** Pratique : la boucle en WAV 16 bits (Blob), pour un bouton « Écouter » (<audio>). */
export function musicWavBlob(track: MusicTrackId): Promise<Blob> {
  let p = wavCache.get(track)
  if (!p) {
    p = generateMusic(track).then(({ sampleRate, channels }) =>
      new Blob([encodeWav(channels, sampleRate)], { type: 'audio/wav' }))
    p.catch(() => wavCache.delete(track))
    wavCache.set(track, p)
  }
  return p
}
