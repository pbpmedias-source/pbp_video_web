# Mon Montage — version web (PBP Médias) : contexte pour Claude Code

Portage web de l'appli Android du dépôt `pbpmedias-source/pbp_video` (lire son CLAUDE.md pour le métier) :
mêmes fonctionnalités, même design (thème sombre, couleurs de ui/theme/Theme.kt), conçu d'abord pour le téléphone.
Tout tourne dans le navigateur (aucun serveur). Publié sur GitHub Pages par `.github/workflows/deploy.yml`.

- Langue : interface et commentaires **en français**. Expliquer les changements simplement, lister tous les fichiers touchés.
- Pile : Vite 5, React 18, TypeScript strict, WebCodecs, mp4-muxer 5.2.1, mp4box 0.5.3. `npm run build` = tsc + vite.
- Médias copiés dans IndexedDB (`store/db.ts`) et désignés par `mediaId` (pas d'URI comme sur Android).
- `store/app.ts` = MontageViewModel (autosave 400 ms). Navigation dans `ui/App.tsx` (bouton retour = écran parent).
- Rendu (`render/renderer.ts`) : timeline (`timeline.ts`) → images composées sur canvas (échelle « fit », zoom,
  légendes, logo, fondu) → VideoEncoder H.264 → mp4-muxer ; son mixé à 48 kHz (voix des interviews + musique et
  sa courbe `MusicEnvelope`), AAC si disponible sinon Opus. Vidéos lues image par image avec WebCodecs (`media.ts`,
  table d'échantillons lue avec mp4box, rotation gérée), repli sur `<video>`.
- Propres au web : cadrage par média (`Clip.framing`, `framedRect` dans model.ts, partagé aperçu/export) et vitesse des
  vidéos (`Clip.speed`, durées montées = source / vitesse ; son étiré sans changer la hauteur : `render/timeStretch.ts`, WSOLA).
- Import des photos (montage et galerie) : `stableCopy` → `identifyMedia` (signature) → `usableImage` (HEIC converti en
  JPEG par `heic-to` 1.6.7, LGPL, chargé à la demande, morceau séparé de 3 Mo). Sur Android, choix Galerie / Fichiers du
  téléphone ; chaque refus affiché avec sa raison (`describeImportError`, exporté par store/app.ts).
- Ménage des médias (`collectGarbage`, db.ts) : tout média référencé doit y figurer (clips, musique, fond, export,
  logos, **galerie de la fiche**). Photo de galerie absente localement : retéléchargée depuis Drive (`downloadGalleryPhoto`) ;
  `missingPublishedPhotos`/`recoverPublishedPhotos` proposent de récupérer celles de l'article publié.
- Son d'ambiance des illustrations (`Clip.ambience`, absent = 15 %, `clipSourceVolume`) mixé sous la musique.
- Génériques/cartons/légendes : `render/painter.ts` (port fidèle de Painter.kt, maquette 960×540 × s).
- Fiche article (`article/brief.ts`, `ui/screens/ArticleScreen.tsx`) : infos pour l'article WordPress rédigé par IA,
  pré-remplies depuis le projet ; envoi Drive (`google/drive.ts`, scope drive.file, dossier « Mon Montage – Articles »,
  .json schéma `monmontage.article/1` statut `a_rediger` + Google Doc). Rédaction auto : `automation/apps-script/Code.gs` (Apps Script : fiche → Claude Opus 5.5 en JSON imposé → Google Doc
  + brouillon WordPress REST, galerie (photos JPEG 2048 px dans Drive → médiathèque WP, légendes/alt par Claude vision,
  bloc wp:gallery en fin d'article, 1re = featured_media) ; secrets en propriétés du script) appelé par `src/automation/redaction.ts` (URL + clé partagée).
- Corrections : empreintes `article/signatures.ts` (ExportInfo/YouTubeInfo.signature, redaction.signature) ;
  `runVideoUpdate` (pipeline.ts) + action Apps Script `maj_video` ; mise à jour WordPress sans changer le statut.
- Modification à la main : `ui/screens/ArticleEditScreen.tsx` (format texte ↔ HTML : `article/textFormat.ts`), `runRepublish`
  → action Apps Script `republier` (`processManual_`, sans Claude). Le programme renvoie `article` + `state` (fiche.redaction :
  wp_post_id, doc_id, wp_media, yt_base_description, article) ; l'appli les garde (`redaction.state`) et les remet dans la
  fiche (`briefJson`) et dans chaque requête, sinon un renvoi de la fiche les effaçait (article WordPress recréé).
- Médias après rédaction : `runMediaUpdate` (export/YouTube si besoin → fiche Drive → `republier` avec le texte gardé et
  `oldVideoId`, ancienne vidéo privée). Empreintes séparées `redaction.textSig` (texte de la fiche → nouvelle rédaction) et
  `mediaSig` (galerie, crédit, vidéo intégrée). Légendes rattachées aux photos par `fichier_id` (`alignCaptions_`),
  `captionPhotos_` ne légende que les nouvelles ; `yt_video_id` dans l'état (description d'origine propre à chaque vidéo).
- YouTube : Google Identity Services (client OAuth « Application Web », ID collé dans l'appli), envoi reprenable 8 Mo.
- Vérifier sur navigateur réel (Playwright) : Chromium Linux n'encode pas l'AAC (repli Opus attendu).
