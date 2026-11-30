// Réglages généraux : chartes graphiques, et édition d'une charte (portage de SettingsScreen.kt).
import { useEffect, useState } from 'react'
import type { BrandKit, EndCard, TitleCard } from '../../model/model'
import { defaultKit } from '../../model/model'
import { store, useApp } from '../../store/app'
import { putMedia, storageEstimate } from '../../store/db'
import { getRedactionConfig, looksLikeScriptUrl, pingRedaction, setRedactionConfig } from '../../automation/redaction'
import { dominantColors, drawCaptionPreview, drawEndCard, drawTitleCard, kitColors } from '../../render/painter'
import { Dialog, FilePickButton, Switch, TopBar } from '../components/common'
import { backupContents, createBackup, readBackupIndex, restoreBackup } from '../../store/backup'
import { PainterCanvas, useImageBitmap, useLogoUrl } from '../components/painted'
import { IcAdd, IcCheck, IcDelete, IcStar } from '../icons'
import { newProject } from '../../model/model'
import { drawCaption } from '../../render/painter'

const PRESETS = ['#FF8E0A', '#72037D', '#2A0630', '#0B2A5B', '#1565C0', '#0F7C7A', '#2E7D32', '#D7261E', '#C2185B', '#FFD400', '#111111', '#FFFFFF']
const parseHex = (s: string) => (/^#?[0-9a-fA-F]{6}$/.test(s.trim()) ? '#' + s.trim().replace('#', '').toUpperCase() : null)
function luminance(hex: string) {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
}

/** Réglages généraux : chartes graphiques (logo + couleurs), plusieurs configurations enregistrables. */
export function SettingsScreen({ onBack, onEditKit, onYouTube }: { onBack: () => void; onEditKit: (id: string) => void; onYouTube: () => void }) {
  const branding = useApp(s => s.branding)
  const [deleteFor, setDeleteFor] = useState<BrandKit | null>(null)
  return (
    <div className="screen">
      <TopBar title="Réglages généraux" subtitle="Chartes graphiques : logo et couleurs" onBack={onBack} />
      <main className="content">
        <p className="body-sm muted" style={{ margin: 0 }}>La charte par défaut s'applique aux nouveaux projets. Chaque projet peut en choisir une autre dans son générique.</p>
        {branding.kits.map(k => (
          <KitCard key={k.id} kit={k} isDefault={k.id === branding.defaultKitId} canDelete={branding.kits.length > 1}
            onEdit={() => onEditKit(k.id)} onDefault={() => store.setDefaultKit(k.id)} onDuplicate={() => store.duplicateKit(k.id)} onDelete={() => setDeleteFor(k)} />
        ))}
        <button className="btn lg block" onClick={() => onEditKit(store.newKit())}><IcAdd /> Nouvelle charte</button>
        <hr className="divider" style={{ margin: '12px 0 4px' }} />
        <RedactionCard />
        <BackupCard />
        <StorageCard />
        <button className="card" onClick={onYouTube}>
          <div className="icon-tile" style={{ width: 40, height: 40, background: '#2A3550', color: 'var(--link)' }}>▶</div>
          <div className="col grow" style={{ gap: 0 }}>
            <span className="body-lg semi">Compte YouTube</span>
            <span className="body-sm muted">ID client Google et connexion de la chaîne</span>
          </div>
          <span className="label-lg link">Ouvrir</span>
        </button>
      </main>
      {deleteFor && (
        <Dialog onDismiss={() => setDeleteFor(null)} title={`Supprimer la charte « ${deleteFor.name} » ?`}
          actions={<>
            <button className="btn-text" onClick={() => setDeleteFor(null)}>Annuler</button>
            <button className="btn-text danger" onClick={() => { store.deleteKit(deleteFor.id); setDeleteFor(null) }}>Supprimer</button>
          </>}>
          <p style={{ margin: 0 }}>Les projets qui l'utilisent passeront à la charte par défaut.</p>
        </Dialog>
      )}
    </div>
  )
}

function KitCard({ kit, isDefault, canDelete, onEdit, onDefault, onDuplicate, onDelete }: {
  kit: BrandKit; isDefault: boolean; canDelete: boolean; onEdit: () => void; onDefault: () => void; onDuplicate: () => void; onDelete: () => void
}) {
  const logoUrl = useLogoUrl(kit)
  return (
    <div className="card column" style={{ padding: 14, gap: 10, boxShadow: isDefault ? 'inset 0 0 0 2px var(--accent)' : 'none' }}>
      <div className="row" style={{ cursor: 'pointer' }} onClick={onEdit}>
        <div style={{ width: 52, height: 52, borderRadius: 12, background: kit.dark, display: 'grid', placeItems: 'center', flex: 'none' }}>
          {logoUrl && <img src={logoUrl} alt="" style={{ width: 40, height: 40, objectFit: 'contain' }} />}
        </div>
        <div className="col grow" style={{ gap: 0 }}>
          <span className="body-lg semi ellipsis">{kit.name}</span>
          <span className="body-sm muted">{kit.logoMediaId ? 'Logo personnalisé' : 'Logo PBP Médias'}</span>
        </div>
        {isDefault && <span className="badge" style={{ background: 'var(--surface-high)', color: 'var(--link)', fontWeight: 500 }}><IcStar size={12} /> Par défaut</span>}
      </div>
      <div className="row" style={{ gap: 8 }}>
        {([[kit.accent, 'Accent'], [kit.primary, 'Principale'], [kit.dark, 'Foncée']] as const).map(([c, l]) => (
          <div key={l} className="row grow" style={{ gap: 6 }}>
            <span style={{ width: 20, height: 20, borderRadius: 10, background: c, boxShadow: 'inset 0 0 0 1px var(--outline)', flex: 'none' }} />
            <div className="col" style={{ gap: 0 }}><span className="label-sm muted">{l}</span><span className="label-sm">{c.toUpperCase()}</span></div>
          </div>
        ))}
      </div>
      <div className="row wrap" style={{ gap: 4 }}>
        <button className="btn-text" onClick={onEdit}>Modifier</button>
        {!isDefault && <button className="btn-text" onClick={onDefault}>Par défaut</button>}
        <button className="btn-text" onClick={onDuplicate}>Dupliquer</button>
        <span className="spacer" />
        {canDelete && <button className="icon-btn muted" onClick={onDelete} aria-label={`Supprimer la charte ${kit.name}`}><IcDelete /></button>}
      </div>
    </div>
  )
}

const SAMPLE_TITLE: TitleCard = { enabled: true, tag: 'REPORTAGE', title: 'Titre du reportage', subtitle: 'Sous-titre du reportage', author: 'Un reportage de …', date: '26.11.2026', place: 'Lieu', durationMs: 5000 }
const SAMPLE_END: EndCard = newProject().endCard

export function KitEditorScreen({ kitId, onBack }: { kitId: string; onBack: () => void }) {
  const branding = useApp(s => s.branding)
  const kit = branding.kits.find(k => k.id === kitId)
  useEffect(() => { if (!kit) onBack() }, [kit, onBack])
  const logoUrl = useLogoUrl(kit ?? null)
  const logo = useImageBitmap(logoUrl)
  const [logoColors, setLogoColors] = useState<string[]>([])
  useEffect(() => { setLogoColors(logo ? dominantColors(logo) : []) }, [logo])
  if (!kit) return null
  const k = kitColors(kit)
  const deps = [kit.accent, kit.primary, kit.dark, logo]
  const save = (patch: Partial<BrandKit>) => store.saveKit({ ...kit, ...patch })
  const thumbs = [
    (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => drawTitleCard(ctx, 320, 180, 'FLASH_INFO', SAMPLE_TITLE, logo, null, k),
    (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => drawEndCard(ctx, 320, 180, 'MAGAZINE', SAMPLE_END, logo, null, k),
    (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => {
      // Légende sur fond gris neutre, comme sur Android.
      ctx.fillStyle = '#5F6B7A'; ctx.fillRect(0, 0, 320, 180)
      const c = new OffscreenCanvas(320, 180)
      drawCaption(c.getContext('2d')!, 320, 180, 'Prénom Nom', 'Fonction', k)
      ctx.drawImage(c, 0, 0)
    },
  ]
  void drawCaptionPreview

  return (
    <div className="screen">
      <TopBar wide title="Charte graphique" onBack={onBack} />
      <main className="content wide">
        <div className="split">
          <section className="col sticky" style={{ gap: 8 }}>
            {/* Aperçu : générique « Édition du soir », puis Flash info, Magazine (fin) et une légende. */}
            <div className="frame16x9" style={{ background: 'var(--track)' }}>
              <PainterCanvas width={640} height={360} label="Aperçu de la charte" deps={deps} draw={ctx => drawTitleCard(ctx, 640, 360, 'EDITION_SOIR', SAMPLE_TITLE, logo, null, k)} />
            </div>
            <div className="row" style={{ gap: 6 }}>
              {thumbs.map((d, i) => (
                <div key={i} className="grow" style={{ position: 'relative', aspectRatio: '16/9', borderRadius: 8, overflow: 'hidden', background: 'var(--track)' }}>
                  <PainterCanvas width={320} height={180} deps={deps} draw={d} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
                </div>
              ))}
            </div>
          </section>
          <section className="col" style={{ gap: 12 }}>
            <div className="field">
              <label htmlFor="kit-name">Nom de la charte</label>
              <input id="kit-name" className="input" value={kit.name} onChange={e => save({ name: e.target.value.slice(0, 40) })} />
            </div>
            <div className="card" style={{ padding: 12, borderRadius: 14 }}>
              <div style={{ width: 56, height: 56, borderRadius: 12, background: kit.dark, display: 'grid', placeItems: 'center', flex: 'none' }}>
                {logoUrl && <img src={logoUrl} alt="" style={{ width: 44, height: 44, objectFit: 'contain' }} />}
              </div>
              <div className="col grow" style={{ gap: 0 }}>
                <span className="title-sm">Logo</span>
                <span className="body-sm muted">{kit.logoMediaId ? 'Logo personnalisé' : 'PBP Médias (par défaut)'}</span>
              </div>
              <FilePickButton className="btn-text" accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onFiles={async f => { const id = await putMedia(f[0], f[0].name); save({ logoMediaId: id }) }}>Changer</FilePickButton>
            </div>
            {kit.logoMediaId && <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => save({ logoMediaId: null })}>Revenir au logo PBP Médias</button>}

            <h2 className="title-md">Couleurs</h2>
            {logoColors.length > 0 && <p className="body-sm muted" style={{ margin: 0 }}>Les premières pastilles sont les couleurs de votre logo.</p>}
            <ColorRow label="Accent" usage="Étiquettes, filets, barre des légendes" value={kit.accent} logoColors={logoColors} onChange={c => save({ accent: c })} />
            <ColorRow label="Principale" usage="Bandeaux de titre, nom dans les légendes" value={kit.primary} logoColors={logoColors} onChange={c => save({ primary: c })} />
            <ColorRow label="Foncée" usage="Panneau « Magazine », fond sans photo" value={kit.dark} logoColors={logoColors} onChange={c => save({ dark: c })} />
            <button className="btn-text" style={{ alignSelf: 'flex-start' }} onClick={() => { const d = defaultKit(); save({ accent: d.accent, primary: d.primary, dark: d.dark }) }}>Revenir aux couleurs PBP Médias</button>
            {branding.defaultKitId !== kit.id
              ? <button className="btn-outline block" onClick={() => store.setDefaultKit(kit.id)}>Utiliser par défaut pour les nouveaux projets</button>
              : <p className="body-sm muted" style={{ margin: 0 }}>Charte par défaut des nouveaux projets.</p>}
          </section>
        </div>
      </main>
    </div>
  )
}

/** Une couleur : pastille, code hexadécimal modifiable, et pastilles proposées (logo puis palette). */
function ColorRow({ label, usage, value, logoColors, onChange }: { label: string; usage: string; value: string; logoColors: string[]; onChange: (c: string) => void }) {
  const [text, setText] = useState(value.toUpperCase())
  useEffect(() => setText(value.toUpperCase()), [value])
  const invalid = parseHex(text) === null
  const swatches = Array.from(new Set([...logoColors, ...PRESETS].map(c => c.toUpperCase())))
  return (
    <div className="card column" style={{ padding: 12, gap: 8, borderRadius: 14 }}>
      <div className="row">
        <span style={{ width: 36, height: 36, borderRadius: 18, background: value, boxShadow: 'inset 0 0 0 1px var(--outline)', flex: 'none' }} />
        <div className="col grow" style={{ gap: 0 }}>
          <span className="title-sm">{label}</span>
          <span className="body-sm muted">{usage}</span>
        </div>
        <input className="input" aria-label={`Code couleur ${label}`} style={{ width: 118, borderColor: invalid ? 'var(--error)' : undefined, fontVariantNumeric: 'tabular-nums' }}
          value={text} onChange={e => { const t = e.target.value.slice(0, 7).toUpperCase(); setText(t); const h = parseHex(t); if (h) onChange(h) }} />
      </div>
      <div className="row" style={{ gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
        {swatches.map(c => {
          const sel = c === value.toUpperCase()
          return (
            <button key={c} onClick={() => onChange(c)} aria-label={`Choisir ${c}`} aria-pressed={sel}
              style={{ width: 36, height: 36, flex: 'none', borderRadius: 18, background: c, border: sel ? '3px solid var(--accent)' : '1px solid var(--outline)', display: 'grid', placeItems: 'center', color: luminance(c) > 0.5 ? '#000' : '#fff', padding: 0 }}>
              {sel && <IcCheck size={16} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Espace occupé par les projets dans le navigateur (médias copiés et vidéos exportées). */
const taille = (n: number) => (n >= 1e9 ? `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : `${Math.max(1, Math.round(n / 1e6))} Mo`)

/** Sauvegarde de tous les projets et chartes dans un fichier, et restauration (autre appareil, téléphone réinitialisé…). */
function BackupCard() {
  const [withExports, setWithExports] = useState(false)
  const [size, setSize] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [made, setMade] = useState<{ file: File; url: string } | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { let alive = true; void backupContents(withExports).then(c => { if (alive) setSize(c.size) }); return () => { alive = false } }, [withExports])
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url) }, [made])
  const create = async () => {
    setBusy('Préparation…'); setMessage(null)
    try {
      const r = await createBackup(withExports, (d, t) => setBusy(`Préparation ${d + 1}/${t}…`))
      setMade({ file: r.file, url: URL.createObjectURL(r.file) })
      setMessage({ ok: true, text: `Sauvegarde prête : ${r.projects} projet(s), ${taille(r.file.size)}.${r.missing ? ` ${r.missing} média(s) introuvable(s) dans l'appli, non inclus.` : ''} Téléchargez-la, ou partagez-la vers Google Drive.` })
    } catch (e) { setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(null) }
  }
  const share = async () => {
    if (!made) return
    try {
      if (navigator.canShare?.({ files: [made.file] })) await navigator.share({ files: [made.file], title: made.file.name })
      else setMessage({ ok: false, text: "Le partage de ce fichier n'est pas possible ici : utilisez « Télécharger »." })
    } catch (e) { if ((e as DOMException)?.name !== 'AbortError') setMessage({ ok: false, text: 'Partage impossible : utilisez « Télécharger ».' }) }
  }
  const restore = async (files: File[]) => {
    const f = files[0]
    if (!f) return
    setMessage(null)
    try {
      const { index } = await readBackupIndex(f)
      const existing = new Set(store.get().projects.map(p => p.id))
      const replaced = index.projects.filter(p => existing.has(p.id)).length
      const when = new Date(index.createdAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      if (!window.confirm(`Sauvegarde du ${when} : ${index.projects.length} projet(s).${replaced ? ` ${replaced} projet(s) déjà présent(s) seront remplacé(s) par la version de la sauvegarde.` : ''} Restaurer ?`)) return
      setBusy('Restauration…')
      const r = await restoreBackup(f, (d, t) => setBusy(`Restauration ${d + 1}/${t}…`))
      await store.reloadAfterRestore()
      setMessage({ ok: true, text: `${r.projects} projet(s) restauré(s)${r.kits ? `, ${r.kits} charte(s) ajoutée(s)` : ''}.` })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof DOMException && /quota/i.test(e.name + e.message) ? "Espace de stockage plein : libérez de la place puis réessayez." : e instanceof Error ? e.message : String(e) })
    } finally { setBusy(null) }
  }
  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-lg semi">Sauvegarde des projets</span>
      <span className="body-sm muted">
        Vos projets ne sont enregistrés que dans ce navigateur. Une sauvegarde (fichier « .monmontage » : projets, photos, vidéos, chartes) les met à l'abri
        et permet de les retrouver sur un autre appareil. Les clés et comptes (rédaction, YouTube, Google) ne sont pas inclus.
      </span>
      <div className="toggle-row">
        <div className="col grow" style={{ gap: 0 }}>
          <span className="body-md">Inclure les vidéos exportées</span>
          <span className="body-sm muted">Inutile en général : elles se refont en un appui.</span>
        </div>
        <Switch label="Inclure les vidéos exportées" checked={withExports} onChange={setWithExports} />
      </div>
      <button className="btn block" disabled={!!busy} onClick={() => void create()}>
        {busy?.startsWith('Prépar') ? busy : `Créer une sauvegarde${size !== null ? ` (environ ${taille(size)})` : ''}`}
      </button>
      {made && (
        <div className="grid-2">
          <a className="btn-outline" href={made.url} download={made.file.name} style={{ textDecoration: 'none' }}>Télécharger</a>
          <button className="btn-outline" onClick={() => void share()}>Partager (Drive…)</button>
        </div>
      )}
      <FilePickButton className="btn-outline block" accept="*/*" onFiles={f => void restore(f)}>
        {busy?.startsWith('Restaur') ? busy : 'Restaurer une sauvegarde'}
      </FilePickButton>
      {message && <div className={message.ok ? 'notice ok' : 'notice'}>{message.text}</div>}
    </div>
  )
}

function StorageCard() {
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null)
  useEffect(() => { void storageEstimate().then(setEst) }, [])
  if (!est || !est.quota) return null
  const pct = Math.min(100, (est.usage / est.quota) * 100)
  const mo = (n: number) => (n >= 1e9 ? `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : `${Math.round(n / 1e6)} Mo`)
  return (
    <div className="card column" style={{ gap: 8 }}>
      <div className="row"><span className="body-lg semi grow">Stockage de l'appli</span><span className="body-sm muted">{mo(est.usage)} / {mo(est.quota)}</span></div>
      <div className="progress"><div style={{ width: `${pct}%`, background: pct > 85 ? 'var(--error)' : undefined }} /></div>
      <span className="body-sm muted">Photos, vidéos et exports copiés dans le navigateur. Pour libérer de la place : supprimez les projets terminés (après avoir téléchargé ou publié leur vidéo).</span>
    </div>
  )
}

/** Rédaction automatique : adresse du programme Apps Script et clé partagée (voir automation/README.md). */
function RedactionCard() {
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void getRedactionConfig().then(c => { if (c) { setUrl(c.url); setSecret(c.secret) } }) }, [])
  const test = async () => {
    setBusy(true); setStatus(null)
    try {
      if (!looksLikeScriptUrl(url)) throw new Error("L'adresse doit ressembler à https://script.google.com/macros/s/…/exec")
      if (!secret.trim()) throw new Error('Collez la clé générée par creerCleAppli dans Apps Script.')
      await setRedactionConfig({ url, secret })
      const r = await pingRedaction({ url: url.trim(), secret: secret.trim() })
      const issues = [!r.claude && 'clé API Claude absente', !r.wordpress && 'WordPress non configuré (les articles iront seulement dans Drive)'].filter(Boolean)
      setStatus({ ok: r.claude, text: issues.length ? `Connecté, mais : ${issues.join(' ; ')}.` : 'Connecté : Claude et WordPress sont prêts.' })
    } catch (e) { setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(false) }
  }
  return (
    <div className="card column" style={{ gap: 10 }}>
      <span className="body-lg semi">Rédaction automatique</span>
      <span className="body-sm muted">Rédige l'article de la fiche avec Claude et crée le brouillon WordPress. Les clés secrètes restent dans votre programme Google Apps Script (guide : automation/README.md du dépôt).</span>
      <div className="field">
        <label htmlFor="redac-url">Adresse du programme (Application Web)</label>
        <input id="redac-url" className="input" placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={e => setUrl(e.target.value)} autoComplete="off" spellCheck={false} />
      </div>
      <div className="field">
        <label htmlFor="redac-secret">Clé de l'appli</label>
        <input id="redac-secret" className="input" type="password" value={secret} onChange={e => setSecret(e.target.value)} autoComplete="off" />
      </div>
      {status && <div className={`notice${status.ok ? ' ok' : ''}`}>{status.text}</div>}
      <button className="btn" style={{ alignSelf: 'flex-start' }} disabled={busy || !url.trim()} onClick={() => void test()}>{busy ? 'Test…' : 'Enregistrer et tester'}</button>
    </div>
  )
}
