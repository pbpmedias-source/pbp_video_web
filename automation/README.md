# Rédaction automatique : fiche → Claude → Google Doc → brouillon WordPress

Depuis l'appli, le bouton **« Rédiger l'article et créer le brouillon WordPress »** de la Fiche article :

1. envoie (ou met à jour) la fiche dans Google Drive ;
2. demande l'article à **Claude** (profil PBP Actu, PBP Terrain ou PBP Agenda) ;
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

## Utilisation
Fiche article d'un projet › complétez au moins le sujet et les faits › choisissez un **profil de rédaction**
(ou Automatique) › **Publier sur YouTube, puis rédiger l'article** (ou **Rédiger l'article…** si la vidéo est déjà sur YouTube).

L'appli enchaîne : export de la vidéo (s'il n'y en a pas) › envoi sur YouTube en **non répertoriée** (si elle n'y est
pas déjà) › lien YouTube inscrit dans la fiche › fiche dans Drive › rédaction et brouillon WordPress avec la vidéo intégrée ›
vidéo YouTube renommée avec le titre de l'article, chapô en tête de description.
Le navigateur n'ouvre qu'une fenêtre Google par appui : si YouTube et Drive demandent chacun une autorisation, l'appli
s'arrête sur **« Autoriser … et continuer »** (un appui) puis reprend où elle en était. Gardez la page ouverte.
Le résultat affiche les liens **Ouvrir le brouillon WordPress** et **Article (Google Doc)**, et ce qui manquait dans la fiche.

## Corrections après publication
L'appli repère les corrections faites depuis la rédaction (fiche) ou depuis la publication YouTube (montage) et
propose dans **Gestion de la publication** :
* **Mettre à jour l'article** : nouvelle rédaction à partir de la fiche ; l'article WordPress existant est mis à jour
  **sans changer son statut** (un brouillon reste un brouillon, un article publié est corrigé en ligne) ;
* **Mettre à jour la vidéo** : nouvel export, nouvel envoi YouTube (YouTube ne permet pas de remplacer le fichier d'une
  vidéo), lien remplacé dans l'article sans le réécrire, titre et chapô repris sur la nouvelle vidéo, **ancienne vidéo
  passée en privée** (réversible dans YouTube Studio).

## Modifier l'article à la main
Dans **Gestion de la publication › Modifier le texte à la main et republier** : titre, chapô, texte, signature, extrait,
catégorie, étiquettes et légendes des photos. Mise en forme simple dans le texte : ligne vide = nouveau paragraphe,
`## ` intertitre, `> ` citation, `- ` liste, `**gras**`, `*italique*`, `[texte](https://lien)`.
**Republier** met à jour l'article WordPress (sans changer son statut), le Google Doc, le titre et la description de la
vidéo YouTube, **sans nouvelle rédaction par Claude** (rien n'est facturé sur l'API).
* Les retouches faites directement dans WordPress sont remplacées par la version de l'appli : corrigez dans l'un ou dans
  l'autre, pas dans les deux.
* « Mettre à jour l'article » (nouvelle rédaction à partir de la fiche) remplace les corrections à la main.
* Un article rédigé avant cette version du programme doit être rédigé une fois de plus pour devenir modifiable.

## Changer les photos ou la vidéo sans réécrire le texte
Ajoutez, retirez ou réordonnez les photos (Gestion de l'article › Galerie photo), changez le crédit photo, modifiez le
montage (Gestion de la vidéo) ou activez/désactivez l'intégration de la vidéo, puis, dans Gestion de la publication :
**Mettre à jour photos et vidéo (texte conservé)**. L'appli :
1. réexporte et envoie la vidéo sur YouTube si le montage a changé (ou s'il n'y était pas encore) ;
2. envoie la fiche et les photos dans Drive ;
3. republie l'article avec **le même texte** (corrections à la main comprises), la galerie et la vidéo actuelles.
Chaque photo garde sa légende ; Claude ne rédige que les légendes des **nouvelles** photos (appel court, quelques
centimes au plus). Une vidéo remplacée passe en **privée** sur YouTube.
Si vous changez aussi des informations de la fiche (faits, personnes…), « Mettre à jour l'article » reste nécessaire
pour que Claude les prenne en compte (le texte est alors réécrit).

L'appli garde aussi les informations de suivi renvoyées par le programme (numéro de l'article WordPress, photos déjà
envoyées, description YouTube d'origine) et les remet dans la fiche à chaque envoi : une mise à jour corrige toujours le
même article au lieu d'en créer un nouveau.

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
