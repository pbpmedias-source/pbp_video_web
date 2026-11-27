// Génériques du projet ouvert : style JT, photo d'arrière-plan, textes, durée, charte (portage de CardEditorScreen.kt).
import { useState } from 'react'
import type { CardStyle, EndCard, TitleCard } from '../../model/model'
import { CARD_STYLES, kitFor } from '../../model/model'
import { store, useApp } from '../../store/app'
import { mediaUrl } from '../../store/db'
import type { Ctx2D, KitColors } from '../../render/painter'
import { drawEndCard, drawTitleCard, kitColors } from '../../render/painter'
import { BottomSheet, Field, FilePickButton, MediaThumbnail, SheetAction, Slider, Switch, TopBar } from '../components/common'
import { PainterCanvas, useImageBitmap, useLogoUrl } from '../components/painted'
import { IcCheck } from '../icons'
import { useEffect } from 'react'

export function CardEditorScreen({ isTitle, onBack }: { isTitle: boolean; onBack: () => void }) {
  const project = useApp(s => s.project)
  const branding = useApp(s => s.branding)
  const title = project.titleCard, end = project.endCard
  const kit = kitFor(branding, project)
  const colors = kitColors(kit)
  const logoUrl = useLogoUrl(kit)
  const logo = useImageBitmap(logoUrl)
  const [bgUrl, setBgUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    if (!project.cardBackgroundMediaId) { setBgUrl(null); return }
    void mediaUrl(project.cardBackgroundMediaId).then(u => { if (alive) setBgUrl(u) })
    return () => { alive = false }
  }, [project.cardBackgroundMediaId])
  const background = useImageBitmap(bgUrl)
  const [kitMenu, setKitMenu] = useState(false)

  const render = (ctx: Ctx2D, style: CardStyle, w: number, h: number, k: KitColors) =>
    isTitle ? drawTitleCard(ctx, w, h, style, title, logo, background, k) : drawEndCard(ctx, w, h, style, end, logo, background, k)
  const deps = [title, end, logo, background, isTitle, colors.accent, colors.primary, colors.dark]

  const enabled = isTitle ? title.enabled : end.enabled
  const durationMs = isTitle ? title.durationMs : end.durationMs
  const setT = (c: Partial<TitleCard>) => store.setTitleCard({ ...title, ...c })
  const setE = (c: Partial<EndCard>) => store.setEndCard({ ...end, ...c })
  const styleInfo = CARD_STYLES.find(s => s.id === project.cardStyle)!

  return (
    <div className="screen">
      <TopBar wide title={isTitle ? 'Générique de début' : 'Générique de fin'} subtitle="Propre à ce projet · logo commun" onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col sticky" style={{ gap: 12 }}>
            <div className="frame16x9" style={{ background: 'var(--track)' }}>
              <PainterCanvas width={960} height={540} label="Aperçu du générique" deps={[...deps, project.cardStyle]}
                draw={ctx => render(ctx, project.cardStyle, 960, 540, colors)} />
            </div>
            <h2 className="title-sm">Style (appliqué aux deux génériques du projet)</h2>
            <div className="row" style={{ gap: 8, alignItems: 'stretch' }}>
              {CARD_STYLES.map(s => {
                const sel = project.cardStyle === s.id
                return (
                  <button key={s.id} onClick={() => store.setCardStyle(s.id)} aria-pressed={sel} className="grow"
                    style={{ flex: '1 1 0', border: 0, borderRadius: 12, padding: 6, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6,
                      background: sel ? 'var(--surface-high)' : 'var(--surface)', boxShadow: sel ? 'inset 0 0 0 2px var(--accent)' : 'none' }}>
                    <div style={{ position: 'relative', width: '100%', aspectRatio: '16/9', borderRadius: 6, overflow: 'hidden', background: 'var(--track)' }}>
                      <PainterCanvas width={320} height={180} deps={deps} draw={ctx => render(ctx, s.id, 320, 180, colors)}
                        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
                    </div>
                    <span className="label-md semi ellipsis">{s.label}</span>
                  </button>
                )
              })}
            </div>
            <p className="body-sm muted" style={{ margin: 0 }}>{styleInfo.description}</p>
          </section>

          <section className="col" style={{ gap: 12 }}>
            {/* Photo d'arrière-plan */}
            <div className="card" style={{ padding: 12, borderRadius: 14 }}>
              {project.cardBackgroundMediaId
                ? <MediaThumbnail mediaId={project.cardBackgroundMediaId} isVideo={false} width={72} height={44} radius={8} />
                : <div className="thumb" style={{ width: 72, height: 44, borderRadius: 8 }} />}
              <div className="col grow" style={{ gap: 0 }}>
                <span className="title-sm">Photo d'arrière-plan</span>
                <span className="body-sm muted">{project.cardBackgroundMediaId ? 'Utilisée pour le début et la fin' : 'Fond uni pour l\'instant'}</span>
              </div>
              <FilePickButton className="btn-text" accept="image/*" onFiles={f => void store.setCardBackground(f[0])}>
                {project.cardBackgroundMediaId ? 'Changer' : 'Choisir'}
              </FilePickButton>
            </div>
            {project.cardBackgroundMediaId && <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => void store.setCardBackground(null)}>Retirer la photo</button>}

            {/* Textes */}
            <div className="toggle-row" style={{ minHeight: 48 }}>
              <span className="grow">Afficher ce générique</span>
              <Switch label="Afficher ce générique" checked={enabled} onChange={v => (isTitle ? setT({ enabled: v }) : setE({ enabled: v }))} />
            </div>
            {isTitle ? (
              <>
                <TextField label="Étiquette (ex. REPORTAGE, À LA UNE)" value={title.tag} max={24} onChange={v => setT({ tag: v })} />
                <TextField label="Titre" value={title.title} max={60} onChange={v => setT({ title: v })} />
                <TextField label="Sous-titre" value={title.subtitle} max={80} onChange={v => setT({ subtitle: v })} />
                <div className="grid-2" style={{ gap: 8 }}>
                  <TextField label="Auteur" value={title.author} max={40} onChange={v => setT({ author: v })} />
                  <TextField label="Date" value={title.date} max={30} onChange={v => setT({ date: v })} />
                </div>
                <TextField label="Lieu (facultatif)" value={title.place} max={40} onChange={v => setT({ place: v })} />
              </>
            ) : (
              <>
                <TextField label="Étiquette (ex. À BIENTÔT, FIN)" value={end.tag} max={24} onChange={v => setE({ tag: v })} />
                <TextField label="Titre" value={end.title} max={60} onChange={v => setE({ title: v })} />
                <TextField label="Sous-titre" value={end.subtitle} max={80} onChange={v => setE({ subtitle: v })} />
                <Field label="Crédits" id="credits" helper="Une ligne par crédit, au format « Rôle : Nom »">
                  <textarea id="credits" className="textarea" rows={4} value={end.credits} onChange={e => setE({ credits: e.target.value.slice(0, 400) })} />
                </Field>
              </>
            )}
            <div className="col" style={{ gap: 0 }}>
              <span>Durée : {Math.round(durationMs / 1000)} s</span>
              <Slider label="Durée du générique" value={Math.round(durationMs / 1000)} min={2} max={8}
                onChange={v => (isTitle ? setT({ durationMs: v * 1000 }) : setE({ durationMs: v * 1000 }))} />
            </div>

            {/* Charte graphique (logo + couleurs, définie dans les Réglages généraux) */}
            <hr className="divider" />
            <h2 className="title-sm">Charte graphique de ce projet</h2>
            <button className="card" style={{ padding: 12, borderRadius: 14 }} onClick={() => setKitMenu(true)}>
              <div style={{ width: 48, height: 48, borderRadius: 10, background: kit.dark, display: 'grid', placeItems: 'center', flex: 'none' }}>
                {logoUrl && <img src={logoUrl} alt="" style={{ width: 38, height: 38, objectFit: 'contain' }} />}
              </div>
              <div className="col grow" style={{ gap: 4 }}>
                <span className="body-lg semi">{kit.name}</span>
                <div className="row" style={{ gap: 4 }}>
                  {[kit.accent, kit.primary, kit.dark].map((c, i) => <span key={i} style={{ width: 16, height: 16, borderRadius: 8, background: c }} />)}
                </div>
              </div>
              <span className="label-lg link">Changer</span>
            </button>
            <p className="body-sm muted" style={{ margin: 0 }}>
              Logo et couleurs se modifient dans Mes projets › Réglages généraux. Le logo en miniature se règle média par média, à côté des légendes.
            </p>
          </section>
        </div>
      </main>
      {kitMenu && (
        <BottomSheet onDismiss={() => setKitMenu(false)}>
          <h2 className="title-md" style={{ padding: '0 8px 8px' }}>Charte du projet</h2>
          {branding.kits.map(k => (
            <SheetAction key={k.id}
              icon={k.id === kit.id ? <IcCheck size={20} /> : <span style={{ width: 20 }} />}
              label={k.name + (k.id === branding.defaultKitId ? ' (par défaut)' : '')}
              onClick={() => { store.setProjectKit(k.id); setKitMenu(false) }} />
          ))}
        </BottomSheet>
      )}
    </div>
  )
}

function TextField({ label, value, max, onChange }: { label: string; value: string; max: number; onChange: (v: string) => void }) {
  const id = `f-${label.replace(/\W+/g, '-')}`
  return (
    <Field label={label} id={id}>
      <input id={id} className="input" value={value} onChange={e => onChange(e.target.value.slice(0, max))} />
    </Field>
  )
}
