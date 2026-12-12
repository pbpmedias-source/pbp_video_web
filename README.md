# Mon Montage — version web

Version web de **Mon Montage** (application Android du dépôt `pbp_video`), pour PBP Médias : on monte des photos et des
rushs façon journal télévisé, on ajoute génériques, légendes, cartons, musique et transitions, puis on exporte un
**MP4 H.264 1080p 30 i/s** prêt pour YouTube et on peut le **publier directement sur la chaîne**.

Tout se passe **dans le navigateur** : aucun serveur, aucune vidéo envoyée ailleurs que sur YouTube quand vous publiez.
Mêmes fonctionnalités et même design que l'appli Android, pensé d'abord pour le téléphone puis élargi pour l'ordinateur.

Adresse une fois publiée : **https://pbpmedias-source.github.io/pbp_video_web/**

## Fonctionnalités

| Fonction | Où |
|----------|----|
| **Mes projets** : récents, nouveau projet, renommer, dupliquer, supprimer, enregistrement automatique | Écran d'ouverture |
| **Bibliothèque** : recherche, filtres (brouillons, exportés, YouTube), tri, grille ou liste | « Tout voir » |
| Photos et vidéos de l'appareil, ordre ↑↓, type Illustration / Interview | Montage d'un projet |
| **Son d'ambiance** des illustrations : son d'origine gardé en fond (15 % par défaut, 0 à 50 %, ou coupé), sous la musique | Toucher une illustration |
| Découpe : scinder, ajuster début/fin, supprimer des portions, « Lire la découpe » | Toucher un clip vidéo |
| **Cadrage** des photos et vidéos : image entière ou plein cadre, zoom jusqu'à 400 %, position (curseurs ou glisser dans l'aperçu) | Toucher un média |
| **Vitesse** des vidéos de ×0,25 à ×4, voix à hauteur normale | Toucher un clip vidéo |
| Légendes « bandeau JT » (nom + fonction) au moment choisi | Toucher un média |
| Logo en miniature en bas à droite, média par média | Toucher un média |
| **Cartons** intertitre ou citation | Montage › Ajouter un carton |
| **Génériques** de début et de fin, 3 styles (Édition du soir, Flash info, Magazine), photo d'arrière-plan | Générique de début / fin |
| **Chartes graphiques** (nom, logo, accent / principale / foncée), une par défaut, choix par projet | Mes projets › Réglages généraux |
| **5 musiques** composées par l'appli (Douce, Énergique, Cinématique, Lo-fi, Rock) ou import ; coupure ou sourdine pendant les interviews, courbe de volume | Musique |
| **Transitions** Aucune / Fondu au noir / Flash blanc / Zoom doux, 0,3 / 0,6 / 1 s | Transitions |
| **Aperçu** 480p calculé par le même moteur que l'export | Aperçu |
| **Export MP4** 1920×1080, 30 i/s, H.264 12 Mb/s + AAC 192 kb/s, progression ; Télécharger, Partager, Ouvrir | Exporter |
| **Fiche article** : galerie photo en fin d'article (photos du montage et autres, 20 max, 1re à la une, légendes par Claude) ; informations pour l'article du site (sujet, angle, faits, personnes, citations, contexte, sources, catégorie et étiquettes WordPress, consignes), pré-remplie avec le montage ; envoi dans Google Drive (JSON + Google Doc) ou copie | Montage › Fiche article |
| **Publication YouTube** (bouton dans chaque projet) : titre, description pré-remplie avec **chapitres automatiques**, toujours **non répertoriée** (pour intégrer la vidéo aux articles du site), public visé, Wi-Fi seulement, envoi reprenable | Montage › YouTube |

## Navigateurs

L'export utilise **WebCodecs** (encodeurs matériels du téléphone ou de l'ordinateur).

* **Recommandé : Chrome ou Edge à jour** sur Android, Windows ou Mac ; **Safari 17+** sur iPhone, iPad et Mac.
* Le son est encodé en **AAC** quand le système le permet (Android, Windows, macOS, iOS). Sous **Linux**, Chrome n'encode
  pas l'AAC : le son est alors encodé en Opus (YouTube l'accepte), et l'appli le signale.
* Firefox : l'export H.264 dépend de la version et du système ; l'appli prévient si ce n'est pas possible.
* Gardez la page **ouverte et au premier plan** pendant l'export (le navigateur ralentit les onglets cachés).

## Où sont mes projets et mes vidéos ?

Une page web ne peut pas relire plus tard un fichier de la galerie : les photos, vidéos, musiques importées et la
dernière vidéo exportée de chaque projet sont **copiées dans le stockage du navigateur** (IndexedDB), sur cet appareil
uniquement. L'appli demande au navigateur de ne pas effacer ces données.

* Pour garder une vidéo exportée, utilisez **Télécharger la vidéo** (ou Partager).
* Supprimer un projet libère les copies qu'il était seul à utiliser.
* Vider les données du site dans le navigateur efface les projets (pas les fichiers de votre galerie).

## Configurer YouTube (une seule fois, gratuit)

L'appli Android est reconnue par Google grâce à son nom de paquet et à sa clé de signature. Un site web, lui, a besoin
d'un **client OAuth de type « Application Web »**, autorisé pour l'adresse du site. Il n'y a pas de code secret.

1. Ouvrez la console Google Cloud (console.cloud.google.com) et sélectionnez le projet « Mon Montage »
   (ou créez-le).
2. **API et services › Bibliothèque** : cherchez **YouTube Data API v3** › **Activer** (déjà fait si l'appli Android est configurée).
3. **Google Auth Platform** (écran de consentement OAuth), comme pour Android :
   * **Branding** : nom de l'application, e-mail d'assistance ; dans **Domaines autorisés**, `pbpmedias-source.github.io` (pas `github.io` seul, que Google refuse : c'est un domaine partagé) ;
   * **Audience** : type **Externe**, ajoutez l'adresse Gmail de la chaîne dans **Utilisateurs test** ;
   * **Accès aux données** : champs d'application `.../auth/youtube.upload`, `.../auth/youtube.force-ssl` (sous-titres envoyés
     en piste « CC », mis à jour sans renvoyer la vidéo) et `.../auth/userinfo.email`.
4. **Clients › Créer un client** › type **Application Web** › nom « Mon Montage Web » :
   * **Origines JavaScript autorisées** : `https://pbpmedias-source.github.io` (sans chemin ni barre finale) ;
     ajoutez `http://localhost:5173` si vous lancez l'appli sur votre ordinateur ;
   * **URI de redirection autorisés** : laisser vide ;
   * **Créer**, puis copiez l'**ID client** (`….apps.googleusercontent.com`).
5. L'ID client est **intégré à l'appli** (`src/config.ts`) : il n'y a rien à saisir, il suffit de cliquer sur
   **Se connecter avec Google**. Pour un autre projet Google Cloud : remplacez-le dans `src/config.ts`, ou dans
   l'appli (Compte YouTube › Paramètres avancés).

Le client Android existant reste valable : les deux clients cohabitent dans le même projet Google Cloud.
Les changements d'origine peuvent mettre quelques minutes à s'appliquer. Erreur « origin_mismatch » : l'origine du
site manque à l'étape 4. Erreur « invalid_client » : l'ID collé est faux ou n'est pas de type « Application Web ».

**Mode test** : tant que l'application est « en test » chez Google, seuls les utilisateurs test peuvent se connecter.
Pour éviter que Google redemande l'autorisation, cliquez sur **Publier l'application** dans **Audience** (rien n'est
rendu public : seul le statut de l'écran de connexion change) ; un avertissement « application non validée » s'affiche
alors à la connexion, à accepter via *Paramètres avancés › Accéder à Mon Montage*.

Aucun jeton n'est enregistré : la connexion dure le temps de la session ; l'appli redemande l'accès si besoin.
L'envoi se fait par blocs de 8 Mo et reprend après une coupure réseau ; si la page est fermée pendant l'envoi,
il reprend à la prochaine ouverture (un clic sur « Reprendre » peut être nécessaire pour se reconnecter).

## Fiche article et Google Drive

Les vidéos illustrent des articles du site (WordPress) rédigés par une IA. L'onglet **Fiche article** de chaque projet
rassemble les informations ; **Envoyer dans Google Drive** crée dans le dossier **« Mon Montage – Articles »** :

* `AAAA-MM-JJ_sujet.json` : les données pour la rédaction automatique (schéma `monmontage.article/1`,
  champ `statut` = `a_rediger`, à faire évoluer par l'automatisation : `redige`, `publie`…) ;
* `AAAA-MM-JJ_sujet` : la même fiche en Google Doc, lisible.

Un nouvel envoi met à jour les mêmes fichiers. **Copier la fiche** donne le même contenu en texte, à coller dans une IA.

Configuration (une seule fois, même projet et même client Google Cloud que YouTube) :
1. **API et services › Bibliothèque** : **Google Drive API** › **Activer**.
2. **Google Auth Platform › Accès aux données** : ajoutez le champ d'application `.../auth/drive.file`.
   L'appli ne voit alors que les fichiers qu'elle a créés elle-même, jamais le reste du Drive.

Principaux champs du JSON : `sujet`, `angle`, `faits`, `date`, `lieu`, `personnes[] {nom, fonction, propos}`,
`citations[] {texte, auteur}`, `contexte`, `sources[]`, `wordpress {categorie, etiquettes[], auteur}`, `format`,
`longueur_mots`, `consignes`, `video {url, youtube_id, duree, chapitres[]}`, `credits[]`.

### Rédaction automatique (Claude → brouillon WordPress)

Bouton **« Publier sur YouTube, puis rédiger l'article »** dans la Fiche article : la vidéo est exportée et envoyée
sur YouTube (non répertoriée) si besoin, son lien est inscrit dans la fiche, puis Claude rédige l'article
(six plumes : Laura, François, Loïc, Maëlle, Yann, Soizic), un Google Doc est écrit à côté de la fiche et un **brouillon** est créé dans
WordPress. Mise en place : [`automation/README.md`](automation/README.md) (programme Google Apps Script, clés gardées
hors de l'appli).

## Mise en ligne (GitHub Pages)

Le workflow `.github/workflows/deploy.yml` compile et publie le site à chaque push sur `main`.
Une seule fois : dépôt › **Settings › Pages › Build and deployment › Source : GitHub Actions**.

## Développement

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # vérification des types + site dans dist/
```

Pile : Vite 5, React 18, TypeScript, WebCodecs, `mp4-muxer` (assemblage MP4), `mp4box` (lecture des vidéos).

```
src/
  model/model.ts        Projet, clips, segments, légendes, génériques, chartes, musique, transitions
  store/db.ts           Stockage local (IndexedDB) : projets, chartes, médias
  store/app.ts          État de l'appli (équivalent du ViewModel Android), enregistrement automatique
  render/timeline.ts    Timeline à plat, courbe de la musique, formes des transitions
  render/painter.ts     Génériques (3 styles), cartons, légendes, logo — dessin Canvas
  render/musicLibrary.ts  5 musiques synthétisées (boucles, −16 dBFS)
  render/media.ts       Durées, miniatures, décodage image par image (WebCodecs, repli <video>)
  render/renderer.ts    Composition des images, mixage du son, encodage H.264/AAC, MP4
  youtube/              Connexion Google, description et chapitres, envoi reprenable
  ui/                   Écrans et composants (thème sombre de l'appli Android)
```

## Licences

Polices Inter, Oswald, Anton, Fraunces et Space Grotesk : SIL Open Font License (voir `licenses/`).
