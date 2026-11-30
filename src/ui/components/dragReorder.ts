// Réordonner une liste par glisser-déposer, au doigt comme à la souris : on maintient la poignée d'une ligne et on la
// déplace ; les autres lignes s'écartent pour montrer la place, la liste défile toute seule près des bords de l'écran.
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { useEffect, useRef, useState } from 'react'

interface DragState { from: number; to: number; dy: number }
interface Session {
  from: number; to: number; pointerId: number; startY: number; lastY: number
  rects: DOMRect[]; shift: number; scroller: HTMLElement; startScroll: number; raf: number
}

/** Premier parent qui défile (sinon la page). */
function scrollParent(el: HTMLElement | null): HTMLElement {
  for (let e = el?.parentElement; e; e = e.parentElement) {
    const oy = getComputedStyle(e).overflowY
    if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight) return e
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement
}

export function useDragReorder(onMove: (from: number, to: number) => void) {
  const rows = useRef<(HTMLElement | null)[]>([])
  const session = useRef<Session | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  useEffect(() => () => { if (session.current) cancelAnimationFrame(session.current.raf) }, [])

  /** Place visée d'après la position du centre de la ligne déplacée (repère de départ, défilement compris). */
  const update = () => {
    const s = session.current
    if (!s) return
    const dy = s.lastY - s.startY + (s.scroller.scrollTop - s.startScroll)
    const r = s.rects[s.from]
    const center = r.top + r.height / 2 + dy
    let to = s.from
    for (let i = 0; i < s.from; i++) if (center < s.rects[i].top + s.rects[i].height / 2) { to = i; break }
    if (to === s.from) for (let i = s.rects.length - 1; i > s.from; i--) if (center > s.rects[i].top + s.rects[i].height / 2) { to = i; break }
    s.to = to
    setDrag({ from: s.from, to, dy })
  }

  /** Défilement automatique quand le doigt approche du haut ou du bas de l'écran. */
  const tick = () => {
    const s = session.current
    if (!s) return
    const box = s.scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : s.scroller.getBoundingClientRect()
    const edge = 72
    const speed = s.lastY < box.top + edge ? -Math.ceil((box.top + edge - s.lastY) / 6) : s.lastY > box.bottom - edge ? Math.ceil((s.lastY - (box.bottom - edge)) / 6) : 0
    if (speed) { s.scroller.scrollTop += speed; update() }
    s.raf = requestAnimationFrame(tick)
  }

  const end = (commit: boolean) => {
    const s = session.current
    if (!s) return
    cancelAnimationFrame(s.raf)
    session.current = null
    setDrag(null)
    if (commit && s.to !== s.from) onMove(s.from, s.to)
  }

  /** À poser sur la poignée de la ligne `index`. */
  const handleProps = (index: number) => ({
    style: { touchAction: 'none', cursor: drag ? 'grabbing' : 'grab' } as CSSProperties,
    onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || session.current) return
      e.preventDefault(); e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      const rects = rows.current.map(r => r?.getBoundingClientRect() ?? new DOMRect())
      const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 8
      const scroller = scrollParent(rows.current[index])
      session.current = { from: index, to: index, pointerId: e.pointerId, startY: e.clientY, lastY: e.clientY, rects, shift: rects[index].height + gap, scroller, startScroll: scroller.scrollTop, raf: 0 }
      session.current.raf = requestAnimationFrame(tick)
      navigator.vibrate?.(10)
      setDrag({ from: index, to: index, dy: 0 })
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const s = session.current
      if (!s || e.pointerId !== s.pointerId) return
      s.lastY = e.clientY
      update()
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
  })

  /** Style de la ligne `index` pendant le déplacement (ligne soulevée, ou décalée pour faire de la place). */
  const rowStyle = (index: number): CSSProperties | undefined => {
    if (!drag) return undefined
    const s = session.current
    const shift = s?.shift ?? 0
    if (index === drag.from) {
      return { transform: `translateY(${drag.dy}px) scale(1.02)`, zIndex: 5, position: 'relative', boxShadow: '0 10px 28px rgba(0,0,0,.45)', transition: 'box-shadow .15s' }
    }
    let y = 0
    if (drag.from < drag.to && index > drag.from && index <= drag.to) y = -shift
    if (drag.to < drag.from && index >= drag.to && index < drag.from) y = shift
    return { transform: y ? `translateY(${y}px)` : undefined, transition: 'transform .15s ease' }
  }

  const rowRef = (index: number) => (el: HTMLElement | null) => { rows.current[index] = el }
  return { handleProps, rowStyle, rowRef, dragging: drag !== null }
}
