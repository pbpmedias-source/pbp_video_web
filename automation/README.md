# Rédaction automatique : fiche → Claude → Google Doc → brouillon WordPress

Depuis l'appli, le bouton **« Rédiger l'article et créer le brouillon WordPress »** de la Fiche article :

1. envoie (ou met à jour) la fiche dans Google Drive ;
2. demande l'article à **Claude**, écrit par l'une des six **plumes** (Laura, François, Loïc, Maëlle, Yann, Soizic : styles
   d'écriture virtuels générés avec l'IA, pas des personnes) ;
3. écrit l'article en **Google Doc** à côté de la fiche (avec les éléments utiles à la relecture) ;
4. crée le **brouillon dans WordPress** (titre, chapô, vidéo YouTube intégrée, corps, catégorie, étiquettes, extrait),
   avec la **galerie photo** en fin d'article s'il y en a une : photos envoyées dans la médiathèque, légendes et textes
   alternatifs rédigés par Claude d'après les photos, première photo en **image à la une** ;
5. passe la fiche au statut `brouillon_wordpress`.

Rien n'est publié automatiquement : l'article reste en brouillon jusqu'à votre relecture dans WordPress.
Une nouvelle rédaction de la même fiche **remplace** le brouillon (tant qu'il est encore en brouillon).

Le travail est fait par un petit programme **Google Apps Script** (gratuit, sur votre compte Google) : c'est lui qui
garde les clés secrètes. L'appli ne connaît que son adresse et une clé partagée.

## Mise en place (une fois, environ 20 minutes, sur ordinateur)

### 1. Clé de l'API Claude
1. Allez sur **console.anthropic.com** (compte distinct de l'abonnement claude.ai).
2. **Billing** : ajoutez un peu de crédit (l'API est payée à l'usage : quelques centimes par article).
3. **API Keys › Create Key**, nom « Mon Montage ». Copiez la clé (`sk-ant-…`) : elle ne sera plus affichée.

### 2. Mot de passe d'application WordPress
1. Dans WordPress, avec le compte qui doit apparaître comme auteur des brouillons (rôle **Auteur**, **Éditeur** ou
   **Administrateur** ; Éditeur conseillé pour créer catégories et étiquettes) : **Comptes › Profil**.
2. Section **Mots de passe d'application** : nom « Mon Montage », **Ajouter**. Copiez le mot de passe affiché.
   (Le site doit être en `https://`. Si la section n'apparaît pas, une extension de sécurité la désactive.)

### 3. Le programme Apps Script
1. Allez sur **script.google.com** avec le compte Google qui reçoit les fiches › **Nouveau projet**,
   nommez-le « Mon Montage – Rédaction ».
2. Remplacez le contenu de `Code.gs` par celui de [`apps-script/Code.gs`](apps-script/Code.gs).
3. **Paramètres du projet** (roue dentée) › cochez **Afficher le fichier manifeste « appsscript.json »**, puis, dans
   l'éditeur, remplacez son contenu par celui de [`apps-script/appsscript.json`](apps-script/appsscript.json).
4. **Paramètres du projet › Propriétés du script › Ajouter une propriété**, une par ligne :

   | Propriété | Valeur |
   |---|---|
   | `ANTHROPIC_API_KEY` | la clé de l'étape 1 |
   | `WP_URL` | l'adresse du site, ex. `https://www.monsite.fr` |
   | `WP_USER` | l'identifiant WordPress de l'étape 2 |
   | `WP_APP_PASSWORD` | le mot de passe d'application de l'étape 2 |
   | `MODEL` *(facultatif)* | `claude-opus-5-5` par défaut |
   | `EFFORT` *(facultatif)* | `medium` par défaut ; `low` = plus rapide, `high` = plus soigné |

5. Dans l'éditeur, choisissez la fonction **`creerCleAppli`** › **Exécuter**. Google demande l'autorisation
   (Drive et accès aux services externes) : acceptez. La clé de l'appli s'affiche dans le **Journal d'exécution** :
   copiez-la.
6. Exécutez **`testerConfiguration`** : le journal doit afficher « Claude : clé présente » et « WordPress : connecté
   en tant que … ».
7. **Déployer › Nouveau déploiement** › type **Application Web** :
   * **Exécuter en tant que** : Moi ;
   * **Qui a accès** : Tout le monde (l'appli s'identifie avec la clé partagée) ;
   * **Déployer**, puis copiez l'**URL de l'application Web** (elle finit par `/exec`).

### 4. Dans l'appli
**Mes projets › Réglages généraux › Rédaction automatique** : collez l'URL et la clé, puis **Enregistrer et tester**.
Le message doit indiquer « Connecté : Claude et WordPress sont prêts ».

## Mise à jour du programme (nouvelle version)
Quand le programme évolue (ex. mise à jour automatique de la vidéo YouTube) :
1. Recollez [`apps-script/Code.gs`](apps-script/Code.gs) et [`apps-script/appsscript.json`](apps-script/appsscript.json)
   dans l'éditeur Apps Script, puis enregistrez.
2. Exécutez **`testerConfiguration`** : Google redemande l'autorisation pour les nouveaux accès (ex. YouTube) ;
   acceptez. Le journal doit afficher « YouTube : chaîne « … » ».
3. **Déployer › Gérer les déploiements › ✏️ › Version : Nouvelle version › Déployer** (l'adresse ne change pas).

Le compte Google du programme doit être **celui de la chaîne YouTube** : c'est lui qui modifie le titre et la
description de la vidéo après la rédaction (titre de l'article, chapô en tête de description).

## Utilisation : l'écran Article
Tout se passe dans **l'écran Article** du projet (accueil du projet › Gestion de l'article).

**1. Première publication, en deux temps.** Complétez la fiche (au moins le sujet et les faits), la galerie et le
choix de la vidéo, puis :
* **Rédiger l'article (sans rien publier)** : fiche et photos dans Drive, rédaction par Claude ; l'article revient dans
  l'écran pour relecture et corrections (titre, chapô, texte, légendes…). Ni la vidéo ni l'article ne sont mis en ligne ;
  « Relancer la rédaction » reste possible (compléter ou réécrire) ;
* **Publier** : export et envoi de la vidéo sur YouTube en non répertoriée (s'il y a un montage) › **brouillon WordPress**
  avec le texte relu (sans nouvel appel à Claude, sauf légendes de photos ajoutées) › Google Doc › vidéo YouTube renommée
  avec le titre de l'article, chapô en tête de description.

« Ou tout faire d'un coup » enchaîne les deux étapes sans relecture.
Le navigateur n'ouvre qu'une fenêtre Google par appui : si une autorisation manque, l'appli s'arrête sur
**« Autoriser … et continuer »** puis reprend. Gardez la page ouverte.

**2. Ensuite, le même écran montre l'article publié**, modifiable : titre, chapô, texte, extrait, catégorie, étiquettes,
signature, légendes des photos. Le titre, la catégorie, les étiquettes, la signature et les légendes sont **communs à
la fiche et à l'article** : un seul champ, toujours à jour (le projet prend aussi le nom de l'article).
Mise en forme du texte : ligne vide = nouveau paragraphe, `## ` intertitre, `> ` citation, `- ` liste, `**gras**`,
`*italique*`, `[texte](https://lien)`.

**3. Deux façons de mettre à jour** (l'appli indique ce qui n'est pas encore publié) :
* **Republier mes modifications** : texte corrigé à la main, champs communs, photos ajoutées / retirées / réordonnées,
  crédit photo, vidéo ajoutée, retirée ou montage corrigé. **Sans nouvelle rédaction** : Claude n'écrit que les légendes
  des nouvelles photos. Une vidéo corrigée est réexportée et envoyée sur YouTube (YouTube ne permet pas de remplacer le
  fichier), l'ancienne passe en **privée** (réversible dans YouTube Studio).
* **Relancer la rédaction par Claude** : après une modification des informations pour Claude (faits, personnes,
  citations, consignes…). Deux choix :
  * **Compléter l'article actuel** : Claude part du texte en cours (vos corrections comprises, même non republiées),
    garde titre, structure et formulations, ajoute les informations de la fiche qu'il n'utilise pas encore et ne corrige
    que ce qui la contredit ; les légendes déjà écrites sont gardées ;
  * **Tout réécrire à partir de la fiche** : nouvel article, vos corrections du texte sont remplacées.

  Photos et vidéo sont mises à jour au passage.

Dans les deux cas, l'article WordPress existant est mis à jour **sans changer son statut** (un brouillon reste un
brouillon, un article en ligne est corrigé en ligne), ainsi que le Google Doc et la vidéo YouTube. Les retouches faites
directement dans WordPress sont remplacées : corrigez dans l'appli.
Un article publié avec une version ancienne de l'appli doit être rédigé une fois de plus pour devenir modifiable.

**Catégories et étiquettes** : l'appli lit celles du site (via le programme, au plus une fois par heure, bouton
« Actualiser ») : la catégorie se choisit dans une liste déroulante, les étiquettes les plus utilisées s'ajoutent d'un
toucher. Claude choisit obligatoirement une catégorie existante ; aucune catégorie n'est créée automatiquement (une
catégorie inconnue est signalée). Les nouvelles étiquettes restent possibles.

**Aides de l'écran Article** : sous le titre, les autres titres proposés par Claude (un toucher pour choisir) ; la section
**À compléter** reprend les informations que Claude n'a pas trouvées, avec un champ réponse (transmis dans la fiche,
puis « Relancer la rédaction › Compléter l'article actuel ») ; **Revenir à une version précédente** garde les 5 dernières
versions (avant chaque relance ou republication) et remet celle choisie dans l'écran, à republier.

L'appli garde les informations de suivi renvoyées par le programme (numéro de l'article WordPress, photos déjà envoyées,
description YouTube d'origine) et les remet dans la fiche à chaque envoi : une mise à jour corrige toujours le même
article au lieu d'en créer un nouveau.

## Rangement dans Google Drive
Chaque projet a son dossier : **Mon Montage – Projets › <nom du projet> (date)**, renommé si le projet change de nom :
* la fiche (`.json` + version lisible), l'article rédigé (Google Doc) et les photos de la galerie ;
* **Rushes** : fichiers d'origine archivés (Gestion de la vidéo › Archiver les rushes dans Drive) et fichier projet léger ;
* **Sauvegardes** : sauvegardes du projet (menu ⋮ › Sauvegarder ce projet › Enregistrer dans Drive).

Les fichiers envoyés avant ce rangement (dossier « Mon Montage – Articles ») rejoignent le dossier de leur projet au
prochain envoi de la fiche ; l'article Google Doc y est déplacé à la publication suivante.

## Page « Village en images »
Quand un article est **en ligne** sur le site, sa section est ajoutée à la page « Village en images » : titre de
l'article (lien) et **6 photos au plus** de sa galerie (déjà dans la médiathèque), rangée **sous le titre de son mois de
publication** (« Décembre 2026 »). Un titre de mois absent est créé à sa place, dans l'ordre déjà utilisé par la page.
Le contenu existant de la page n'est jamais modifié ; un article sans photo n'a pas de section ; un article repassé en
brouillon, ou exclu (écran Article › « Afficher dans Village en images »), est retiré de la page.
La section est mise à jour à chaque publication depuis l'appli, et **toutes les heures** pour les articles mis en ligne
directement dans WordPress.

Mise en place (une fois) :
1. Recollez `Code.gs` **et** `appsscript.json` (nouvel accès : déclencheurs automatiques), enregistrez.
2. Exécutez **`installerMiseAJourVillage`** et acceptez l'autorisation demandée. Le journal indique la page trouvée et le
   nombre de titres de mois reconnus. Si la page n'a pas l'adresse `…/village-en-images/`, ajoutez la propriété du script
   `VILLAGE_PAGE_SLUG` (son adresse courte) ou `VILLAGE_PAGE_ID` (son numéro).
3. **Déployer › Gérer les déploiements › ✏️ › Nouvelle version › Déployer**.

Le compte WordPress du programme doit pouvoir modifier les pages (rôle Éditeur).

**Page faite avec Elementor (ou un autre constructeur de pages)** : le programme écrit les sections dans une page privée
(« village-en-images-contenu-mon-montage ») que votre page affiche grâce au code court `[village_mon_montage]` :
1. Apps Script : exécutez **`installerVillageCodeCourt`** (crée la page privée et la remplit), puis
   **`installerMiseAJourVillage`** si ce n'est pas déjà fait.
2. WordPress › Extensions › Ajouter › **Code Snippets** › Installer › Activer. Puis **Snippets › Ajouter** : titre
   « Mon Montage – Village en images », collez le contenu de [`wordpress/village-code-court.php`](wordpress/village-code-court.php)
   **sans la première ligne `<?php`**, choisissez **« Exécuter le code partout »**, **Enregistrer et activer**.
3. Page « Village en images » › **Modifier avec Elementor** › glissez un widget **« Code court »** (Shortcode) à l'endroit
   voulu, saisissez `[village_mon_montage]`, **Mettre à jour**.
4. Apps Script : **`diagnostiquerVillage`** doit indiquer des sections visibles sur la page. (Si une extension de cache
   est active, videz son cache.)

**Présentation** : chaque galerie s'affiche en petites vignettes ; un appui ouvre la photo en grand et toute la galerie
défile, d'un article à l'autre (glisser du doigt, flèches, ▶ pour le diaporama automatique, Échap pour fermer). Après une mise à jour du code court ou du script, exécutez
**`reconstruireVillage`** pour refaire toutes les sections (vignettes légères).

**Anciens articles et articles publiés sans l'appli** : exécutez une fois **`importerAnciensArticlesVillage`**. Tous les articles
en ligne du site qui ont des photos (image mise en avant, puis images de l'article, 6 au plus) sont ajoutés sous le titre de
leur mois. Les mois déjà présents à la main sur la page (ex. « Novembre - Décembre 2025 », « Été 2025 ») ne sont jamais
touchés. Si le journal indique des articles restants, relancez-la. Ensuite, la mise à jour horaire ajoute aussi les
nouveaux articles publiés directement dans WordPress (et retire ceux qui sont dépubliés). Pour l'arrêter : propriété
`VILLAGE_ARTICLES_WP` = `non`.

**Si la page ne se met pas à jour**, exécutez **`diagnostiquerVillage`** dans l'éditeur Apps Script. Le journal indique :
la mise à jour horaire (installée ou non), la page trouvée et ses titres de mois, puis pour chaque article s'il doit être
affiché ou pourquoi il ne l'est pas (pas en ligne, sans photo, exclu), et enfin si les sections apparaissent bien sur la page.
Si le journal signale un **constructeur de pages** (Elementor, Divi…), le programme ne peut pas modifier ce qui s'affiche :
il faut une page faite avec l'éditeur standard de WordPress. Les articles publiés avant la mise en place sont retrouvés
automatiquement dans le Drive.

## Suivi, alertes et réseaux sociaux
* **Statut sur le site** : l'écran Article indique si l'article est en brouillon (à valider dans WordPress), programmé ou
  en ligne (avec lien), et s'il est affiché sur « Village en images ».
* **Alerte d'envoi** : quand un reporter envoie un projet, un e-mail part vers le compte Google du programme (ou vers
  l'adresse de la propriété `ALERTE_EMAIL` ; `ALERTE_EMAIL` = `non` pour ne plus en recevoir). Une pastille indique aussi le
  nombre de projets dans « Projets à valider ».
* **Validation** (Gestion de la publication) : statut de l'article sur le site, **Valider et mettre en ligne**, **Programmer la
  mise en ligne** à une date, **Retirer du site** (retour en brouillon), aperçu et liens vers WordPress. La page « Village en
  images » est mise à jour aussitôt. Le compte du programme doit pouvoir publier les articles des plumes (rôle Éditeur).
* **Aperçu** de l'article tel qu'il apparaîtra sur le site, depuis l'écran Article.
* **Réseaux sociaux** : textes Facebook et Instagram (avec mots-clés) rédigés par la plume de l'article, modifiables, à copier.

## Génériques de la vidéo
Dans Gestion de la vidéo › Générique de début (ou de fin) › **Proposer les textes à partir de l'article** : Claude écrit
rubrique, titre, sous-titre, auteur, date, lieu et crédits des deux génériques d'après l'article (ou la fiche), sans rien
inventer. Aperçu des deux génériques, puis « Appliquer » (annulable). Sans rédaction automatique reliée, les textes sont
simplement repris de la fiche.

## Paroles des interviews dans la fiche
Les interviews de la vidéo sont transcrites automatiquement sur le téléphone (Gestion de la vidéo › Sous-titres). Leurs paroles
sont jointes à la fiche (`transcriptions_interviews`) : Claude s'en sert comme des faits et peut en tirer des citations mot pour
mot, attribuées à la personne de la légende. Si une interview est transcrite après la rédaction, l'écran Article propose
« Relancer la rédaction » (compléter l'article). Nécessite la nouvelle version de Code.gs (nouveau déploiement).

## Sous-titres : correction des noms par Claude
Gestion de la vidéo › Sous-titres › une vidéo transcrite › **Corriger les noms avec Claude** (action `sous_titres`, ouverte aussi
aux reporters) : Claude relit les lignes d'après la fiche de l'article, les légendes, le générique et les cartons, corrige
l'orthographe des noms propres, des lieux et les mots mal entendus, sans reformuler ni changer les temps. Les lignes modifiées
sont surlignées ; « Annuler » remet le texte d'avant. Nécessite la nouvelle version de Code.gs (nouveau déploiement).

## Citations tirées des interviews
Écran Article › Personnes et citations › **Propositions tirées des interviews** : une citation proposée par interview transcrite
(« Ajouter », « Autre proposition », « Tout ajouter »), auteur = nom de la légende de l'interview. Choix fait sur le téléphone,
ou **Choisir les citations avec Claude** (action `citations`, ouverte aussi aux reporters, effort bas) : jusqu'à 3 passages par
interview, recopiés mot pour mot ; l'appli écarte tout passage qui ne figure pas tel quel dans la transcription.
Nécessite la nouvelle version de Code.gs (nouveau déploiement) pour le bouton Claude ; les propositions locales marchent sans.

## Questions pour compléter la fiche (assistant, étape 3)
Action `questions` (ouverte aussi aux reporters) : Claude reçoit tout ce qui est connu du sujet (fiche avec transcriptions
des interviews et réponses déjà données, article rédigé s'il existe, questions déjà répondues ou ignorées) et propose
8 questions au plus, sans reposer ce qui est déjà connu. Les réponses sont transmises dans la fiche
(`informations_complementaires`), comme celles de la rédaction. Nécessite la nouvelle version de Code.gs (nouveau déploiement).

## Niveau d'utilisation de l'IA (phare)
En fin de chaque article publié par l'appli, un seul bloc réunit la plume et le phare : le phare à gauche (lanterne éteinte
au niveau 1, « IA » et 1 à 3 faisceaux aux niveaux 2 à 4, lien vers la page Éthique IA), à droite la signature de la plume,
la mention de relecture et « Utilisation de l'IA : niveau N sur 4 » (rien d'autre : les explications sont sur la page Éthique IA,
vers laquelle mènent le phare et le niveau (propriété facultative `ETHIQUE_IA_URL`, sinon
`/index.php/ethique-ia/` du site)). Niveau 4 par défaut ; réglage dans l'écran Article › Classement et signature (changer
le niveau = « Republier mes modifications »). Les quatre images sont envoyées une seule fois dans la médiathèque
(propriétés `phare:v1:1` à `phare:v1:4`) et ne sont jamais reprises dans « Village en images ». Les articles réécrits par les
plumes reçoivent le niveau 4. Nécessite la nouvelle version de Code.gs (nouveau déploiement).

## Équipe : profils Owner et Reporter
L'appli demande une connexion (identifiant + mot de passe). Les comptes sont dans une **feuille Google** de l'owner,
lue uniquement par le programme (jamais par l'appli, qui est publique).

* **Owner** : tout (montage, rédaction par Claude, YouTube, WordPress) et validation des projets des reporters.
* **Reporter** : montage, fiche de l'article et galerie, puis **Envoyer pour validation**. Pas de rédaction ni de
  publication : le programme les lui refuse. Il peut modifier son projet et le renvoyer (le nouvel envoi remplace
  l'ancien).

### Mise en place (une fois)
1. Recollez `Code.gs` **et** `appsscript.json` (nouvel accès : Google Sheets), enregistrez.
2. Exécutez **`creerFeuilleComptes`** : la feuille « Mon Montage – Comptes » est créée dans votre Drive (son adresse
   s'affiche dans le journal). Google demande l'autorisation d'accéder aux feuilles : acceptez.
3. Remplissez une ligne par personne : **Identifiant**, **Mot de passe**, **Profil** (`Owner` ou `Reporter`), **Nom affiché**,
   **Actif** (`oui` / `non`). Changez les mots de passe proposés. Pour couper un accès : `non` dans Actif (effet en 5 minutes).
4. Exécutez **`testerConfiguration`** : le journal liste les comptes actifs.
5. **Déployer › Gérer les déploiements › ✏️ › Nouvelle version › Déployer**.
6. Dans l'appli (owner) : **Réglages généraux › Copier le lien d'invitation des reporters**, et envoyez ce lien au reporter
   avec son identifiant et son mot de passe. Le lien contient seulement l'adresse du programme (aucun secret).

Votre appareil actuel reste relié par la clé de l'appli (pas de connexion à faire). Sur un autre appareil, connectez-vous
avec la ligne `Owner` de la feuille.

### Projets envoyés
Les envois arrivent dans le dossier Drive **« Mon Montage – À valider »** (un fichier `.monmontage` par projet, au nom du
projet et du reporter). Dans l'appli de l'owner, **Mes projets › Projets à valider › Ouvrir** importe le projet (montage,
photos, vidéos, fiche) : relisez, corrigez, puis lancez la publication comme d'habitude. Un gros projet (vidéos) prend
plusieurs minutes à envoyer et à importer : gardez la page ouverte.

## Plumes de rédaction
Six styles d'écriture virtuels, générés avec l'IA (ce ne sont pas des personnes) : **Laura** (référence, neutre),
**François** (explicatif), **Loïc** (sport), **Maëlle** (proximité, associations), **Yann** (conteur, patrimoine et culture),
**Soizic** (environnement). La plume se choisit dans la fiche (Automatique par défaut : d'après la catégorie, sinon le
format). Un sujet municipal ou politique est toujours confié à Laura ou François, un sujet grave à Laura ; un remplacement
est signalé à côté du titre. Les anciens profils enregistrés dans des fiches sont traduits automatiquement.

Chaque article est signé « Par [plume], plume IA de PBP Médias. », se termine par la mention « Article rédigé avec l'aide
de l'IA et relu par l'équipe de PBP Médias. » (une seule fois) et est **attribué au compte WordPress de la plume**
(Laura2025P13, Francois2025P13, Loic2025P13, Maelle2025P13, Yann2025P13, Soizic2025P13 ; table `PLUME_COMPTES` en haut de
`Code.gs`). Aucun compte n'est créé : exécutez **`verifierPlumes`** dans l'éditeur Apps Script pour voir quels comptes sont
trouvés et si le compte du programme peut attribuer les articles (rôle Éditeur ou Administrateur requis). Un compte absent
n'empêche pas la publication : l'article reste au nom du compte du programme et c'est signalé.
Si `verifierPlumes` affiche « 403 » ou des comptes INTROUVABLE alors qu'ils existent, la lecture des comptes est
probablement bloquée par une extension de sécurité : indiquez le numéro de chaque compte à la main (WordPress › Comptes ›
Modifier le compte : `user_id=…` dans l'adresse) dans les **Propriétés du script**, une propriété par plume nommée
`auteur:IDENTIFIANT` (ex. `auteur:Maelle2025P13` = `11`).

## Modifier la ligne éditoriale
Les instructions de rédaction sont en haut de `Code.gs` (`SYSTEM_PROMPT`) : ton, profils, structure, mention IA.
Après une modification : **Déployer › Gérer les déploiements › ✏️ › Version : Nouvelle version › Déployer**
(l'URL ne change pas).

## En cas de problème
* **« Clé de l'automatisation refusée »** : la clé saisie dans l'appli ne correspond pas à `SHARED_SECRET`
  (relancez `creerCleAppli` et recollez la clé).
* **« Réponse inattendue »** : le déploiement n'est pas en « Application Web » accessible à « Tout le monde ».
* **« Pas de réponse dans les temps »** : la rédaction a pris trop longtemps ; mettez `EFFORT` à `low`.
* **WordPress refuse l'accès** : vérifiez `WP_USER` / `WP_APP_PASSWORD`, et qu'aucune extension de sécurité ne bloque
  l'API REST (`/wp-json/`).
* Les erreurs détaillées sont visibles dans Apps Script › **Exécutions**.

## Reprise des anciens articles au modèle Mon Montage

Les articles écrits sans l'appli peuvent être remis au même modèle que ceux de l'appli : chapô en gras, vidéo YouTube en tête,
texte d'origine (jamais réécrit), galerie « En images » en fin d'article (image mise en avant en premier), signature
(« Par … » en fin d'article), puis la phrase « Article rédigé avec l'aide de l'IA et relu par l'équipe de PBP Médias. ».
Les vidéos (YouTube ou hébergées sur le site), où qu'elles soient dans l'article, sont placées en tête ; toutes les photos de la
médiathèque passent dans la galerie. L'image liée à la page « Éthique IA » et l'ancien bloc qui parlait de l'IA sont retirés
(autres images à retirer : propriété `REPRISE_IMAGES_EXCLUES`, n° ou nom de fichier). Un article déjà repris est refait à partir
de son original sauvegardé. Fonctions à lancer dans Apps Script :

0. **Articles faits avec Elementor** (cas du site) : ajoutez d'abord dans **Snippets › Ajouter** le code de
   [`wordpress/reprise-elementor.php`](wordpress/reprise-elementor.php) (sans la ligne `<?php`, « Exécuter le code partout »).
   À la reprise, l'affichage Elementor de l'article est coupé pour que le nouveau contenu s'affiche ; ses données Elementor
   restent, et `annulerRepriseArticle` le rétablit.
1. **`listerAnciensArticles`** : ne modifie rien ; le journal indique pour chaque article ce qui sera fait (chapô, vidéo,
   photos, bloc IA retiré) ou pourquoi il est ignoré (article de l'appli, construit avec Elementor…).
2. **`testerRepriseArticle`** : propriété `REPRISE_ESSAI` = n° d'un article (visible dans l'adresse de modification,
   `post=1234`). Crée un brouillon « [Essai reprise] … » à prévisualiser ; l'article d'origine n'est pas touché.
   Supprimez ensuite le brouillon.
3. **`reprendreAnciensArticles`** : applique à tous (5 minutes par passage ; relancez si le journal l'indique). Le contenu
   d'origine de chaque article est d'abord enregistré dans Drive, dossier « Mon Montage – Sauvegardes articles ».
4. **`annulerRepriseArticle`** : remet un article comme avant (n° dans la propriété `REPRISE_ESSAI`).

## Réécriture des anciens articles par les plumes

Après la reprise, les anciens articles peuvent être réécrits par Claude exactement comme les nouveaux : même ligne éditoriale,
plume choisie selon le sujet (vie municipale = Laura ou François…), auteur WordPress de la plume, titre, chapô, intertitres,
extrait, catégorie et étiquettes du site, légendes et textes alternatifs des photos. Seule source : le texte de l'ancien
article (rien n'est inventé). La date de publication et l'adresse de l'article ne changent pas. Chaque réécriture coûte un
appel à Claude (avec les photos), comme un nouvel article.

1. **`testerReecritureArticle`** (n° dans `REPRISE_ESSAI`) : crée un brouillon « [Essai réécriture] … » ; l'article ne change pas.
2. **`reecrireAnciensArticles`** : réécrit tous les anciens articles, quelques-uns par passage (relancez s'il en reste).
   L'état d'avant (texte, titre, extrait, catégories, étiquettes, auteur, légendes) est enregistré dans Drive.
3. **`annulerReecritureArticle`** (n° dans `REPRISE_ESSAI`) : remet l'article comme avant la réécriture.

