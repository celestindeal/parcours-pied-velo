# Cahier des charges — Application web de parcours à pied et à vélo

> Document destiné à Claude Code. Lis-le en entier avant de commencer, puis travaille **lot par lot** (section 9). À la fin de chaque lot : l'app doit compiler, tourner et être déployable.

---

## 1. Objectif

Créer une **application web mobile** (Progressive Web App) qui :

1. laisse choisir un **point de départ** (position actuelle en un clic, recherche d'adresse ou appui sur la carte) ;
2. laisse choisir une **activité** (marche ou vélo) et une **distance cible** en km ;
3. **génère plusieurs parcours en boucle** (retour au point de départ) proches de cette distance ;
4. laisse **choisir un parcours** et le **lancer** ;
5. **guide** l'utilisateur pendant la sortie : position GPS sur la carte, prochaine instruction, distance et temps restants, heure d'arrivée estimée, alerte en cas de sortie du parcours.

L'app est hébergée sur **GitHub Pages**. L'utilisateur ouvre l'URL `https://<utilisateur>.github.io/<repo>/` sur son téléphone (un **iPhone**, Safari) et peut l'ajouter à l'écran d'accueil comme une application.

---

## 2. Contraintes techniques imposées

| Sujet | Choix |
|---|---|
| Hébergement | GitHub Pages, donc **100 % statique, aucun backend** |
| Déploiement | GitHub Actions : build puis déploiement sur Pages à chaque push sur `main` |
| Build | **Vite + TypeScript** (mode strict) |
| UI | Vanilla TS ou **Preact** (léger). Pas de gros framework. |
| Carte | **Leaflet** (simple, robuste sur mobile) |
| Fond de carte | OpenStreetMap standard par défaut. Couches au choix : **CyclOSM** (vélo) et **OpenTopoMap** (rando). Attributions obligatoires affichées. |
| Calcul d'itinéraires | **API OpenRouteService (ORS)**, endpoint `directions` avec l'option `round_trip` |
| Recherche d'adresse | ORS `geocode/autocomplete` (même clé), ou Nominatim en repli (max 1 requête/s, avec debounce) |
| Stockage | `localStorage` / `IndexedDB` uniquement (réglages, historique, favoris) |
| Langue | Interface **en français** |
| Tests | **Vitest** pour la logique métier (calculs de distance, projection sur le tracé, estimation de temps) |

### Clé API : point important

- Le repo est public, donc **aucune clé API ne doit être commitée**.
- Au premier lancement, l'app affiche un écran « Réglages » qui demande la clé ORS (gratuite sur openrouteservice.org) et la stocke dans le `localStorage` du téléphone.
- Ajoute un lien vers la page d'inscription ORS et une courte explication.
- Gère proprement les erreurs 401/403 (clé invalide) et 429 (quota dépassé) avec un message clair.

> ⚠️ Avant de coder les appels ORS, **vérifie la documentation officielle à jour** (paramètres de `round_trip`, profils disponibles, limites de distance et de quota). Ne te fie pas à ta mémoire.

---

## 3. Parcours utilisateur (écrans)

### Écran 1 : Accueil / Planification
- Carte en plein écran, avec un panneau en bas (bottom sheet) contenant :
  - **Point de départ** :
    - bouton « 📍 Ma position » (géolocalisation, pré-sélectionné par défaut si l'autorisation est accordée) ;
    - champ de recherche d'adresse avec autocomplétion ;
    - appui long sur la carte = « partir d'ici ».
  - **Activité** : 2 gros boutons, 🚶 Marche / 🚴 Vélo.
    - Sous-type (sélecteur secondaire, replié par défaut) :
      - Marche : *Balade* (`foot-walking`) / *Randonnée* (`foot-hiking`)
      - Vélo : *Vélo de ville* (`cycling-regular`) / *Route* (`cycling-road`) / *VTT* (`cycling-mountain`) / *VAE* (`cycling-electric`)
  - **Distance** : slider + champ numérique.
    - Marche : 1 à 30 km, pas de 0,5 km, 5 km par défaut.
    - Vélo : 5 à 120 km, pas de 1 km, 25 km par défaut (à plafonner selon la limite réelle de l'API).
  - Bouton principal **« Générer des parcours »**.

### Écran 2 : Choix du parcours
- Générer **3 propositions** (appels ORS en parallèle avec des `seed` différents, et éventuellement un nombre de `points` différent pour varier la forme).
- Sur la carte : les 3 tracés en couleurs distinctes, celui qui est sélectionné mis en avant.
- Liste de cartes (swipe horizontal ou liste), chacune avec :
  - distance réelle (km) et écart à la cible ;
  - **durée estimée** (section 5) ;
  - **dénivelé positif / négatif** (`elevation=true`) ;
  - répartition **type de voie / revêtement** (ORS `extra_info`: `waytype`, `surface`), par exemple « 60 % chemins, 40 % route » ;
  - mini profil altimétrique.
- Boutons : « Autres propositions » (nouveaux seeds), « Démarrer », « ⭐ Sauvegarder », « Exporter GPX ».
- Si un parcours s'écarte de plus de 20 % de la distance cible, l'afficher quand même mais avec un badge « distance approximative ».

### Écran 3 : Navigation (le cœur de l'app)
- Carte qui suit la position (mode « suivi », désactivé dès que l'utilisateur déplace la carte, avec un bouton « recentrer »).
- Tracé déjà parcouru en gris, tracé restant en couleur.
- **Bandeau du haut** : prochaine instruction (flèche, texte, distance avant la manœuvre), par exemple « ↱ Dans 120 m, tournez à droite sur le Chemin des Bois ».
- **Bandeau du bas** :
  - distance parcourue / **distance restante** ;
  - **temps restant estimé** et **heure d'arrivée** ;
  - vitesse actuelle et vitesse moyenne ;
  - dénivelé positif restant.
- Boutons : ⏸ Pause / ▶ Reprendre, ⏹ Terminer (avec confirmation), 🔊 Voix on/off.
- **Hors parcours** : si l'utilisateur est à plus de ~40 m du tracé pendant plus de 10 s, afficher une alerte (et la lire à voix haute si la voix est activée). Proposer :
  - « Revenir au parcours » (itinéraire vers le point du tracé le plus proche situé devant lui) ;
  - « Recalculer la fin de la boucle » (itinéraire de la position actuelle jusqu'au point de départ).
- **Guidage vocal** (Web Speech API, `speechSynthesis`, voix `fr-FR`) : annonce à ~150 m puis ~30 m avant chaque manœuvre.
- **Écran allumé** : utiliser la Wake Lock API (`navigator.wakeLock`) pendant la navigation, et la redemander au retour de l'app au premier plan (`visibilitychange`).
- Afficher la précision GPS. Ignorer les positions dont la précision est mauvaise (> 50 m).

### Écran 4 : Fin de sortie
- Résumé : distance, durée totale (hors pauses), vitesse moyenne, D+, trace réellement suivie sur la carte.
- Enregistrement dans l'**historique** (local).
- Export **GPX** de la trace réellement suivie.

### Écran 5 : Mes parcours / Réglages
- Onglet **Favoris** : parcours sauvegardés, à relancer en un clic (sans rappeler l'API).
- Onglet **Historique** : sorties passées.
- **Réglages** : clé ORS, vitesse de marche et de vélo personnalisées, unités, voix on/off, fond de carte par défaut, bouton « effacer mes données ».

---

## 4. Logique de génération des boucles

- Appel `POST /v2/directions/{profile}/geojson` avec :
  - `coordinates`: `[[lon, lat]]` (le point de départ uniquement)
  - `options.round_trip`: `{ length: <mètres>, points: <3 à 5>, seed: <entier> }`
  - `elevation: true`, `instructions: true`, `language: "fr"`, `extra_info: ["waytype", "surface", "steepness"]`
- Lancer 3 requêtes en parallèle (seeds différents), dédoublonner les parcours trop similaires (par exemple plus de 80 % de points communs) et relancer si besoin (2 tentatives supplémentaires au maximum pour économiser le quota).
- Mettre en cache les réponses (clé = départ arrondi + profil + distance + seed) pour ne pas refaire les appels inutilement.
- Encapsuler tous les appels dans un module `routing/` avec une interface `RoutingProvider`, afin de pouvoir brancher plus tard un autre moteur (GraphHopper, BRouter…) sans toucher à l'UI.

---

## 5. Estimation du temps

**Avant le départ** :
- Marche : vitesse de base de 4,5 km/h (modifiable dans les réglages) + **règle de Naismith** : +1 h par 600 m de D+.
- Vélo : vitesse de base selon le sous-type (ville 15 km/h, route 22 km/h, VTT 12 km/h, VAE 20 km/h, modifiables), plus une pénalité liée au D+ (par exemple +1 min par 10 m de D+).
- Afficher aussi la durée renvoyée par ORS à titre de comparaison, mais utiliser notre formule comme valeur principale.

**Pendant la navigation** :
- Temps restant = estimation sur la distance et le D+ restants, en utilisant une vitesse qui **glisse progressivement** de la vitesse théorique vers la vitesse moyenne réelle de l'utilisateur (moyenne mobile sur les 5 dernières minutes en mouvement, pauses exclues).
- Pause automatique si la vitesse reste < 1 km/h pendant 30 s (optionnelle, activable dans les réglages).

---

## 6. Logique de navigation (à tester unitairement)

- `navigator.geolocation.watchPosition` avec `enableHighAccuracy: true`.
- **Projection sur le tracé** : pour chaque position, trouver le segment le plus proche **en cherchant en priorité devant la dernière position connue** (fenêtre glissante). Sinon, sur une boucle, le départ et l'arrivée se confondent et la progression saute.
- Progression = distance cumulée jusqu'au point projeté. Distance restante = longueur totale − progression.
- Prochaine instruction = première instruction ORS dont l'index de point (`way_points`) est situé après la position projetée.
- Lisser les positions bruitées (filtre simple sur précision et vitesse aberrante).
- Toute cette logique doit être dans des fonctions pures (`src/core/`), testées avec Vitest, y compris un test de boucle où départ et arrivée sont au même endroit.

---

## 7. Spécificités iPhone / Safari (à respecter)

- La géolocalisation nécessite HTTPS (c'est le cas avec GitHub Pages) et une action de l'utilisateur pour la première demande d'autorisation.
- **Le suivi GPS s'arrête quand l'écran est verrouillé ou que Safari passe en arrière-plan** (limite des web apps sur iOS). D'où :
  - Wake Lock obligatoire pendant la navigation ;
  - au retour au premier plan, recalculer immédiatement la position et la progression ;
  - un petit message dans l'écran de navigation : « Garde l'écran allumé pour un suivi continu ».
- `navigator.vibrate` n'existe pas sur iOS : l'utiliser seulement s'il est disponible.
- `speechSynthesis` sur iOS : la première lecture doit être déclenchée par un geste de l'utilisateur. Faire une annonce « Navigation démarrée » au clic sur « Démarrer ».
- Ajouter le manifest PWA + les icônes + `apple-touch-icon` + `apple-mobile-web-app-capable`, pour que l'ajout à l'écran d'accueil donne une vraie app plein écran.
- Respecter les safe areas (`env(safe-area-inset-*)`) pour l'encoche et la barre du bas.

---

## 8. Qualité attendue

- **Mobile first** : gros boutons (≥ 44 px), lisible en plein soleil (bon contraste), utilisable d'une main.
- Mode sombre automatique (`prefers-color-scheme`).
- **Service worker** : mise en cache de l'app (fonctionne sans réseau une fois chargée) ; les tuiles de carte du parcours en cours sont mises en cache au fur et à mesure.
- Gestion des erreurs : pas de réseau, GPS refusé, GPS imprécis, quota API, aucun parcours trouvé. Toujours un message compréhensible et une action possible.
- Code organisé :
  ```
  src/
    core/        # logique pure : géométrie, projection, estimation temps, GPX
    routing/     # RoutingProvider + implémentation ORS
    geocoding/
    storage/     # réglages, favoris, historique
    ui/          # écrans et composants
    map/         # initialisation Leaflet, couches, styles des tracés
  ```
- `README.md` en français : présentation, comment obtenir une clé ORS, lancer en local, déployer, limites connues sur iPhone.
- `vite.config.ts` avec le bon `base` (`/<nom-du-repo>/`) pour GitHub Pages.

---

## 9. Plan de réalisation par lots

**Lot 1 : Socle et déploiement**
- Projet Vite + TS, Leaflet, carte plein écran centrée sur la position de l'utilisateur.
- Workflow GitHub Actions de déploiement sur Pages.
- ✅ Critère : l'URL GitHub Pages s'ouvre sur iPhone et affiche la carte avec ma position.

**Lot 2 : Planification et génération**
- Écran Réglages (clé ORS), choix du départ (position, recherche, appui long), activité, distance.
- Appels ORS `round_trip`, affichage de 3 parcours avec distance, D+ et durée estimée.
- ✅ Critère : je choisis 8 km à pied depuis ma position et j'obtiens 3 boucles différentes qui reviennent à mon point de départ.

**Lot 3 : Navigation**
- Suivi GPS, projection sur le tracé, distance et temps restants, heure d'arrivée, prochaine instruction, Wake Lock.
- Tests Vitest de `src/core/`.
- ✅ Critère : en marchant sur le parcours, la distance restante diminue correctement et les instructions s'enchaînent.

**Lot 4 : Hors parcours et voix**
- Détection hors parcours, retour au parcours ou recalcul, guidage vocal.

**Lot 5 : Fin de sortie, historique, favoris, GPX**

**Lot 6 : PWA et finitions**
- Manifest, icônes, service worker, mode sombre, profil altimétrique, couches CyclOSM et OpenTopoMap.

**Plus tard (hors périmètre pour l'instant)** : aller simple d'un point A à un point B, préférences « éviter les routes / privilégier les chemins », partage d'un parcours par lien, points d'intérêt (fontaines, points de vue).

---

## 10. Mode de travail demandé à Claude Code

- Commence par me proposer en quelques lignes ta compréhension et la structure du projet, puis enchaîne sur le lot 1.
- Fais un commit par étape logique, avec des messages clairs en français.
- À la fin de chaque lot, résume ce qui marche, ce que je dois tester sur mon iPhone et ce qui reste à faire.
- Si une info de l'API diffère de ce document (paramètres, limites), **suis la doc officielle** et signale-moi l'écart.
- Pas de dépendance lourde sans me l'avoir justifiée.
