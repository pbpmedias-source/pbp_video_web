/**
 * Mon Montage — rédaction automatique des articles (Google Apps Script).
 *
 * Appelé par l'appli (bouton « Rédiger et créer le brouillon WordPress » de la Fiche article) :
 *   1. lit la fiche .json dans Google Drive (dossier « Mon Montage – Articles ») ;
 *   2. demande l'article à Claude (API Anthropic), selon le profil de rédaction ;
 *   3. écrit l'article en Google Doc à côté de la fiche ;
 *   4. crée (ou met à jour) le brouillon dans WordPress, avec la vidéo YouTube intégrée et, s'il y en a, la galerie
 *      photo en fin d'article (photos envoyées dans la médiathèque, légendes rédigées par Claude, 1re = image à la une) ;
 *   5. met à jour la vidéo YouTube : titre = titre de l'article, description = chapô (puis l'ancienne description) ;
 *   6. met à jour la fiche (statut « brouillon_wordpress », liens).
 *
 * Les secrets restent ici, dans les « Propriétés du script » (jamais dans l'appli ni dans le dépôt) :
 *   SHARED_SECRET     clé partagée avec l'appli (texte long au hasard)
 *   ANTHROPIC_API_KEY clé de l'API Claude (console.anthropic.com)
 *   WP_URL            adresse du site, ex. https://www.monsite.fr
 *   WP_USER           identifiant WordPress de l'auteur des brouillons
 *   WP_APP_PASSWORD   mot de passe d'application WordPress (Profil › Mots de passe d'application)
 * Facultatifs : MODEL (défaut claude-opus-5-5), EFFORT (low / medium / high, défaut medium).
 */

const PROPS = PropertiesService.getScriptProperties()
const API_URL = 'https://api.anthropic.com/v1/messages'
const DEFAULT_MODEL = 'claude-opus-5-5'

// ---------------------------------------------------------------------------------------------
// Ligne éditoriale (instructions de rédaction). À adapter librement : c'est le « prompt » de la rédaction.
// ---------------------------------------------------------------------------------------------
const SYSTEM_PROMPT = `Tu es la rédaction web de PBP Médias. Tu rédiges, en français, des articles pour le site WordPress
à partir d'une fiche d'informations (JSON, schéma monmontage.article/1) préparée par la personne qui a filmé le reportage.

RÈGLES ABSOLUES
- N'utilise QUE les informations de la fiche. N'invente aucun fait, chiffre, nom, fonction, date, lieu ni citation.
- Les citations du champ « citations » sont reprises mot pour mot, entre guillemets français « », attribuées à leur auteur.
- « transcriptions_interviews » : paroles des interviews de la vidéo, transcrites automatiquement puis relues. Ce sont des
  informations de la fiche au même titre que les faits (qui priment en cas de contradiction). Une citation qui en est tirée
  est reprise mot pour mot (seules les hésitations et répétitions orales peuvent être coupées, marquées […]) et attribuée à
  la « personne » indiquée ; sans personne identifiée, pas de citation entre guillemets. Un nom ou un mot douteux de la
  transcription n'est pas repris tel quel : signale-le dans « infos_manquantes ».
- S'il manque une information indispensable, écris l'article avec ce qui est disponible et liste le manque
  dans « infos_manquantes » (ne comble jamais un manque par une supposition).
- Respecte « longueur_mots » (à 15 % près), le « format » et les « consignes » de la fiche.

PLUMES DE RÉDACTION
Les plumes sont des styles d'écriture virtuels de PBP Médias, générés avec l'IA : ce ne sont pas des personnes.
Une plume change le ton, le rythme et l'angle. Elle ne change jamais les faits ni les règles absolues.
1. « Laura » : plume de référence. Ton neutre et factuel, pyramide inversée, phrases courtes, aucun adjectif d'opinion ;
   le chapô répond à qui, quoi, quand, où. Pour la vie municipale, l'environnement et tout sujet sensible.
2. « François » : plume explicative. Ton posé et pédagogique ; chiffres, calendrier et « ce que cela change » seulement
   d'après la fiche ; intertitres. Pour les décisions, budgets, travaux et le commerce local.
3. « Loïc » : plume sportive. Ton vif, phrases courtes, résultat ou enjeu dès le chapô, temps forts dans l'ordre de la
   fiche. Jamais de score, buteur ou chrono inventé ; jamais de dénigrement d'un adversaire ou d'un arbitre.
4. « Maëlle » : plume de proximité. Ton chaleureux et simple ; met en avant les personnes et les bénévoles (noms de la fiche,
   orthographe exacte) ; remerciements ; comment participer.
5. « Yann » : plume du conteur. Style plus soigné, touche d'humour légère, jamais aux dépens d'une personne ; récit ordonné
   d'après la fiche ; contexte historique seulement s'il figure dans la fiche.
6. « Soizic » : plume de l'environnement. Ton calme et précis ; faits, lieux, dates et chiffres seulement d'après la fiche (littoral, mer,
   nature, déchets, actions locales) ; aucune alerte ni prévision inventée ; aucun jugement sur des personnes ou des collectivités.
Choix de la plume : si la fiche contient « redacteur », utilise-le (anciens noms : PBP Actu = Laura, PBP Terrain = Maëlle,
PBP Agenda = Maëlle). Sinon, d'après la catégorie : Vie municipale = Laura ; Environnement = Soizic ; Sport = Loïc ;
Patrimoine ou Culture = Yann ; Associations, Événements ou Commerce local = Maëlle ; à défaut, d'après le format
(actualite, compte_rendu = Laura).
Remplacement obligatoire : un sujet de vie municipale ou politique est toujours confié à Laura ou à François (même traitement
pour chaque liste ou élu, positions attribuées). Un sujet grave (accident, décès, hommage, tempête avec dégâts, conflit) est
confié à Laura, sans humour. Signale tout remplacement dans « infos_manquantes » (« Plume remplacée : … »).
Interdits pour toutes les plumes : aucune phrase à la première personne qui prétend une présence sur place (« j'y étais »,
« nous avons vu ») ; aucune scène, ambiance, météo, émotion ou anecdote absente de la fiche ; aucune opinion sur des
personnes, listes, clubs ou commerces. Si la fiche est courte, l'article est court. Pour les formats reportage et portrait,
ouvre sur un fait ou une citation de la fiche, jamais sur une scène imaginée.
Format « evenement » : termine par un intertitre « Infos pratiques » (date, lieu, horaires, tarifs… seulement s'ils figurent
dans la fiche), quelle que soit la plume.

FORME
- « titre » : 70 caractères maximum, informatif, sans point final ; « variantes_titre » : 2 autres propositions.
- « chapo » : 2 ou 3 phrases (texte simple, sans HTML).
- « corps_html » : le corps de l'article en HTML simple : <h2> pour 2 à 4 intertitres, <p>, <blockquote> pour une
  citation mise en avant, <strong> avec parcimonie. Pas de <h1>, pas de styles, pas d'images, pas de lien inventé.
  Ne répète pas le chapô. N'insère pas la vidéo (elle est ajoutée automatiquement après le chapô).
- « signature » : « Par [prénom de la plume], plume IA de PBP Médias. » ; « profil » : le prénom de la plume utilisée.
- « extrait » : résumé de 155 caractères maximum pour le référencement.
- « categorie » : celle de la fiche (champ wordpress) si elle existe, sinon choisis-en une dans la liste des catégories du site
  fournie avec la fiche (jamais une catégorie inventée).
- « etiquettes » : celles de la fiche si elles existent, sinon 3 à 6 étiquettes, en reprenant de préférence les étiquettes
  déjà utilisées sur le site (liste fournie) quand elles conviennent.
- « infos_non_utilisees » : les éléments de la fiche que tu n'as pas pu intégrer (peut être vide).

GALERIE PHOTO
Si des photos sont jointes (« Photo 1 », « Photo 2 »…, dans l'ordre de la galerie), remplis « galerie » avec un élément
par photo, dans le même ordre :
- « legende » : une phrase courte (15 mots maximum) qui relie la photo au sujet de l'article ;
- « texte_alternatif » : description factuelle de ce que montre l'image, pour les personnes aveugles (125 caractères maximum).
Ne nomme jamais une personne d'après son apparence : tu ne peux pas la reconnaître. Reprends un nom de la fiche seulement
si la photo est sans ambiguïté liée à cette personne (ex. une seule personne interviewée et la photo la montre en
situation d'interview) ; sinon décris (« une bénévole », « des visiteurs »). N'invente aucun fait à partir des photos.
S'il n'y a pas de photo, « galerie » est une liste vide.`

const ARTICLE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titre', 'variantes_titre', 'chapo', 'corps_html', 'signature', 'extrait', 'categorie', 'etiquettes', 'profil', 'infos_manquantes', 'infos_non_utilisees', 'galerie'],
  properties: {
    titre: { type: 'string' },
    variantes_titre: { type: 'array', items: { type: 'string' } },
    chapo: { type: 'string' },
    corps_html: { type: 'string' },
    signature: { type: 'string' },
    extrait: { type: 'string' },
    categorie: { type: 'string' },
    etiquettes: { type: 'array', items: { type: 'string' } },
    profil: { type: 'string', enum: ['Laura', 'François', 'Loïc', 'Maëlle', 'Yann', 'Soizic'] },
    infos_manquantes: { type: 'array', items: { type: 'string' } },
    infos_non_utilisees: { type: 'array', items: { type: 'string' } },
    galerie: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['legende', 'texte_alternatif'],
        properties: { legende: { type: 'string' }, texte_alternatif: { type: 'string' } },
      },
    },
  },
}

const AI_NOTICE = "Article rédigé avec l'aide de l'IA et relu par l'équipe de PBP Médias."

/** Plumes : comptes WordPress existants (identifiant de connexion) ; l'article leur est attribué. Aucun compte n'est créé. */
const PLUME_COMPTES = {
  'Laura': 'Laura2025P13',
  'François': 'Francois2025P13',
  'Loïc': 'Loic2025P13',
  'Maëlle': 'Maelle2025P13',
  'Yann': 'Yann2025P13',
  'Soizic': 'Soizic2025P13',
}

/** Signature obligatoire d'un article rédigé par une plume (transparence : les comptes portent des prénoms). */
function plumeSignature_(plume) {
  return 'Par ' + plume + ', plume IA de PBP Médias.'
}

// ---------------------------------------------------------------------------------------------
// Point d'entrée web
// ---------------------------------------------------------------------------------------------

function doGet() {
  return json_({ ok: true, service: 'Mon Montage – rédaction automatique' })
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}')
    const secret = PROPS.getProperty('SHARED_SECRET')
    // Connexion par identifiant et mot de passe (comptes de la feuille « Mon Montage – Comptes ») : renvoie un jeton.
    if (req.action === 'connexion') return json_(Object.assign({ ok: true }, login_(req.login, req.password)))
    // Qui appelle ? La clé de l'appli (appareil de l'owner) ou un jeton de session (owner ou reporter).
    const who = req.secret && secret && req.secret === secret ? { login: 'owner', role: 'owner', name: 'Owner' } : checkToken_(req.token)
    if (!who) return json_({ ok: false, auth: true, error: req.token ? 'Session expirée ou compte désactivé : reconnectez-vous.' : "Clé de l'automatisation refusée : vérifiez la clé saisie dans l'appli." })
    if (req.action === 'session') return json_({ ok: true, login: who.login, role: who.role, name: who.name })
    // Actions ouvertes aux reporters : envoi d'un projet pour validation, suivi de leurs envois, aides à la saisie.
    if (req.action === 'envoi_debut') return json_(Object.assign({ ok: true }, submitStart_(who, req)))
    if (req.action === 'envoi_morceau') return json_(Object.assign({ ok: true }, submitChunk_(who, req)))
    if (req.action === 'mes_envois') return json_({ ok: true, envois: submissions_(who.role === 'owner' ? null : who.login) })
    if (req.action === 'taxonomie') return json_(Object.assign({ ok: true }, siteTaxonomy_()))
    if (req.action === 'generique') return json_(Object.assign({ ok: true }, cardTexts_(req.source || {})))
    if (req.action === 'citations') return json_(Object.assign({ ok: true }, quoteIdeas_(req.interviews || [])))
    if (req.action === 'sous_titres') return json_(Object.assign({ ok: true }, subtitleFix_(req.lignes || [], req.contexte || {})))
    if (req.action === 'questions') return json_(Object.assign({ ok: true }, briefQuestions_(req.fiche || {}, req.article || null, req.deja || [])))
    // Tout le reste (rédaction, publication, réception des projets) est réservé à l'owner.
    if (who.role !== 'owner') return json_({ ok: false, error: 'Action réservée au profil Owner.' })
    if (req.action === 'a_valider') return json_({ ok: true, envois: submissions_(null) })
    if (req.action === 'statut_articles') return json_({ ok: true, articles: articlesStatus_(req.articles || []) })
    if (req.action === 'changer_statut') return json_(Object.assign({ ok: true }, changeArticleStatus_(req)))
    if (req.action === 'reseaux') return json_(Object.assign({ ok: true }, socialTexts_(req.source || {})))
    if (req.action === 'telecharger_morceau') return json_(Object.assign({ ok: true }, downloadChunk_(req.fileId, req.offset, req.length)))
    if (req.action === 'envoi_statut') return json_(Object.assign({ ok: true }, setSubmissionStatus_(req.fileId, req.statut)))
    if (req.action === 'ping') {
      return json_({
        ok: true,
        message: 'Automatisation prête.',
        claude: !!PROPS.getProperty('ANTHROPIC_API_KEY'),
        wordpress: !!(PROPS.getProperty('WP_URL') && PROPS.getProperty('WP_USER') && PROPS.getProperty('WP_APP_PASSWORD')),
      })
    }
    if (!req.jsonId) return json_({ ok: false, error: 'Fiche non précisée.' })
    // Une seule rédaction à la fois (évite deux brouillons si l'on appuie deux fois).
    const lock = LockService.getScriptLock()
    if (!lock.tryLock(5000)) return json_({ ok: false, error: 'Une rédaction est déjà en cours, réessayez dans une minute.' })
    try {
      if (req.action === 'maj_video') return json_(Object.assign({ ok: true }, processVideoUpdate_(req.jsonId, req.oldVideoId, req.state)))
      if (req.action === 'rediger_seul') return json_(Object.assign({ ok: true }, processDraft_(req.jsonId, req.state, req.base)))
      if (req.action === 'republier') return json_(Object.assign({ ok: true }, processManual_(req.jsonId, req.article, req.state, req.oldVideoId)))
      return json_(Object.assign({ ok: true }, processFiche_(req.jsonId, req.state, req.oldVideoId, req.base)))
    } finally {
      lock.releaseLock()
    }
  } catch (err) {
    console.error(err)
    return json_({ ok: false, error: String((err && err.message) || err) })
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON)
}

// ---------------------------------------------------------------------------------------------
// Traitement d'une fiche
// ---------------------------------------------------------------------------------------------

/** Fiche (fichier .json dans Drive) et état de la dernière rédaction (renvoyé par l'appli, sinon lu dans la fiche). */
function loadFiche_(jsonId, state) {
  const file = DriveApp.getFileById(jsonId)
  const fiche = JSON.parse(file.getBlob().getDataAsString('UTF-8'))
  if (fiche.schema !== 'monmontage.article/1') throw new Error("Ce fichier n'est pas une fiche Mon Montage.")
  const previous = Object.assign({}, fiche.redaction || {}, state || {})
  return { file: file, fiche: fiche, previous: previous }
}

/** Photos de la galerie (fichiers JPEG déjà réduits par l'appli, dans le dossier de la fiche). */
function galleryPhotos_(fiche) {
  return (fiche.galerie || []).map(function (g) {
    return { driveId: g.fichier_id, name: g.nom, blob: DriveApp.getFileById(g.fichier_id).getBlob() }
  })
}

/** Rédaction par Claude à partir de la fiche, puis publication. */
function processFiche_(jsonId, state, oldVideoId, base) {
  const f = loadFiche_(jsonId, state)
  if (oldVideoId) f.oldVideoId = oldVideoId
  const photos = galleryPhotos_(f.fiche)
  const article = composeArticle_(f.fiche, photos, base)
  const out = publishArticle_(f, article, photos, { date: new Date().toISOString(), modele: PROPS.getProperty('MODEL') || DEFAULT_MODEL })
  privatizeOldVideo_(out, oldVideoId, f.fiche)
  return out
}

/** Vidéo remplacée (montage corrigé) : l'ancienne passe en privée (réversible dans YouTube Studio). */
function privatizeOldVideo_(out, oldVideoId, fiche) {
  const newVideoId = fiche.video && fiche.video.youtube_id
  if (!oldVideoId || oldVideoId === newVideoId) return
  try { YouTube.Videos.update({ id: oldVideoId, status: { privacyStatus: 'private' } }, 'status'); out.oldVideoPrivate = true }
  catch (err) { out.ytError = (out.ytError ? out.ytError + ' ; ' : '') + 'ancienne vidéo : ' + String(err.message || err) }
}

/** Article rédigé par Claude ; base : article actuel à compléter (les légendes déjà écrites sont gardées). */
function composeArticle_(fiche, photos, base) {
  const article = writeArticle_(fiche, photos, base)
  if (base) {
    const kept = alignCaptions_(base.galerie || [], photos)
    article.galerie = article.galerie.map(function (g, i) { return String(kept[i].legende || '').trim() ? kept[i] : g })
  }
  return article
}

/**
 * Rédaction seule, pour relecture dans l'appli : rien n'est publié (ni Google Doc, ni WordPress, ni YouTube).
 * Le texte est gardé dans l'état de rédaction ; « Publier » (action republier) le mettra en ligne tel que corrigé.
 */
function processDraft_(jsonId, state, base) {
  const f = loadFiche_(jsonId, state)
  const article = composeArticle_(f.fiche, galleryPhotos_(f.fiche), base)
  f.fiche.redaction = Object.assign({}, f.previous, {
    date: new Date().toISOString(), modele: PROPS.getProperty('MODEL') || DEFAULT_MODEL,
    profil: article.profil, titre: article.titre, chapo: article.chapo, article: article,
  })
  f.file.setContent(JSON.stringify(f.fiche, null, 2))
  return {
    title: article.titre, profile: article.profil, docUrl: '', docId: f.previous.doc_id || '',
    wpPostId: f.previous.wp_post_id || null, wpEditUrl: f.previous.wp_edit_url || null, wpError: null,
    missing: article.infos_manquantes || [], unused: article.infos_non_utilisees || [],
    article: article, state: f.fiche.redaction,
  }
}

/**
 * Article corrigé à la main dans l'appli : on reprend le texte gardé lors de la rédaction, on applique les
 * modifications et on republie (WordPress sans changer le statut, Google Doc, vidéo YouTube), sans Claude.
 */
function processManual_(jsonId, edited, state, oldVideoId) {
  const f = loadFiche_(jsonId, state)
  if (oldVideoId) f.oldVideoId = oldVideoId
  const base = f.previous.article
  if (!base) throw new Error("Le texte de l'article n'est pas connu du programme : relancez une rédaction (Mettre à jour l'article) avant de le modifier à la main.")
  const article = Object.assign({}, base)
  const fields = ['titre', 'chapo', 'corps_html', 'signature', 'extrait', 'categorie', 'etiquettes', 'galerie']
  fields.forEach(function (k) { if (edited && edited[k] !== undefined && edited[k] !== null) article[k] = edited[k] })
  if (!String(article.titre || '').trim()) throw new Error("L'article doit avoir un titre.")

  // Galerie actuelle de la fiche (photos ajoutées, retirées ou réordonnées depuis la rédaction) : chaque photo garde
  // sa légende ; Claude ne rédige que celles des nouvelles photos (le texte de l'article n'est pas touché).
  const photos = galleryPhotos_(f.fiche)
  article.galerie = alignCaptions_(article.galerie || [], photos)
  let captionError = null
  const todo = photos.filter(function (p, i) { return !String(article.galerie[i].legende || '').trim() })
  if (todo.length && PROPS.getProperty('ANTHROPIC_API_KEY')) {
    try {
      const caps = captionPhotos_(f.fiche, article, todo)
      todo.forEach(function (p, k) {
        const i = photos.indexOf(p)
        if (caps[k]) article.galerie[i] = { legende: caps[k].legende, texte_alternatif: caps[k].texte_alternatif, fichier_id: p.driveId }
      })
    } catch (err) { captionError = String(err.message || err) }
  }

  const out = publishArticle_(f, article, photos, { modif_manuelle: new Date().toISOString() })
  if (captionError) out.wpError = (out.wpError ? out.wpError + ' ; ' : '') + 'légendes des nouvelles photos : ' + captionError
  privatizeOldVideo_(out, oldVideoId, f.fiche)
  return out
}

/**
 * Légendes rattachées aux photos actuelles de la galerie, par identifiant Drive (par position pour les articles
 * rédigés avant que les légendes portent cet identifiant). Photo sans légende : légende vide.
 */
function alignCaptions_(captions, photos) {
  const byId = captions.some(function (c) { return c && c.fichier_id })
  return photos.map(function (p, i) {
    const c = byId ? captions.filter(function (x) { return x && x.fichier_id === p.driveId })[0] : captions[i]
    return Object.assign({ legende: '', texte_alternatif: '' }, c || {}, { fichier_id: p.driveId })
  })
}

const CAPTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['galerie'],
  properties: { galerie: ARTICLE_SCHEMA.properties.galerie },
}

/** Légendes et textes alternatifs des seules photos indiquées, d'après l'article déjà écrit (texte inchangé). */
function captionPhotos_(fiche, article, photos) {
  const content = []
  photos.forEach(function (p, i) {
    content.push({ type: 'text', text: 'Photo ' + (i + 1) + ' (' + p.name + ') :' })
    content.push({ type: 'image', source: { type: 'base64', media_type: imageType_(p.blob), data: Utilities.base64Encode(p.blob.getBytes()) } })
  })
  const people = (fiche.personnes || []).map(function (x) { return x.nom + (x.fonction ? ', ' + x.fonction : '') }).join(' ; ')
  content.push({ type: 'text', text: 'Ces ' + photos.length + ' photo(s) complètent la galerie de l\'article suivant. Rédige uniquement « galerie » : ' +
    'un élément par photo, dans l\'ordre, selon les règles GALERIE PHOTO.\n\nTitre : ' + article.titre + '\nChapô : ' + article.chapo +
    (people ? '\nPersonnes citées : ' + people : '') })
  return claude_(SYSTEM_PROMPT, content, CAPTION_SCHEMA, 4000, 'low').galerie || []
}

/** Galerie, Google Doc, article WordPress, vidéo YouTube, puis état enregistré dans la fiche et renvoyé à l'appli. */
function publishArticle_(f, article, photos, extra) {
  const file = f.file
  const fiche = f.fiche
  const previous = f.previous

  // Galerie dans la médiathèque WordPress (réutilise les photos déjà envoyées lors d'une rédaction précédente).
  let media = []
  let mediaError = null
  if (photos.length && PROPS.getProperty('WP_URL')) {
    try { media = uploadGallery_(photos, article.galerie || [], previous.wp_media || {}, fiche.credit_photo) } catch (err) { mediaError = String(err.message || err) }
  }
  const html = articleHtml_(article, fiche, media)

  // Google Doc de l'article, à côté de la fiche.
  const parent = file.getParents().hasNext() ? file.getParents().next() : DriveApp.getRootFolder()
  const docName = file.getName().replace(/\.json$/, '') + ' – article'
  const docId = upsertDoc_(previous.doc_id, docName, docHtml_(article, html, photos), parent.getId())
  // L'article rejoint le dossier de la fiche (dossier du projet), même s'il avait été créé ailleurs.
  try {
    const doc = DriveApp.getFileById(docId)
    const parents = doc.getParents()
    if (!parents.hasNext() || parents.next().getId() !== parent.getId()) doc.moveTo(parent)
  } catch (err) { console.warn('Article non déplacé', err) }

  // Article WordPress : mis à jour s'il existe (sans changer son statut), sinon créé en brouillon.
  let wp = null
  let wpError = null
  if (PROPS.getProperty('WP_URL')) {
    try { wp = upsertWordPressDraft_(previous.wp_post_id, article, html, media.length ? media[0].id : null); wpError = wp.warning } catch (err) { wpError = String(err.message || err) }
    if (mediaError) wpError = (wpError ? wpError + ' ; ' : '') + 'galerie : ' + mediaError
  }

  // Vidéo YouTube : titre de l'article et chapô en description (service avancé « YouTube Data API »).
  const videoId = fiche.video && fiche.video.youtube_id
  let ytUpdated = false
  let ytError = null
  let ytBase = previous.yt_base_description !== undefined ? previous.yt_base_description : null
  // Nouvelle vidéo (montage corrigé) : sa description d'origine est relue sur YouTube.
  const knownVideo = previous.yt_video_id || (f.oldVideoId === undefined ? videoId : null)
  if (knownVideo !== videoId) ytBase = null
  if (videoId) {
    try { ytBase = updateYouTubeVideo_(videoId, article, ytBase); ytUpdated = true } catch (err) { ytError = String(err.message || err) }
  }

  // État de la rédaction : enregistré dans la fiche ET renvoyé à l'appli, qui le remet dans la fiche à chaque envoi
  // (sinon un nouvel envoi de la fiche l'effacerait et l'article WordPress serait recréé au lieu d'être mis à jour).
  fiche.statut = wp ? 'brouillon_wordpress' : 'redige'
  fiche.redaction = Object.assign({}, previous, extra, {
    profil: article.profil,
    titre: article.titre,
    chapo: article.chapo, // repris lors d'une mise à jour de la vidéo
    article: article, // texte complet, pour la modification à la main dans l'appli
    doc_id: docId,
    wp_post_id: wp ? wp.id : (previous.wp_post_id || null),
    wp_edit_url: wp ? wp.editUrl : (previous.wp_edit_url || null),
    // Description YouTube d'origine (chapitres, crédits), gardée pour ne pas empiler les chapôs à chaque rédaction.
    yt_base_description: ytBase,
    yt_video_id: videoId || null,
    // Photos déjà dans la médiathèque WordPress (identifiant Drive → identifiant WordPress).
    wp_media: media.reduce(function (m, x) { m[x.driveId] = x.id; return m }, Object.assign({}, previous.wp_media || {})),
  })
  file.setContent(JSON.stringify(fiche, null, 2))

  // Page « Village en images » : section du projet ajoutée ou mise à jour si l'article est en ligne.
  if (wp && PROPS.getProperty('WP_URL')) {
    try { updateVillage_([{ jsonId: file.getId(), fiche: fiche }], true) } catch (err) { wpError = (wpError ? wpError + ' ; ' : '') + 'Village en images : ' + String(err.message || err) }
  }

  return {
    title: article.titre,
    profile: article.profil,
    docUrl: 'https://docs.google.com/document/d/' + docId + '/edit',
    docId: docId,
    wpPostId: wp ? wp.id : null,
    wpEditUrl: wp ? wp.editUrl : (previous.wp_edit_url || null),
    wpError: wpError,
    missing: article.infos_manquantes || [],
    unused: article.infos_non_utilisees || [],
    chapo: article.chapo,
    galleryCount: media.length,
    ytUpdated: ytUpdated,
    ytError: ytError,
    article: article,
    state: fiche.redaction,
  }
}

// ---------------------------------------------------------------------------------------------
// Claude (API Anthropic, appel HTTP direct : pas de SDK dans Apps Script)
// ---------------------------------------------------------------------------------------------

function writeArticle_(fiche, photos, base) {
  // Catégories et étiquettes du site : Claude choisit la catégorie dans la liste (imposée par le schéma), sans en inventer.
  let tax = { categories: [], tags: [] }
  if (PROPS.getProperty('WP_URL')) { try { tax = siteTaxonomy_() } catch (err) { console.warn('Taxonomie WordPress illisible', err) } }
  const names = tax.categories.map(function (c) { return c.name })
  const schema = JSON.parse(JSON.stringify(ARTICLE_SCHEMA))
  if (names.length) schema.properties.categorie = { type: 'string', enum: names }
  const content = userContent_(fiche, photos || [], base)
  if (names.length) {
    content.push({ type: 'text', text: 'Catégories du site (choisis-en exactement une) : ' + names.join(' ; ') +
      (tax.tags.length ? '\nÉtiquettes les plus utilisées sur le site : ' + tax.tags.slice(0, 60).map(function (t) { return t.name }).join(', ') : '') })
  }
  const article = claude_(SYSTEM_PROMPT, content, schema, 16000, PROPS.getProperty('EFFORT') || 'medium')
  if (PLUME_COMPTES[article.profil]) article.signature = plumeSignature_(article.profil)
  // Chaque légende est rattachée à sa photo (et non à sa place) : la galerie peut ensuite être réordonnée ou complétée.
  article.galerie = (photos || []).map(function (p, i) { return Object.assign({ legende: '', texte_alternatif: '' }, (article.galerie || [])[i] || {}, { fichier_id: p.driveId }) })
  return article
}

/** Appel de l'API Claude avec réponse JSON imposée (schéma). */
function claude_(system, content, schema, maxTokens, effort) {
  const key = PROPS.getProperty('ANTHROPIC_API_KEY')
  if (!key) throw new Error('Clé ANTHROPIC_API_KEY absente des propriétés du script.')
  const body = {
    model: PROPS.getProperty('MODEL') || DEFAULT_MODEL,
    max_tokens: maxTokens,
    system: system,
    // Réponse au format JSON imposé ; « effort » règle la profondeur de réflexion (et la durée).
    output_config: { effort: effort, format: { type: 'json_schema', schema: schema } },
    // Si le modèle décline la demande, l'API la confie à un modèle de secours (activé par défaut).
    fallbacks: 'default',
    messages: [{ role: 'user', content: content }],
  }
  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  }
  let res
  for (let attempt = 0; attempt < 3; attempt++) {
    res = UrlFetchApp.fetch(API_URL, options)
    const code = res.getResponseCode()
    // Surcharge ou limite de débit : on patiente puis on réessaie.
    if (code === 429 || code === 529 || code >= 500) { Utilities.sleep(4000 * (attempt + 1)); continue }
    break
  }
  const code = res.getResponseCode()
  const data = JSON.parse(res.getContentText() || '{}')
  if (code !== 200) {
    const msg = (data.error && data.error.message) || res.getContentText().slice(0, 300)
    if (code === 401) throw new Error('Clé API Claude refusée (401) : vérifiez ANTHROPIC_API_KEY.')
    if (code === 400 && /credit|billing/i.test(msg)) throw new Error('Crédit API Claude insuffisant : ajoutez du crédit sur console.anthropic.com.')
    throw new Error('Erreur Claude (' + code + ') : ' + msg)
  }
  if (data.stop_reason === 'refusal') throw new Error('Claude a décliné cette demande. Vérifiez le contenu de la fiche.')
  if (data.stop_reason === 'max_tokens') throw new Error('Article interrompu (trop long) : réduisez la longueur demandée.')
  const text = (data.content || []).filter(function (b) { return b.type === 'text' }).map(function (b) { return b.text }).join('')
  return JSON.parse(text)
}

/** Message pour Claude : les photos de la galerie (numérotées), puis la fiche. */
/**
 * Message pour Claude : les photos de la galerie (numérotées), puis, pour compléter un article existant, sa version
 * actuelle (relue et corrigée par la rédaction), puis la fiche.
 */
function userContent_(fiche, photos, base) {
  fiche = Object.assign({}, fiche)
  delete fiche.redaction // ancien article : Claude rédige d'après la fiche seule
  delete fiche.statut
  const content = []
  photos.forEach(function (p, i) {
    content.push({ type: 'text', text: 'Photo ' + (i + 1) + ' (' + p.name + ') :' })
    content.push({ type: 'image', source: { type: 'base64', media_type: imageType_(p.blob), data: Utilities.base64Encode(p.blob.getBytes()) } })
  })
  if (base) {
    const current = { titre: base.titre, chapo: base.chapo, corps_html: base.corps_html, signature: base.signature, extrait: base.extrait, categorie: base.categorie, etiquettes: base.etiquettes }
    content.push({ type: 'text', text: 'MISE À JOUR D\'UN ARTICLE EXISTANT. Voici sa version actuelle, déjà relue et corrigée par la rédaction. ' +
      'Garde son titre, sa structure, ses formulations et ses corrections autant que possible. Complète-le avec les informations de la fiche ' +
      'qu\'il n\'utilise pas encore (en les insérant à la bonne place, sans tout réécrire) et ne modifie un passage que s\'il contredit la fiche. ' +
      'Ne retire aucune information exacte. Les règles de rédaction s\'appliquent aux ajouts.\n\n' + JSON.stringify(current, null, 2) })
  }
  content.push({ type: 'text', text: 'Voici la fiche' + (photos.length ? ' (les ' + photos.length + ' photos ci-dessus forment la galerie, dans l\'ordre)' : '') +
    (base ? '. Complète l\'article ci-dessus.\n\n' : '. Rédige l\'article.\n\n') + JSON.stringify(fiche, null, 2) })
  return content
}

// ---------------------------------------------------------------------------------------------
// Mise en forme
// ---------------------------------------------------------------------------------------------

/** Type d'image pour l'API Claude (photos de l'appli : JPEG ; médiathèque : parfois PNG, GIF ou WebP). */
function imageType_(blob) {
  const t = String(blob.getContentType() || '')
  return /^image\/(png|gif|webp)$/.test(t) ? t : 'image/jpeg'
}

function esc_(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Contenu WordPress : chapô, vidéo YouTube (bloc d'intégration), corps, signature, mention IA. */
function articleHtml_(a, fiche, media) {
  const parts = ['<p><strong>' + esc_(a.chapo) + '</strong></p>']
  const url = fiche.video && fiche.video.url
  if (url) {
    parts.push(
      '<!-- wp:embed {"url":"' + url + '","type":"video","providerNameSlug":"youtube","responsive":true} -->' +
      '<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube"><div class="wp-block-embed__wrapper">\n' +
      url + '\n</div></figure><!-- /wp:embed -->')
  }
  parts.push(withoutAiNotice_(a.corps_html))
  if (media && media.length) parts.push(galleryBlock_(media, fiche.credit_photo))
  // Fin d'article : signature de la plume, mention IA (une seule fois) et phare du niveau d'utilisation de l'IA, ensemble.
  parts.push(phareBlock_(a.niveau_ia || fiche.niveau_ia, articleSignature_(a)))
  return parts.join('\n\n')
}

/** Corps sans mention IA déjà écrite par le modèle ou à la main (elle est ajoutée une seule fois en fin d'article). */
function withoutAiNotice_(html) {
  return String(html || '').replace(/<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?(?:r[ée]dig[ée]e? avec l.aide de l.IA|pr[ée]par[ée]e? avec l.aide d.une IA)(?:(?!<\/p>)[\s\S])*?<\/p>\s*/gi, '')
}

/** Signature de l'article : celle de la plume (« Par …, plume IA de PBP Médias. ») si elle a été retirée ou modifiée. */
function articleSignature_(a) {
  const sig = String(a.signature || '').trim()
  if (PLUME_COMPTES[a.profil] && !/plume IA de PBP Médias/i.test(sig)) return plumeSignature_(a.profil)
  return sig
}

/** Version Google Doc : article + éléments utiles à la relecture. */
function docHtml_(a, html, photos) {
  const list = function (title, items) {
    return items && items.length ? '<h3>' + title + '</h3><ul>' + items.map(function (i) { return '<li>' + esc_(i) + '</li>' }).join('') + '</ul>' : ''
  }
  return '<html><head><meta charset="utf-8"></head><body>' +
    '<h1>' + esc_(a.titre) + '</h1>' +
    html.replace(/<!--[\s\S]*?-->/g, '') +
    '<hr><h2>Pour la relecture</h2>' +
    '<p><b>Profil :</b> ' + esc_(a.profil) + ' · <b>Catégorie :</b> ' + esc_(a.categorie) + ' · <b>Étiquettes :</b> ' + esc_((a.etiquettes || []).join(', ')) + '</p>' +
    '<p><b>Extrait :</b> ' + esc_(a.extrait) + '</p>' +
    list('Autres titres possibles', a.variantes_titre) +
    list('Informations manquantes', a.infos_manquantes) +
    list('Informations de la fiche non utilisées', a.infos_non_utilisees) +
    list('Galerie : légendes (texte alternatif)', (a.galerie || []).map(function (g, i) {
      return 'Photo ' + (i + 1) + (photos && photos[i] ? ' (' + photos[i].name + ')' : '') + ' : ' + g.legende + ' — ' + g.texte_alternatif
    })) +
    '</body></html>'
}

// ---------------------------------------------------------------------------------------------
// Google Drive : Google Doc créé à partir de HTML (API Drive, conversion automatique)
// ---------------------------------------------------------------------------------------------

function upsertDoc_(existingId, name, html, folderId) {
  const boundary = 'mm' + Utilities.getUuid()
  const send = function (url, method, meta) {
    const payload =
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n' +
      '--' + boundary + '\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n' + html + '\r\n--' + boundary + '--'
    return UrlFetchApp.fetch(url, {
      method: method,
      contentType: 'multipart/related; boundary=' + boundary,
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      payload: Utilities.newBlob(payload).getBytes(),
      muteHttpExceptions: true,
    })
  }
  if (existingId) {
    const r = send('https://www.googleapis.com/upload/drive/v3/files/' + existingId + '?uploadType=multipart', 'patch', { name: name })
    if (r.getResponseCode() === 200) return existingId
  }
  const r = send('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', 'post',
    { name: name, mimeType: 'application/vnd.google-apps.document', parents: [folderId] })
  if (r.getResponseCode() !== 200) throw new Error('Google Drive : ' + r.getContentText().slice(0, 200))
  return JSON.parse(r.getContentText()).id
}

// ---------------------------------------------------------------------------------------------
// WordPress (API REST, authentification par mot de passe d'application)
// ---------------------------------------------------------------------------------------------

function wp_(path, method, body) {
  const base = PROPS.getProperty('WP_URL').replace(/\/+$/, '')
  const auth = Utilities.base64Encode(PROPS.getProperty('WP_USER') + ':' + PROPS.getProperty('WP_APP_PASSWORD').replace(/\s+/g, ''))
  const res = UrlFetchApp.fetch(base + '/wp-json/wp/v2' + path, {
    method: method || 'get',
    contentType: 'application/json',
    headers: { Authorization: 'Basic ' + auth },
    payload: body ? JSON.stringify(body) : undefined,
    muteHttpExceptions: true,
  })
  const code = res.getResponseCode()
  const text = res.getContentText()
  if (code === 401 || code === 403) {
    // Code précis renvoyé par WordPress (ex. rest_forbidden, rest_cannot_edit_others, incorrect_password) : un 401 vient en
    // général des identifiants, un 403 plutôt d'un droit manquant ou d'une extension de sécurité qui bloque cette adresse.
    let wpCode = ''
    try { const j = JSON.parse(text); wpCode = j.code ? ' [' + j.code + (j.message ? ' : ' + String(j.message).replace(/<[^>]+>/g, '').slice(0, 120) : '') + ']' : '' } catch (err) { wpCode = '' }
    const e = new Error(code === 401
      ? 'WordPress a refusé l\'accès (401)' + wpCode + ' : vérifiez WP_USER et le mot de passe d\'application.'
      : 'WordPress a refusé l\'accès (403)' + wpCode + ' sur ' + path.split('?')[0] + ' : droit insuffisant du compte du programme, ou adresse bloquée par une extension de sécurité.')
    e.httpCode = code
    throw e
  }
  if (code === 404) {
    // 404 avec un code WordPress (ex. rest_post_invalid_id) : l'élément demandé n'existe pas ; sinon l'API elle-même est introuvable.
    let wpCode = ''
    try { wpCode = JSON.parse(text).code || '' } catch (err) { wpCode = '' }
    const e = new Error(wpCode
      ? 'WordPress : élément introuvable (' + wpCode + ') sur ' + path.split('?')[0] + '.'
      : 'API WordPress introuvable : vérifiez WP_URL (et que l\'API REST n\'est pas désactivée).')
    e.httpCode = 404
    e.wpCode = wpCode
    throw e
  }
  if (code >= 300) throw new Error('WordPress (' + code + ') : ' + text.slice(0, 200))
  return JSON.parse(text)
}

/** Nom d'un terme WordPress (les caractères spéciaux arrivent encodés : « &amp; », « &#8217; »…). */
function termName_(s) {
  return String(s || '').replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(+n) })
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
}

/** Catégories du site (toutes) et étiquettes les plus utilisées, pour l'appli et pour Claude. */
function siteTaxonomy_() {
  const categories = []
  for (let page = 1; page <= 5; page++) {
    const list = wp_('/categories?per_page=100&page=' + page + '&orderby=name&hide_empty=false&_fields=id,name,parent,count')
    list.forEach(function (c) { categories.push({ id: c.id, name: termName_(c.name), parent: c.parent || 0, count: c.count || 0 }) })
    if (list.length < 100) break
  }
  const tags = wp_('/tags?per_page=100&orderby=count&order=desc&_fields=id,name,count')
    .filter(function (t) { return t.count > 0 }).map(function (t) { return { name: termName_(t.name), count: t.count } })
  return { categories: categories, tags: tags }
}

/**
 * Identifiant d'une catégorie ou d'une étiquette existante (nom identique, majuscules et accents codés ignorés).
 * create : étiquette absente créée ; une catégorie, elle, n'est jamais créée (null si elle n'existe pas).
 */
function termId_(taxonomy, name, create) {
  const found = wp_('/' + taxonomy + '?per_page=100&search=' + encodeURIComponent(name))
  const lower = name.trim().toLowerCase()
  for (let i = 0; i < found.length; i++) {
    if (termName_(found[i].name).toLowerCase() === lower) return found[i].id
  }
  if (!create) return null
  try { return wp_('/' + taxonomy, 'post', { name: name }).id } catch (err) { return null } // droits insuffisants : on ignore
}

/**
 * Identifiant WordPress du compte d'une plume (retrouvé par son identifiant de connexion, gardé ensuite dans les
 * propriétés du script : ce n'est pas un secret). null si le compte n'existe pas ou n'est pas lisible.
 */
function plumeAuthorId_(plume) {
  const login = PLUME_COMPTES[plume]
  if (!login) return null
  const cached = PROPS.getProperty('auteur:' + login)
  if (cached) return Number(cached)
  let users = []
  try { users = wp_('/users?per_page=100&context=edit&_fields=id,name,slug,username') } catch (err) {
    // Sans le droit de lister les comptes (rôle Éditeur) : recherche par adresse du profil (comptes ayant publié).
    try { users = wp_('/users?per_page=100&slug=' + encodeURIComponent(login.toLowerCase()) + '&_fields=id,name,slug') } catch (e) { users = [] }
  }
  const u = users.filter(function (x) { return String(x.username || x.slug || '').toLowerCase() === login.toLowerCase() })[0]
  if (!u) return null
  PROPS.setProperty('auteur:' + login, String(u.id))
  return u.id
}

function upsertWordPressDraft_(existingId, a, html, featuredId) {
  // Auteur du brouillon : le compte WordPress de la plume qui a rédigé l'article.
  const authorId = PLUME_COMPTES[a.profil] ? plumeAuthorId_(a.profil) : null
  const notes = []
  if (PLUME_COMPTES[a.profil] && !authorId) {
    const msg = 'Compte WordPress de la plume ' + a.profil + ' (' + PLUME_COMPTES[a.profil] + ') introuvable : article attribué au compte du programme.'
    notes.push(msg)
    a.infos_manquantes = (a.infos_manquantes || []).filter(function (x) { return x !== msg }).concat([msg])
  }
  const catId = a.categorie ? termId_('categories', a.categorie, false) : null
  const categories = catId ? [catId] : []
  const warning = a.categorie && !catId ? 'catégorie « ' + a.categorie + ' » inconnue dans WordPress : article enregistré sans cette catégorie' : null
  const tags = (a.etiquettes || []).map(function (t) { return termId_('tags', t, true) }).filter(Boolean)
  const post = { title: a.titre, content: html, excerpt: a.extrait, status: 'draft', categories: categories, tags: tags }
  if (featuredId) post.featured_media = featuredId // première photo de la galerie = image à la une
  if (authorId) post.author = authorId
  // Si le compte du programme ne peut pas attribuer l'article à un autre auteur (rôle Éditeur requis), on le signale
  // et on enregistre l'article sans changer d'auteur (rien n'est contourné).
  const save_ = function (path, body) {
    try { return wp_(path, 'post', body) } catch (err) {
      if (!body.author) throw err
      const retry = Object.assign({}, body); delete retry.author
      const res = wp_(path, 'post', retry)
      notes.push('le compte du programme ne peut pas attribuer l\'article à ' + a.profil + ' (rôle Éditeur ou Administrateur requis)')
      return res
    }
  }
  let res = null
  if (existingId) {
    // Nouvelle rédaction de la même fiche (fiche corrigée) : on met à jour l'article existant SANS changer son statut
    // (un brouillon reste un brouillon ; un article déjà publié est corrigé en ligne).
    try {
      const current = wp_('/posts/' + existingId + '?context=edit')
      if (current && current.status !== 'trash') {
        const update = Object.assign({}, post)
        delete update.status
        res = save_('/posts/' + existingId, update)
      }
    } catch (err) { res = null }
  }
  if (!res) res = save_('/posts', post)
  const base = PROPS.getProperty('WP_URL').replace(/\/+$/, '')
  const all = [warning].concat(notes).filter(Boolean)
  return { id: res.id, editUrl: base + '/wp-admin/post.php?post=' + res.id + '&action=edit', warning: all.length ? all.join(' ; ') : null }
}

// ---------------------------------------------------------------------------------------------
// Montage corrigé : nouvelle vidéo YouTube à la place de l'ancienne
// ---------------------------------------------------------------------------------------------

/**
 * La fiche contient déjà le lien de la nouvelle vidéo. On remplace l'ancien lien dans l'article WordPress
 * (sans réécrire le texte), on reprend titre et chapô sur la nouvelle vidéo, et l'ancienne passe en privée.
 */
function processVideoUpdate_(jsonId, oldVideoId, state) {
  const f = loadFiche_(jsonId, state)
  const file = f.file
  const fiche = f.fiche
  const r = f.previous
  const newId = fiche.video && fiche.video.youtube_id
  const newUrl = fiche.video && fiche.video.url
  if (!newId || !newUrl) throw new Error('La fiche ne contient pas le lien de la nouvelle vidéo.')
  const out = { wpUpdated: false, wpError: null, ytUpdated: false, ytError: null, oldVideoPrivate: false }

  // 1. Article WordPress : ancien lien → nouveau lien.
  if (r.wp_post_id && PROPS.getProperty('WP_URL') && oldVideoId && oldVideoId !== newId) {
    try {
      const post = wp_('/posts/' + r.wp_post_id + '?context=edit')
      const raw = (post.content && post.content.raw) || ''
      const replaced = raw
        .split('https://youtu.be/' + oldVideoId).join(newUrl)
        .split('https://www.youtube.com/watch?v=' + oldVideoId).join(newUrl)
        .split('youtu.be/' + oldVideoId).join(newUrl.replace(/^https?:\/\//, ''))
      if (replaced !== raw) { wp_('/posts/' + r.wp_post_id, 'post', { content: replaced }); out.wpUpdated = true }
      else out.wpError = "Ancien lien vidéo introuvable dans l'article : vérifiez la vidéo intégrée."
    } catch (err) { out.wpError = String(err.message || err) }
  }

  // 2. Nouvelle vidéo : titre de l'article et chapô en description.
  let base = null
  if (r.titre) {
    try { base = updateYouTubeVideo_(newId, { titre: r.titre, chapo: r.chapo || '' }, null); out.ytUpdated = true } catch (err) { out.ytError = String(err.message || err) }
  }

  // 3. Ancienne vidéo : privée (réversible dans YouTube Studio), plus visible avec son lien.
  if (oldVideoId && oldVideoId !== newId) {
    try { YouTube.Videos.update({ id: oldVideoId, status: { privacyStatus: 'private' } }, 'status'); out.oldVideoPrivate = true }
    catch (err) { out.ytError = (out.ytError ? out.ytError + ' ; ' : '') + 'ancienne vidéo : ' + String(err.message || err) }
  }

  fiche.redaction = Object.assign({}, r, { video_maj: new Date().toISOString() }, base !== null ? { yt_base_description: base, yt_video_id: newId } : {})
  file.setContent(JSON.stringify(fiche, null, 2))
  out.state = fiche.redaction
  return out
}

// ---------------------------------------------------------------------------------------------
// Galerie photo : médiathèque WordPress et bloc « Galerie »
// ---------------------------------------------------------------------------------------------

/** Envoie (ou réutilise) chaque photo dans la médiathèque, avec sa légende et son texte alternatif. */
function uploadGallery_(photos, captions, known, credit) {
  const base = PROPS.getProperty('WP_URL').replace(/\/+$/, '')
  const auth = 'Basic ' + Utilities.base64Encode(PROPS.getProperty('WP_USER') + ':' + PROPS.getProperty('WP_APP_PASSWORD').replace(/\s+/g, ''))
  return photos.map(function (p, i) {
    const cap = captions[i] || { legende: '', texte_alternatif: '' }
    let item = null
    if (known[p.driveId]) {
      try { item = wp_('/media/' + known[p.driveId] + '?context=edit') } catch (err) { item = null } // supprimée de la médiathèque
    }
    if (!item) {
      const filename = (p.name || ('photo-' + (i + 1))).replace(/[^\w.-]+/g, '-').replace(/\.(heic|heif|png|webp)$/i, '').replace(/(\.jpe?g)?$/i, '.jpg')
      const res = UrlFetchApp.fetch(base + '/wp-json/wp/v2/media', {
        method: 'post',
        contentType: 'image/jpeg',
        headers: { Authorization: auth, 'Content-Disposition': 'attachment; filename="' + filename + '"' },
        payload: p.blob.getBytes(),
        muteHttpExceptions: true,
      })
      if (res.getResponseCode() >= 300) throw new Error('envoi de la photo ' + (i + 1) + ' refusé (' + res.getResponseCode() + ') : ' + res.getContentText().slice(0, 150))
      item = JSON.parse(res.getContentText())
    }
    item = wp_('/media/' + item.id, 'post', { alt_text: cap.texte_alternatif, caption: cap.legende, title: cap.legende || 'Photo ' + (i + 1) })
    const sizes = (item.media_details && item.media_details.sizes) || {}
    const url = (sizes.large && sizes.large.source_url) || item.source_url
    return { id: item.id, url: url, alt: cap.texte_alternatif, caption: cap.legende, driveId: p.driveId }
  })
}

/** Bloc Galerie (éditeur de blocs WordPress), suivi du crédit photo. */
function galleryBlock_(media, credit) {
  const attr = function (s) { return esc_(s).replace(/"/g, '&quot;') }
  const images = media.map(function (m) {
    return '<!-- wp:image {"id":' + m.id + ',"sizeSlug":"large","linkDestination":"none"} -->\n' +
      '<figure class="wp-block-image size-large"><img src="' + attr(m.url) + '" alt="' + attr(m.alt) + '" class="wp-image-' + m.id + '"/>' +
      (m.caption ? '<figcaption class="wp-element-caption">' + esc_(m.caption) + '</figcaption>' : '') + '</figure>\n<!-- /wp:image -->'
  }).join('\n\n')
  return '<h2>En images</h2>\n\n<!-- wp:gallery {"linkTo":"none"} -->\n<figure class="wp-block-gallery has-nested-images columns-default is-cropped">\n' +
    images + '\n</figure>\n<!-- /wp:gallery -->' + (credit ? '\n\n<p><small>' + esc_(credit) + '</small></p>' : '')
}

// ---------------------------------------------------------------------------------------------
// YouTube : titre et description de la vidéo
// ---------------------------------------------------------------------------------------------

/**
 * Titre de la vidéo = titre de l'article ; description = chapô, puis la description d'origine (chapitres, crédits).
 * Renvoie la description d'origine, mémorisée dans la fiche pour les rédactions suivantes.
 * Le compte Google du programme doit être celui de la chaîne YouTube.
 */
function updateYouTubeVideo_(videoId, a, baseDescription) {
  const res = YouTube.Videos.list('snippet', { id: videoId })
  if (!res.items || !res.items.length) {
    throw new Error("Vidéo introuvable : le compte Google du programme de rédaction doit être celui de la chaîne YouTube.")
  }
  const sn = res.items[0].snippet
  const base = baseDescription !== null && baseDescription !== undefined ? baseDescription : (sn.description || '')
  const clean = function (s) { return String(s || '').replace(/[<>]/g, '').trim() } // caractères refusés par YouTube
  const chapo = clean(a.chapo)
  YouTube.Videos.update({
    id: videoId,
    snippet: {
      title: clean(a.titre).slice(0, 100) || sn.title,
      description: (chapo + (base ? '\n\n' + base : '')).slice(0, 5000),
      categoryId: sn.categoryId, // obligatoire lors d'une mise à jour
      tags: sn.tags,
      defaultLanguage: sn.defaultLanguage || 'fr',
      defaultAudioLanguage: sn.defaultAudioLanguage || 'fr',
    },
  }, 'snippet')
  return base
}

// ---------------------------------------------------------------------------------------------
// Génériques de la vidéo : textes courts tirés de l'article (ou de la fiche)
// ---------------------------------------------------------------------------------------------

const CARD_PROMPT = `Tu écris les textes des génériques d'une vidéo d'information façon journal télévisé (PBP Médias),
à partir de l'article ou de la fiche fournis. Les textes s'affichent en grand à l'écran : ils doivent être très courts,
percutants et exacts.
- Générique de début : « etiquette » = la rubrique en MAJUSCULES (ex. REPORTAGE, ACTUALITÉ, PORTRAIT, AGENDA, SPORT ;
  24 caractères max) ; « titre » = l'essentiel en 60 caractères max (pas forcément le titre de l'article) ; « sous_titre »
  = l'angle ou le complément en 80 caractères max ; « auteur », « date » et « lieu » : repris de la source s'ils y figurent,
  sinon chaîne vide (date au format court, ex. « 30 novembre 2026 » ; lieu = commune).
- Générique de fin : « etiquette » courte (ex. À BIENTÔT, À SUIVRE, FIN) ; « titre » = une phrase de conclusion ou un rendez-vous
  (60 caractères max) ; « sous_titre » = une information pratique ou un appel (site, date suivante… ; 80 caractères max,
  peut être vide) ; « credits » = 2 à 6 lignes rôle / nom tirées de la source (ex. « Reportage » : l'auteur, « Avec » : les
  personnes interviewées, « Remerciements »).
Règle absolue : n'invente aucun nom, aucune date, aucun lieu, aucun chiffre. Une information absente reste vide.
Français correct, typographie française, pas d'emoji.`

const CARD_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['debut', 'fin'],
  properties: {
    debut: {
      type: 'object', additionalProperties: false, required: ['etiquette', 'titre', 'sous_titre', 'auteur', 'date', 'lieu'],
      properties: { etiquette: { type: 'string' }, titre: { type: 'string' }, sous_titre: { type: 'string' }, auteur: { type: 'string' }, date: { type: 'string' }, lieu: { type: 'string' } },
    },
    fin: {
      type: 'object', additionalProperties: false, required: ['etiquette', 'titre', 'sous_titre', 'credits'],
      properties: {
        etiquette: { type: 'string' }, titre: { type: 'string' }, sous_titre: { type: 'string' },
        credits: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['role', 'nom'], properties: { role: { type: 'string' }, nom: { type: 'string' } } } },
      },
    },
  },
}

/** Textes des génériques de début et de fin, à partir de l'article (ou de la fiche) envoyé par l'appli. */
function cardTexts_(source) {
  const text = 'Voici la source (article publié si disponible, sinon fiche). Rédige les textes des deux génériques.\n\n' + JSON.stringify(source, null, 2).slice(0, 30000)
  return claude_(CARD_PROMPT, [{ type: 'text', text: text }], CARD_SCHEMA, 3000, 'low')
}

const QUOTES_PROMPT = `Tu choisis des citations pour un article d'information locale (PBP Médias), dans les paroles
d'interviews transcrites. Pour chaque interview, propose jusqu'à 3 citations, de la plus forte à la moins forte :
- un passage continu, recopié EXACTEMENT tel qu'il figure dans le texte (mêmes mots, même ordre ; seule la ponctuation peut
  être ajustée), de 12 à 45 mots, qui commence et finit sur une phrase ou une proposition complète ;
- qui porte une information, un ressenti ou un engagement propre à la personne (pas une banalité, pas une hésitation) ;
- jamais de reformulation, de coupe au milieu, ni de mot ajouté.
Si une interview n'offre aucun passage qui convient, renvoie une liste vide pour elle.`

const QUOTES_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['interviews'],
  properties: {
    interviews: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'citations'], properties: { n: { type: 'integer' }, citations: { type: 'array', items: { type: 'string' } } } } },
  },
}

/** Citations proposées pour chaque interview (n = numéro dans la liste reçue). L'appli vérifie qu'elles sont mot pour mot. */
function quoteIdeas_(interviews) {
  if (!Array.isArray(interviews) || !interviews.length) return { interviews: [] }
  const list = interviews.slice(0, 20).map(function (t, i) { return { n: i + 1, personne: String(t.personne || ''), paroles: String(t.paroles || '').slice(0, 15000) } })
  const r = claude_(QUOTES_PROMPT, [{ type: 'text', text: 'Interviews :\n' + JSON.stringify(list, null, 2) }], QUOTES_SCHEMA, 4000, 'low')
  return { interviews: (r.interviews || []).filter(function (x) { return x && x.n >= 1 && x.n <= list.length }) }
}

const QUESTIONS_PROMPT = `Tu es secrétaire de rédaction d'un média d'information locale (PBP Médias). On te donne tout ce qui
est connu d'un sujet : la fiche du reporter (faits, personnes, citations, contexte), les transcriptions des interviews de la
vidéo, les réponses déjà données et, s'il existe, l'article déjà rédigé. Pose les questions qui permettront d'écrire un
article complet et exact.
- Cherche ce qui manque vraiment au lecteur : qui (nom complet et fonction exacte des personnes citées), quoi, quand
  (date, horaires), où (lieu précis), combien (chiffres, prix, participants), pourquoi, la suite (prochaine date, contact,
  inscription, site).
- Vérifie d'abord dans TOUTES les sources fournies : ne pose jamais une question dont la réponse y figure déjà, même
  formulée autrement (une transcription d'interview compte), ni une question de la liste « déjà posées ».
- Demande aussi de confirmer l'orthographe d'un nom propre seulement s'il n'apparaît qu'à l'oral (transcription).
- Une question = une seule information, courte, à laquelle on répond en une ligne ; tutoiement interdit, vouvoiement neutre.
- 8 questions au plus, de la plus importante à la moins importante ; aucune si la fiche est complète.
- Écris toujours « Plounéour-Brignogan-Plages » ainsi (trois majuscules, traits d'union), sans mention du département.
Pas d'emoji.`

const QUESTIONS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['questions'],
  properties: { questions: { type: 'array', items: { type: 'string' } } },
}

/** Questions pour compléter la fiche, d'après tout ce qui est connu (fiche, transcriptions, réponses, article rédigé). */
function briefQuestions_(fiche, article, deja) {
  const known = { fiche: fiche, article_redige: article || null, questions_deja_posees: (Array.isArray(deja) ? deja : []).slice(0, 60) }
  const text = 'Voici tout ce qui est connu du sujet. Propose les questions utiles.\n\n' + JSON.stringify(known, null, 2).slice(0, 60000)
  const r = claude_(QUESTIONS_PROMPT, [{ type: 'text', text: text }], QUESTIONS_SCHEMA, 3000, 'low')
  return { questions: (r.questions || []).map(function (q) { return String(q || '').trim() }).filter(Boolean).slice(0, 8) }
}

const SUBTITLE_PROMPT = `Tu relis des sous-titres produits par une transcription automatique (Whisper) d'une vidéo
d'information locale (PBP Médias). Le contexte fourni (fiche de l'article, légendes, génériques) donne les noms des
personnes, des lieux, des associations et des événements.
Corrige uniquement :
- l'orthographe des noms propres (personnes, communes, lieux-dits, associations, événements), d'après le contexte ;
- les mots mal entendus évidents (homophones, mots coupés) quand le sens ne laisse aucun doute ;
- les majuscules, les accents et la ponctuation.
Règles :
- garde exactement les mots prononcés : ne reformule pas, ne résume pas, n'ajoute rien, ne retire rien (le style oral reste) ;
- une ligne reste une ligne : renvoie chaque ligne avec son numéro « n », même inchangée ;
- en cas de doute, laisse la ligne telle quelle ;
- écris toujours « Plounéour-Brignogan-Plages » ainsi (trois majuscules, traits d'union), sans mention du département ;
- typographie française (espace avant « : ; ? ! », guillemets « »), pas d'emoji.`

const SUBTITLE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['lignes'],
  properties: {
    lignes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'texte'], properties: { n: { type: 'integer' }, texte: { type: 'string' } } } },
  },
}

/** Sous-titres corrigés (noms propres, mots mal entendus), ligne par ligne ; une ligne absente de la réponse reste inchangée. */
function subtitleFix_(lines, context) {
  if (!Array.isArray(lines) || !lines.length) return { lignes: [] }
  if (lines.length > 400) throw new Error('Trop de lignes de sous-titres en une fois (400 au plus).')
  const numbered = lines.map(function (t, i) { return { n: i + 1, texte: String(t || '') } })
  const text = 'Contexte :\n' + JSON.stringify(context, null, 2).slice(0, 20000) +
    '\n\nSous-titres à relire (renvoie toutes les lignes, avec leur numéro) :\n' + JSON.stringify(numbered)
  const r = claude_(SUBTITLE_PROMPT, [{ type: 'text', text: text }], SUBTITLE_SCHEMA, Math.min(32000, 2000 + lines.length * 120), 'low')
  const byN = {}
  ;(r.lignes || []).forEach(function (l) { if (l && l.n >= 1 && l.n <= lines.length && typeof l.texte === 'string' && l.texte.trim()) byN[l.n] = l.texte.trim() })
  return { lignes: lines.map(function (t, i) { return byN[i + 1] || t }) }
}

// ---------------------------------------------------------------------------------------------
// Équipe : comptes (feuille Google), sessions, projets envoyés par les reporters pour validation
// ---------------------------------------------------------------------------------------------

const SESSION_DAYS = 30
const ACCOUNT_HEADERS = ['Identifiant', 'Mot de passe', 'Profil (Owner ou Reporter)', 'Nom affiché', 'Actif (oui / non)']

/** Comptes de la feuille : identifiant, mot de passe, profil, nom, actif. */
function accounts_() {
  const id = PROPS.getProperty('ACCOUNTS_SHEET_ID')
  if (!id) throw new Error("Aucune feuille de comptes : exécutez creerFeuilleComptes dans l'éditeur Apps Script.")
  const rows = SpreadsheetApp.openById(id).getSheets()[0].getDataRange().getValues().slice(1)
  return rows.filter(function (r) { return String(r[0]).trim() }).map(function (r) {
    const profil = String(r[2]).toLowerCase()
    return {
      login: String(r[0]).trim().toLowerCase(),
      password: String(r[1]),
      role: /owner|propri|admin/.test(profil) ? 'owner' : 'reporter',
      name: String(r[3]).trim() || String(r[0]).trim(),
      active: !/^(non|no|0|false|faux)$/i.test(String(r[4]).trim()),
    }
  })
}

/** Comptes sans les mots de passe, gardés 5 minutes en cache (vérification de chaque appel). */
function publicAccounts_() {
  const cache = CacheService.getScriptCache()
  const hit = cache.get('accounts')
  if (hit) return JSON.parse(hit)
  const list = accounts_().map(function (a) { return { login: a.login, role: a.role, name: a.name, active: a.active } })
  cache.put('accounts', JSON.stringify(list), 300)
  return list
}

function b64url_(bytesOrText) {
  return Utilities.base64EncodeWebSafe(bytesOrText).replace(/=+$/, '')
}
function sign_(payload) {
  return b64url_(Utilities.computeHmacSha256Signature(payload, 'session:' + PROPS.getProperty('SHARED_SECRET')))
}

/** Connexion : vérifie identifiant et mot de passe (5 essais ratés = 15 minutes de blocage), renvoie un jeton signé. */
function login_(login, password) {
  const l = String(login || '').trim().toLowerCase()
  if (!l || !password) throw new Error('Saisissez votre identifiant et votre mot de passe.')
  const cache = CacheService.getScriptCache()
  const fails = Number(cache.get('echecs:' + l) || 0)
  if (fails >= 5) throw new Error('Trop d\'essais : patientez 15 minutes avant de réessayer.')
  const a = accounts_().filter(function (x) { return x.login === l })[0]
  if (!a || a.password !== String(password)) {
    cache.put('echecs:' + l, String(fails + 1), 900)
    Utilities.sleep(800)
    throw new Error('Identifiant ou mot de passe incorrect.')
  }
  if (!a.active) throw new Error('Ce compte est désactivé.')
  cache.remove('echecs:' + l)
  const payload = b64url_(JSON.stringify({ l: a.login, r: a.role, n: a.name, exp: Date.now() + SESSION_DAYS * 86400000 }))
  return { token: payload + '.' + sign_(payload), role: a.role, name: a.name, login: a.login }
}

/** Jeton valide et compte toujours actif (désactiver la ligne dans la feuille coupe l'accès en 5 minutes au plus). */
function checkToken_(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') < 0) return null
  const parts = token.split('.')
  if (sign_(parts[0]) !== parts[1]) return null
  let data
  try { data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString('UTF-8')) } catch (err) { return null }
  if (!data || data.exp < Date.now()) return null
  const a = publicAccounts_().filter(function (x) { return x.login === data.l })[0]
  if (!a || !a.active) return null
  return { login: a.login, role: a.role, name: a.name }
}

/** Dossier « Mon Montage – À valider » (créé au premier envoi). */
function submitFolder_() {
  const id = PROPS.getProperty('SUBMIT_FOLDER_ID')
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f } catch (err) { /* recréé plus bas */ } }
  const folder = DriveApp.createFolder('Mon Montage – À valider')
  PROPS.setProperty('SUBMIT_FOLDER_ID', folder.getId())
  return folder
}

function driveApi_(url, options) {
  const o = Object.assign({ muteHttpExceptions: true, followRedirects: false }, options || {})
  o.headers = Object.assign({ Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, o.headers || {})
  return UrlFetchApp.fetch(url, o)
}

/**
 * Début d'un envoi : session d'envoi Drive (reprenable) créée avec le compte de l'owner, dans le dossier « À valider ».
 * Le fichier (.monmontage) arrive ensuite par morceaux (submitChunk_).
 */
function submitStart_(who, req) {
  const size = Number(req.size)
  if (!size || size <= 0) throw new Error('Envoi vide.')
  if (size > 4 * 1024 * 1024 * 1024) throw new Error('Projet trop volumineux pour un envoi (4 Go au plus).')
  const title = String(req.title || 'Projet').slice(0, 80)
  const day = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd HH-mm')
  const meta = {
    name: title.replace(/[\\/:*?"<>|]+/g, '-') + ' – ' + who.name + ' – ' + day + '.monmontage',
    parents: [submitFolder_().getId()],
    mimeType: 'application/octet-stream',
    description: 'Projet Mon Montage envoyé pour validation par ' + who.name,
    appProperties: { monmontage: 'envoi', projectId: String(req.projectId || ''), reporter: who.login, reporterName: who.name.slice(0, 60), title: title.slice(0, 100), statut: 'a_valider', envoiLe: String(Date.now()) },
  }
  const res = driveApi_('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'post', contentType: 'application/json; charset=UTF-8', payload: JSON.stringify(meta),
    headers: { 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(size) },
  })
  const location = res.getHeaders()['Location'] || res.getHeaders()['location']
  if (res.getResponseCode() !== 200 || !location) throw new Error('Google Drive refuse l\'envoi (' + res.getResponseCode() + ') : ' + res.getContentText().slice(0, 150))
  const uploadId = Utilities.getUuid()
  CacheService.getScriptCache().put('envoi:' + uploadId, JSON.stringify({ uri: location, size: size, login: who.login, name: who.name, title: title, projectId: String(req.projectId || ''), appUrl: String(req.appUrl || '') }), 21600)
  return { uploadId: uploadId, chunkSize: 4 * 1024 * 1024 }
}

/** Un morceau de l'envoi (base64). Au dernier : fichier terminé, anciens envois du même projet mis à la corbeille. */
function submitChunk_(who, req) {
  const raw = CacheService.getScriptCache().get('envoi:' + req.uploadId)
  if (!raw) throw new Error('Envoi expiré : relancez l\'envoi.')
  const up = JSON.parse(raw)
  if (up.login !== who.login) throw new Error('Envoi d\'un autre compte.')
  const bytes = Utilities.base64Decode(String(req.data || ''))
  const start = Number(req.offset)
  const end = start + bytes.length - 1
  const res = UrlFetchApp.fetch(up.uri, {
    method: 'put', payload: bytes, contentType: 'application/octet-stream', muteHttpExceptions: true, followRedirects: false,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + up.size },
  })
  const code = res.getResponseCode()
  if (code === 308) {
    const range = res.getHeaders()['Range'] || res.getHeaders()['range'] || ''
    const received = range ? Number(range.split('-')[1]) + 1 : 0
    return { done: false, received: received }
  }
  if (code !== 200 && code !== 201) throw new Error('Envoi interrompu par Google Drive (' + code + ') : ' + res.getContentText().slice(0, 150))
  const fileId = JSON.parse(res.getContentText()).id
  CacheService.getScriptCache().remove('envoi:' + req.uploadId)
  // Un nouvel envoi du même projet remplace le précédent (encore à valider) dans la liste de l'owner.
  submissions_(who.login).forEach(function (s) {
    if (s.fileId !== fileId && s.projectId === up.projectId && s.statut === 'a_valider') { try { DriveApp.getFileById(s.fileId).setTrashed(true) } catch (err) { /* déjà retiré */ } }
  })
  try { notifySubmission_(up) } catch (err) { console.warn('Alerte non envoyée', err) }
  return { done: true, fileId: fileId }
}

/** Projets envoyés (login : ceux d'un reporter ; null : tous), du plus récent au plus ancien. */
function submissions_(login) {
  const folderId = PROPS.getProperty('SUBMIT_FOLDER_ID')
  if (!folderId) return []
  let q = "'" + folderId + "' in parents and trashed = false and appProperties has { key='monmontage' and value='envoi' }"
  if (login) q += " and appProperties has { key='reporter' and value='" + login.replace(/'/g, "\\'") + "' }"
  const res = driveApi_('https://www.googleapis.com/drive/v3/files?pageSize=200&orderBy=createdTime desc&fields=files(id,name,size,createdTime,appProperties)&q=' + encodeURIComponent(q))
  if (res.getResponseCode() !== 200) throw new Error('Google Drive (' + res.getResponseCode() + ') : ' + res.getContentText().slice(0, 150))
  return (JSON.parse(res.getContentText()).files || []).map(function (f) {
    const p = f.appProperties || {}
    return { fileId: f.id, name: f.name, size: Number(f.size || 0), projectId: p.projectId || '', reporter: p.reporter || '', reporterName: p.reporterName || '', title: p.title || f.name, statut: p.statut || 'a_valider', sentAt: Number(p.envoiLe || Date.parse(f.createdTime)), importedAt: Number(p.importeLe || 0) }
  })
}

/** Morceau d'un projet envoyé, pour l'importer dans l'appli de l'owner (base64). */
function downloadChunk_(fileId, offset, length) {
  const start = Number(offset) || 0
  const len = Math.min(Number(length) || 4194304, 8 * 1024 * 1024)
  const res = driveApi_('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media', { headers: { Range: 'bytes=' + start + '-' + (start + len - 1) } })
  const code = res.getResponseCode()
  if (code === 416) return { data: '', length: 0 }
  if (code !== 200 && code !== 206) throw new Error('Lecture du projet impossible (' + code + ').')
  const bytes = res.getContent()
  return { data: Utilities.base64Encode(bytes), length: bytes.length }
}

/** Statut d'un envoi : « importe » quand l'owner l'a importé, « publie » une fois publié. */
function setSubmissionStatus_(fileId, statut) {
  const props = { statut: String(statut || 'importe') }
  if (props.statut === 'importe') props.importeLe = String(Date.now())
  const res = driveApi_('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?fields=id', { method: 'patch', contentType: 'application/json', payload: JSON.stringify({ appProperties: props }) })
  if (res.getResponseCode() !== 200) throw new Error('Google Drive (' + res.getResponseCode() + ').')
  return { statut: props.statut }
}

// ---------------------------------------------------------------------------------------------
// Page « Village en images » : une section par projet (titre de l'article, 6 photos au plus), rangée sous le titre de
// son mois. Le reste de la page n'est jamais modifié ; chaque section est repérée par un bloc Groupe dont la classe
// porte l'identifiant du projet (monmontage-projet-…). Ajoutée quand l'article est en ligne, retirée sinon.
// ---------------------------------------------------------------------------------------------

const VILLAGE_MAX_PHOTOS = 6
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

function norm_(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
}
/** Numéro de mois (année × 12 + mois) d'un titre du type « Décembre 2026 », sinon null. */
function monthKey_(text) {
  const t = norm_(text)
  for (let i = 0; i < 12; i++) {
    const m = t.match(new RegExp('^' + norm_(MONTHS_FR[i]) + ' (\\d{4})$'))
    if (m) return Number(m[1]) * 12 + i
  }
  return null
}
function monthLabel_(key) {
  const m = MONTHS_FR[key % 12]
  return m.charAt(0).toUpperCase() + m.slice(1) + ' ' + Math.floor(key / 12)
}

/**
 * Page où le programme écrit les sections. Page faite avec Elementor (ou un autre constructeur) : page privée
 * « village-en-images-contenu-mon-montage », affichée dans la page publique par le code court [village_mon_montage]
 * (voir installerVillageCodeCourt). Sinon : la page publique elle-même.
 */
function villagePage_() {
  const contentId = PROPS.getProperty('VILLAGE_CONTENT_ID')
  if (contentId) {
    const p = wp_('/pages/' + contentId + '?context=edit&_fields=id,content')
    return { id: contentId, content: (p.content && p.content.raw) || '' }
  }
  return villagePublicPage_()
}

/** Page publique « Village en images » (propriété VILLAGE_PAGE_ID, sinon recherchée par son adresse « village-en-images »). */
function villagePublicPage_() {
  let id = PROPS.getProperty('VILLAGE_PAGE_ID')
  if (!id) {
    const slug = PROPS.getProperty('VILLAGE_PAGE_SLUG') || 'village-en-images'
    const found = wp_('/pages?slug=' + encodeURIComponent(slug) + '&status=publish,private,draft&context=edit&_fields=id')
    if (!found.length) throw new Error('page « ' + slug + ' » introuvable dans WordPress (propriété VILLAGE_PAGE_ID ou VILLAGE_PAGE_SLUG).')
    id = String(found[0].id)
    PROPS.setProperty('VILLAGE_PAGE_ID', id)
  }
  const page = wp_('/pages/' + id + '?context=edit&_fields=id,content')
  return { id: id, content: (page.content && page.content.raw) || '' }
}

/** Titres de mois présents dans la page (position, niveau, mois), dans l'ordre de la page. */
function monthHeadings_(content) {
  const out = []
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi
  let m
  while ((m = re.exec(content))) {
    const key = monthKey_(m[2])
    if (key === null) continue
    let start = m.index
    let end = m.index + m[0].length
    const before = content.slice(0, start).match(/<!-- wp:heading[^>]*-->\s*$/)
    if (before) start -= before[0].length
    const after = content.slice(end).match(/^\s*<!-- \/wp:heading -->/)
    if (after) end += after[0].length
    out.push({ start: start, end: end, level: Number(m[1]), key: key })
  }
  return out
}

const sectionRe_ = function (projectId) {
  return new RegExp('\\n*<!-- wp:group \\{"className":"monmontage-projet-' + projectId.replace(/[^\w-]/g, '') + '"[\\s\\S]*?<!-- \\/wp:group -->\\n*')
}

/** Retire les titres de mois créés par l'appli qui n'ont plus rien en dessous (avant le mois suivant ou la fin). */
function removeEmptyMonths_(content) {
  let c = content
  const heads = monthHeadings_(c)
  for (let i = heads.length - 1; i >= 0; i--) {
    const h = heads[i]
    if (c.slice(h.start, h.end).indexOf('monmontage-mois') < 0) continue
    const nextStart = i + 1 < heads.length ? heads[i + 1].start : c.length
    if (c.slice(h.end, nextStart).trim() === '') c = c.slice(0, h.start) + c.slice(h.end)
  }
  return c
}

/** Contenu de la page avec la section du projet retirée, puis remise (section null : seulement retirée). */
function placeSection_(content, projectId, monthKey, section) {
  let c = removeEmptyMonths_(content.replace(sectionRe_(projectId), '\n\n'))
  if (!section) return c
  const heads = monthHeadings_(c)
  const same = heads.filter(function (h) { return h.key === monthKey })[0]
  if (same) return c.slice(0, same.end) + '\n\n' + section + '\n\n' + c.slice(same.end)
  // Nouveau mois : titre créé à sa place, en respectant l'ordre de la page (récent en haut par défaut).
  const level = heads.length ? heads[0].level : 2
  // Titre marqué « monmontage-mois » : l'appli pourra le retirer s'il redevient vide (jamais les titres d'origine).
  const heading = '<!-- wp:heading {' + (level !== 2 ? '"level":' + level + ',' : '') + '"className":"monmontage-mois"} -->\n<h' + level + ' class="wp-block-heading monmontage-mois">' +
    monthLabel_(monthKey) + '</h' + level + '>\n<!-- /wp:heading -->'
  const ascending = heads.length >= 2 && heads[0].key < heads[1].key
  const next = heads.filter(function (h) { return ascending ? h.key > monthKey : h.key < monthKey })[0]
  const block = heading + '\n\n' + section + '\n\n'
  if (next) return c.slice(0, next.start) + block + c.slice(next.start)
  if (!heads.length) return block + c.replace(/^\s+/, '')
  return c.replace(/\s*$/, '') + '\n\n' + block
}

/** Photos de la médiathèque (une seule requête), dans l'ordre demandé ; celles qui n'existent plus sont ignorées. */
function mediaInfo_(ids) {
  if (!ids.length) return []
  const list = wp_('/media?include=' + ids.join(',') + '&per_page=100&_fields=id,source_url,alt_text,caption,media_details,mime_type')
  const byId = {}
  list.forEach(function (m) { byId[m.id] = m })
  return ids.map(function (id) { return byId[id] }).filter(function (m) { return m && String(m.mime_type || 'image/').indexOf('image/') === 0 })
}

/** Section d'un projet : titre de l'article (lien) et galerie (photos de la médiathèque, légendes). */
function villageSection_(projectId, post, mediaIds) {
  const attr = function (s) { return esc_(s).replace(/"/g, '&quot;') }
  const images = mediaInfo_(mediaIds).map(function (m) {
    const sizes = (m.media_details && m.media_details.sizes) || {}
    // Vignette légère dans la page (moyenne taille), photo entière au clic (lien vers l'original).
    const small = (sizes.medium && sizes.medium.source_url) || (sizes.thumbnail && sizes.thumbnail.source_url) || (sizes.large && sizes.large.source_url) || m.source_url
    const caption = termName_(String((m.caption && (m.caption.raw || m.caption.rendered)) || '').replace(/<[^>]+>/g, ''))
    return '<!-- wp:image {"id":' + m.id + ',"sizeSlug":"medium","linkDestination":"media"} -->\n' +
      '<figure class="wp-block-image size-medium"><a href="' + attr(m.source_url) + '"><img src="' + attr(small) + '" alt="' + attr(m.alt_text || '') + '" class="wp-image-' + m.id + '"/></a>' +
      (caption ? '<figcaption class="wp-element-caption">' + esc_(caption) + '</figcaption>' : '') + '</figure>\n<!-- /wp:image -->'
  }).join('\n\n')
  if (!images) return null
  const cls = 'monmontage-projet-' + projectId.replace(/[^\w-]/g, '')
  return '<!-- wp:group {"className":"' + cls + '","layout":{"type":"constrained"}} -->\n<div class="wp-block-group ' + cls + '">' +
    '<!-- wp:heading {"level":3} -->\n<h3 class="wp-block-heading"><a href="' + attr(post.link) + '">' + esc_(termName_((post.title && (post.title.raw || post.title.rendered)) || '')) + '</a></h3>\n<!-- /wp:heading -->\n\n' +
    '<!-- wp:gallery {"columns":3,"linkTo":"media"} -->\n<figure class="wp-block-gallery has-nested-images columns-3 is-cropped">\n' + images + '\n</figure>\n<!-- /wp:gallery --></div>\n<!-- /wp:group -->'
}

/**
 * Met à jour la page pour les fiches données ({ jsonId, fiche }) : section présente si l'article est en ligne, que le
 * projet n'est pas exclu et qu'il a des photos ; retirée sinon. Une seule modification de la page pour l'ensemble.
 * force : section reconstruite même si rien n'a changé (légendes modifiées par une republication).
 */
function updateVillage_(items, force) {
  let page = null
  let content = null
  let changed = false
  items.forEach(function (it) {
    const r = it.fiche.redaction || {}
    const projectId = String((it.fiche.projet && it.fiche.projet.id) || it.jsonId)
    PROPS.setProperty('village:' + it.jsonId, PROPS.getProperty('village:' + it.jsonId) || '-') // fiche suivie
    if (!r.wp_post_id) return
    let post
    try { post = wp_('/posts/' + r.wp_post_id + '?context=edit&_fields=id,status,date,link,title') } catch (err) { post = null }
    const media = r.wp_media || {}
    const mediaIds = (it.fiche.galerie || []).map(function (g) { return media[g.fichier_id] }).filter(Boolean).slice(0, VILLAGE_MAX_PHOTOS)
    const shown = !!post && post.status === 'publish' && it.fiche.village_en_images !== false && mediaIds.length > 0
    const monthKey = post ? new Date(post.date).getFullYear() * 12 + new Date(post.date).getMonth() : 0
    const key = shown ? JSON.stringify([monthKey, post.link, post.title && post.title.raw, mediaIds]) : '-'
    const stored = PROPS.getProperty('village:' + it.jsonId)
    if (!force && key === stored) return
    if (!shown && stored === '-') return
    if (!page) { page = villagePage_(); content = page.content }
    const next = placeSection_(content, projectId, monthKey, shown ? villageSection_(projectId, post, mediaIds) : null)
    if (next !== content) { content = next; changed = true }
    PROPS.setProperty('village:' + it.jsonId, key)
  })
  if (changed) wp_('/pages/' + page.id, 'post', { content: content.replace(/\n{3,}/g, '\n\n') })
  return { changed: changed }
}

/**
 * Passage régulier (déclencheur horaire, voir installerMiseAJourVillage) : un article mis en ligne directement dans
 * WordPress apparaît sur la page dans l'heure ; un article dépublié en est retiré.
 */
function majVillageEnImages() {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(30000)) return
  try {
    // Fiches publiées avant la mise en place (ou par une ancienne version) : retrouvées dans le Drive toutes les 6 heures.
    if (Date.now() - Number(PROPS.getProperty('VILLAGE_SCAN_AT') || 0) > 6 * 3600000) discoverFiches_()
    const items = trackedFiches_()
    const r = updateVillage_(items, false)
    console.log('Village en images : ' + items.length + ' projet(s) suivi(s)' + (r.changed ? ', page mise à jour.' : ', rien à changer.'))
    // Articles publiés directement dans WordPress (sans l'appli) : ajoutés aussi, sauf mois déjà faits à la main.
    if (PROPS.getProperty('VILLAGE_ARTICLES_WP') !== 'non') {
      try { const w = updateVillageWp_(items, 4 * 60000); console.log('Articles WordPress : ' + w.summary) }
      catch (err) { console.warn('Articles WordPress non traités : ' + (err.message || err)) }
    }
  } finally {
    lock.releaseLock()
  }
}

/** Fiches suivies pour la page (propriétés « village:<id> »), relues dans le Drive. */
function trackedFiches_() {
  const items = []
  Object.keys(PROPS.getProperties()).filter(function (k) { return k.indexOf('village:') === 0 }).forEach(function (k) {
    const jsonId = k.slice(8)
    try { items.push({ jsonId: jsonId, fiche: JSON.parse(DriveApp.getFileById(jsonId).getBlob().getDataAsString('UTF-8')) }) }
    catch (err) { PROPS.deleteProperty(k) } // fiche supprimée
  })
  return items
}

/** Retrouve dans le Drive toutes les fiches Mon Montage déjà envoyées dans WordPress, et les ajoute au suivi. */
function discoverFiches_() {
  let found = 0
  const it = DriveApp.searchFiles("mimeType = 'application/json' and trashed = false and title contains '.json'")
  while (it.hasNext()) {
    const f = it.next()
    if (f.getSize() > 2000000) continue
    try {
      const fiche = JSON.parse(f.getBlob().getDataAsString('UTF-8'))
      if (fiche.schema !== 'monmontage.article/1' || !(fiche.redaction && fiche.redaction.wp_post_id)) continue
      if (PROPS.getProperty('village:' + f.getId()) === null) PROPS.setProperty('village:' + f.getId(), '-')
      found++
    } catch (err) { /* autre fichier JSON */ }
  }
  PROPS.setProperty('VILLAGE_SCAN_AT', String(Date.now()))
  return found
}

/**
 * Diagnostic de la page « Village en images » (à lancer depuis l'éditeur) : page trouvée, titres de mois reconnus,
 * déclencheur horaire, et pour chaque article : statut, photos, raison s'il n'est pas affiché. Puis mise à jour forcée.
 */
function diagnostiquerVillage() {
  const triggers = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'majVillageEnImages' })
  console.log('Mise à jour horaire : ' + (triggers.length ? 'installée.' : 'NON INSTALLÉE — exécutez installerMiseAJourVillage.'))
  let page, pub
  try { page = villagePage_(); pub = villagePublicPage_() } catch (err) { console.log('Page : ' + err.message); return }
  const shortcodeMode = !!PROPS.getProperty('VILLAGE_CONTENT_ID')
  if (shortcodeMode) console.log('Mode code court : sections écrites dans la page privée n° ' + page.id + ', affichées dans la page publique par [village_mon_montage].')
  const view = wp_('/pages/' + pub.id + '?_fields=id,link,title,content')
  const rendered = (view.content && view.content.rendered) || ''
  const heads = monthHeadings_(page.content)
  console.log('Page n° ' + page.id + ' (' + view.link + ') : ' + heads.length + ' titre(s) de mois reconnu(s) dans son contenu' +
    (heads.length ? ' (' + heads.slice(0, 4).map(function (h) { return monthLabel_(h.key) }).join(', ') + (heads.length > 4 ? '…' : '') + ').' : '.'))
  if (!shortcodeMode && (!page.content.trim() || (!heads.length && monthHeadings_(rendered).length))) {
    console.log('ATTENTION : le contenu modifiable de la page est vide ou différent de ce qui s\'affiche : la page est sans doute construite avec un ' +
      'constructeur de pages (Elementor, Divi…). Le programme ne peut modifier que le contenu standard de WordPress (éditeur de blocs).')
  }
  console.log('Fiches retrouvées dans le Drive : ' + discoverFiches_() + '.')
  const items = trackedFiches_()
  items.forEach(function (it) {
    const r = it.fiche.redaction || {}
    let post = null
    try { post = wp_('/posts/' + r.wp_post_id + '?context=edit&_fields=id,status,date,title') } catch (err) { post = null }
    const media = r.wp_media || {}
    const photos = (it.fiche.galerie || []).filter(function (g) { return media[g.fichier_id] }).length
    const title = post ? termName_((post.title && post.title.raw) || '') : (r.titre || it.jsonId)
    const why = !post ? 'article introuvable dans WordPress' : post.status !== 'publish' ? 'pas en ligne (statut : ' + post.status + ')'
      : it.fiche.village_en_images === false ? 'exclu dans l\'appli' : !photos ? 'aucune photo dans la galerie de l\'article' : null
    console.log('« ' + title + ' » : ' + (why ? 'non affiché — ' + why : photos + ' photo(s), à afficher') + '.')
  })
  const res = updateVillage_(items, true)
  // Page publique telle que les visiteurs la voient (Elementor compris) ; paramètre ajouté pour éviter un cache.
  let after = ''
  try { after = UrlFetchApp.fetch(view.link + (view.link.indexOf('?') < 0 ? '?' : '&') + 'mmverif=' + Date.now(), { muteHttpExceptions: true }).getContentText() }
  catch (err) { after = (wp_('/pages/' + pub.id + '?_fields=content').content || {}).rendered || '' }
  const shown = (after.match(/class="[^"]*\bmonmontage-projet-/g) || []).length
  console.log('Mise à jour : ' + (res.changed ? 'page modifiée' : 'aucun changement') + ' ; sections de projets visibles sur la page : ' + shown + '.')
  if (shortcodeMode && !shown) console.log('Sections pas encore visibles : vérifiez que le code « Code Snippets » est activé et que le widget « Code court » [village_mon_montage] est dans la page Elementor (puis « Mettre à jour »).')
  else if (!shortcodeMode && res.changed && !shown) console.log('ATTENTION : la page a été modifiée mais les sections ne s\'affichent pas : constructeur de pages probable (Elementor…) : exécutez installerVillageCodeCourt.')
}

const VILLAGE_CONTENT_SLUG = 'village-en-images-contenu-mon-montage'

/**
 * À lancer une fois si la page « Village en images » est faite avec Elementor (ou un autre constructeur de pages) :
 * crée la page privée qui reçoit les sections, retire de la page publique les sections écrites auparavant (invisibles),
 * et remplit la page privée avec les articles en ligne. Il reste à ajouter le code court [village_mon_montage].
 */
function installerVillageCodeCourt() {
  let found = wp_('/pages?slug=' + VILLAGE_CONTENT_SLUG + '&status=publish,private,draft&context=edit&_fields=id')
  let id = found.length ? found[0].id : null
  if (!id) {
    id = wp_('/pages', 'post', {
      title: 'Village en images – contenu Mon Montage (ne pas supprimer)', slug: VILLAGE_CONTENT_SLUG, status: 'private',
      content: '', // tenue à jour par Mon Montage ; tout ce qu'elle contient s'affiche dans « Village en images »
    }).id
  }
  PROPS.setProperty('VILLAGE_CONTENT_ID', String(id))
  // Sections déjà écrites dans la page publique (invisibles avec Elementor) : retirées.
  try {
    const pub = villagePublicPage_()
    let c = pub.content.replace(/\n*<!-- wp:group \{"className":"monmontage-projet-[\s\S]*?<!-- \/wp:group -->\n*/g, '\n\n')
    c = removeEmptyMonths_(c)
    if (c !== pub.content) wp_('/pages/' + pub.id, 'post', { content: c.replace(/\n{3,}/g, '\n\n') })
  } catch (err) { console.warn('Page publique non nettoyée', err) }
  // Remplissage de la page privée avec tous les articles suivis.
  discoverFiches_()
  const items = trackedFiches_()
  items.forEach(function (it) { PROPS.setProperty('village:' + it.jsonId, '-') })
  const r = updateVillage_(items, true)
  console.log('Page privée n° ' + id + ' prête (' + (r.changed ? 'sections ajoutées' : 'aucun article en ligne avec photos pour l\'instant') + ').')
  console.log('Étape suivante dans WordPress : extension « Code Snippets » › ajoutez le code fourni (automation/wordpress/village-code-court.php), ' +
    'puis dans Elementor, page « Village en images » › widget « Code court » › [village_mon_montage].')
}

/**
 * À lancer après un changement de présentation : reconstruit toutes les sections (articles de l'appli et du site),
 * par exemple pour passer aux petites vignettes. Le contenu d'origine de la page n'est pas touché.
 */
function reconstruireVillage() {
  discoverFiches_()
  const items = trackedFiches_()
  const r = updateVillage_(items, true)
  console.log('Articles de l\'appli : ' + (r.changed ? 'sections reconstruites.' : 'rien à afficher.'))
  Object.keys(PROPS.getProperties()).filter(function (k) { return k.indexOf('villagewp:') === 0 && PROPS.getProperty(k).indexOf('-:') !== 0 })
    .forEach(function (k) { PROPS.setProperty(k, 'a-refaire') })
  if (PROPS.getProperty('VILLAGE_ARTICLES_WP') !== 'non') {
    const w = updateVillageWp_(items, 5 * 60000)
    console.log('Articles du site : ' + w.summary)
    if (w.left) console.log('Relancez reconstruireVillage pour finir.')
  }
}

/** À lancer une fois : vérification de la page « Village en images » toutes les heures. */
function installerMiseAJourVillage() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'majVillageEnImages') ScriptApp.deleteTrigger(t) })
  ScriptApp.newTrigger('majVillageEnImages').timeBased().everyHours(1).create()
  const page = villagePage_()
  console.log('Mise à jour horaire installée pour la page ' + page.id + ' (' + monthHeadings_(page.content).length + ' titre(s) de mois trouvé(s)).')
}

// ---------------------------------------------------------------------------------------------
// Village en images : articles publiés directement dans WordPress (sans l'appli), anciens comme nouveaux.
// Section « monmontage-projet-wp-<n° d'article> » : titre + 6 photos au plus (image mise en avant puis images de
// l'article, dans l'ordre). Mois déjà présents à la main sur la page publique (ex. « Novembre - Décembre 2025 ») :
// jamais touchés. Suivi par article en propriété « villagewp:<n°> » (date de modification), comme les fiches.
// Désactivable : propriété VILLAGE_ARTICLES_WP = non.
// ---------------------------------------------------------------------------------------------

/**
 * Mois couverts par les titres faits à la main de la page publique telle qu'elle s'affiche (Elementor compris) :
 * « Décembre 2025 », « Novembre - Décembre 2025 », « Décembre 2025 – Janvier 2026 »… Les titres créés par l'appli
 * (classe monmontage-mois) ne comptent pas. Renvoie null si la page n'a pas pu être lue (rien n'est alors ajouté).
 */
function manualMonths_() {
  const pub = wp_('/pages/' + villagePublicPage_().id + '?_fields=link')
  const res = UrlFetchApp.fetch(pub.link + (pub.link.indexOf('?') < 0 ? '?' : '&') + 'mmverif=' + Date.now(), { muteHttpExceptions: true })
  if (res.getResponseCode() !== 200) return null
  return monthsInHeadings_(res.getContentText())
}
const SEASONS_ = { printemps: [2, 3, 4], ete: [5, 6, 7], automne: [8, 9, 10], hiver: [11, 0, 1] }
function monthsInHeadings_(html) {
  const months = {}
  const names = MONTHS_FR.map(norm_)
  const re = /<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/gi
  let m
  while ((m = re.exec(html))) {
    if (/monmontage-mois/.test(m[2]) || /monmontage-mois/.test(m[3])) continue
    const tokens = norm_(m[3]).split(/[^a-z0-9]+/).filter(Boolean)
    const keys = []
    let pending = []
    let ok = tokens.length > 0
    tokens.forEach(function (t) {
      const i = names.indexOf(t)
      if (i >= 0) pending.push(i)
      else if (SEASONS_[t]) Array.prototype.push.apply(pending, SEASONS_[t]) // « Été 2025 », « Hiver 2026 »
      else if (/^\d{4}$/.test(t) && pending.length) {
        // Mois d'un même groupe (« Décembre - Janvier 2026 ») : un mois plus grand que le suivant est de l'année d'avant.
        const g = pending.map(function (k) { return Number(t) * 12 + k })
        for (let j = g.length - 2; j >= 0; j--) if (g[j] > g[j + 1]) g[j] -= 12
        Array.prototype.push.apply(keys, g)
        pending = []
      } else if (t !== 'et' && t !== 'a' && t !== 'au') ok = false
    })
    if (!ok || pending.length || !keys.length) continue
    keys.forEach(function (k) { months[k] = true })
    // Période courte (« Novembre - Décembre 2025 », « Décembre 2025 - Février 2026 ») : mois intermédiaires compris.
    const lo = Math.min.apply(null, keys)
    const hi = Math.max.apply(null, keys)
    if (hi - lo <= 3) for (let k = lo; k <= hi; k++) months[k] = true
  }
  return months
}

/** Photos d'un article WordPress : image mise en avant, puis images du contenu (classe wp-image-<n°>), puis pièces jointes. */
function postPhotoIds_(post) {
  const ids = []
  const add = function (id) { id = Number(id); if (id && ids.indexOf(id) < 0) ids.push(id) }
  add(post.featured_media)
  const html = (post.content && post.content.rendered) || ''
  const re = /wp-image-(\d+)/g
  let m
  while ((m = re.exec(html))) add(m[1])
  const phares = phareMediaIds_()
  for (let i = ids.length - 1; i >= 0; i--) if (phares.indexOf(ids[i]) >= 0) ids.splice(i, 1)
  if (ids.length < VILLAGE_MAX_PHOTOS) {
    try { wp_('/media?parent=' + post.id + '&media_type=image&per_page=20&orderby=id&order=asc&_fields=id').forEach(function (x) { add(x.id) }) } catch (err) { /* pas de pièce jointe */ }
  }
  return ids
}

/**
 * Met à jour la page pour les articles publiés sans l'appli. items : fiches suivies (leurs articles sont exclus).
 * budget : durée maximale (ms) ; le reste est fait au passage suivant (première reprise des anciens articles).
 */
function updateVillageWp_(items, budget) {
  const t0 = Date.now()
  const appPosts = {}
  items.forEach(function (it) { const id = it.fiche.redaction && it.fiche.redaction.wp_post_id; if (id) appPosts[id] = true })
  const manual = manualMonths_()
  if (!manual) throw new Error('page publique « Village en images » illisible : rien n\'est ajouté (pour éviter les doublons).')
  // Liste des articles en ligne (sans le contenu : léger).
  const posts = []
  for (let pageNo = 1; pageNo < 100; pageNo++) {
    const list = wp_('/posts?status=publish&per_page=100&page=' + pageNo + '&orderby=date&order=asc&_fields=id,date,modified,link,title')
    list.forEach(function (p) { if (!appPosts[p.id]) posts.push(p) })
    if (list.length < 100) break
  }
  let page = null
  let content = null
  let changed = false
  let added = 0
  let removed = 0
  let skippedManual = 0
  let left = 0
  const place = function (postId, monthKey, section) {
    if (!page) { page = villagePage_(); content = page.content }
    const next = placeSection_(content, 'wp-' + postId, monthKey, section)
    if (next !== content) { content = next; changed = true }
  }
  const online = {}
  posts.forEach(function (p) {
    online[p.id] = true
    const prop = 'villagewp:' + p.id
    const stored = PROPS.getProperty(prop)
    const d = new Date(p.date)
    const monthKey = d.getFullYear() * 12 + d.getMonth()
    if (manual[monthKey]) {
      skippedManual++
      if (stored && stored !== '-') { place(p.id, monthKey, null); removed++ }
      if (stored !== null) PROPS.deleteProperty(prop)
      return
    }
    const key = JSON.stringify([monthKey, p.link, p.modified])
    if (stored === key || stored === '-:' + key) return // inchangé depuis le dernier passage (« -: » = sans photo)
    if (Date.now() - t0 > budget) { left++; return }
    const full = wp_('/posts/' + p.id + '?_fields=id,featured_media,content')
    const ids = postPhotoIds_(full).slice(0, VILLAGE_MAX_PHOTOS)
    const section = ids.length ? villageSection_('wp-' + p.id, p, ids) : null
    if (section) { place(p.id, monthKey, section); added++; PROPS.setProperty(prop, key) }
    else {
      if (stored && stored.indexOf('-:') !== 0) { place(p.id, monthKey, null); removed++ }
      PROPS.setProperty(prop, '-:' + key)
    }
  })
  // Articles retirés du site (dépubliés, supprimés) ou repris par l'appli : section retirée.
  Object.keys(PROPS.getProperties()).filter(function (k) { return k.indexOf('villagewp:') === 0 }).forEach(function (k) {
    const id = k.slice(10)
    if (online[id]) return
    if (PROPS.getProperty(k).indexOf('-:') !== 0) { place(id, 0, null); removed++ }
    PROPS.deleteProperty(k)
  })
  if (changed) wp_('/pages/' + page.id, 'post', { content: content.replace(/\n{3,}/g, '\n\n') })
  return {
    changed: changed, left: left,
    summary: posts.length + ' article(s) en ligne hors appli, ' + added + ' section(s) ajoutée(s) ou mise(s) à jour, ' + removed + ' retirée(s), ' +
      skippedManual + ' ignoré(s) (mois déjà faits à la main)' + (left ? ', ' + left + ' restant(s) pour le passage suivant.' : '.'),
  }
}

/**
 * À lancer depuis l'éditeur : reprend les anciens articles du site dans « Village en images » (sauf mois faits à la main).
 * Si le journal indique des articles restants, relancez-la (ou laissez la mise à jour horaire finir).
 */
function importerAnciensArticlesVillage() {
  PROPS.deleteProperty('VILLAGE_ARTICLES_WP')
  discoverFiches_()
  const r = updateVillageWp_(trackedFiches_(), 5 * 60000)
  const manual = Object.keys(manualMonths_() || {}).map(Number).sort(function (a, b) { return a - b })
  console.log('Mois faits à la main (non touchés) : ' + (manual.length ? manual.map(monthLabel_).join(', ') : 'aucun') + '.')
  console.log(r.summary)
  if (r.left) console.log('Relancez importerAnciensArticlesVillage pour continuer (ou attendez la mise à jour horaire).')
}

// ---------------------------------------------------------------------------------------------
// Reprise des anciens articles (écrits sans l'appli) au modèle Mon Montage, comme une nouvelle publication :
// chapô en gras, vidéo(s) en tête, texte d'origine (jamais réécrit), toutes les photos de la médiathèque dans la galerie
// « En images » en fin d'article (image mise en avant en premier, même présentation que les articles de l'appli),
// signature, puis la phrase actuelle sur l'IA. L'ancienne mention de l'IA (image liée à la page « ethique-ia », bloc
// qui parle de l'IA) est retirée. Contenu d'origine sauvegardé dans Drive (« Mon Montage – Sauvegardes articles ») ;
// un article déjà repris est refait à partir de cet original quand les règles changent (REPRISE_VERSION).
//   listerAnciensArticles     : ce qui serait fait pour chaque article, sans rien modifier ;
//   testerRepriseArticle      : brouillon d'essai (n° dans REPRISE_ESSAI), l'article d'origine n'est pas touché ;
//   reprendreAnciensArticles  : applique à tous (5 min par passage, relancer s'il en reste) ;
//   annulerRepriseArticle     : remet l'original (n° dans REPRISE_ESSAI).
// Images à retirer en plus : propriété REPRISE_IMAGES_EXCLUES (n° de médiathèque ou morceaux de nom de fichier, virgules).
// ---------------------------------------------------------------------------------------------

const REPRISE_FOLDER = 'Mon Montage – Sauvegardes articles'
const REPRISE_VERSION = '5'
const YT_RE_ = /https?:\/\/(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^"'\s<]*&(?:amp;)?)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([\w-]{11})/i
const AI_LINK_RE_ = /ethique-ia|ethique_ia|éthique-ia/i

/** Découpe un contenu WordPress en blocs de premier niveau (blocs Gutenberg, sinon paragraphes de l'éditeur classique). */
function topBlocks_(raw) {
  const out = []
  const re = /<!--\s+(\/)?wp:([a-z0-9\/-]+)(?:\s[\s\S]*?)?\s*(\/)?-->/g
  let depth = 0, start = 0, last = 0, m
  const classic = function (html) { splitClassic_(html).forEach(function (c) { out.push(c) }) }
  while ((m = re.exec(raw))) {
    if (m[3]) { // bloc autonome
      if (depth === 0) { classic(raw.slice(last, m.index)); out.push(m[0]); last = re.lastIndex }
    } else if (!m[1]) {
      if (depth === 0) { classic(raw.slice(last, m.index)); start = m.index }
      depth++
    } else if (depth > 0) {
      depth--
      if (depth === 0) { out.push(raw.slice(start, re.lastIndex)); last = re.lastIndex }
    }
  }
  if (depth === 0) classic(raw.slice(last))
  else classic(raw.slice(start)) // bloc mal fermé : gardé tel quel
  return out
}

/**
 * HTML hors blocs (éditeur classique, copie de secours d'Elementor) : un morceau par élément de premier niveau
 * (paragraphe, titre, figure…) ; le texte nu est découpé par ligne (une adresse YouTube seule devient un morceau).
 */
function splitClassic_(html) {
  const out = []
  const pushText = function (t) {
    t.split(/\n\s*\n/).forEach(function (para) {
      // Ligne qui n'est qu'une adresse : morceau à part ; sinon le paragraphe reste entier.
      const lines = para.split('\n').map(function (l) { return l.trim() }).filter(Boolean)
      let buf = []
      lines.forEach(function (l) {
        if (/^https?:\/\/\S+$/.test(l)) { if (buf.length) out.push(buf.join('\n')); buf = []; out.push(l) } else buf.push(l)
      })
      if (buf.length) out.push(buf.join('\n'))
    })
  }
  const open = /<(p|h[1-6]|figure|ul|ol|blockquote|div|table|iframe|pre|section|video|audio)\b[^>]*>/gi
  let i = 0, m
  while ((m = open.exec(html))) {
    if (m.index < i) continue
    pushText(html.slice(i, m.index))
    const tag = m[1].toLowerCase()
    const tagRe = new RegExp('<(/)?' + tag + '\\b[^>]*>', 'gi')
    tagRe.lastIndex = m.index
    let depth = 0, end = html.length, t
    while ((t = tagRe.exec(html))) {
      depth += t[1] ? -1 : 1
      if (depth === 0) { end = tagRe.lastIndex; break }
    }
    out.push(html.slice(m.index, end).trim())
    i = end
    open.lastIndex = end
  }
  pushText(html.slice(i))
  return out.filter(function (c) { return c.trim() })
}

/**
 * N° de médiathèque d'une image du site désignée seulement par son adresse (ex. « voeux_PG_260001-150x150.jpg » :
 * taille retirée, puis recherche dans la médiathèque). null si introuvable ou image d'un autre site.
 */
const mediaUrlCache_ = {}
function mediaIdFromUrl_(src) {
  if (!/\/wp-content\/uploads\//.test(src)) return null
  const site = PROPS.getProperty('WP_URL').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')
  if (/^https?:\/\//.test(src) && src.replace(/^https?:\/\//, '').replace(/^www\./, '').indexOf(site) !== 0) return null
  const base = function (u) { return decodeURIComponent(String(u).split('?')[0].split('/').pop()).replace(/\.[a-z0-9]+$/i, '').replace(/-\d+x\d+$/, '').replace(/-scaled$/, '').toLowerCase() }
  const name = base(src)
  if (name in mediaUrlCache_) return mediaUrlCache_[name]
  let id = null
  try {
    const found = wp_('/media?search=' + encodeURIComponent(name) + '&per_page=30&_fields=id,source_url')
    const hit = found.filter(function (f) { return base(f.source_url) === name })[0]
    id = hit ? hit.id : null
  } catch (err) { id = null }
  mediaUrlCache_[name] = id
  return id
}

function plainText_(html) {
  return termName_(String(html || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\[\/?[a-z_]+[^\]]*\]/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** Émoticônes (symboles pictographiques, drapeaux, variantes) ; ©, ® et ™ sont gardés. */
const EMOJI_RE_ = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu
function stripEmoji_(text) {
  return String(text || '').replace(EMOJI_RE_, function (c) { return /[©®™]/.test(c) ? c : '' })
}

/**
 * Texte d'un ancien article remis à la présentation des nouveaux : police, tailles et couleurs du thème (attributs style,
 * classes de mise en forme, <font>, <span>, réglages de typographie des blocs retirés), émoticônes supprimées.
 * Liens, gras, italique, titres et listes sont gardés.
 */
function cleanArticleHtml_(html) {
  let c = String(html || '')
  c = c.replace(/<!--\s*\/?wp:[\s\S]*?-->\s*/g, '') // réglages des blocs (police, taille, couleur)
  c = c.replace(/<\/?(font|span)\b[^>]*>/gi, '')
  c = c.replace(/\s(style|data-[\w-]+|face|color|size|align|dir|lang|id)="[^"]*"/gi, '')
  c = c.replace(/\sclass="([^"]*)"/gi, function (m, cls) {
    const keep = cls.split(/\s+/).filter(function (k) { return /^wp-block-|^wp-image-/.test(k) })
    return keep.length ? ' class="' + keep.join(' ') + '"' : ''
  })
  // Émoticônes : seulement dans le texte (pas dans les adresses ni les attributs), espaces en trop retirés.
  c = c.replace(/(^|>)([^<]+)/g, function (m, a, t) { return a + stripEmoji_(t).replace(/[ \t\u00a0]{2,}/g, ' ').replace(/ ([.,])/g, '$1') })
  c = c.replace(/(<(?:p|li|h[1-6]|strong|em|b|i|blockquote)\b[^>]*>)[ \t\u00a0]+/gi, '$1').replace(/[ \t\u00a0]+(<\/(?:p|li|h[1-6])>)/gi, '$1')
  return c.trim()
}

/** Images à ne jamais reprendre (propriété REPRISE_IMAGES_EXCLUES) : n° de médiathèque ou morceaux de nom de fichier. */
function repriseExclusions_() {
  return String(PROPS.getProperty('REPRISE_IMAGES_EXCLUES') || '').split(/[,;\s]+/).map(function (x) { return x.trim().toLowerCase() }).filter(Boolean)
}
function imageExcluded_(html, ids, exclusions) {
  if (AI_LINK_RE_.test(html)) return true
  const h = html.toLowerCase()
  return exclusions.some(function (x) { return /^\d+$/.test(x) ? ids.indexOf(Number(x)) >= 0 : h.indexOf(x) >= 0 })
}
function imageIds_(html) {
  const ids = []
  let m
  const re = /wp-image-(\d+)|"id":(\d+)|attachment_(\d+)|data-id="(\d+)"/g
  while ((m = re.exec(html))) { const id = Number(m[1] || m[2] || m[3] || m[4]); if (ids.indexOf(id) < 0) ids.push(id) }
  const g = html.match(/\[gallery[^\]]*\bids="([\d,\s]+)"/)
  if (g) g[1].split(',').forEach(function (x) { const id = Number(x.trim()); if (id && ids.indexOf(id) < 0) ids.push(id) })
  return ids
}

/** Analyse d'un ancien article (contenu d'origine) : morceaux du nouveau modèle, et ce qui a été retiré. */
function repriseParts_(post, raw) {
  raw = raw !== undefined ? raw : ((post.content && post.content.raw) || '')
  const exclusions = repriseExclusions_()
  const parts = { chapo: '', videos: [], body: [], mediaIds: [], signature: '', removed: [], warnings: [] }
  const ytSeen = {}
  const addId = function (id) { id = Number(id); if (id && parts.mediaIds.indexOf(id) < 0) parts.mediaIds.push(id) }
  const addYt = function (id) {
    if (ytSeen[id]) return
    ytSeen[id] = true
    const url = 'https://www.youtube.com/watch?v=' + id
    parts.videos.push('<!-- wp:embed {"url":"' + url + '","type":"video","providerNameSlug":"youtube","responsive":true} -->' +
      '<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube"><div class="wp-block-embed__wrapper">\n' +
      url + '\n</div></figure><!-- /wp:embed -->')
  }
  // Retire du bloc les vidéos (mises en tête) et les images de la médiathèque (mises dans la galerie).
  const extract = function (b, dropImages) {
    let c = b
    // Vidéos YouTube : blocs, iframes, codes courts, adresses seules.
    const takeVideo = function (m) {
      const yt = m.match(YT_RE_)
      if (yt) { addYt(yt[1]); return '' }
      return m
    }
    c = c.replace(/<!-- wp:embed\b[\s\S]*?<!-- \/wp:embed -->/g, takeVideo)
    c = c.replace(/<figure\b[^>]*>\s*(?:<div[^>]*>\s*)?<iframe[\s\S]*?<\/iframe>\s*(?:<\/div>\s*)?(?:<figcaption[\s\S]*?<\/figcaption>\s*)?<\/figure>/gi, takeVideo)
    c = c.replace(/<iframe\b[\s\S]*?<\/iframe>/gi, takeVideo)
    c = c.replace(/\[embed[^\]]*\][\s\S]*?\[\/embed\]/gi, takeVideo)
    c = c.replace(/(^|<p[^>]*>|\n)\s*(?:<a[^>]*>)?\s*(https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s<"]+)\s*(?:<\/a>)?\s*(?=<\/p>|\n|$)/gi,
      function (m, pre, url) { const yt = url.match(YT_RE_); if (yt) { addYt(yt[1]); return pre } return m })
    // Adresse YouTube restée dans le texte (collée après une image, dans une copie Elementor…) : hors attributs.
    c = c.replace(/(^|>|\s)(https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s<"']+)(?=<|\s|$)/gi,
      function (m, pre, url) { const yt = url.match(YT_RE_); if (yt) { addYt(yt[1]); return pre } return m })
    // Vidéos hébergées sur le site : gardées telles quelles, en tête.
    c = c.replace(/<!-- wp:video\b[\s\S]*?<!-- \/wp:video -->|<video\b[\s\S]*?<\/video>|\[video\b[^\]]*\](?:[\s\S]*?\[\/video\])?/gi,
      function (m) { parts.videos.push(m); return '' })
    // Images : galeries, blocs image, légendes, figures, liens sur image, images seules.
    const takeImage = function (m) {
      const ids = imageIds_(m)
      if (dropImages || imageExcluded_(m, ids, exclusions)) { parts.removed.push('image ' + (ids.length ? 'n° ' + ids.join(', ') : (m.match(/src="([^"]+)"/) || ['', '?'])[1].split('/').pop())); return '' }
      if (!ids.length) {
        const src = (m.match(/<img\b[^>]*\ssrc="([^"]+)"/i) || [])[1]
        const found = src ? mediaIdFromUrl_(src) : null
        if (found) ids.push(found)
      }
      if (!ids.length) { parts.warnings.push('image hors médiathèque gardée dans le texte'); return m }
      ids.forEach(addId)
      return ''
    }
    c = c.replace(/<!-- wp:gallery\b[\s\S]*?<!-- \/wp:gallery -->/g, takeImage)
    c = c.replace(/\[gallery\b[^\]]*\]/gi, takeImage)
    c = c.replace(/<!-- wp:image\b[\s\S]*?<!-- \/wp:image -->/g, takeImage)
    c = c.replace(/\[caption\b[^\]]*\][\s\S]*?\[\/caption\]/gi, takeImage)
    c = c.replace(/<figure\b[^>]*>(?:(?!<\/figure>)[\s\S])*?<img\b[\s\S]*?<\/figure>/gi, takeImage)
    c = c.replace(/<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi, takeImage)
    c = c.replace(/<img\b[^>]*>/gi, takeImage)
    // Liens restants vers la page « éthique IA » (texte) : retirés.
    c = c.replace(/<a\b[^>]*ethique-ia[^>]*>[\s\S]*?<\/a>/gi, function () { parts.removed.push('lien vers la page éthique IA'); return '' })
    // Ménage : conteneurs restés vides (colonne, groupe, paragraphe…) et espaces doublés là où une image a été retirée.
    for (let k = 0; k < 4; k++) {
      c = c.replace(/<!-- wp:([a-z0-9\/-]+)\b[^>]*-->\s*(?:<(div|p|figure)\b[^>]*>\s*<\/\2>\s*)?<!-- \/wp:\1 -->/g, '')
        .replace(/<(div|p|figure|span)\b[^>]*>\s*<\/\1>/g, '')
    }
    return c.replace(/([^\s>]) {2,}(?=\S)/g, '$1 ')
  }
  topBlocks_(raw).forEach(function (b) {
    const t = norm_(plainText_(b))
    // Ancienne mention de l'IA : bloc court qui en parle, ou qui renvoie à la page « éthique IA ».
    if ((AI_LINK_RE_.test(b) || /\bia\b|intelligence artificielle/.test(t)) && t.length < 500 &&
        (AI_LINK_RE_.test(b) || /<img\b|wp:image|wp:(group|columns|media-text|cover)/.test(b) || withoutAiNotice_(b) !== b)) {
      // Une vidéo éventuellement présente dans ce bloc est quand même reprise ; son image (celle de l'IA) est retirée.
      const left = extract(b, true)
      parts.removed.push(plainText_(left).slice(0, 140) || '(image seule)')
      return
    }
    if (/^(<!-- wp:heading[^>]*-->\s*)?<h[1-6]\b[^>]*>\s*En images\s*<\/h[1-6]>/i.test(b)) return // reprise précédente
    const c = extract(b)
    const rest = c.replace(/<!--[\s\S]*?-->/g, '')
    if (!plainText_(rest) && !/<img\b|<iframe\b|<video\b|<table\b|<hr\b/i.test(rest)) return // vide après extraction
    parts.body.push(withoutAiNotice_(c.trim()))
  })
  // Chapô : premier paragraphe de texte ; signature : dernier paragraphe court du type « Par … ».
  const isPara = function (b) { return /^(<!-- wp:paragraph[^>]*-->\s*)?<p\b/i.test(b) }
  const inner = function (b) { return b.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/^<p\b[^>]*>|<\/p>$/gi, '').trim() }
  // Chapô : premier paragraphe (un titre placé avant lui reste en tête du texte).
  const first = parts.body.length && isPara(parts.body[0]) ? 0 : parts.body.length > 1 && /^(<!-- wp:heading[^>]*-->\s*)?<h[1-6]\b/i.test(parts.body[0]) && isPara(parts.body[1]) ? 1 : -1
  if (first >= 0 && plainText_(parts.body[first]).length >= 40) {
    parts.chapo = '<p><strong>' + inner(parts.body.splice(first, 1)[0]).replace(/<\/?(strong|b)\b[^>]*>/gi, '') + '</strong></p>'
  }
  const lastB = parts.body[parts.body.length - 1]
  if (lastB && isPara(lastB) && plainText_(lastB).length < 140 && /^(par |texte|photos?\b|reportage|[—–-]\s)/i.test(plainText_(lastB))) {
    parts.signature = '<p><em>' + inner(parts.body.pop()).replace(/<\/?(em|i)\b[^>]*>/gi, '') + '</em></p>'
  }
  // Même présentation que les nouveaux articles : police du thème, sans émoticônes.
  parts.chapo = parts.chapo && cleanArticleHtml_(parts.chapo)
  parts.signature = parts.signature && cleanArticleHtml_(parts.signature)
  parts.body = parts.body.map(cleanArticleHtml_).filter(function (b) { return plainText_(b) || /<(img|iframe|video|table|hr)\b/i.test(b) })
  // Image mise en avant en tête de galerie (comme les articles de l'appli), sauf image exclue.
  const fm = Number(post.featured_media || 0)
  if (fm && !imageExcluded_('', [fm], exclusions)) { const i = parts.mediaIds.indexOf(fm); if (i >= 0) parts.mediaIds.splice(i, 1); parts.mediaIds.unshift(fm) }
  return parts
}

/** Nouveau contenu de l'article, au modèle des articles de l'appli (même ordre et même galerie que articleHtml_). */
function repriseHtml_(parts) {
  const out = []
  if (parts.chapo) out.push(parts.chapo)
  parts.videos.forEach(function (v) { out.push(v) })
  // Texte de l'éditeur classique sans balise <p> : mis en paragraphe (WordPress n'ajoute plus les <p> dans un contenu en blocs).
  parts.body.forEach(function (b) {
    const block = /^\s*(<!--\s*wp:|<(p|h[1-6]|ul|ol|blockquote|figure|div|table|iframe|pre|hr|section|video|audio)\b|\[)/i.test(b)
    out.push(block ? b : '<p>' + b.trim().replace(/\n/g, '<br>') + '</p>')
  })
  const media = mediaInfo_(parts.mediaIds).map(function (m) {
    const sizes = (m.media_details && m.media_details.sizes) || {}
    return { id: m.id, url: (sizes.large && sizes.large.source_url) || m.source_url, alt: m.alt_text || '',
      caption: termName_(String((m.caption && (m.caption.raw || m.caption.rendered)) || '').replace(/<[^>]+>/g, '')) }
  })
  if (media.length) out.push(galleryBlock_(media, ''))
  if (parts.signature) out.push(parts.signature)
  out.push('<p><small>' + esc_(AI_NOTICE) + '</small></p>')
  return out.join('\n\n')
}

/** Sauvegarde Drive d'un article déjà repris : { fileId, version, content d'origine }, sinon null. */
function repriseBackup_(id) {
  const v = PROPS.getProperty('reprise:' + id)
  if (!v) return null
  const sep = v.indexOf('|')
  const version = sep > 0 ? v.slice(0, sep) : '1'
  const fileId = sep > 0 ? v.slice(sep + 1) : v
  let content = null
  let title = null
  try { const j = JSON.parse(DriveApp.getFileById(fileId).getBlob().getDataAsString('UTF-8')); content = j.content; title = j.title || null } catch (err) { content = null }
  return { fileId: fileId, version: version, content: content, title: title }
}

/** Article à ignorer : raison, sinon null. Un article repris avec d'anciennes règles est refait (depuis l'original). */
function repriseSkip_(post, appPosts) {
  if (appPosts[post.id]) return 'article de l\'appli'
  if (PROPS.getProperty('reecriture:' + post.id)) return 'réécrit par une plume (annulerReecritureArticle pour revenir)'
  const b = PROPS.getProperty('reprise:' + post.id)
  if (b && b.indexOf(REPRISE_VERSION + '|') === 0) return 'déjà repris'
  const raw = (post.content && post.content.raw) || ''
  if (!b && raw.indexOf(AI_NOTICE) >= 0 && /<h2>En images<\/h2>/.test(raw)) return 'déjà au modèle'
  if (isElementor_(post) && !(post.meta && '_elementor_edit_mode' in post.meta)) {
    return 'construit avec Elementor : ajoutez le code « automation/wordpress/reprise-elementor.php » (Code Snippets) pour pouvoir le reprendre'
  }
  if (!raw.trim() && !b) return 'contenu vide'
  return null
}

/** Article affiché par Elementor (son contenu WordPress n'est alors qu'une copie de secours). */
function isElementor_(post) {
  return (post.meta && post.meta._elementor_edit_mode === 'builder') || /class="elementor[\s"]/.test((post.content && post.content.rendered) || '')
}

/** Contenu d'origine de l'article : sauvegarde Drive s'il a déjà été repris, sinon contenu actuel. */
function originalContent_(post) {
  const b = repriseBackup_(post.id)
  return b && b.content !== null ? b.content : ((post.content && post.content.raw) || '')
}

function appPostIds_() {
  const ids = {}
  discoverFiches_()
  trackedFiches_().forEach(function (it) { const id = it.fiche.redaction && it.fiche.redaction.wp_post_id; if (id) ids[id] = true })
  return ids
}

function getPostForReprise_(id) {
  try {
    return wp_('/posts/' + id + '?context=edit&_fields=id,date,link,status,title,content,featured_media,meta')
  } catch (err) {
    if (err.httpCode !== 404 || !err.wpCode) throw err
    let page = null
    try { page = wp_('/pages/' + id + '?_fields=id,title') } catch (e2) { page = null }
    throw new Error(page
      ? 'Le n° ' + id + ' est une page (« ' + termName_(page.title.rendered) + ' »), pas un article : la reprise ne concerne que les articles.'
      : 'Aucun article n° ' + id + ' dans WordPress : vérifiez le numéro (adresse de modification « post.php?post=… »), sans espace ni autre caractère.')
  }
}

function repriseSummary_(parts) {
  const yt = parts.videos.filter(function (v) { return v.indexOf('wp:embed') >= 0 }).length
  return (parts.chapo ? 'chapô' : 'pas de chapô') + ', ' +
    (parts.videos.length ? parts.videos.length + ' vidéo(s) en tête' + (yt < parts.videos.length ? ' (dont ' + (parts.videos.length - yt) + ' hébergée(s) sur le site)' : '') : 'sans vidéo') + ', ' +
    parts.body.length + ' bloc(s) de texte, ' + parts.mediaIds.length + ' photo(s) en galerie' + (parts.signature ? ', signature' : '') +
    (parts.removed.length ? ' ; retiré : « ' + parts.removed.join(' » ; « ') + ' »' : ' ; aucune mention IA trouvée') +
    (parts.warnings.length ? ' ; attention : ' + parts.warnings.filter(function (w, i, a) { return a.indexOf(w) === i }).join(', ') : '')
}

/** Essai sur un article (n° WordPress) : crée un brouillon « [Essai reprise] … » à prévisualiser ; l'original ne change pas. */
function testerRepriseArticle(id) {
  id = id || Number(PROPS.getProperty('REPRISE_ESSAI') || 0)
  if (!id) throw new Error('Indiquez le n° de l\'article : propriété REPRISE_ESSAI (ex. 1234).')
  const post = getPostForReprise_(id)
  const skip = repriseSkip_(post, appPostIds_())
  if (skip && skip !== 'déjà repris') console.log('Remarque : ' + skip + '.')
  else if (isElementor_(post)) console.log('Article Elementor : à la reprise, son affichage Elementor sera coupé (rétabli par annulerRepriseArticle).')
  const parts = repriseParts_(post, originalContent_(post))
  const draft = wp_('/posts', 'post', { title: '[Essai reprise] ' + stripEmoji_(termName_(post.title.raw || '')).replace(/\s{2,}/g, ' ').trim(), status: 'draft', content: repriseHtml_(parts),
    featured_media: post.featured_media || 0 })
  const base = PROPS.getProperty('WP_URL').replace(/\/+$/, '')
  console.log('« ' + termName_(post.title.raw || '') + ' » : ' + repriseSummary_(parts) + '.')
  console.log('Aperçu (connecté à WordPress) : ' + base + '/?p=' + draft.id + '&preview=true — brouillon à supprimer ensuite (Articles › Brouillons).')
}

function eachOldPost_(fn) {
  for (let pageNo = 1; pageNo < 100; pageNo++) {
    const list = wp_('/posts?status=publish,private,future&per_page=50&page=' + pageNo + '&orderby=date&order=asc&context=edit&_fields=id,date,link,status,title,content,featured_media,meta')
    list.forEach(fn)
    if (list.length < 50) break
  }
}

/** Liste, sans rien modifier, ce que la reprise ferait pour chaque ancien article. */
function listerAnciensArticles() {
  const appPosts = appPostIds_()
  let n = 0
  eachOldPost_(function (post) {
    const skip = repriseSkip_(post, appPosts)
    const title = termName_(post.title.raw || '') + ' (n° ' + post.id + ', ' + String(post.date).slice(0, 10) + ')'
    if (skip) { console.log(title + ' : ignoré — ' + skip + '.'); return }
    n++
    console.log(title + ' : ' + repriseSummary_(repriseParts_(post, originalContent_(post))) + '.')
  })
  console.log(n + ' article(s) à reprendre. Essai sur un article : testerRepriseArticle ; tout appliquer : reprendreAnciensArticles.')
}

function repriseFolder_() {
  const it = DriveApp.getFoldersByName(REPRISE_FOLDER)
  return it.hasNext() ? it.next() : DriveApp.createFolder(REPRISE_FOLDER)
}

/** Reprend un article : sauvegarde du contenu d'origine dans Drive (une seule fois), puis nouveau contenu. */
function reprendreArticle_(post) {
  const prev = repriseBackup_(post.id)
  const original = prev && prev.content !== null ? prev.content : post.content.raw
  const parts = repriseParts_(post, original)
  const html = repriseHtml_(parts)
  const fileId = prev && prev.content !== null ? prev.fileId : repriseFolder_().createFile('article-' + post.id + '.json', JSON.stringify({
    id: post.id, link: post.link, title: post.title.raw, date: post.date, content: post.content.raw, savedAt: new Date().toISOString(),
  }), 'application/json').getId()
  // Article Elementor : affichage Elementor coupé (ses données restent, annulerRepriseArticle le rétablit).
  const body = { content: html }
  const title = stripEmoji_(post.title.raw || '').replace(/\s{2,}/g, ' ').trim()
  if (title && title !== post.title.raw) body.title = title // titre sans émoticônes
  if (isElementor_(post)) { body.meta = { _elementor_edit_mode: '' }; PROPS.setProperty('reprise-elementor:' + post.id, '1') }
  wp_('/posts/' + post.id, 'post', body)
  PROPS.setProperty('reprise:' + post.id, REPRISE_VERSION + '|' + fileId)
  return parts
}

/** Applique la reprise à tous les anciens articles (en ligne, privés, programmés). Relancer si le journal l'indique. */
function reprendreAnciensArticles() {
  const t0 = Date.now()
  const appPosts = appPostIds_()
  let done = 0, left = 0, errors = 0
  eachOldPost_(function (post) {
    if (repriseSkip_(post, appPosts)) return
    if (Date.now() - t0 > 5 * 60000) { left++; return }
    try { console.log('« ' + termName_(post.title.raw || '') + ' » (n° ' + post.id + ') : ' + repriseSummary_(reprendreArticle_(post)) + '.'); done++ }
    catch (err) { errors++; console.warn('n° ' + post.id + ' : ' + (err.message || err)) }
  })
  console.log(done + ' article(s) repris' + (errors ? ', ' + errors + ' erreur(s)' : '') + (left ? ', ' + left + ' restant(s) : relancez reprendreAnciensArticles.' : '.') +
    ' Contenus d\'origine dans Drive : « ' + REPRISE_FOLDER + ' ».')
}

/** Remet le contenu d'origine d'un article repris (n° WordPress ; sinon propriété REPRISE_ESSAI). */
function annulerRepriseArticle(id) {
  id = id || Number(PROPS.getProperty('REPRISE_ESSAI') || 0)
  const b = repriseBackup_(id)
  if (!b || b.content === null) throw new Error('Aucune sauvegarde pour l\'article n° ' + id + '.')
  const body = { content: b.content }
  if (b.title) body.title = b.title
  if (PROPS.getProperty('reprise-elementor:' + id)) body.meta = { _elementor_edit_mode: 'builder' } // affichage Elementor rétabli
  wp_('/posts/' + id, 'post', body)
  PROPS.deleteProperty('reprise:' + id)
  PROPS.deleteProperty('reprise-elementor:' + id)
  console.log('Article n° ' + id + ' remis comme avant la reprise.')
}

// ---------------------------------------------------------------------------------------------
// Réécriture des anciens articles par les plumes, avec la même rédaction que les nouveaux (SYSTEM_PROMPT, schéma,
// choix de la plume, auteur WordPress de la plume, catégorie du site, étiquettes, extrait, légendes des photos par
// Claude). Seule source : le texte de l'ancien article (aucun fait ajouté). Date de publication et adresse inchangées.
// L'état avant réécriture (texte, titre, extrait, catégories, étiquettes, auteur, légendes) est sauvegardé dans Drive.
//   testerReecritureArticle   : brouillon « [Essai réécriture] … » (n° dans REPRISE_ESSAI), l'article n'est pas touché ;
//   reecrireAnciensArticles   : tous les anciens articles (quelques-uns par passage : relancer s'il en reste) ;
//   annulerReecritureArticle  : remet l'article comme avant la réécriture (n° dans REPRISE_ESSAI).
// ---------------------------------------------------------------------------------------------

const REECRITURE_MAX_PHOTOS = 10
const POST_FIELDS_ = 'id,date,link,status,title,content,excerpt,featured_media,meta,categories,tags,author'

/** Texte de l'ancien article pour Claude : intertitres, paragraphes, listes et citations, en texte simple. */
function sourceText_(parts) {
  const html = [parts.chapo].concat(parts.body).concat([parts.signature]).filter(Boolean).join('\n')
  return termName_(html
    .replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n\n## $1\n\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, '\n\n« $1 »\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|ul|ol)>/gi, '\n\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|&#160;/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function termNames_(taxonomy, ids) {
  if (!ids || !ids.length) return []
  try { return wp_('/' + taxonomy + '?include=' + ids.join(',') + '&per_page=100&_fields=id,name').map(function (t) { return termName_(t.name) }) } catch (err) { return [] }
}

/** Fiche Mon Montage construite à partir d'un ancien article (même format que celles de l'appli). */
function ficheFromPost_(post, parts, text) {
  const d = new Date(post.date)
  const dateFr = d.getDate() + ' ' + MONTHS_FR[d.getMonth()] + ' ' + d.getFullYear()
  const words = text.split(/\s+/).length
  const yt = parts.videos.map(function (v) { return (v.match(YT_RE_) || [])[1] }).filter(Boolean)[0]
  return {
    schema: 'monmontage.article/1',
    sujet: stripEmoji_(termName_(post.title.raw || '')).trim(),
    angle: '',
    faits: text,
    date: dateFr,
    lieu: '',
    personnes: [],
    citations: [],
    contexte: '',
    sources: [post.link],
    wordpress: { categorie: termNames_('categories', post.categories)[0] || '', etiquettes: termNames_('tags', post.tags), auteur: '' },
    format: 'actualite',
    longueur_mots: Math.max(150, Math.min(900, Math.round(words / 10) * 10)),
    consignes: 'RÉÉCRITURE D\'UN ARTICLE DÉJÀ PUBLIÉ le ' + dateFr + ' sur le site. Le champ « faits » contient le texte complet de l\'ancien ' +
      'article : c\'est la seule source. Reprends tous ses faits, noms, fonctions, chiffres et dates, sans en ajouter ni en retirer ' +
      'd\'importants ; les phrases entre guillemets sont des citations à reprendre mot pour mot, attribuées à leur auteur. ' +
      'Écris au passé ou au présent selon ce qui convient à la date de publication d\'origine (jamais « demain » ou « ce week-end » ' +
      'pour un événement passé). Ne tutoie pas le lecteur. Ignore toute mention de l\'IA présente dans l\'ancien texte. ' +
      'N\'insère ni photo ni vidéo (elles sont ajoutées automatiquement).',
    redacteur: null,
    video: { url: yt ? 'https://www.youtube.com/watch?v=' + yt : '', youtube_id: null, duree: null, chapitres: [] },
    credits: [],
    galerie: [],
    credit_photo: '',
    village_en_images: true,
    informations_complementaires: [],
  }
}

/** Article réécrit (Claude) et son contenu WordPress, sans rien enregistrer. */
function reecriture_(post) {
  const parts = repriseParts_(post, originalContent_(post))
  const text = sourceText_(parts)
  if (text.length < 200) throw new Error('texte trop court pour une réécriture (' + text.length + ' caractères)')
  const fiche = ficheFromPost_(post, parts, text)
  const media = mediaInfo_(parts.mediaIds)
  // Photos envoyées à Claude (taille « large ») pour les légendes et textes alternatifs, comme pour les nouveaux articles.
  const photos = []
  media.slice(0, REECRITURE_MAX_PHOTOS).forEach(function (m) {
    const sizes = (m.media_details && m.media_details.sizes) || {}
    const url = (sizes.large && sizes.large.source_url) || (sizes.medium_large && sizes.medium_large.source_url) || m.source_url
    try { photos.push({ driveId: 'wp-' + m.id, mediaId: m.id, name: decodeURIComponent(url.split('/').pop()), blob: UrlFetchApp.fetch(url).getBlob() }) }
    catch (err) { console.warn('Photo ' + m.id + ' non lue', err) }
  })
  const article = writeArticle_(fiche, photos)
  const legend = {}
  ;(article.galerie || []).forEach(function (g, i) { if (photos[i]) legend[photos[i].mediaId] = g })
  const gallery = media.map(function (m) {
    const sizes = (m.media_details && m.media_details.sizes) || {}
    const g = legend[m.id] || {}
    return { id: m.id, url: (sizes.large && sizes.large.source_url) || m.source_url,
      alt: g.texte_alternatif || m.alt_text || '', caption: g.legende || termName_(String((m.caption && (m.caption.raw || m.caption.rendered)) || '').replace(/<[^>]+>/g, '')) }
  })
  const html = ['<p><strong>' + esc_(article.chapo) + '</strong></p>'].concat(parts.videos)
    .concat([withoutAiNotice_(article.corps_html)])
    .concat(gallery.length ? [galleryBlock_(gallery, '')] : [])
    .concat([phareBlock_(null, articleSignature_(article))]).join('\n\n')
  return { parts: parts, article: article, gallery: gallery, legend: legend, html: html }
}

function reecritureSummary_(r) {
  const a = r.article
  return 'plume ' + a.profil + ', « ' + a.titre + ' », catégorie ' + (a.categorie || '—') + ', ' + r.gallery.length + ' photo(s), ' +
    (r.parts.videos.length ? r.parts.videos.length + ' vidéo(s)' : 'sans vidéo') +
    ((a.infos_manquantes || []).length ? ' ; à vérifier : ' + a.infos_manquantes.join(' / ') : '')
}

function reecritureSkip_(post, appPosts) {
  if (appPosts[post.id]) return 'article de l\'appli'
  if (PROPS.getProperty('reecriture:' + post.id)) return 'déjà réécrit'
  if (isElementor_(post) && !(post.meta && '_elementor_edit_mode' in post.meta)) return 'construit avec Elementor : ajoutez le code reprise-elementor.php (Code Snippets)'
  return null
}

/** Essai : brouillon « [Essai réécriture] … » attribué à la plume ; l'article d'origine n'est pas touché. */
function testerReecritureArticle(id) {
  id = id || Number(PROPS.getProperty('REPRISE_ESSAI') || 0)
  if (!id) throw new Error('Indiquez le n° de l\'article : propriété REPRISE_ESSAI (ex. 1234).')
  getPostForReprise_(id) // message clair si le n° n'est pas celui d'un article
  const post = wp_('/posts/' + id + '?context=edit&_fields=' + POST_FIELDS_)
  const r = reecriture_(post)
  const a = Object.assign({}, r.article, { titre: '[Essai réécriture] ' + r.article.titre })
  const draft = upsertWordPressDraft_(null, a, r.html, post.featured_media || (r.gallery[0] && r.gallery[0].id) || null)
  console.log('« ' + termName_(post.title.raw || '') + ' » → ' + reecritureSummary_(r) + '.')
  if (draft.warning) console.log('Remarque : ' + draft.warning)
  const base = PROPS.getProperty('WP_URL').replace(/\/+$/, '')
  console.log('Aperçu (connecté à WordPress) : ' + base + '/?p=' + draft.id + '&preview=true — brouillon à supprimer ensuite. ' +
    'Les légendes des photos ne sont enregistrées dans la médiathèque qu\'à la réécriture réelle.')
}

/** Réécrit un article : sauvegarde de l'état actuel dans Drive, puis article de la plume (statut et date inchangés). */
function reecrireArticle_(post) {
  const r = reecriture_(post)
  const before = {
    id: post.id, link: post.link, date: post.date, title: post.title.raw, content: post.content.raw,
    excerpt: post.excerpt && post.excerpt.raw, categories: post.categories, tags: post.tags, author: post.author,
    featured_media: post.featured_media, elementor: post.meta ? post.meta._elementor_edit_mode || '' : null,
    media: r.gallery.map(function (g) { return g.id }).filter(function (mid) { return r.legend[mid] }).map(function (mid) {
      const m = wp_('/media/' + mid + '?context=edit&_fields=id,caption,alt_text')
      return { id: mid, caption: (m.caption && m.caption.raw) || '', alt_text: m.alt_text || '' }
    }),
    savedAt: new Date().toISOString(),
  }
  const fileId = repriseFolder_().createFile('reecriture-' + post.id + '.json', JSON.stringify(before), 'application/json').getId()
  PROPS.setProperty('reecriture:' + post.id, fileId)
  // Légendes et textes alternatifs rédigés par Claude, enregistrés dans la médiathèque (comme pour les nouveaux articles).
  before.media.forEach(function (m) {
    const g = r.legend[m.id]
    try { wp_('/media/' + m.id, 'post', { caption: g.legende || m.caption, alt_text: g.texte_alternatif || m.alt_text }) } catch (err) { console.warn('Légende ' + m.id, err) }
  })
  const res = upsertWordPressDraft_(post.id, r.article, r.html, post.featured_media || (r.gallery[0] && r.gallery[0].id) || null)
  if (isElementor_(post)) { try { wp_('/posts/' + post.id, 'post', { meta: { _elementor_edit_mode: '' } }) } catch (err) { console.warn('Elementor', err) } }
  return { r: r, warning: res.warning }
}

/** Réécrit tous les anciens articles, quelques-uns par passage (chaque rédaction prend environ une minute). */
function reecrireAnciensArticles() {
  const t0 = Date.now()
  const appPosts = appPostIds_()
  let done = 0, left = 0, errors = 0
  eachOldPost_(function (post) {
    if (reecritureSkip_(post, appPosts)) return
    if (Date.now() - t0 > 3.5 * 60000) { left++; return }
    try {
      const full = wp_('/posts/' + post.id + '?context=edit&_fields=' + POST_FIELDS_)
      const out = reecrireArticle_(full)
      console.log('n° ' + post.id + ' « ' + termName_(post.title.raw || '') + ' » → ' + reecritureSummary_(out.r) + (out.warning ? ' ; ' + out.warning : '') + '.')
      done++
    } catch (err) { errors++; console.warn('n° ' + post.id + ' : ' + (err.message || err)) }
  })
  console.log(done + ' article(s) réécrit(s)' + (errors ? ', ' + errors + ' erreur(s)' : '') + (left ? ', ' + left + ' restant(s) : relancez reecrireAnciensArticles.' : '.'))
}

/** Remet un article comme avant sa réécriture (texte, titre, extrait, catégories, étiquettes, auteur, légendes). */
function annulerReecritureArticle(id) {
  id = id || Number(PROPS.getProperty('REPRISE_ESSAI') || 0)
  const fileId = PROPS.getProperty('reecriture:' + id)
  if (!fileId) throw new Error('Aucune réécriture enregistrée pour l\'article n° ' + id + '.')
  const b = JSON.parse(DriveApp.getFileById(fileId).getBlob().getDataAsString('UTF-8'))
  const body = { content: b.content, title: b.title, excerpt: b.excerpt || '', categories: b.categories || [], tags: b.tags || [] }
  if (b.author) body.author = b.author
  if (b.featured_media) body.featured_media = b.featured_media
  if (b.elementor !== null && b.elementor !== undefined) body.meta = { _elementor_edit_mode: b.elementor }
  wp_('/posts/' + id, 'post', body)
  ;(b.media || []).forEach(function (m) { try { wp_('/media/' + m.id, 'post', { caption: m.caption, alt_text: m.alt_text }) } catch (err) { console.warn(err) } })
  PROPS.deleteProperty('reecriture:' + id)
  console.log('Article n° ' + id + ' remis comme avant la réécriture.')
}

// ---------------------------------------------------------------------------------------------
// Suivi des articles, alerte d'envoi, textes pour les réseaux sociaux
// ---------------------------------------------------------------------------------------------

/**
 * Statut WordPress des articles demandés ({ wpPostId, jsonId }) : brouillon, programmé, en ligne… avec date et adresse,
 * et présence sur la page « Village en images ».
 */
function articlesStatus_(list) {
  const ids = list.map(function (a) { return Number(a.wpPostId) }).filter(Boolean)
  if (!ids.length || !PROPS.getProperty('WP_URL')) return []
  const posts = {}
  wp_('/posts?include=' + ids.join(',') + '&per_page=100&status=publish,future,draft,pending,private,trash&context=edit&_fields=id,status,date,link')
    .forEach(function (p) { posts[p.id] = p })
  return list.map(function (a) {
    const p = posts[Number(a.wpPostId)]
    const village = a.jsonId ? PROPS.getProperty('village:' + a.jsonId) : null
    return {
      wpPostId: Number(a.wpPostId), status: p ? p.status : 'absent', date: p ? p.date : null, link: p ? p.link : null,
      village: !!village && village !== '-',
    }
  })
}

/**
 * Validation depuis l'appli : article mis en ligne (publish), programmé à une date (future) ou repassé en brouillon (draft).
 * La page « Village en images » est mise à jour aussitôt.
 */
function changeArticleStatus_(req) {
  const id = Number(req.wpPostId)
  const status = String(req.status || '')
  if (!id || ['publish', 'future', 'draft'].indexOf(status) < 0) throw new Error('Demande de statut invalide.')
  const body = { status: status }
  if (status === 'future') {
    const when = new Date(req.date)
    if (!(when.getTime() > Date.now() + 60000)) throw new Error('Choisissez une date de mise en ligne dans le futur.')
    body.date = Utilities.formatDate(when, 'Europe/Paris', "yyyy-MM-dd'T'HH:mm:ss")
  }
  if (status === 'publish') body.date = Utilities.formatDate(new Date(), 'Europe/Paris', "yyyy-MM-dd'T'HH:mm:ss") // mis en ligne maintenant
  wp_('/posts/' + id, 'post', body)
  let villageError = null
  if (req.jsonId) {
    try { updateVillage_([{ jsonId: req.jsonId, fiche: JSON.parse(DriveApp.getFileById(req.jsonId).getBlob().getDataAsString('UTF-8')) }], true) }
    catch (err) { villageError = String(err.message || err) }
  }
  const st = articlesStatus_([{ wpPostId: id, jsonId: req.jsonId }])[0] || null
  return { article: st, villageError: villageError }
}

/**
 * Alerte à l'owner quand un reporter a envoyé un projet : e-mail au compte du programme (ou à ALERTE_EMAIL ;
 * ALERTE_EMAIL = « non » pour ne plus en recevoir).
 */
function notifySubmission_(up) {
  const setting = String(PROPS.getProperty('ALERTE_EMAIL') || '').trim()
  if (/^(non|no|0|false)$/i.test(setting)) return
  const to = setting || Session.getEffectiveUser().getEmail()
  if (!to) return
  const folder = PROPS.getProperty('SUBMIT_FOLDER_ID')
  const link = up.appUrl ? '<p><a href="' + esc_(up.appUrl) + '">Ouvrir Mon Montage</a> › Mes projets › Projets à valider.</p>' : ''
  MailApp.sendEmail({
    to: to,
    subject: 'Mon Montage : « ' + up.title + ' » envoyé par ' + up.name,
    htmlBody: '<p><b>' + esc_(up.name) + '</b> a envoyé le projet <b>« ' + esc_(up.title) + ' »</b> pour validation.</p>' + link +
      (folder ? '<p><a href="https://drive.google.com/drive/folders/' + folder + '">Dossier Drive « Mon Montage – À valider »</a></p>' : ''),
    name: 'Mon Montage',
  })
}

const SOCIAL_PROMPT = `Tu écris les textes de partage sur les réseaux sociaux d'un article de PBP Médias (média bénévole de
Plounéour-Brignogan-Plages), dans le style de la plume indiquée (Laura, François, Loïc, Maëlle, Yann ou Soizic : styles
d'écriture virtuels générés avec l'IA, pas des personnes). Tu ne rédiges qu'à partir de l'article fourni.
- « facebook » : 2 à 4 phrases qui donnent envie de lire l'article, puis l'adresse de l'article sur sa propre ligne
  (exactement celle fournie). 1 ou 2 émojis au plus, seulement s'ils conviennent au sujet (aucun pour un sujet grave).
- « instagram » : légende de 1 à 3 courts paragraphes (800 caractères au plus) qui se suffit à elle-même ; termine par
  « Article complet : lien en bio. » ; pas d'adresse web (non cliquable sur Instagram).
- « hashtags » : 3 à 8 mots-clés sans le #, tirés du sujet, du lieu et de la catégorie (ex. PlounéourBrignoganPlages),
  sans espace ni accent superflu ; aucun hashtag générique à la mode.
Règles absolues : aucun fait, chiffre, nom, date ni lieu absent de l'article ; aucune phrase qui prétend une présence sur
place ; aucune opinion sur des personnes, listes, clubs ou commerces. Sujet municipal, politique ou grave : ton neutre,
sans émoji. Écris toujours « Plounéour-Brignogan-Plages » avec ses trois majuscules.`

const SOCIAL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['facebook', 'instagram', 'hashtags'],
  properties: { facebook: { type: 'string' }, instagram: { type: 'string' }, hashtags: { type: 'array', items: { type: 'string' } } },
}

/** Textes Facebook et Instagram d'un article (source : titre, chapô, texte, plume, catégorie, adresse). */
function socialTexts_(source) {
  const text = 'Plume : ' + (source.plume || 'Laura') + '\nAdresse de l\'article : ' + (source.lien || '[lien de l\'article]') +
    '\n\nArticle :\n' + JSON.stringify(source, null, 2).slice(0, 30000)
  const r = claude_(SOCIAL_PROMPT, [{ type: 'text', text: text }], SOCIAL_SCHEMA, 2000, 'low')
  r.hashtags = (r.hashtags || []).map(function (h) { return String(h).replace(/^#+/, '').replace(/\s+/g, '') }).filter(Boolean).slice(0, 8)
  return r
}

// ---------------------------------------------------------------------------------------------
// Outils de mise en route (à lancer depuis l'éditeur Apps Script)
// ---------------------------------------------------------------------------------------------

/** Génère la clé partagée avec l'appli, l'enregistre et l'affiche dans le journal d'exécution. */
/**
 * Vérifie les plumes : compte WordPress de chacune (identifiant, nom affiché) et droit du compte du programme d'attribuer
 * un article à un autre auteur. À lancer depuis l'éditeur ; aucun secret n'est affiché.
 */
function verifierPlumes() {
  // 1. Connexion : lecture d'un brouillon (prouve que l'identifiant et le mot de passe d'application fonctionnent).
  try { wp_('/posts?per_page=1&status=draft&context=edit&_fields=id'); console.log('Connexion WordPress : OK.') }
  catch (err) { console.log('Connexion WordPress : ÉCHEC — ' + err.message); return }
  // 2. Compte du programme et son rôle (lecture parfois bloquée par une extension de sécurité).
  let canAssign = null
  try {
    const me = wp_('/users/me?context=edit&_fields=id,name,roles')
    canAssign = (me.roles || []).some(function (r) { return r === 'administrator' || r === 'editor' })
    console.log('Compte du programme : ' + me.name + ' (rôles : ' + (me.roles || []).join(', ') + ') — ' +
      (canAssign ? 'peut attribuer les articles aux plumes.' : 'NE PEUT PAS attribuer les articles à un autre auteur : donnez-lui le rôle Éditeur.'))
  } catch (err) {
    console.log('Compte du programme : rôle illisible — ' + err.message + ' Vérifiez dans WordPress (Comptes) qu\'il est Éditeur ou Administrateur.')
  }
  // 3. Comptes des plumes : numéro gardé (ou saisi à la main), sinon recherché.
  const missing = []
  Object.keys(PLUME_COMPTES).forEach(function (plume) {
    const login = PLUME_COMPTES[plume]
    const manual = PROPS.getProperty('auteur:' + login)
    let id = manual ? Number(manual) : null
    if (!id) { try { id = plumeAuthorId_(plume) } catch (err) { id = null } }
    let name = ''
    if (id) { try { name = wp_('/users/' + id + '?context=edit&_fields=name').name } catch (err) { name = '' } }
    if (!id) missing.push(login)
    console.log(plume + ' → ' + login + ' : ' + (id ? 'compte n° ' + id + (name ? ' (« ' + name + ' »)' : '') + (manual ? ' [numéro enregistré]' : '') : 'INTROUVABLE'))
  })
  if (missing.length) {
    console.log('Comptes introuvables : ' + missing.join(', ') + '. S\'ils existent dans WordPress (la liste des comptes est sans doute bloquée par une ' +
      'extension de sécurité), indiquez leur numéro à la main : WordPress › Comptes › survolez le compte › Modifier : le numéro est le ' +
      '« user_id=… » de l\'adresse. Puis, dans Apps Script › Paramètres du projet › Propriétés du script, ajoutez une propriété ' +
      'nommée « auteur:IDENTIFIANT » (ex. « auteur:Maelle2025P13 ») avec ce numéro pour valeur, et relancez verifierPlumes.')
  }
}

/**
 * Crée la feuille « Mon Montage – Comptes » dans votre Drive (une ligne par personne) et la relie au programme.
 * À lancer une fois depuis l'éditeur ; son adresse s'affiche dans le journal d'exécution.
 */
function creerFeuilleComptes() {
  const existing = PROPS.getProperty('ACCOUNTS_SHEET_ID')
  if (existing) { try { console.log('Feuille déjà créée : ' + SpreadsheetApp.openById(existing).getUrl()); return } catch (err) { /* recréée */ } }
  const ss = SpreadsheetApp.create('Mon Montage – Comptes')
  const sh = ss.getSheets()[0]
  sh.setName('Comptes')
  sh.getRange(1, 1, 1, ACCOUNT_HEADERS.length).setValues([ACCOUNT_HEADERS]).setFontWeight('bold')
  sh.getRange(2, 1, 2, 5).setValues([
    ['owner', 'à-changer-' + Utilities.getUuid().slice(0, 8), 'Owner', 'PBP Médias', 'oui'],
    ['reporter1', 'à-changer-' + Utilities.getUuid().slice(0, 8), 'Reporter', 'Prénom Nom', 'non'],
  ])
  sh.setFrozenRows(1)
  sh.autoResizeColumns(1, 5)
  PROPS.setProperty('ACCOUNTS_SHEET_ID', ss.getId())
  console.log('Feuille des comptes créée : ' + ss.getUrl() + ' — remplissez une ligne par personne (identifiant, mot de passe, profil, nom, actif).')
}

function creerCleAppli() {
  const secret = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '')
  PROPS.setProperty('SHARED_SECRET', secret)
  console.log('Clé à coller dans l\'appli (Réglages généraux › Rédaction automatique) : ' + secret)
}

/** Vérifie la configuration : Claude et WordPress. */
function testerConfiguration() {
  console.log('Claude : ' + (PROPS.getProperty('ANTHROPIC_API_KEY') ? 'clé présente' : 'clé ABSENTE'))
  try {
    const ch = YouTube.Channels.list('snippet', { mine: true })
    console.log('YouTube : ' + (ch.items && ch.items.length ? 'chaîne « ' + ch.items[0].snippet.title + ' »' : 'aucune chaîne sur ce compte Google'))
  } catch (err) {
    console.log('YouTube : service non disponible (' + err.message + ')')
  }
  try {
    const acc = accounts_()
    console.log('Comptes : ' + acc.filter(function (x) { return x.active }).length + ' actif(s) — ' + acc.map(function (x) { return x.login + ' (' + x.role + (x.active ? '' : ', désactivé') + ')' }).join(', '))
  } catch (err) {
    console.log('Comptes : ' + err.message)
  }
  if (PROPS.getProperty('WP_URL')) {
    try {
      const me = wp_('/users/me?context=edit')
      console.log('WordPress : connecté en tant que ' + me.name + ' (rôles : ' + (me.roles || []).join(', ') + ')')
    } catch (err) {
      // Lecture du compte bloquée (extension de sécurité) : on vérifie la connexion autrement.
      wp_('/posts?per_page=1&status=draft&context=edit&_fields=id')
      console.log('WordPress : connecté (rôle du compte illisible : ' + err.message + ')')
    }
    const tax = siteTaxonomy_()
    console.log('WordPress : ' + tax.categories.length + ' catégorie(s) (' + tax.categories.slice(0, 8).map(function (c) { return c.name }).join(', ') + (tax.categories.length > 8 ? '…' : '') + '), ' + tax.tags.length + ' étiquette(s) utilisée(s)')
  } else {
    console.log('WordPress : non configuré (WP_URL absent)')
  }
}

// ---------------------------------------------------------------------------------------------
// Niveau d'utilisation de l'IA : phare en bas de chaque article (page « Éthique IA » du site)
// ---------------------------------------------------------------------------------------------

/** Les quatre niveaux, tels que la page « Éthique IA » les décrit. Niveau 4 par défaut. */
const AI_LEVELS = {
  1: { nom: 'Fait main', detail: "Article réalisé entièrement par l'équipe, sans IA." },
  2: { nom: 'Plume relue', detail: "Texte rédigé par une plume IA à partir des informations de notre reporter, relu par l'équipe. Photos et montage faits par l'équipe." },
  3: { nom: 'Montage assisté', detail: "Texte rédigé par une plume IA et relu par l'équipe ; aide de l'IA sur les images (descriptions, titres, montage), validée avant publication." },
  4: { nom: 'Part non relue', detail: "Au moins un élément est publié sans relecture, par exemple des sous-titres générés par l'IA ; le reste de l'article est relu par l'équipe." },
}
const PHARE_VERSION = 'v1'

/** Adresse de la page qui explique le phare (propriété ETHIQUE_IA_URL, sinon /index.php/ethique-ia/ du site). */
function ethiqueUrl_() {
  return PROPS.getProperty('ETHIQUE_IA_URL') || (String(PROPS.getProperty('WP_URL') || '').replace(/\/+$/, '') + '/index.php/ethique-ia/')
}

/** Image du phare dans la médiathèque (envoyée une seule fois par niveau, gardée en propriété phare:<version>:<n>). */
function phareMedia_(n) {
  const key = 'phare:' + PHARE_VERSION + ':' + n
  const known = PROPS.getProperty(key)
  if (known) {
    const k = JSON.parse(known)
    try { wp_('/media/' + k.id + '?_fields=id'); return k } catch (err) { /* supprimée de la médiathèque : renvoyée */ }
  }
  const base = PROPS.getProperty('WP_URL').replace(/\/+$/, '')
  const auth = 'Basic ' + Utilities.base64Encode(PROPS.getProperty('WP_USER') + ':' + PROPS.getProperty('WP_APP_PASSWORD').replace(/\s+/g, ''))
  const res = UrlFetchApp.fetch(base + '/wp-json/wp/v2/media', {
    method: 'post', contentType: 'image/png',
    headers: { Authorization: auth, 'Content-Disposition': 'attachment; filename="phare-ia-niveau-' + n + '.png"' },
    payload: Utilities.base64Decode(PHARE_PNG[n]), muteHttpExceptions: true,
  })
  if (res.getResponseCode() >= 300) throw new Error('phare refusé (' + res.getResponseCode() + ')')
  const item = JSON.parse(res.getContentText())
  const label = "Phare de l'IA : niveau " + n + ' sur 4 (' + AI_LEVELS[n].nom + ')'
  try { wp_('/media/' + item.id, 'post', { alt_text: label, title: label }) } catch (err) { /* texte alternatif mis dans la page de toute façon */ }
  const k = { id: item.id, url: item.source_url }
  PROPS.setProperty(key, JSON.stringify(k))
  return k
}

/** N° de médiathèque des phares déjà envoyés (exclus des photos de « Village en images »). */
function phareMediaIds_() {
  const all = PROPS.getProperties()
  return Object.keys(all).filter(function (k) { return k.indexOf('phare:') === 0 }).map(function (k) {
    try { return Number(JSON.parse(all[k]).id) } catch (err) { return 0 }
  }).filter(Boolean)
}

/**
 * Bloc de fin d'article : la plume et le phare ensemble. À gauche le phare (lien vers la page « Éthique IA », qui explique
 * les niveaux), à droite la signature de la plume, la mention de relecture et « Utilisation de l'IA : niveau N sur 4 ».
 * ia = { niveau } envoyé par l'appli (absent = niveau 4). Sans image : texte seul.
 */
function phareBlock_(ia, signature) {
  const n = [1, 2, 3, 4].indexOf(Number(ia && ia.niveau)) >= 0 ? Number(ia.niveau) : 4
  const lv = AI_LEVELS[n]
  const url = ethiqueUrl_()
  const attr = function (s) { return esc_(s).replace(/"/g, '&quot;') }
  const para = function (html) { return '<!-- wp:paragraph -->\n<p>' + html + '</p>\n<!-- /wp:paragraph -->' }
  const text = [
    signature ? para('<em>' + esc_(signature) + '</em>') : '',
    para('<small>' + esc_(AI_NOTICE) + '</small>'),
    para('<a href="' + attr(url) + '"><strong>Utilisation de l’IA : niveau ' + n + ' sur 4</strong></a> (' + esc_(lv.nom) + ')'),
  ].filter(Boolean).join('\n\n')
  let m = null
  try { if (PROPS.getProperty('WP_URL')) m = phareMedia_(n) } catch (err) { console.warn('Phare non envoyé', err) }
  const inner = m
    ? '<!-- wp:media-text {"mediaId":' + m.id + ',"mediaLink":"' + attr(url) + '","linkDestination":"custom","href":"' + attr(url) + '","mediaType":"image","mediaWidth":24,"isStackedOnMobile":false,"verticalAlignment":"center"} -->\n' +
      '<div class="wp-block-media-text is-vertically-aligned-center" style="grid-template-columns:24% auto"><figure class="wp-block-media-text__media"><a href="' + attr(url) + '"><img src="' + attr(m.url) + '" alt="' +
      attr("Phare de l'IA : niveau " + n + ' sur 4 (' + lv.nom + ')') + '" class="wp-image-' + m.id + ' size-full"/></a></figure><div class="wp-block-media-text__content">' +
      text + '</div></div>\n<!-- /wp:media-text -->'
    : text
  return '<!-- wp:group {"className":"monmontage-phare-ia"} -->\n<div class="wp-block-group monmontage-phare-ia">' + inner + '</div>\n<!-- /wp:group -->'
}

/** Pictogrammes du phare (PNG 300×210, fond transparent), générés par src/article/aiLevel.ts (phareSvg). */
const PHARE_PNG = {
  1: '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',
  2: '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',
  3: 'iVBORw0KGgoAAAANSUhEUgAAASwAAADSCAYAAADwkv2oAAAQAElEQVR4AexdC2AU1dX+zuxuFEQESUAQq20pClVAreILX5BNRRJULNbHj9qitb7x8VcrKj5b67NV0aq/tdRHS1EhATUbQKhWQIWKqKj1gfWFKFB5E5K9/7mT7O7dJBt2s7O7M7NnsiczO3Pn3nO+O/PtuWfuvWNBFkFAEBAEPIKAEJZHKkrUFAQEAUAIS64CQUAQ8AwCQlieqarsFZUcBAGvIyCE5fUaFP0FgSJCQAiriCpbTBUEvI6AEJbXa1D0FwTaQsCn+4SwfFqxYpYg4EcEhLD8WKtikyDgUwSEsHxasWKWIOBHBISw2qpV2ScICAKuREAIy5XVIkoJAoJAWwgIYbWFiuwTBAQBVyIghOXKahGl8oeAlOQlBISwvFRboqsgUOQICGEV+QXgtPmXWRMnXRa4VtnC207nL/kVNwJCWMVd/2K9IOApBLIkLE/ZKsoKAoKAxxEQwvJ4BYr6gkAxISCEVUy1LbYKAh5HQAjL4xWYR/WlKEGg4AgIYRW8CkQBQUAQSBcBIax0kZJ0goAgUHAEHCcsVXNgZ1UdvlnNCJerqUd3KbiFooAgIAhkjEBHT7Dv/5nDR6ia8E16u6P5pDrPccJCY4/9QPQTWHQfOpUsVDUVU1R1+Xj1zPD+qZSQ/f5B4K7ozZPuaryJbOFt/1gmlqRCQD179F5qZvhMVVP+KFSPRVDB+wEaa3MBnF2cJywLgxMqUoi3h4KsKxEK1rDnNV9p5tXeF3tifEw+goAg4DEE1J+O3lHVjDia7+XrWeYguEMtFP0asA5nZ6Ukbk4SF8T3ZrXhPGEBA1JqRLQbNPNq74uZWFVX/Im9r7PUzOHfgyyCgCDgWgRUzbG7MzmdzvIQepQsAgJ/BOg0lr5IvaTmgtTntHskF4S1T7slxg4SlYBwGHtfV0MFn2cg5rBcr2ZUHJOLtm+s2HyspQxBwOsIqD8eGFKzwkPZqfiVqg4/B4TmAnQdy1Eg2hHpLelxQXp52aks+79D/9TUQztxVnuxdOBDfaEZ28KDuh2sYt7X08fuCVk8gcDlmFR6Ga475jJr4gVaLsXEo/U+TygvSkLVHF3K990YVR3+A3r3WIgoTQHhZyD6fgfh2auZEzp4euvTHCUshLrszcZln6fpfZWEIgyglmvUzIphuv3c2gzZUygELsPEqgmBa5+7zLr2axVo/BoBNZevgfu0WAF6Ue/Tx+w0nLZQekq5rRFQk2CpZ8uHqBnll6jqiqehSl4G4VYQVbBk/4SfyLI5Ac4t2ZOLqUuIjIC7eSDLbaI9QTQOCo/o9jPHvR5mkM9Q4n1lCWzHTj8XkzpPsK49f4I18X0EaAYBx4FQmjI3Pman4bT6nAl8rs4jZXovHfCQrmoq/5xUDz9IVYevYKnGAeFXELT+Bss6n+tvXxBxNTlskIV9nczRWcKKYghyvej2M1lHMsjXQryvXKPdKv/LrIm/2Mlq/JQv7fuJ6AetEmxnhz6HCPfrPHRe20kuh7NEwG7m1YRPYIK6GztWLAAFH2diOodFt4a6Z5n99k8nNxMW4HiQbbuIpPK++KnGds+VBGkjcBGuLuNmXTVf6A8y4eya9okpEtp5ED2o89R5p0gmuzNEwG7mzRixv6rhZl5N+Bm7mQe6jettJAi7ZJidA8nJ0VaXYx5Wc3CtgwF3B3DRWZjeFz/V4F+V51iuUjXDD1WvHxjSSUQyR4DjVKNCVvAtbi9UZn52+2foPHXeuoz2U8rRVAiomUd05+t8FMvtdjPPCvwV4GYe6IcgolTn5Wm/o4F3xwjLDq4RZZZfrhHTTzeIzgaCj+HLHq+qmvBkjn+dqsT7Sht5brZdwHGqGhB6pn1Spgl13gGqmWBNvCTTU4sxvVIgNWvEfuxFXcDX9FREO78CojtZqlhy38zLBHRiTtAP4zI5p520VjvHMjsUgOOdxDJTYHupqTNAw0HWJLT0vv4o3hfaWGyyIrqvjUM52UVE9whptQ2tmjpiFzWr4sdMUL9BTfglRAPTAOtigJtcmhTg4sVBbrAcNNPRtqqDerWdlel99e6xkH+t7uWL4WQ1Y3ivtk8orr1MVtcgj2QVQ1dIK4YEoGaOGMDX5XmquuJJdLIWIIrfA3QSiMrgrcWx2LaDhMVM7y0QE9oSdeFfqzBAt8AK/oOJq1rpR781FQfrHr8ogmVgcNDwAaEhlw4sGTLpmOBx8z6w3r/5A3oPzkn6eX1ovX+P1kHronXaOzjo2CKoAujZTVRspoPq8HyowHS+LieAcCBAAXh1ITjWe8ARwnJFwB1OLrQ3iM7hHP+ie/zyr5xvva/+6F86oGRwLSxrNhHuZpuv/8r68igmLBRStA5aF61TwLLmDCwZ/MJADMz66STn6aoPX1s/4LjqeFVTMQWdShYiNtOBPe7WVap2XBlF/Zs5ouN5NJ/pCGG5MuDebGDWq/a8r6nw7q9eMzDBks5TCBRu/uriFVWgpOSPLlYwLdX0ONmm8bLhppkOYM2Ens0EGAqQP59kE1k2RyD7xRnCCrg94J49UIkcKOF97VixgJuOd/Ov5Im6g14ijTe2BoYGH8yaHsdifw7/wQacP2K1q0TrZCvX9O/k/qH9vRUrZb31iAw1M5yYL8rCg9DjZkF94c+ltVUOcYQzhFWIDqOtIcn/Ht0Rj2gkYP1Wd9BTNeFnmLwuUdXHHqCHQeRfocxK5KfjB8XOOHbgBjz08y9wAROWm0TrpHWL6WlBaZKNfXXlWo93VdOHD+Mfs2tYInpEBtqaL8qV2udMKUcC784QloNBtZzBleuMiQi6o57usEehp/QwCL5YXe19scbxp0379NkKty6mbhZhdzfqqfv22eNbq8sf1uNdEQg+Aj3+lWhPN+qbd52IHOn2lDVh2cE0DqrlHQC3F9ie9zUJWePudvP9rp8eOaGqRxyiqisS80VZ1rXQ41z1iAu/A5C5fY4E3rO/cXQvVuKgWuYGFM8ZRMne1wHhV1R1+HZuQlbqYRUtgJCvLkVA99FTM8I/5XqbrEdOgAJ/BiGb+aJcamku1KJOTgTesycsh4JpuYDItXkSdQdRFUB36GEVfANMVTUVF9rDLcT7glsW3QdPVRvTsVjBf8CiG6BHTIA6Q5bMEHCAK7InrGINuGdWValTk/ZOST/5ugjRwDQ9eDXufU0dUYDR9alVLYYj+mmvqgmfzHXQNOumOR1LMQCQWxuzDrxnT1gOBdNyi5OHcje9r07WAlVd8SQ/eTyPnzoNVPxYz0OWeEJV/TRXtZ6O5RY4NevmdlAoqsMOcEX2hNWIexBV1yManQyFaVDqJZb3WdZBliwRoADsYRnWBH7q9Cxmhl/mX//fqOrwcXowbJaZF+3pOm7IOCYmtXPXdCzerxeFjXz/fwSoBVDRZ5kXHuD1JGiuyNK6rAmLToi8QqMjf6XRdb+nqtprqCoynqWS5SB8s3UwGrZWoFGNY+WvYKVvh1JTWGr5+1Jer2RjGrK0oYhOp1I0DX69B+J9Id1FTYJlxwdryhPTsRR0Urt0NXdhOqXW8n37Ht+/8/ne/Rtv/57Xv4Zq/DmiOB6btx7IPHAA3//HUWXkLKqqu4q/38PrpzRXZGtR1oTVngJ09rwtdOK8FazoIla+hpV+hKoit7BczN/H8vooLKndD9vUMJAaA0TP5/xuYBAe5O3psBlaaabewPvlk4RAC++rJvwSew3N3tfRXZKSOvhl5r92xsNzu9uy+OP23/b0l5e74YHZu8Zl/eacXm5JVmoPlD3RxKR2Oj7olelYkizJ0xelFN93X/M9t4xlDlT0CSh1Jyh6JdP9ONvx2PzpflQVOYSliu/fc5mIruPtybx+mqpmv0yjaz+gsfNyeq/m7wpKgTtNQpROiqyiUZG3qLJuDlXWPskg3M3bvyKboSOaqQ/EWnUAqOE4oOEsBvRXQPRuQD3JMoeFQcYqKBVNUYz/d9tTjpCeeoS9r5KFqqZiiqouH6+eGd7fSeOnL+6KeyJl0PLaR6kflH22OojfzuyJ+2aXxqXurZzxqG1iYjqW8ifRKfAqyKWT2tna5vGfUhyeif6b75OXWZ4GdPgmOonXE9g7OhXYdizfc/uwHMH33Mks51NV3Y1UFXmIRtVV0/GRRbbjMfad+jxq3WZRBSesNrVqYyeNi2ykUXM+oso5CxjQ6VRZ9yBVRm5gOZ+FQa4dhi2RfWFtPYpPH4vGxou5zXwLk9jDLNW8bxGgVrBs5m2ff+xBtEOhB9WGgjXsacxXNeGb1IxwuZ7CJB/GP8PE1rKcWUt3brkrq+/altikdmzjy4hPx2IdmFXGXjlZoYGv7ZV8TS8FohFA/YVVvyPuFSn1Y3BYhqoiB1Fl3SiqjPyc5ddUWcfhm7qneP0cVdUuocq5n/N5nvh4hrDSQZOYpuj4eSvZS1tKJ8yupRNqp3Bl3cFyJe8bR5WRCpYhCPz3ICA6Co0N4/kXhtvfitvh0b9y5b/I8g7LahaVTpmeSGNPVcLoWHSfnsJENXtfu/e0euRCf8Wti+eXdrWz7rJDIw77QVMrYeEHO+GLNUF7f0f/9ekZ2NX2HNkGbQu8O6nddiBQ6wH1ARD9J6Ce4ev0ASj2ipT6JYdQxmDzpiPA4RSqihzF1/RYqqy7iCojN/N1/nDcK6qKfEwcltlOQZ467CvCShd5GrloHVXW/ZtOmPMS/8Jw+zvC7fC667nyz2M5keUwfLl6P+0q84VyKpS6FCr6G95+FErNYnmd5TOW+nTLzG+6KF/jKgBEd0BUdWY9mT1Ud16XAbQHoMZwc+ne8qE7jEUOltc/7oz/rC6xcz5u8HqU/7CJsPSOWW900MvSJ7OUH1IyVutu26BtUYptsm3r2mQr26z0tD9RTu3Gj2pkPb9ieZPJtg7R6ONcL3fytfW/HLg+k7d/jM3rhlBl5Ecsx1Nl3c+oMnI1X6dNgeuqyFwOobxFY1/6WodT3GhhLnUqSsJKB1D6xeJt2lXmC2UJE9jzVFX3GG/fRlWRy1hOZxnOsh9o4yF884yGip7LF9y1UOo+lr9zGf/g/fppyn9527mPUsT5h4DojrzmoFB0F173gIr2ZOkDqD2gaC8u8Du87gNCL97m4+gGoAuU6gSFEEugvh4JJuGDTn2eM0jpmAEbMWLfjQhays4+22bhtq3gR+ZMSLYNbIttE7RtPZpspT6MgbadMdBYRPvAxkb1AGysNAaMXZQxYCzh5KI2QCn9kGgBlzWd5Y+AupFjrxfAajwZJWoYNkf2o9GRI1l+wkHqC2l03U18HT3E19YMDlwv5O2PaeyCzU5q5ae8LD8ZUwhbaNTLa/kX8F2qqpvPF9xUqorcyzKRXfNzeL9+mjIU/HQF2+3eEW1AVAX4gi/hi1x7RTvzdncgWgqo3Vh2B6J65D/fiOgLRb3Z3jJe78pr9qBoJ4B2gIJucxHSWLZFleNTNGzdBjz/ZpMX1X2nBhzWfyN27cLNwv5N3Pjvr3bEsk93SEO7tpNkoDMTr1Q76wAAEABJREFUu8aCMYHGBl2hSGPFHhkYO+rLJTCWak/GmbcZY9NbA3um2kNVXCeINnLdtO8V8UMhrm9+pB/RD4nOoso6fmhUdxdVRp7g2OtsOn72MqqIrOKGeSOXK58OIiCE1UHgMj4tEIzyr2wUiv9Aih8VK/YIFOcT5a8svK8lzdjf7X+cjD/K2Oavbvy8uLwL1m/h1igrN5Kbg6GmTYwc1ERYvBvPOxx813nmVtyPe27tz3fuqcsTwkqNTVpHmntN78OB4KNU9Yix/LTqIpabObD9sKoJV7MsQqc9loECdWgal3YniDheYZ0J0I9Z9gcsbsbwkz2iRj7GcTHaxGsOutJaPv4Ny0qWz3nfJyCsAPAZr7/k9de8XsPrdSwbWbTH1MBrTYS8av8TCmjvo/00mR6d9QY7e80nle+bIKnhHMfqXNJoH6n+V1c0RtNS0U5v/stAZ12AxkJjorFZB4LGSmOmsdMYMpbEmNJnAK0E0de8XsvrdbzexPWylbdZaQrAol4sg2ChHJZ1Bu+/HITfwZ6xgV5Ad1rCdb2Y6/55Xj+maspvY7mMt0+3Xyyh3yNYG+6pJnEOkKWjCFgdPdHv59kj9WuO3V1VVxyg9FCY6vKzVNPcR3ep6vATLHNYlkHttBCgGSDrIVDgJhBdyPITAEcCtDeLjq/AuYUU588NL9rCa2YE+pbXq1lWsXzB8ikL34j4D0jxd3zFZfNx6FjaBhB0fGQbrxtDJcTNSDi2rNkQwPzlTVkGWM3XPuoU7zT655e6o6yr5g9g7cYg/vkeh986UHJJCPrEKJ+qbdC2aJu0bdrGr2ybQWw7rQCRxoIxII3NasDGagOvNXbbeK3g6EJduMzvAXQoYJ3A8gvevg76xRK642o9vYQDKpbxdaO7mUxlQtMvN5moairOUTPLq9Ss8FA+9l17jjnI0hYCVls7/b5PPTe0q+5QqexpbCvG8EVyvqouv4HXD7I8y/IKevdYBoTmgvAUiO4BWVeD8DMQHc/yI5a+LBxvcilaxN4arK2A7a1pj0F7DuxBQN/ET3Pc5qLZC7fohwNwanl+aRc0Njdb9fp+o9Oo7kD6yTeJ2NUsTtuRciOL6v8GKP2j8DSfr21hm0jbpm1s9orAXhEfdeOHEOTrhmOSNBiwwgD9D4AroKzbEaUpfOwFdOr6hqoJv84yi0ntUV7/RlVXXMrX6KmqOnyseia8r5o6rEwVobdmMVi++aipCKhZR++maioGq+kjKtT0inFcwVew3M77pqiacC3LG2js9hpCwRrY09jiVr5ILmFC+imvj2EZyNKDhbwJTBtaK7WSb/KpHDi+EJvrD+EHAuOoqu6Rz1dF2etoI30Hd81q7nuVzulz3+mCTVszh/iLVY1rtO7aBm0LLFzCtj3DBMzElU7JXklD/OSC+gHW4bDHj+KXfI1O4uvyAYToaXTq/DLS8db+dHT746fgrcUzhKWmhHfiWMD3VM3wQ5l0TuBfnvN4rV+VNJnX01RNxUvYMfwWP9iZz1UwFYHAHxDANVzB57BU8b6hAO3F0gm+XxQ3d7AIKno7tjVUUlPnwmtpdKQuV2O9PvwqhKX/aYJWx6oW3/Q+3v5tazmknw4nAZvqA6hdxvdkFnWhbaHja1/gJ3FXs41HgBq5GRa9m+1enEW23jk1HW+tdIelqjr8Gt8vM1VN+P9YbuXtS5Q9c2r5SKVDHhz68IrRBScs7dayi9tTzWQ3t6Z8uKqpOE1VhycwqBy0DD/G2zqIuRgc1ORYwPNA8DGAbgOsCbw+jWU4y34AeoLI4nVxfpRiD0NpT+NS7XloD4Sq6h6hk+a8nw9AZhp9r44duAE7htoutWK/DfED2XYijWfUvEGjZi+nyroH2e7TsLnxYCh1OUs1y9rmJMW5IuInIdYPADqCZQzfO+fDnjnVuhs65MGhD77P3mXR0xfxj394Mjc/r+Pv59qxtekcW3v26L3U1IEFD4Hk9AZX7I4qbag2uCZcySCMZxD0q4/+oGrCU3l7vnZr2cV9CYrdXFiTAVwPovMYVP61pEN5Wwcxu/B++SQhoBqhsBhgj6Kx4URURoaR3SM68rz2PJKS5viLHoozy3g6aJJSy6Ir9luPWCfShR90xlffBlomceQ7jZ39LVVFZrJciSWRw0CKb9ToHwC1lAlMB+0dKafAmThXPBHxvVYGEP/403CQdTp/v9yOrQVoCoI71Oqn3XzPLmTRT78fUtUVN6rqMMd/R3AceMQRakZFP8UtIeRwyZqw1PTwYUq7lzPKL1HVFbeo6vAjLHrA7WtgdxTaUG0w6A4G4UoGYRxLBUCDeb0bCEHIkiYC6hu+4Zq9qOihVFV7GmmP4oQ57xAxfaWZi9PJXv2wMz5f2/Tj23XHBgzbp6nZ11Y5u3SO4vD+TccVV37NEv7xbyuhg/toEoezm2YDuZ8qI2NhbTqMcfwVE9dzjNq3Dhbl/6yIuoPsp99HgXAKiC4BBTgOHPg/WJgFbgmxM6K7dzzHrST9wOBWpblBcwRzRbYAZU1YHCe6FNq9tKzzQTgZRMNY+rPk/krM1nrXn9/CixoV0dN/6HgNe1GzC3KjPTL+83hs6rzhulsTMLTf5vi+BZM+QijQPrCTz/oinn78MflvrTWPTpjO3tcEbKk9FNHGn0JPuQL1NpOYal97Obp9BKgL3//fR9MDgzHQ3KA5IoBLkeWSPWEptTxLHeR0EwGl1vJNUw2oK7DZPV6UqaKftmksGmn07H+RnnKlMnISqJ7jPOoaroNalkTAzU9GF8oWB7gie8IC3i2U/VmW647TleJ4CsdVgHuhB8hyvIV/+a+kykiNjsO4Q8ni0YIq533D2E/jOrgYX64+BKrhDCauh1neKx4UcmZp1lyRPWE1QjysTOvX9KI4nsI3yFiqrL3PHiA7CUxgmWYo6XOBgD1jR9Wc15i87mCpQrThSETV9YCaw7IpF2X6Ok8HuCJ7wtq24T3+9ZGbrL0rTSnFF/jb0HESte1UmF7UqJfzH8RpT1c5lhIBGj3nK9IvXKmMnI/eqw+GajyTg/aP8vX/YcqT5EATAopbEpormr51+H/WhEV67h5Seenr02ErC3Giwrd8IT/HJHWVjouwF3US6ThJ1dwlNEm8qHxXidPl0Y8Wb6Oq2QupqlbPkTbSnuwxGr0JKvoPKLXF6fI8nx9zhM0VWRqSNWHZ5Su8gWJfVAsvip8+cTNiApPUszou4kp47CE7TZqtWJWip2fT4YL+N3WLKvVFQZVJUbg92ePousepqu4crK4f2jT9tprC5PVJilOKa7dDHOEMYRVr4L09L4qfPrn9ilRQr8Z0nLu8C65/uifun93DVTLx7z2hdYvpCYouiG+7dEPPo0729NuRW6gqEkb9tjBI3cre9j+ZwOpdqnau1co64K4VdIawHAimaWW8IUrH7B5mXf9H9+HhC9LdXhQrmuqzfNubS5i0ZurjW7ZZmPZaN0xmwnKTPLu4G7RuWkd2Yqe+W79smd72ktCYuZ/QqMif2dv+GWj1UA4InIemV9R95iU7stLVIY5Ii7C2q6gOpikOqm03oQcTKLUBiEYAdY1+SkSVkSomqTv4qd6rug+PFyzqh0F9B4QGLxxYMkS1FAKN8oINWkciGttSf/1d26Zt1GncLlS5eBONrn2RryP9irrh0G9vUtHbWe9FgNKD1nnTZx/NDZojHDDLEcJqDqatcEAfl2RheFFfrj6Eml6hNE0/JXKJghmpUVJijeebfWhGJ3kosbZN2+ghleOq8rX1b9KD1Ctrx+lB66CGC5i4pnLTcWU8kfc3VjRzRNaWOEJYTVrYnR+bNr32vz0v6heL/fmr57U6KgJ99aB1GjVnNlVGrqWqyFGIT5eDxUxijd6FwDlucJCwsNRTgCr1If+K/QloOEv3aCaPe1GOYS8ZuQYBik+XU3uaHqYF705W6Bg3OEdYDgXVcne1qE38KzUHKjpJ95nhX7CRLL+lyjkLdI/m3JUrOQsC2SOgh2nFJitEZWQYP3X0znQ5DnKDc4Slg2o6uJZ93TiXg+lF9V59MFVGzqequqd0nxnnCpGcBIH8IkAExU8d36LKusR0OW6drFBzguYGhyByjLCag2oFDry340X9qHhjUQrRNvvAKN3X1aELKV/ZpNI5lY350quQ5djT5VQZkxWmPV1OXrR2LOCutXWMsHRmLG3eGLw/dx+lPoFSU0AYr8d3kXhRrbD+tj5UrVT0HD5wQ7LQfP7usQ/NY4WT7NC2aRt5f9F/aBKi1Hq6nEJOVugoJzhLWBZyP0RHj9Oyx2tFb9Y9iKkqEma5hUbVvqTHd0GWVgh8gcWblm9785F36t+YZAon9NwYUG4NvW/aoLe1bdpGtkc+LRDQw8L4RzwxWaE5XY6eNaRFese/OswJzhLWNuXY04Ak4EwvanX9UKqqO4flL7oHcVI6+ZIRAkRqt9gJdz91O97e+i9Xyl1P/i6mJkAU1xmyZISA7uhM5nQ5SyKHoSF6CqLRyVB4i1sqKqMM00nsMCc4TFgOTTWjVD0D+ApU9DetvKiz57lkJHw6teXuNEpR75iGZb3LYpuuWyfpphDX2XWKekwhu/l4Yt0bNLru91RVO0bPKsL33a+hlDOzrXJbHQ4G3DW8jhJWdoF39Rn0+KooztPjrRjAs9mLeky8KF1NORJS8Zu/bLfSHBWSfbZJulHCK8w+Z8nBRMBuPlbVPk1VkYt130RYahwT2KNMYB+a6TLYdjTgrst1lLB0hizpBdlML4oajuN29nCWG5rGWS3exPnIJ9cIKPSJFdGrb8/YpuvWu+3RK6GTkiZhAozcbem+iXR8ZBE7DrcxgTXN9wV1IzsV85nA0m3lpMcFGZiRC8JqZ8rkFF7UqDkfZaCzJHUAgX7Yv4x40Vl16doFoVBIb7pStG477bxTk26E0D7Yp0fTl7z9L/qCdN9FdiieYDnXnu8Ljb9g8nqShVtGKeBxOOCuS3GesKIwAu/26PNFUNHbsa2hko0VL0qj7gIJljTEg9elu7n//jd1pJKSeFPWBVAWnQp09rwtVDl7Ht/PTTNONGytQFvzfTkccNdAO09YgdXLoNTfEVUX6tHnVFk7jvRo9JPmeO4RugbItxK14jd92W7uDbjH8E/S0dA9dlzWhUOATpy3gsz5vmIzTgTXOH7PO05Y9nw/VZGJNDpSp0efFw5GKbk9BMwuDaW9POBhmTpK4L29qi3oMfv+j804Uel8LNpxwmoDLdnlRgSU2aXBvU8IY9Ald21I6B47LuviQEAIqzjqubWVlLjpS3u5n7CSvEDxsFrXZ5HsEcIqkopubWaiP1NZb/cTVgsd4/G31nbJHj8jIITl59pt17bceFjtFpnFwWQvUPpiZQGlp08VwvJ09WWhvNGsauG9ZJFp7k5N0pESPfRzV6Lk7EYEhLDcWCv50MkYk1fm4mE5MSiSdFTiYcVwKba1EFax1XiTvUEi2llvBoNBdOvRTW+6WnNDs2EAABAASURBVEwdibALKxtkkU8hEShA2UJYBQC90EX2w757xnQwe5DH9rlxTUTotXtivOPeGLSHG/UUnXKLgBBWbvF1Ze4lwUD8KVtyMNuV6saVMnWlYKKnfjyBbPgeASEs31dxawMblbe6NMQsSAq8GzbEjsva/wgIYRWqjgtYbsAyuzT0KKAmmRWd5GEZNmSWi6T2MgJCWF6uvQ7qHqXEU7YyF8802tK8MrODKyW8xJbp5Lt/ERDC8m/dprTMUol+TElDXlKe4Y4DSboa3TLcoZ1okQ8EhLDygbLbyjA9LA9MLRODr8zUlRLN2thx965FM6cQEMJyCkkv5WN4J17p1qDhTdJVSZNQY1JsIoRVbDVu25toEpZ5oJe7rTL/KxMPi1Eo7o8QVhHWvwLiPTBLjUD2X06disuD17lKtE6xKirrY8wqIR5WDJaiWnuAsIqqPnJu7AAM6E286IJ26d416eUT677aoHe7Skyd9MsounazRxSBTaDvYt9erlJWlMk5AkJYOYfYXQVQqMR4+YThsbCa61eu5//u+rTUqczohsEEFrfFXVqLNrlCQAgrV8i6NF8VTTxdK2sRv1q/0n0eVkudzK4NpBrjQ4xcCreo5TACQlgOA+r27MhKPF0rNQirYUsDtqzbWmj1W5WvddK6xQ6YJEtkiYcVA6ZI1kJYRVLRMTOVSnhYJmGtc6F3FdPZ1M3U2VJR8bBiIBXJWgirSCo6Zqb5ei/TW2kZK4qld8Pa1M3U2Rxi5AY9RYfcIyCElXuM3VUCIe6VmN5Ky1iRm5Q2dTN1tqS3u5uqKWNdOnKCEFZHUPPwOWaT0PRWzO4DbjPP1M0kLCV9sdxWVTnXRwgr5xC7qwA/NQlJPCx3XVx50EYIKw8gu6oIRfGphU1vxWx2uUpfVsbUzdQZKjHEiJPJpwgQEMLyaCV3RO1+6NcVhJA+V798ItZrXH83m136u5vE1E33zte62/oR7TQQA7vY2/KvKBAQwiqKam4yMoDO8YB7T+OFDvqo6cXo726SlrqV9Skz1ZO+WCYaPt8WwvJ5BZvmUTAQv7nNgLtOY3Yd0N/dJC11S9I9GIyTsJt0Fl1yg4AQVm5wdWWuZCWGsiTNLcXamp0z+aurPi11S4pjFcPc7q6qjcIqI4RVWPzzW7rRy73MmFtq83+3oLG+Mb+6ZFCa1k3rGDulzBhSxIH3uNcYOy5r/yIghOXfum1tGSF+c5uDiFvGiFqfWPg9po6m7pCuDYWvnDxqIISVR7ALXpRK9HIvMybuW+fCaWVaYmXqWGZMMQOVeANQy3Pku/8Q8D9h+a/OsrAocXOb7/hb78KJ+1oaaeqY7GFJX6yWWPn5uxCWn2u3lW2Jm7vM8LDM5larU1yyw9TR1F08LJdUUJ7UEMLKE9DuKCbhYZUZQfc1K9a6Q712tDC7Npi6AwkSbud0OeQTBISwfFKRaZgRJEJ8TmTTSzG9lzTyKUgSs2tDT6PjqAKMXqQFUU0KzSMCQlh5BLuQRX0f+8Y7WO5a1p0frlFcHXPoS3ynyzbMGBYRoXtpd1tD4mVv7N/H/iL/fI+AEJbvq7jJwEAoaHRpiDta9kGzuWXvcOG/ll6gGXi3Qo1x21youqjkIAJCWA6C6easKJqYTthsDmqdW5KB3uc2Mbs1aN2SbIhace9RHxPxLwIGYfnXSLEMICsRcDe7NOgXPOgXPcDly6Y1m9G4LdEb37QBVlQ8LJfXn1PqCWE5haTL8zGnEza9EzOY7WYTog1RbFq9Oa6iaQNU4sUa8QSy4UsEhLB8Wa2tjTKnEza9k1336oY7G270hOy8W2LqK9MGGEOOWlsue/yEgBCWn2qzHVuIEl5IWe/SdlJ641CSh0WJIUfe0F607CgCQlgdRc5r5xnTCZtP2LxmRkzfJA9LmoQxWHy/FsLyfRU3G0iJoHtyT/Hm4x5blZlTzJCSoLvH6q+j6gphdRQ5r52XYqYGr5kR09dsEpKivrH9sm6NgJ/2CGH5qTZT2DIQA3flwHT85ROdu3ROkdI7u3faeSckXkaB0Pdw4C7e0V407SgCQlgdRc5L55WE4h0r++wZ3/SSBW3q2vs7iZZgEPX+MaxNa2WnRkAIS6Pgd4kmYjx+CLjHqsu0xTJesBE7Lmv/ISCEtZ069cVhy+zS4J/JDcrMmUetxNAjX9SZGNEmAkJYbcLis51F4GFx4D3RPvRZ9Yk5CQSEsBJY+HeLDA/L7A7gcYvLjEkIYdjocbNE/XYQEMJqBxy/HFJIEFapjwgr6d2KKhGn63C9yYmuR0AIy/VVlL2ChMTN7CfCKksi3wQpZ4+Y5OBWBISw3FozTupljLVLvsmdLCT/eSWTb4KU86+JlJgvBISw8oV0IctRiWE5yTd5IZXKvuxk8hUPK3tE3Z+Dc4TlfluLVcMgCN3QvPTouWvzlvdXPXr1iBtBBP0lGN8hG75EQAjLl9WaMGofDImPs9PeFVHi5ROJVN7cIiKYnUfNF2140yLRensICGFtDyGvHw82xoesJDehvG5Yk/6ahJu2APNFG7F9svYXAkJY/qrP1taoxAsazJu7dcJM9rgnrUnC5os23KOhaOIkAkJYTqLpwrzMl0+YN7cLVe2QSiYJB4whSB3KTE5yPQJCWK6voiwVJBVvEiZ1tMwyW7ecbhIWKPE01C36iR7OIiCE5Sye7svN6NJQZg5lcZ+mHdKozOw8qhLk3KHM5KS2EHDVPiEsV1VHDpQxPSyjG0AOSipIluZTQvGwClIFeS1UCCuvcBegMIX4LAZJ07EUQJVcFJlkk3hYuYDYVXkKYbmqOnKgDCV6gJveyLRfVuPy4HWeFK17DCnTJvGwYqj4dy2Eldu6LXzuhtex2x694vqs+2pDfNtrG6bu5jTJUPJ+Qq/VZab6CmFlipiH0n8fg3oSL1rlLl27IBSy30Ohv2L9Su8Slqm7tkm/kMI2ihCyX7hhf5F/fkRACMuPtdpsUyAUSNmlYf3K9c2pvLdqqXtSdw3jhRves0w03h4CQljbQ8jDxy0VTQTcW3RpWOdhD6ul7mWmbcZ00PmuOikv9wgIYeUe48KVkCLgvvm/W9BY31g4vbIsWeuubYhlU2p215De7jFYfLkWwvJltTYbpRKT2pX1Lm3eCU/Hr2JGmHGsMvPtOeJhxSDy5VoIy5fV2myUMdNoaa8EYa3zcPyq2TKYNiR5WIZXGUsra/8g4BrC8g+k7rHEMm7eMtPD8nCXhhi66w0bTNsAGU8IHy9CWD6uXGU0CU0Py2xOedV80wbTNkDGE3q1TtPRWwgrHZQ8moZSeFhrVqz1qEUJtc2uDUkeltEMTqSWLb8gIITll5psy44kD0tPed6UyPROmvbk+b8DxZldG5I8LGN2CgeKkSxchoAQlssqxCl1+uDAziDqovMLBoPoXtpdb9piDm2xdzj073N8iiX0Gl606mzR25/zPoeyT8rGjGF1L42/YwNoeuGGvIwC/lyEsPxZr+iGzX3QvCT1BOd9ZnOKv2b92aw24TVagGWBN7DKWomttMUWva336WM6TdYFGRmYXiI3fdFr957xo+aLN+I7ZcMXCAhh+aIa2zAiGEwMyzG6NOiU5s2uv2crS60lWG19kzIbfexNTpMyQQcOmN0a9OlJzULjxRv6mEghEXC2bCEsZ/F0T26WlRiW07s0rlfDlgZsWbc1/j3bjc/wH/zX2n4Qfy2n0WmzLS92/qY1m9G4LdFb3wy8k0rYHksva38gIITlj3psbYWKGh5WIuBuBqtbn5T5npX0RdonZZJ2e5lGG6LYtHpzPFmShyXDc+K4+G1DCMtvNRqzJ6lLQ1lsL5yOX62jb+N5b28jk7Tby0sfN5uFpocFSgxJ0ulE/IOAEJar6zIL5YzH++bQFafjV/VUn7aSmaRNJ1PTFtNGqMQsq+nkI2m8g4AQlnfqKjNNKdHj25x+JVddGjJTzpnUZtcG00bxsJzB1425CGG5sVac0ElRPOhudmtwuknohKodzcOMx5k2QiEev+to3nKeOxEQwnJnvTiglelhJZ4Sms0oBwopaBYm+SZ7WIk3BRVUwcwKl9RpICCElQZIXkyigHikvdTo1uCrJqExa2pZnwQps4cV7zTrxboTnVMjIISVGhvPHtkb+/chXrQBu3TvCv2iBr2txU8elkm+2sau3XbWJoJNp37YP07Y9k755wsEhLB8UY3JRlCoIR7DKd3N8Dw4mdmM4q9Zf0pUSdp5ZJI2nUxb2lJmzDwaKNkWxyCdvCSNNxDwC2F5A+08aUnRQDzgXtaCsMxAtRPqdFW7pJ1NJmnTybSlt2h2bTAxSCcvSeMNBISwvFFPmWlpGb3cDcLSL27QL3DILLP2U++h9mw/gXE0k7TGaSk39RAjPdQoliCJnEn6YsVw8dNaCMtPtRmzJalLQ6JJ2Knbjriz4UZH5fGGh3F4+aGxkpPWSinEpPcevdHrlF2x8fi1WHPsl6g/cQN2OBMovWRn/ODGPVAx9UhcvHx8xroFd0zMJJPU/FWJp6RJSskXTyMghOXp6kuhvOFdJHkdKZJnu/uqO65EqCQUJ6cYSXHwWwfAbfny0y/xwrQIXnrhZbw6/3XMrX4RMx6vweP3PYl7b5iMCadeiZH7jsb+XYfi9KPOwn03PoC3Fr/dpmqpdpq2ctnxZnGq9LLfewgIYXmvzravMSXG0sW8ji8++dImgGWvv41VX3y9/TzSTPHV56swt2Ye+n53d5uYmCji6zSzSEpWv7UebyxcigdueQinHHYGhvU9FjdedCveW/Z+UrqWX1avWgOtS4wsoaJnDAwNXq1lQGjwggGhIY8NCA65ZmBgyOj+6J9wO1tmJN9djYAQlqurJzPl+qFf130Cg8Ygqg5vunGBa8+dhB/usD/K+4+0CeCnh5+BY74btvcd+70KnDpsHC455XLcOuE2PPvnGdi0cXNahT7/91qcHT4HOo+7J/4BH7+3Iq3zMk205uu1+NtDf8dJPzoFF4651CbdWB4b12+0dR4/8pc4co/hmHLvE3GyJMvqwV921cIkeggRziQLNyOA6cGSzl8zgUWYzM7eG3vvHMtP1u5HwHK/iqJhewjwTbf/wOCgq9mL+EdJSZdvrYA1jW/WXkTE9yqgPZZU52uP5M1Xl2H29Ll4YvJfMZHJ7ZCyYTjhwJ/gf8+8Bvff9GArueL0q3DUHiNwxRlX2U27VHnnYv+LM+fbpBveZxSOH3QiDi49wtZ5wZyFGRfH8JQzQI8GSjqtG1gyeNrA0JAhGWciJ+QegRYlWC2+y1ePIDAgNGgc32jL+aZbAsu6lYiGOaF6Y2Mj/v3WB5j11+dssprcgrSen1aLb1atdqKoDufx+cefY4WjHh2NAeFfA0KD7+qFQTtBFtciIITl2qpprdhe2GtHbspcMKBkyAoi688A7YMcLkyCAGlPLSHw8UJEE3qU0LsDAkNG+thMT5smhOWB6tNxlgHBwb/qHNqFiQr3EbCnB9SmPZ2HAAABcUlEQVT2qIrUlwKYxT8Kz/bDoL4eNcK3agthubxqOUZ1thXq9BFZ9Fv2dnplpK4k7jAC/KNwQknIWtY/NOSgDmciJzqOgBCW45A6k+E+GNyfm3//ZJJ6lAjyGN4ZWDPLhdAtAMwfEBxSntmJkjpXCAhh5QrZDubbBwd25ubI76wQvc1EdVgHs5HTHEKA66ATy3MDSgaf4lCWkk0WCAhhZQGe06cOCAw+sVtJw7sEXAlC0On8Jb8OIqDrQuEp9ngv6GAOeTitOIoQwnJRPS9vXPrsO/VLv/NO/Rsk4i4Mlm9bai3f9sb9LrpcilIVIayirHYxWhDwJgJCWN6sN9FaEChKBISw7GqXf4KAIOAFBISwvFBLoqMgIAjYCAhh2TDIP0FAEPACAkJYXqgl0dFJBCQvDyMghOXhyhPVBYFiQ0AIq9hqXOwVBDyMgBCWhytPVBcEig2BTAmr2PARewUBQcBFCAhhuagyRBVBQBBoH4H/BwAA///hdPDbAAAABklEQVQDAJN2QdFRXa3AAAAAAElFTkSuQmCC',
  4: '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',
}
