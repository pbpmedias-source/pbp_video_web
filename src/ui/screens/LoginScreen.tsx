// Connexion : identifiant et mot de passe (comptes de la feuille « Mon Montage – Comptes » de l'owner, vérifiés par le
// programme Apps Script). L'adresse du programme arrive par le lien d'invitation ; elle peut aussi être saisie.
// L'owner peut aussi relier l'appareil avec la clé de l'appli (réglage historique).
import { useEffect, useState } from 'react'
import { store } from '../../store/app'
import { getServerUrl, looksLikeScriptUrl, pingRedaction, requestLogin, setRedactionConfig, setServerUrl } from '../../automation/redaction'
import { Field } from '../components/common'

export function LoginScreen() {
  const [server, setServer] = useState<string | null>(null)
  const [editServer, setEditServer] = useState(false)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ownerMode, setOwnerMode] = useState(false)
  const [secret, setSecret] = useState('')
  useEffect(() => { void getServerUrl().then(u => { setServer(u ?? ''); if (!u) setEditServer(true) }) }, [])

  const submit = async () => {
    setError(null)
    const url = (server ?? '').trim()
    if (!looksLikeScriptUrl(url)) { setError("Adresse du serveur invalide : utilisez le lien d'invitation envoyé par l'owner, ou collez l'adresse qui finit par /exec."); setEditServer(true); return }
    setBusy(true)
    try {
      await setServerUrl(url)
      if (ownerMode) {
        if (!secret.trim()) throw new Error("Collez la clé de l'appli (générée par creerCleAppli dans Apps Script).")
        await setRedactionConfig({ url, secret })
        await pingRedaction({ url, secret: secret.trim() })
        await store.loadAuth()
      } else {
        const r = await requestLogin(url, login.trim(), password)
        await store.setSession({ ...r, at: Date.now() })
      }
    } catch (e) {
      setError(e instanceof TypeError ? 'Serveur injoignable : vérifiez la connexion Internet.' : e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  return (
    <div className="screen">
      <main className="content" style={{ maxWidth: 440, margin: '0 auto', paddingTop: 'calc(48px + var(--safe-top))', gap: 14 }}>
        <div className="col" style={{ gap: 4, padding: '0 4px' }}>
          <h1 className="headline-md">Mon Montage</h1>
          <span className="body-md muted">PBP Médias · connectez-vous pour accéder à vos projets.</span>
        </div>
        <form className="card column" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); void submit() }}>
          {!ownerMode ? (
            <>
              <Field label="Identifiant" id="login-id">
                <input id="login-id" className="input" autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onChange={e => setLogin(e.target.value)} />
              </Field>
              <Field label="Mot de passe" id="login-pw">
                <input id="login-pw" className="input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
              </Field>
            </>
          ) : (
            <Field label="Clé de l'appli (owner)" id="login-secret" helper="Générée par creerCleAppli dans Apps Script : donne à cet appareil tous les droits de l'owner.">
              <input id="login-secret" className="input" type="password" autoComplete="off" value={secret} onChange={e => setSecret(e.target.value)} />
            </Field>
          )}
          {editServer && (
            <Field label="Adresse du serveur" id="login-server" helper="Contenue dans le lien d'invitation envoyé par l'owner (elle finit par /exec).">
              <input id="login-server" className="input" placeholder="https://script.google.com/macros/s/…/exec" autoComplete="off" spellCheck={false} value={server ?? ''} onChange={e => setServer(e.target.value)} />
            </Field>
          )}
          {error && <div className="notice">{error}</div>}
          <button className="btn lg block" type="submit" disabled={busy || server === null || (!ownerMode && (!login.trim() || !password))}>
            {busy ? 'Connexion…' : 'Se connecter'}
          </button>
        </form>
        <div className="col" style={{ gap: 2, alignItems: 'flex-start' }}>
          {!editServer && <button className="btn-text" onClick={() => setEditServer(true)}>Changer l'adresse du serveur</button>}
          <button className="btn-text" onClick={() => { setOwnerMode(!ownerMode); setError(null) }}>
            {ownerMode ? 'Se connecter avec un identifiant' : "Owner : relier cet appareil avec la clé de l'appli"}
          </button>
        </div>
        <p className="body-sm muted" style={{ margin: '0 4px' }}>
          Vos projets restent enregistrés sur cet appareil. Pas de compte ? Demandez à l'owner de vous en créer un.
        </p>
      </main>
    </div>
  )
}
