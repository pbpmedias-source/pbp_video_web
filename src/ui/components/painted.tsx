// Aperçus dessinés par le moteur des génériques (Painter) : mêmes dessins que l'export.
import { useEffect, useRef, useState } from 'react'
import type { BrandKit } from '../../model/model'
import { mediaUrl } from '../../store/db'
import type { Ctx2D } from '../../render/painter'
import { loadCardFonts } from '../../render/painter'

/** Canvas qui se redessine quand `deps` changent, une fois les polices des génériques chargées. */
export function PainterCanvas({ width, height, draw, deps, label, className, style }: {
  width: number; height: number; draw: (ctx: Ctx2D) => void | Promise<void>; deps: unknown[]; label?: string
  className?: string; style?: React.CSSProperties
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      try { await loadCardFonts() } catch { /* polices du système à défaut */ }
      if (!alive || !ref.current) return
      const ctx = ref.current.getContext('2d')!
      await draw(ctx)
    }, 60) // petit délai : on ne redessine pas à chaque lettre tapée
    return () => { alive = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return <canvas ref={ref} width={width} height={height} className={className} style={style} role={label ? 'img' : undefined} aria-label={label} />
}

/** URL du logo d'une charte (logo importé, sinon logo PBP Médias fourni). */
export function useLogoUrl(kit: BrandKit | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const id = kit?.logoMediaId ?? null
  useEffect(() => {
    let alive = true
    if (!kit) { setUrl(null); return }
    if (!id) { setUrl(`${import.meta.env.BASE_URL}img/logo_pbp_medias.png`); return }
    void mediaUrl(id).then(u => { if (alive) setUrl(u ?? `${import.meta.env.BASE_URL}img/logo_pbp_medias.png`) })
    return () => { alive = false }
  }, [kit, id])
  return url
}

/** Image décodée (pour dessiner sur un canvas) à partir d'une URL ; null tant qu'elle n'est pas prête. */
export function useImageBitmap(url: string | null): ImageBitmap | null {
  const [bmp, setBmp] = useState<ImageBitmap | null>(null)
  useEffect(() => {
    let alive = true
    let made: ImageBitmap | null = null
    setBmp(null)
    if (!url) return
    fetch(url).then(r => r.blob()).then(b => createImageBitmap(b, { imageOrientation: 'from-image' })).then(b => {
      made = b
      if (alive) setBmp(b); else b.close()
    }).catch(() => { /* image illisible */ })
    return () => { alive = false; made?.close() }
  }, [url])
  return bmp
}
