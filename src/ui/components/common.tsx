// Composants partagés (équivalent de ui/components/Components.kt + éléments Material 3 utilisés).
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ClipType } from '../../model/model'
import { CLIP_TYPE_LABEL } from '../../model/model'
import { useApp } from '../../store/app'
import { getMedia } from '../../store/db'
import { thumbnail } from '../../render/media'
import { IcBack } from '../icons'

/** Étiquette colorée du type de média (fond / texte de AppColors.tagColors). */
export const TAG_COLORS: Record<ClipType, [string, string]> = {
  PHOTO: ['#3A2C1A', '#F2C48D'],
  ILLUSTRATION: ['#8FB4FF', '#0B1426'],
  INTERVIEW: ['#FF9F6E', '#2A1206'],
  CARTON: ['#7FD1B9', '#0B1F18'],
}
/** Couleur du bloc de chaque type dans les frises (null = générique). */
export const blockColor = (type: ClipType | null) =>
  type === null ? '#22324F' : type === 'PHOTO' ? '#3A2C1A' : type === 'ILLUSTRATION' ? '#2A3550' : type === 'INTERVIEW' ? '#5A3422' : '#1E3A33'

export function TypeTag({ type, selected = true, onClick }: { type: ClipType; selected?: boolean; onClick?: () => void }) {
  const [bg, fg] = TAG_COLORS[type]
  const label = type === 'PHOTO' ? 'PHOTO' : CLIP_TYPE_LABEL[type]
  const style = selected ? { background: bg, color: fg } : undefined
  if (onClick) {
    return (
      <button type="button" className={`type-tag${selected ? ' sel' : ''}`} style={style} onClick={e => { e.stopPropagation(); onClick() }} aria-pressed={selected}>
        {label}
      </button>
    )
  }
  return <span className={`type-tag${selected ? ' sel' : ''}`} style={style}>{label}</span>
}

export function IconTile({ icon, bg, tint, size = 40 }: { icon: ReactNode; bg: string; tint: string; size?: number }) {
  return <div className="icon-tile" style={{ width: size, height: size, background: bg, color: tint }}>{icon}</div>
}

export const DurationBadge = ({ text }: { text: string }) => <span className="duration-badge">{text}</span>

/** Miniature chargée en arrière-plan depuis le stockage local. */
export function MediaThumbnail({ mediaId, isVideo, width, height, children, radius = 10 }: { mediaId: string; isVideo: boolean; width: number | string; height: number | string; children?: ReactNode; radius?: number }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const epoch = useApp(s => s.mediaEpoch)
  useEffect(() => {
    let alive = true
    setSrc(null); setFailed(false)
    if (!mediaId) return
    thumbnail(mediaId, () => getMedia(mediaId), isVideo).then(s => { if (alive) { setSrc(s); setFailed(!s) } })
    return () => { alive = false }
  }, [mediaId, isVideo, epoch])
  return (
    <div className="thumb" style={{ width, height, borderRadius: radius }}>
      {src ? <img src={src} alt="" /> : <span>{isVideo ? 'Vidéo' : 'Photo'}</span>}
      {children}
    </div>
  )
}

/** Barre du haut avec retour, titres et actions. */
export function TopBar({ title, subtitle, onBack, backLabel = 'Retour', actions, onTitleClick, titleLabel, wide }: {
  title: ReactNode; subtitle?: ReactNode; onBack?: () => void; backLabel?: string; actions?: ReactNode
  onTitleClick?: () => void; titleLabel?: string; wide?: boolean
}) {
  return (
    <header className={`topbar${wide ? ' wide' : ''}`}>
      <div className="topbar-inner">
        {onBack && <button className="icon-btn" onClick={onBack} aria-label={backLabel} title={backLabel}><IcBack /></button>}
        <div
          className={`titles${onTitleClick ? ' clickable' : ''}`}
          onClick={onTitleClick}
          role={onTitleClick ? 'button' : undefined}
          tabIndex={onTitleClick ? 0 : undefined}
          aria-label={titleLabel}
          onKeyDown={e => { if (onTitleClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onTitleClick() } }}
        >
          <span className="title-lg ellipsis">{title}</span>
          {subtitle && <span className="body-sm muted ellipsis">{subtitle}</span>}
        </div>
        {actions && <div className="topbar-actions">{actions}</div>}
      </div>
    </header>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} aria-label={label} />
      <span />
    </label>
  )
}

export function Slider({ value, min, max, step = 1, onChange, label, onCommit }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; label: string; onCommit?: (v: number) => void }) {
  const pct = ((value - min) / (max - min || 1)) * 100
  return (
    <input
      type="range" className="slider" min={min} max={max} step={step} value={value} aria-label={label}
      style={{ ['--pct' as string]: `${pct}%` }}
      onChange={e => onChange(Number(e.target.value))}
      onPointerUp={e => onCommit?.(Number((e.target as HTMLInputElement).value))}
      onKeyUp={e => onCommit?.(Number((e.target as HTMLInputElement).value))}
    />
  )
}

export function Progress({ value }: { value: number | null }) {
  return (
    <div className={`progress${value === null ? ' indeterminate' : ''}`} role="progressbar" aria-valuenow={value ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${value ?? 0}%` }} />
    </div>
  )
}

/** Boîte de dialogue modale (AlertDialog). Échap ou clic à côté = fermer. */
export function Dialog({ onDismiss, icon, title, children, actions }: { onDismiss: () => void; icon?: ReactNode; title?: ReactNode; children?: ReactNode; actions: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onDismiss() }
    window.addEventListener('keydown', onKey)
    ref.current?.querySelector<HTMLElement>('input, textarea, button')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onDismiss])
  return (
    <div className="scrim" onClick={onDismiss}>
      <div className="dialog" role="dialog" aria-modal="true" ref={ref} onClick={e => e.stopPropagation()}>
        {icon && <div className="dialog-icon">{icon}</div>}
        {title && <h2 className={icon ? 'center' : undefined}>{title}</h2>}
        {children}
        <div className="actions">{actions}</div>
      </div>
    </div>
  )
}

/** Feuille du bas (ModalBottomSheet) ; centrée sur grand écran. */
export function BottomSheet({ onDismiss, children }: { onDismiss: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onDismiss() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDismiss])
  return (
    <div className="scrim sheet" onClick={onDismiss}>
      <div className="sheet-body" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
        <div className="sheet-handle" />
        {children}
      </div>
    </div>
  )
}

export function SheetAction({ icon, label, danger, onClick }: { icon: ReactNode; label: string; danger?: boolean; onClick: () => void }) {
  return <button className={`sheet-action${danger ? ' danger' : ''}`} onClick={onClick}>{icon}<span>{label}</span></button>
}

/** Boîte de dialogue « Renommer le projet ». */
export function RenameDialog({ current, onDismiss, onConfirm, title = 'Renommer le projet' }: { current: string; onDismiss: () => void; onConfirm: (name: string) => void; title?: string }) {
  const [text, setText] = useState(current)
  const submit = () => { if (text.trim()) onConfirm(text.trim()) }
  return (
    <Dialog
      onDismiss={onDismiss}
      title={title}
      actions={<>
        <button className="btn-text" onClick={onDismiss}>Annuler</button>
        <button className="btn-text" onClick={submit}>Renommer</button>
      </>}
    >
      <form className="field" onSubmit={e => { e.preventDefault(); submit() }}>
        <label htmlFor="rename-input">Nom</label>
        <input id="rename-input" className="input" value={text} maxLength={80} onChange={e => setText(e.target.value)} autoFocus />
      </form>
    </Dialog>
  )
}

/** Bouton qui ouvre le sélecteur de fichiers du système. */
export function FilePickButton({ accept, multiple, onFiles, className, children, ariaLabel }: { accept: string; multiple?: boolean; onFiles: (files: File[]) => void; className: string; children: ReactNode; ariaLabel?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className={className} onClick={() => ref.current?.click()} aria-label={ariaLabel}>{children}</button>
      <input
        ref={ref} type="file" accept={accept} multiple={multiple} hidden
        onChange={e => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) onFiles(f) }}
      />
    </>
  )
}

export function Field({ label, children, helper, id }: { label: string; children: ReactNode; helper?: ReactNode; id?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {helper && <span className="helper">{helper}</span>}
    </div>
  )
}

/** Durée relative comme sur Android (« il y a 5 min », « le 3 novembre »). */
export function relative(time: number): string {
  const diff = Date.now() - time
  if (diff < 60_000) return "à l'instant"
  if (diff < 3_600_000) return `il y a ${Math.floor(diff / 60_000)} min`
  if (diff < 86_400_000) return `il y a ${Math.floor(diff / 3_600_000)} h`
  return 'le ' + new Date(time).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
}

/** Garde à jour une valeur qui dépend du temps (rafraîchit les « il y a … »). */
export function useNow(intervalMs = 30000) {
  const [, set] = useState(0)
  useEffect(() => { const t = setInterval(() => set(x => x + 1), intervalMs); return () => clearInterval(t) }, [intervalMs])
}
