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
- Annulation : découpe d'une vidéo (VideoTrimEditor, piles annuler/rétablir en `useRef`, 40 pas) ; message en bas d'écran
  avec bouton (`store.toast(text, { label, run })`) après scinder / supprimer un segment / retirer une séquence (`removeClip`).
- Liste des projets triée par date de création (récent en haut, `refreshProjects`), Bibliothèque « créés récemment » par défaut.
- Logo en miniature (bas à droite) activé d'office pour une vidéo Interview (`newClip` à l'import, `setClipType`), `Clip.logoAuto`
  pour le retirer au retour en Illustration ; réglage à la main = `logoAuto: false`.
- Ordre des séquences : poignée ⠿ + glisser-déposer (`ui/components/dragReorder.ts`, événements pointeur, défilement auto),
  en plus des flèches ↑↓ ; `store.moveClip(id, delta)`.
- Zoom lent « Ken Burns » (`Project.kenBurns`, écran Transitions) : `kenBurns()` dans renderer.ts, 8 % sur la durée de la photo,
  sens alterné par photo + léger glissement ; photo décodée à 110 % ; compris dans `videoSignature`.
- Export vertical 9:16 (`VERTICAL_SPEC` 1080×1920, `store.startExport(true)`, `Project.verticalExport` à part de `lastExport`,
  compris dans `usedMediaIds`) : médias en plein cadre (`frameFor`, point de cadrage gardé), génériques/cartons dessinés en 16:9 à la
  largeur puis posés sur leur fond flouté (`portraitCard`), légendes et logo adaptés en portrait dans painter.ts (h > w).
- Musiques embarquées (`render/musicLibrary.ts`, synthétisées, boucles mono 44,1 kHz, RMS −16 dBFS) : les 5 de l'appli Android
  + 3 propres au web, énergiques (`pop` Pop solaire 120 BPM, `electro` Électro 128 BPM avec nappes pompées `mixPumped`, `funk` Funk 112 BPM) ;
  `clap`, `openHat`, piste `pad` ajoutés au Synth ; liste et libellés dans `MUSIC_TRACKS` (model.ts).
- Son d'ambiance des illustrations (`Clip.ambience`, absent = 15 %, `clipSourceVolume`) mixé sous la musique.
- Sous-titres incrustés (`ui/screens/SubtitlesScreen.tsx`, carte « Sous-titres » de Gestion de la vidéo) : transcription sur l'appareil
  par Whisper (`@huggingface/transformers` 3.8.1, `subtitles/whisperWorker.ts` en worker ES, WebGPU sinon wasm q8 ; modèles
  `onnx-community/whisper-base` « Rapide » / `whisper-small` « Précise » téléchargés depuis Hugging Face puis en cache ; wasm d'onnxruntime
  ≈ 21 Mo servi avec l'appli) des parties conservées (`transcribeClip`, son 16 kHz mono, `splitCue` 84 car./6 s, phrases inventées filtrées).
  `Clip.subtitles` = `SubtitleCue[]` en temps de la vidéo d'origine (`cueAt`), `Project.subtitles` = `SubtitleSettings` {horizontal, vertical
  (défaut), model} (compris dans `videoSignature`). Rendu : `drawSubtitle` (painter.ts, 2 lignes équilibrées coupées aux espaces, sous le
  bandeau en 16:9, au-dessus des boutons en 9:16) dans la boucle d'images de renderer.ts. Correction ligne par ligne, écoute, ajout, annulation.
  « Corriger les noms avec Claude » : action Apps Script `sous_titres` (`subtitleFix_`, `SUBTITLE_PROMPT`, effort low, mêmes numéros de lignes,
  ouverte aux reporters) ← `requestSubtitleFix` (paquets de 150) avec `subtitleContext` (fiche, légendes, générique, cartons).
  Transcription automatique des interviews (`subtitles/auto.ts`, `SubtitleSettings.auto` défaut vrai) : file relancée par App quand les
  interviews changent (`scheduleAuto`), plages restantes `untranscribedRanges` (`Clip.subtitleRanges`, `mergeRanges`), sous-titres relus gardés ;
  modèle téléchargé seul en Wi-Fi seulement (`modelCached`, sinon `needsDownload` + « Lancer la transcription ») ; en pause pendant
  export/aperçu et transcription manuelle (`pauseAuto`) ; `AutoStatus` dans Gestion de la vidéo et Sous-titres ; échec = pas de nouvel essai
  pour la même découpe (`retryAuto`). Paroles → fiche : `interviewTranscripts(p)` (parties conservées, personne de la légende) dans
  `brief.transcripts` (prefill/refresh + `store.setSubtitles`), fiche JSON `transcriptions_interviews`, `ficheSignature` (clé `tr` seulement si
  présentes ⇒ « Relancer la rédaction » quand une interview est transcrite après l'article), faits facultatifs s'il y en a ; règle dans SYSTEM_PROMPT.
- Citations proposées (`ui/components/quoteSuggestions.tsx`, section « Personnes et citations ») : une par interview de `brief.transcripts`,
  candidates locales `localQuoteCandidates` (article/quotes.ts, phrases notées) ou Claude (action Apps Script `citations`, `quoteIdeas_`,
  `QUOTES_PROMPT` ← `requestQuoteIdeas`), gardées dans `brief.quoteIdeas` (clé `transcriptKey`) ; tout passage vérifié `isVerbatim` ;
  interview « déjà citée » si une citation de la fiche en est tirée ; auteur `quoteAuthor` (nom de la légende).
- Niveau d'utilisation de l'IA (page « Éthique IA » du site, phare de Pontusval) : `article/aiLevel.ts` (`AI_LEVELS` 1 Fait main, 2 Plume relue,
  3 Montage assisté, 4 Part non relue ; `phareSvg` = lanterne éteinte au 1, « IA » + 1 à 3 faisceaux), `brief.aiLevel` (absent = 4) (+ `aiDetail` ancien, plus saisi ni affiché),
  réglage `AiLevelField` (section Classement), aperçu `PhareBlock` ; envoyé en `niveau_ia` (fiche JSON et article de `articleFromBrief`), compté
  dans `contentSignature` seulement s'il est réglé. Code.gs : `phareBlock_(ia, signature)` = toute la fin d'article (articles de l'appli, réécriture = niveau 4) :
  groupe `monmontage-phare-ia` contenant un bloc média-texte (phare à gauche 24 %, lié à `ethiqueUrl_` (`ETHIQUE_IA_URL`) ; à droite signature de la plume,
  `AI_NOTICE`, « Utilisation de l'IA : niveau N sur 4 » (lien vers la page Éthique) ; non empilé sur téléphone) ; ni détail ni échelle (la page
  Éthique les donne) ; sans image : texte seul.
  Aperçu : `PhareBlock` (signature, notice) dans articlePreview.tsx, même disposition ;
  PNG `PHARE_PNG` envoyés une fois dans la médiathèque (`phareMedia_`, propriété `phare:v1:<n>`), exclus de Village en images (`phareMediaIds_`).
- Génériques/cartons/légendes : `render/painter.ts` (port fidèle de Painter.kt, maquette 960×540 × s).
- Fiche article (`article/brief.ts`, `ui/screens/ArticleScreen.tsx`) : infos pour l'article WordPress rédigé par IA,
  pré-remplies depuis le projet ; envoi Drive (`google/drive.ts`, scope drive.file, dossier « Mon Montage – Articles »,
  .json schéma `monmontage.article/1` statut `a_rediger` + Google Doc). Rédaction auto : `automation/apps-script/Code.gs` (Apps Script : fiche → Claude Opus 5.5 en JSON imposé → Google Doc
  + brouillon WordPress REST, galerie (photos JPEG 2048 px dans Drive → médiathèque WP, légendes/alt par Claude vision,
  bloc wp:gallery en fin d'article, 1re = featured_media) ; secrets en propriétés du script) appelé par `src/automation/redaction.ts` (URL + clé partagée).
- Écran Article unique (`ui/screens/ArticleScreen.tsx` + `ArticleActions.tsx`) : fiche → « Rédiger l'article (sans rien publier) »
  (`runDraft` → action `rediger_seul`, `redaction.draft = true`, rien en ligne) → relecture → « Publier » (`runPublishDraft` : vidéo
  YouTube si besoin, fiche Drive, `republier` avec le texte relu) ; « tout faire d'un coup » = `runPipeline` ;
  après publication, l'article est éditable dans le même écran. Champs **communs** fiche/article : subject↔titre,
  category, keywords↔etiquettes, author↔signature, `GalleryPhoto.caption/alt`↔légendes ; contenu propre :
  `redaction.content` {chapo, corps (texte simple, `article/textFormat.ts`), extrait}. `applyResult` (pipeline.ts) synchronise
  la fiche avec l'article renvoyé ; `articleFromBrief` reconstruit l'article envoyé ; `migrateBrief` reprend les anciens.
- Deux mises à jour : `runRepublish` (action Apps Script `republier`, sans Claude sauf légendes des nouvelles photos ;
  fiche renvoyée dans Drive seulement si médias changés) et `runPipeline` (relance : `complete` → `base` = article actuel
  envoyé à `rediger`, Claude le complète, légendes existantes gardées ; sinon réécriture). Vidéo à remplacer
  (`videoOutdated`) : réexport + YouTube, `oldVideoId` → ancienne privée (`privatizeOldVideo_`). Empreintes
  `ficheSig` (infos pour Claude), `contentSig` (champs communs + contenu), `mediaSig` (galerie, crédit, vidéo) → `pendingChanges`.
- Le programme renvoie `article` + `state` (fiche.redaction : wp_post_id, doc_id, wp_media, yt_base_description, yt_video_id,
  article) ; l'appli les garde (`redaction.state`) et les remet dans la fiche (`briefJson`) et dans chaque requête, sinon un
  renvoi de la fiche les effaçait (article WordPress recréé). Légendes rattachées aux photos par `fichier_id` (`alignCaptions_`).
  Action `maj_video` gardée dans Code.gs pour compatibilité (plus utilisée par l'appli).
- Plumes (remplacent les profils) : Laura, François, Loïc, Maëlle, Yann, Soizic (styles virtuels IA, jamais de biographie ni de
  présence sur place). Prompt `PLUMES DE RÉDACTION` (seule mention des anciens noms : leur traduction), `profil` en enum des six,
  signature imposée `plumeSignature_` / `articleSignature_`, `AI_NOTICE` ajoutée une fois (`withoutAiNotice_` nettoie le corps).
  Auteur WordPress = compte de la plume (`PLUME_COMPTES` login → `plumeAuthorId_`, id gardé en propriété `auteur:<login>`,
  `verifierPlumes`) ; sans compte ou sans droit : compte du programme + message. Appli : `WRITER_PROFILES`/`writerInfo`
  (brief.ts), anciennes valeurs non migrées, plume affichée à côté du titre, messages « Plume remplacée » hors « À compléter ».
- Écran Article en sections repliables (`ui/components/foldSection.tsx` : `FoldSection` = titre + résumé d'une ligne fermé,
  `useFoldState(mode, défauts)` mémorise les sections ouvertes par mode « fiche »/« article » dans localStorage) ; « Tout déplier/replier » ;
  champ obligatoire vide ⇒ sa section s'ouvre. Couleur par famille (`FOLD_FAMILIES`, `SECTION_FAMILY` : Contenu bleu, Classement violet,
  Médias orange, Pour Claude vert, Suivi rouge ; bande à gauche + étiquette). Article rédigé/publié : en tête « Situation de l'article » (id `situation`, famille Suivi,
  état + boutons Publier/Republier/Relancer d'`ArticleActions`, résumé, ouverte d'office si une action attend). Ordre : À compléter, Texte (ou L'essentiel = sujet, fiche), Faits,
  Personnes et citations, Consignes de rédaction, puis Photos et vidéo, Réseaux, Classement (catégorie, étiquettes, signature), État.
- Mêmes sections repliables ailleurs : écran d'un média (`ClipEditScreen`, `MEDIA_FAMILY` : Légendes, Logo = Habillage ; Type et son ;
  Cadrage, Vitesse = Image) et Gestion de la publication (« Situation de l'article » = Suivi, `articleSituation` partagé avec l'écran Article, ouverte d'office
  si une action attend ; Vidéo MP4, Vidéo verticale ; YouTube = Diffusion). Encadrés de suivi (« Situation de l'article », « État ») : rouge « Suivi · à traiter »
  si des modifications attendent, vert « Suivi · OK » si la version publiée est à jour (`articleSituation().state`, `followUpFamily`) ;
  « Vu, non retenu » = `redaction.ack` {key: `followUpKey` (empreintes fiche/contenu/médias/vidéo), at} → vert tant que rien d'autre ne change ;
  « Relancer le diagnostic de suivi » efface `ack` et relit le statut WordPress (`FollowUpControls`). Gestion de la vidéo : « Rushes et séquences » (famille Rushes,
  liste des médias + cartons + archive Drive `RushesCard`, rouverte à chaque ajout de média).
  Légendes d'une vidéo : « Apparaît ici » / « Disparaît ici » d'après la position de lecture (`positionRef` de VideoTrimEditor →
  `SegmentOps.editedTimeAt`), nouvelle légende placée à la position de lecture ; `TimeAdjust` = curseur 0,5 s + boutons ±0,1 s.
- Liens vidéo dans le suivi (`PublishedStatus` → `VideoLinks`, ArticleActions.tsx) : adresse visible de la dernière vidéo envoyée sur YouTube
  (`project.youtube`, date d'envoi) et de celle intégrée dans l'article WordPress (`articleVideoId` : `redaction.state.yt_video_id`, sinon
  `brief.videoUrl` via `youtubeIdOf`) ; différentes (`videoMismatch`, pipeline.ts) ⇒ avertissement, compté dans `mediaPending` (suivi rouge,
  « Republier » renvoie la fiche avec le bon lien) et dans `followUpKey`.
- Assistant de publication (`ui/screens/AssistantScreen.tsx`, logique `article/assistant.ts`) : 7 étapes dont l'état est déduit du projet
  (`assistantSteps`, `currentStep`, `assistantProgress`) : 1 médias + transcriptions des interviews (nom dans la légende), 2 fiche + version 1
  (`ArticleActions scope="draft"`, rien publié) + ébauche des génériques, 1 et 2 dans l'ordre voulu, 3 questions (`QuestionsPanel` +
  `SuggestQuestions`, ui/components/questions.tsx), 4 version 2 (`scope="relaunch"`, détectée par l'historique « Avant le complément/la
  réécriture par Claude ») + génériques depuis l'article, 5 aperçu/sous-titres puis publication (`scope="publish"` : YouTube non répertoriée +
  brouillon WordPress), 6 `ValidationPanel`, 7 `SocialTexts` (facultative). Reporter : étapes 1 à 3 puis `SubmitPanel`. `Project.assistant`
  {startedAt, marks} (`store.startAssistant`/`markAssistant`, `MARK` : génériques `cartes2`/`cartes4`, `fait<n>` = « Marquer cette étape comme
  faite »). Génériques : `CardsButton` (cardSource → action `generique`, sinon `localCardTexts`) appliqués d'un coup avec « Annuler ».
  Entrées : « Nouveau projet avec l'assistant » (Mes projets), menu ⋮ « Ouvrir avec l'assistant », carte `AssistantEntry` (accueil du projet).
  Navigation (App.tsx) : `viaAssistant` → le retour des écrans ouverts depuis l'assistant y ramène (`goBack`, `editClip`/`subtitles` avec `from`).
  `syncBrief()` (pipeline.ts) prépare la fiche (écran Article et assistant).
- Questions de Claude (`brief.questionIdeas` {at, questions}, action Apps Script `questions` ouverte aux reporters : `briefQuestions_`,
  `QUESTIONS_PROMPT` ← `requestQuestions` avec briefJson sans état, article rédigé, questions déjà répondues/ignorées) ; `allQuestions(b)` =
  proposées + `redaction.missing` (sans notes de plume), `openQuestions` en dépend ; section « À compléter » aussi avant la rédaction.
- Liste de contrôle « Avant de publier » (`article/checklist.ts` `publishChecklist`, `ui/components/checklist.tsx`) : titre 20–90 car.,
  chapô, corps ≥ 150 mots, extrait ≤ 300, repères « [à préciser] »/XX, questions sans réponse, catégorie, ≥ 2 étiquettes, signature,
  photos (légendes/alt, crédit), vidéo ; non bloquante, affichée avant « Publier » (brouillon) et « Republier » ; clic = `onReveal(section)`.
- Écran Article, aides : titres proposés (`article.variantes_titre`, puces sous le Titre) ; « À compléter » = `redaction.missing`
  avec réponses dans `brief.complements` (fiche JSON `informations_complementaires`, compris dans `ficheSig`) ;
  questions ignorées `brief.ignoredQuestions` (même texte, « Rétablir » possible), hors `openQuestions` (checklist, état, accent de la section) ; historique
  `brief.history` (5 versions : avant relance = écran, avant republication = version publiée ; `restoreVersion` remet dans
  l'écran sans publier).
- Catégories/étiquettes WordPress : action Apps Script `taxonomie` (`siteTaxonomy_`, noms décodés par `termName_`) ; appli :
  `fetchTaxonomy`/`cachedTaxonomy` (réglage `wpTaxonomy`, 1 h), liste déroulante `CategoryField` + `SiteTags` (ArticleScreen).
  Claude : `categorie` en `enum` des catégories du site ; `termId_(…, create)` ne crée jamais de catégorie (avertissement).
- Génériques depuis l'article : bouton de `CardEditorScreen` → action Apps Script `generique` (`cardTexts_`, `CARD_PROMPT`,
  effort low, n'invente rien) avec `cardSource` (article publié sinon fiche) ; sans rédaction reliée, `localCardTexts`.
  Aperçu des deux génériques avant `applyTitle`/`applyEnd` (longueurs coupées 24/60/80/40/30), annulation possible.
- Page « Village en images » (Code.gs `updateVillage_`, `majVillageEnImages` horaire via `installerMiseAJourVillage`, appel aussi
  en fin de `publishArticle_`) : section = bloc Groupe `monmontage-projet-<id>` (titre + galerie ≤ 6 photos `wp_media`) sous le
  titre de mois de la date de l'article (`monthHeadings_`, ordre de la page respecté ; titres créés `monmontage-mois`, retirés
  si vides). Seulement si l'article est `publish`, a des photos et `village_en_images` ≠ false (`brief.village`). Empreinte
  par fiche en propriété `village:<jsonId>`. Page : `VILLAGE_PAGE_ID` ou slug `village-en-images`.
  Fiches anciennes retrouvées dans le Drive (`discoverFiches_`, toutes les 6 h). `diagnostiquerVillage` : journal complet + mise à jour forcée,
  détection d'un constructeur de pages (contenu brut ≠ affiché).
  Page Elementor (cas du site) : `installerVillageCodeCourt` → page privée `village-en-images-contenu-mon-montage` (`VILLAGE_CONTENT_ID`,
  `villagePage_` y écrit, `villagePublicPage_` = page publique), affichée par le code court `[village_mon_montage]`
  (`automation/wordpress/village-code-court.php`, extension Code Snippets) ; diagnostic = page publique téléchargée.
  Articles publiés sans l'appli (`updateVillageWp_`, horaire + `importerAnciensArticlesVillage`) : section `monmontage-projet-wp-<n°>`,
  photos = mise en avant + `wp-image-` du contenu + pièces jointes, suivi `villagewp:<n°>` (date de modification, « -: » = sans photo),
  mois faits à la main sur la page publique affichée ignorés (`monthsInHeadings_` : plages, saisons), `VILLAGE_ARTICLES_WP` = non pour couper.
  Galeries : vignettes 96 px (taille medium) + visionneuse maison dans le code court (toutes les photos de la page, ▶ diaporama 4 s,
  script protégé des optimiseurs (data-no-optimize, nowprocket, data-cfasync), défilement scroll-snap, clavier, retour du
  téléphone, visionneuse Elementor neutralisée) ; `reconstruireVillage` refait toutes les sections.
- Reprise des anciens articles (Code.gs, `repriseParts_`/`repriseHtml_`, sans Claude) : `topBlocks_` (blocs Gutenberg ou paragraphes classiques),
  HTML hors blocs (copie de secours Elementor) découpé par élément (`splitClassic_`) ; images sans n° retrouvées par leur adresse
  (`mediaIdFromUrl_`, taille -150x150 retirée, recherche médiathèque) ; vidéos extraites de partout (embed, iframe youtube/nocookie, adresse seule, [embed], vidéo hébergée) et mises en tête ; toutes les images
  de la médiathèque retirées du texte → galerie `galleryBlock_` (mise en avant d'abord) ; image/lien `ethique-ia` et bloc court sur l'IA retirés,
  `REPRISE_IMAGES_EXCLUES` en plus ; chapô = 1er paragraphe, signature « Par … », `AI_NOTICE` ; `cleanArticleHtml_` (police du thème :
  style/classes/font/span/réglages de blocs retirés ; émoticônes retirées du texte et du titre, `stripEmoji_`). Article Elementor (`isElementor_`) :
  méta `_elementor_edit_mode` exposée par `automation/wordpress/reprise-elementor.php` (Code Snippets), mise à '' à la reprise
  (`reprise-elementor:<n°>`), 'builder' à l'annulation ; sans ce code, ignoré. Toujours refait depuis
  l'original sauvegardé (Drive « Mon Montage – Sauvegardes articles », propriété `reprise:<n°>` = `REPRISE_VERSION|fileId`, version ancienne
  ⇒ refaite). `listerAnciensArticles` (à blanc), `testerRepriseArticle` (`REPRISE_ESSAI`), `reprendreAnciensArticles`, `annulerRepriseArticle`.
- Réécriture des anciens articles par les plumes (Code.gs, `reecriture_`) : texte d'origine (`repriseParts_` + `sourceText_`) → fiche
  `ficheFromPost_` (faits = ancien texte, consignes de réécriture, catégorie/étiquettes actuelles, vidéo) → `writeArticle_` (même prompt,
  photos de la médiathèque ≤ 10 pour les légendes, `imageType_`) → `upsertWordPressDraft_` (auteur = plume, statut/date gardés) + légendes
  dans la médiathèque. Sauvegarde Drive `reecriture-<n°>.json` (texte, titre, extrait, termes, auteur, légendes, Elementor),
  propriété `reecriture:<n°>` (la reprise ignore alors l'article). `testerReecritureArticle`, `reecrireAnciensArticles` (3,5 min/passage),
  `annulerReecritureArticle`.
- Suivi : action `statut_articles` (`articlesStatus_`) → `redaction.wp` {status, date, link, village} relu à l'ouverture de l'écran
  Article (`article/wpStatus.ts`), affiché dans l'état et l'accueil du projet. Alerte d'envoi reporter : e-mail (`notifySubmission_`,
  MailApp, `ALERTE_EMAIL` ou compte du programme, « non » = aucune) + pastille sur « Projets à valider ».
- Validation (Gestion de la publication, `ui/components/validation.tsx`) : statut sur le site (relu à l'ouverture), « Valider et mettre en
  ligne », programmer (date), retirer du site ; action Apps Script `changer_statut` (`changeArticleStatus_`, met à jour Village en images),
  `article/wpStatus.ts` (`changeWpStatus`) ; aperçu et liens WordPress. La ligne « Sur le site » n'est affichée que là (`PublishedStatus site`).
- Aperçu de l'article (`ui/components/articlePreview.tsx`, HTML nettoyé, présentation proche du site). Réseaux sociaux : action
  `reseaux` (`socialTexts_`, plume de l'article, Facebook + Instagram + mots-clés) → `brief.social`, `SocialTexts` (owner).
- Sauvegarde (`store/backup.ts`, composants `ui/components/backup.tsx`) : par projet (menu ⋮ › Sauvegarder ce projet ;
  `projectIds`, charte du projet seule, fichier au nom du projet), ou tous (Réglages généraux) ; « Importer un projet » sur Mes projets.
  fichier `.monmontage` = en-tête + index JSON (projets, chartes,
  médias avec position) + contenu des médias ; restauration avec les mêmes identifiants (`putMediaWithId`), projets
  remplacés à l'identique, chartes ajoutées. Aucun secret inclus. `usedMediaIds` (db.ts) partagé avec le ménage.
- Profils (`auth/session.ts`, `store.role`/`account`, `LoginScreen`) : comptes dans la feuille « Mon Montage – Comptes »
  (`ACCOUNTS_SHEET_ID`, `creerFeuilleComptes`), lue seulement par Apps Script (`login_`, jeton HMAC 30 j `checkToken_`,
  compte revérifié via cache 5 min, 5 échecs = 15 min). Clé de l'appli sur l'appareil = owner. Lien d'invitation `?serveur=`.
  Reporter : pas de rédaction/YouTube/WordPress (refusé aussi côté programme), `SubmitPanel` → `collab/submissions.ts`
  (`.monmontage` d'un projet envoyé par morceaux de 4 Mo base64 : `envoi_debut` = session Drive reprenable créée par le
  programme, `envoi_morceau`), dossier « Mon Montage – À valider » (appProperties statut/projectId/reporter, renvoi = ancien
  à la corbeille). Owner : `PendingSubmissions` (Mes projets) → `telecharger_morceau` → `restoreBackup` → `envoi_statut`.
- Dossier Drive par projet (`archive/projectFolder.ts`, `Project.driveFolderId`, renommé avec le projet) : « Mon Montage – Projets /
  <projet> (date) » = fiche .json + Doc + photos de galerie (`sendBriefWithGallery`, anciens fichiers déplacés par `moveToFolder`),
  article Doc (déplacé par Code.gs), sous-dossiers `Rushes` et `Sauvegardes` (`subFolder`) ; sauvegarde complète : `Sauvegardes complètes`.
- Rushes dans Drive (owner, `RushesCard` dans Gestion de la vidéo, `archive/rushes.ts`) : sous-dossier « Rushes » du projet
  (anciennes archives : « Mon Montage – Rushes / <projet> » gardé) (drive.file), originaux de `projectMedia` (clips, galerie, musique, fond) envoyés par `uploadLarge`
  (reprenable 8 Mo), `Project.archive` {folderId, files mediaId→fileId, projectFileId} ; fichier projet léger sans médias
  (`createProjectFile`). `recoverRushes` → `putMediaWithId` (mêmes identifiants) + `store.mediaChanged()` (vignettes).
- Opérations longues : pas d'arrière-plan possible pour une page web → écran gardé allumé (`ui/components/keepAwake.ts`,
  Screen Wake Lock, `useKeepAwake(actif)` : export/aperçu/YouTube dans App, envois Drive, rushes, envoi reporter, import,
  publication) ; reprises réseau (`waitOnline`, 6 à 8 essais) dans `collab/submissions.ts` et `uploadLarge`.
- Miniature YouTube (`youtube/thumbnail.ts`) : générique de début dessiné en 1280×720 JPEG, `thumbnails.set` après chaque envoi
  (upload.ts) ; résultat dans `YouTubeInfo.thumbnail` (403 = chaîne non vérifiée), `ThumbnailLine` dans Gestion de la publication.
- Piste de sous-titres YouTube (CC) : `subtitles/srt.ts` (`projectCues` = lignes relues ramenées dans le temps du montage, coupées aux
  découpes, vitesse ; `toSrt` ; `timingSignature` notée à l'export (`ExportInfo.timing`) puis dans `YouTubeInfo.timing` ; `captionsSignature`),
  `youtube/captions.ts` (API captions : liste, POST/PUT multipart SRT, piste « Français (relu par PBP Médias) », retirée si vide ;
  `applyCaptions` → `YouTubeInfo.captions` {ok, signature, trackId, lines} ; `captionsState` none/mismatch/todo/outdated/failed/ok),
  envoyée seule après chaque envoi de vidéo (upload.ts) ; `CaptionsLine` (rouge à traiter / vert OK) dans YouTube (publication) et Sous-titres.
  Scope `youtube.force-ssl` en plus (`getCaptionsToken`, accord facultatif `captions_scope_missing`). `videoSignature(p, b, vertical)` ne compte
  les sous-titres que s'ils sont incrustés dans ce format ; `videoStale` accepte aussi l'ancienne empreinte (sous-titres toujours comptés).
- YouTube : Google Identity Services (client OAuth « Application Web », ID collé dans l'appli), envoi reprenable 8 Mo.
- Vérifier sur navigateur réel (Playwright) : Chromium Linux n'encode pas l'AAC (repli Opus attendu).
