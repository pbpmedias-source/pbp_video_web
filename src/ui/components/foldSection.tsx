// Section repliable (écran Article) : un en-tête cliquable (titre + résumé d'une ligne) et son contenu,
// affiché seulement quand la section est ouverte. Les sections ouvertes sont mémorisées sur l'appareil.
import type { ReactNode } from 'react'
import { useState } from 'react'
import { IcDown } from '../icons'

export function FoldSection({ id, title, summary, open, onToggle, accent, children }: {
  id: string
  title: string
  /** Résumé affiché sous le titre quand la section est fermée (ex. « 4 photos · vidéo YouTube »). */
  summary?: ReactNode
  open: boolean
  onToggle: () => void
  /** Bordure de couleur d'accent (section qui demande une action). */
  accent?: boolean
  children: ReactNode
}) {
  return (
    <section className={`fold${open ? ' open' : ''}${accent ? ' accent' : ''}`}>
      <button className="fold-head" aria-expanded={open} aria-controls={`fold-${id}`} onClick={onToggle}>
        <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
          <span className="title-md">{title}</span>
          {!open && summary && <span className="body-sm muted fold-summary">{summary}</span>}
        </span>
        <span className="fold-chevron" aria-hidden="true"><IcDown size={22} /></span>
      </button>
      {open && <div id={`fold-${id}`} className="fold-body">{children}</div>}
    </section>
  )
}

const STORAGE_KEY = 'monmontage.article.sections'

function readSaved(): Record<string, string[]> {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, string[]> } catch { return {} }
}

/**
 * Sections ouvertes, mémorisées sur l'appareil pour chaque « mode » de l'écran (fiche avant rédaction, article rédigé) ;
 * à défaut, celles indiquées.
 */
export function useFoldState(mode: string, defaults: string[]) {
  const [saved, setSaved] = useState<Record<string, string[]>>(readSaved)
  const current = new Set(saved[mode] ?? defaults)
  const save = (next: Set<string>) => {
    const all = { ...saved, [mode]: [...next] }
    setSaved(all)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)) } catch { /* stockage indisponible */ }
  }
  return {
    isOpen: (id: string) => current.has(id),
    toggle: (id: string) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); save(next) },
    /** Ouvre des sections (ex. champ obligatoire vide dans une section fermée). */
    reveal: (ids: string[]) => { const next = new Set(current); ids.forEach(i => next.add(i)); save(next) },
    setAll: (ids: string[]) => save(new Set(ids)),
  }
}
