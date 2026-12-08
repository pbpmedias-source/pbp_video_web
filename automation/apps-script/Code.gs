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
  parts.push('<p><em>' + esc_(articleSignature_(a)) + '</em></p>')
  parts.push('<p><small>' + esc_(AI_NOTICE) + '</small></p>') // mention IA : une seule fois, toujours en fin d'article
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
    .concat(['<p><em>' + esc_(articleSignature_(article)) + '</em></p>', '<p><small>' + esc_(AI_NOTICE) + '</small></p>']).join('\n\n')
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

