// Navigation de l'application (portage de MainActivity.kt) : un écran à la fois, sans bibliothèque de routage.
// Le bouton « Retour » du navigateur (ou du téléphone) revient à l'écran parent, comme le retour Android.
import { useCallback, useEffect, useRef, useState } from 'react'
import { store, useApp } from '../store/app'
import { connectedEmail } from '../youtube/auth'
import { resumePendingUploads } from '../youtube/upload'
import { cleanupTempRenders } from '../render/renderer'
import { ProjectsScreen, LibraryScreen } from './screens/ProjectsScreen'
import { HomeScreen, VideoScreen } from './screens/HomeScreen'
import { PublicationScreen } from './screens/PublicationScreen'
import { ClipEditScreen } from './screens/ClipEditScreen'
import { CardEditorScreen } from './screens/CardEditorScreen'
import { MusicScreen, TransitionsScreen } from './screens/MusicTransitionsScreens'
import { ExportScreen, PreviewScreen } from './screens/RenderScreens'
import { KitEditorScreen, SettingsScreen } from './screens/SettingsScreen'
import { ArticleScreen } from './screens/ArticleScreen'
import { SubtitlesScreen } from './screens/SubtitlesScreen'
import { LoginScreen } from './screens/LoginScreen'
import { AssistantScreen } from './screens/AssistantScreen'
import { YouTubeConnectScreen, YouTubePublishScreen, YouTubeUploadScreen } from './screens/YouTubeScreens'
import { useKeepAwake } from './components/keepAwake'
import { scheduleAuto, useAutoTranscription } from '../subtitles/auto'
import { subtitleSettings } from '../model/model'
import { useUploadState } from '../youtube/upload'

type Screen =
  | { name: 'projects' } | { name: 'library' } | { name: 'settings' } | { name: 'kitEditor'; kitId: string }
  | { name: 'home' } | { name: 'assistant' } | { name: 'editClip'; clipId: number; from?: Screen }
  | { name: 'titleCard'; from: Screen } | { name: 'endCard'; from: Screen }
  | { name: 'music' } | { name: 'transitions' } | { name: 'subtitles'; from?: Screen } | { name: 'article' } | { name: 'video' } | { name: 'publication' }
  | { name: 'preview'; from?: Screen } | { name: 'export' }
  | { name: 'youtubeConnect'; from?: Screen } | { name: 'youtubePublish' } | { name: 'youtubeUpload' }

const PROJECTS: Screen = { name: 'projects' }
const HOME: Screen = { name: 'home' }
const VIDEO: Screen = { name: 'video' }
const PUBLICATION: Screen = { name: 'publication' }
const ASSISTANT: Screen = { name: 'assistant' }

export function App() {
  const [screen, setScreenState] = useState<Screen>(PROJECTS)
  const screenRef = useRef(screen)
  const exportWorking = useApp(s => s.exportState.kind === 'working')
  // Écran gardé allumé pendant un export, un aperçu ou un envoi YouTube (la veille mettrait la page en pause).
  const previewWorking = useApp(s => s.previewState.kind === 'working')
  const openProjectId = useApp(s => s.project.id)
  const upload = useUploadState(openProjectId)
  const auto = useAutoTranscription()
  useKeepAwake(exportWorking || previewWorking || upload.kind === 'running' || upload.kind === 'waitingNetwork' || auto.status === 'running')
  // Transcription automatique des interviews : relancée quand les interviews du projet ouvert changent (ajout, type, découpe).
  const interviewsKey = useApp(st => {
    const p = st.project
    if (!p || !subtitleSettings(p).auto) return ''
    return p.id + JSON.stringify(p.clips.filter(c => c.type === 'INTERVIEW').map(c => [c.id, c.segments, c.subtitleRanges ?? null, !!c.subtitles?.length]))
  })
  useEffect(() => { if (interviewsKey) scheduleAuto() }, [interviewsKey])
  const exportWorkingRef = useRef(exportWorking); exportWorkingRef.current = exportWorking

  // Écrans ouverts depuis l'assistant : leur « Retour » ramène à l'assistant (jusqu'au retour à l'accueil du projet).
  const viaAssistant = useRef(false)
  const noteAssistant = (s: Screen) => {
    if (s.name === 'assistant') viaAssistant.current = true
    else if (s.name === 'home' || s.name === 'projects') viaAssistant.current = false
  }
  const setScreen = useCallback((s: Screen) => {
    noteAssistant(s)
    // Une entrée d'historique tant qu'on n'est pas sur l'écran d'accueil : le retour système reste dans l'appli.
    if (screenRef.current.name === 'projects' && s.name !== 'projects') {
      try { history.pushState({ monMontage: 1 }, '') } catch { /* sans importance */ }
    }
    screenRef.current = s
    setScreenState(s)
    window.scrollTo(0, 0)
  }, [])

  const goHome = () => setScreen(HOME)
  /** Retour depuis un écran du projet : l'assistant s'il l'a ouvert, sinon l'accueil du projet. */
  const goBack = () => setScreen(viaAssistant.current ? ASSISTANT : HOME)
  const goAssistant = () => setScreen(ASSISTANT)
  const goVideo = () => setScreen(VIDEO)
  const goPublication = () => setScreen(PUBLICATION)
  const startExport = () => { store.startExport(); setScreen({ name: 'export' }) }
  const startVerticalExport = () => { store.startExport(true); setScreen({ name: 'export' }) }
  const goProjects = () => { void store.closeProject(); setScreen(PROJECTS) }
  const goYouTube = () => setScreen(connectedEmail() ? { name: 'youtubePublish' } : { name: 'youtubeConnect' })
  /** Depuis la liste des projets : projet ouvert, puis publication (export d'abord s'il n'y en a pas). */
  const publishOpened = () => {
    if (store.get().project.lastExport) goYouTube()
    else { store.startExport(); setScreen({ name: 'export' }) }
  }

  /** Écran parent (retour système), comme le BackHandler Android. */
  const parentOf = (s: Screen): Screen | null => {
    switch (s.name) {
      case 'projects': return null
      case 'home': void store.closeProject(); return PROJECTS
      case 'titleCard': case 'endCard': return s.from
      case 'library': case 'settings': return PROJECTS
      case 'kitEditor': return { name: 'settings' }
      case 'youtubeConnect': return s.from ?? PUBLICATION
      case 'export': store.resetExportState(); return PUBLICATION
      case 'preview': return s.from ?? VIDEO
      case 'editClip': case 'subtitles': return s.from ?? VIDEO
      case 'music': case 'transitions': return VIDEO
      case 'youtubePublish': case 'youtubeUpload': return PUBLICATION
      case 'assistant': return HOME
      default: return viaAssistant.current ? ASSISTANT : HOME // article, vidéo, publication
    }
  }

  useEffect(() => {
    void cleanupTempRenders()
    void resumePendingUploads()
    const onPop = () => {
      const cur = screenRef.current
      if (cur.name === 'projects') return
      if (cur.name === 'export' && exportWorkingRef.current) {
        history.pushState({ monMontage: 1 }, '')
        store.toast("Export en cours : utilisez « Annuler » pour l'arrêter.")
        return
      }
      const parent = parentOf(cur)!
      noteAssistant(parent)
      screenRef.current = parent
      setScreenState(parent)
      if (parent.name !== 'projects') history.pushState({ monMontage: 1 }, '')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Retour à l'accueil depuis un écran : on consomme l'entrée d'historique pour ne pas la laisser traîner.
  useEffect(() => {
    if (screen.name === 'projects' && history.state?.monMontage) { try { history.back() } catch { /* */ } }
  }, [screen])

  // Pas encore connecté : écran de connexion (profil Owner ou Reporter).
  const role = useApp(st => st.role)
  const authReady = useApp(st => st.authReady)
  if (!authReady) return null
  if (!role) return <><LoginScreen /><Snackbar /></>

  const s = screen
  return (
    <>
      {s.name === 'projects' && <ProjectsScreen onOpen={goHome} onAssistant={goAssistant} onSettings={() => setScreen({ name: 'settings' })} onLibrary={() => setScreen({ name: 'library' })} onYouTube={publishOpened} />}
      {s.name === 'library' && <LibraryScreen onBack={() => setScreen(PROJECTS)} onOpen={goHome} onYouTube={publishOpened} />}
      {s.name === 'settings' && <SettingsScreen onBack={() => setScreen(PROJECTS)} onEditKit={id => setScreen({ name: 'kitEditor', kitId: id })} onYouTube={() => setScreen({ name: 'youtubeConnect', from: { name: 'settings' } })} />}
      {s.name === 'kitEditor' && <KitEditorScreen kitId={s.kitId} onBack={() => setScreen({ name: 'settings' })} />}
      {s.name === 'home' && <HomeScreen onArticle={() => setScreen({ name: 'article' })} onVideo={goVideo} onPublication={goPublication} onAssistant={goAssistant} onBack={goProjects} />}
      {s.name === 'assistant' && (
        <AssistantScreen
          onBack={goHome}
          onVideo={goVideo}
          onArticle={() => setScreen({ name: 'article' })}
          onEditClip={id => setScreen({ name: 'editClip', clipId: id, from: ASSISTANT })}
          onSubtitles={() => setScreen({ name: 'subtitles', from: ASSISTANT })}
          onPreview={() => setScreen({ name: 'preview', from: ASSISTANT })}
          onEditTitle={() => setScreen({ name: 'titleCard', from: ASSISTANT })}
          onEditEnd={() => setScreen({ name: 'endCard', from: ASSISTANT })}
        />
      )}
      {s.name === 'video' && (
        <VideoScreen
          onEditClip={id => setScreen({ name: 'editClip', clipId: id })}
          onEditTitle={() => setScreen({ name: 'titleCard', from: VIDEO })}
          onEditEnd={() => setScreen({ name: 'endCard', from: VIDEO })}
          onMusic={() => setScreen({ name: 'music' })}
          onTransitions={() => setScreen({ name: 'transitions' })}
          onSubtitles={() => setScreen({ name: 'subtitles' })}
          onPreview={() => setScreen({ name: 'preview', from: VIDEO })}
          onBack={goBack}
        />
      )}
      {s.name === 'publication' && (
        <PublicationScreen onBack={goBack} onArticle={() => setScreen({ name: 'article' })} onPreview={() => setScreen({ name: 'preview', from: PUBLICATION })}
          onExport={startExport} onExportVertical={startVerticalExport} onYouTube={goYouTube} onUploadProgress={() => setScreen({ name: 'youtubeUpload' })} />
      )}
      {s.name === 'editClip' && <ClipEditScreen clipId={s.clipId} onBack={() => setScreen(s.from ?? VIDEO)} />}
      {s.name === 'titleCard' && <CardEditorScreen isTitle onBack={() => setScreen(s.from)} />}
      {s.name === 'endCard' && <CardEditorScreen isTitle={false} onBack={() => setScreen(s.from)} />}
      {s.name === 'music' && <MusicScreen onBack={goVideo} />}
      {s.name === 'subtitles' && <SubtitlesScreen onBack={() => setScreen(s.from ?? VIDEO)} />}
      {s.name === 'article' && <ArticleScreen onBack={goBack} />}
      {s.name === 'transitions' && <TransitionsScreen onBack={goVideo} onPreview={() => setScreen({ name: 'preview', from: VIDEO })} />}
      {s.name === 'preview' && <PreviewScreen onBack={() => setScreen(s.from ?? VIDEO)} onExport={startExport} />}
      {s.name === 'export' && <ExportScreen onBack={() => { store.resetExportState(); goPublication() }} onYouTube={goYouTube} />}
      {s.name === 'youtubeConnect' && <YouTubeConnectScreen onBack={() => setScreen(s.from ?? PUBLICATION)} onConnected={() => setScreen(s.from?.name === 'settings' ? s.from : { name: 'youtubePublish' })} />}
      {s.name === 'youtubePublish' && <YouTubePublishScreen onBack={goPublication} onChangeAccount={() => setScreen({ name: 'youtubeConnect' })} onPublished={() => setScreen({ name: 'youtubeUpload' })} />}
      {s.name === 'youtubeUpload' && <YouTubeUploadScreen onBack={goPublication} onRetry={() => setScreen({ name: 'youtubePublish' })} />}
      <Snackbar />
    </>
  )
}

/** Message bref en bas de l'écran (équivalent du Toast Android). */
function Snackbar() {
  const message = useApp(s => s.message)
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => store.clearMessage(), message.text.length > 90 ? 12000 : message.action ? 7000 : 4000)
    return () => clearTimeout(t)
  }, [message])
  if (!message) return null
  return (
    <div className="snackbar" role="status" key={message.id} onClick={() => store.clearMessage()}>
      <span>{message.text}</span>
      {message.action && (
        <button className="snackbar-action" onClick={e => { e.stopPropagation(); message.action!.run(); store.clearMessage() }}>{message.action.label}</button>
      )}
    </div>
  )
}
