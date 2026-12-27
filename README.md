# Boucles — parcours à pied et à vélo

Application web mobile (PWA) qui génère des **boucles** à pied ou à vélo autour d'un point de départ, puis **guide** pendant la sortie : position GPS, prochaine instruction, distance et temps restants, heure d'arrivée, alerte hors parcours et guidage vocal.

👉 **App en ligne : https://celestindeal.github.io/parcours-pied-velo/**

Sur iPhone : ouvre l'adresse dans **Safari**, puis *Partager › Sur l'écran d'accueil* pour l'installer comme une application plein écran.

## Fonctionnalités

- **Départ** : ma position (un clic), recherche d'adresse avec autocomplétion, ou appui long sur la carte.
- **Activité** : marche (balade, randonnée) ou vélo (ville, route, VTT, VAE) et distance cible.
- **Préférences de parcours** (écran Plan, « Préférences ») : voies (chemins, rues, routes), sol (terre ou goudron), dénivelé (plat ou vallonné), nature / forêt, calme, sans escaliers. Voir plus bas comment elles sont appliquées.
- **Allers-retours et grosses routes évités** : l'app écarte autant que possible les boucles qui repassent par le même chemin et, à pied, celles qui longent les nationales et départementales. S'il n'y a pas mieux, elle les propose quand même et l'indique sur la carte de la boucle.
- **3 propositions de boucles** : distance réelle et écart à la cible, durée estimée (et durée ORS pour comparaison), D+/D-, répartition des types de voie et du revêtement, mini profil altimétrique. Badge « distance approximative » au-delà de 20 % d'écart.
- **Navigation** : suivi de la position (désactivé dès qu'on déplace la carte, bouton « recentrer »), tracé parcouru en gris, prochaine manœuvre, distances, temps restant et heure d'arrivée, vitesses, D+ restant, pause/reprise, précision GPS.
- **Reprise automatique** : la sortie en cours est sauvegardée en continu (toutes les 5 s et au passage en arrière-plan). Si le téléphone ferme l'app, elle se rouvre sur la même marche. Après plus de 3 h sans nouvelle, l'app demande s'il faut la reprendre ou la terminer. Les propositions affichées sont conservées de la même façon.
- **Carte orientable** : tourne-la avec deux doigts. La boussole en bas à gauche remet le nord en haut.
- **Hors parcours** (> 40 m pendant > 10 s) : alerte, « Revenir au parcours » ou « Recalculer la fin de la boucle ».
- **Guidage vocal** en français (annonces à ~150 m puis ~30 m), écran maintenu allumé (Wake Lock).
- **Fin de sortie** : résumé, ajout automatique à l'historique, bouton **Enregistrer ce parcours** (il va dans les favoris, avec le nom de ton choix), export **GPX**. C'est la boucle prévue au départ qui est enregistrée, avec ses instructions.
- **Mes parcours** : favoris (relançables sans rappeler l'API), historique (⭐ enregistre une ancienne sortie dans les favoris), réglages.
- **Hors ligne** : l'app est mise en cache ; les tuiles de carte vues pendant la sortie aussi.
- Mode sombre automatique, interface en français.

## Obtenir une clé OpenRouteService (gratuite)

L'app calcule les itinéraires avec [OpenRouteService](https://heigit.org/) (HeiGIT). Il faut une clé personnelle :

1. Crée un compte sur **https://account.heigit.org/** (ou via le playground https://playground.heigit.org/).
2. Copie ta clé API (token) depuis ton tableau de bord.
3. Au premier lancement, l'app affiche l'écran **Réglages** : colle la clé, puis « Tester ».

La clé est stockée **uniquement dans le `localStorage` de ton téléphone**. Elle n'est jamais dans le dépôt.

## Lancer en local

Prérequis : Node.js 20 ou plus.

```bash
npm install
npm run dev        # serveur de développement : http://localhost:5173/parcours-pied-velo/
npm test           # tests Vitest de la logique (src/core, lecture des réponses ORS)
npm run build      # vérification TypeScript stricte + build dans dist/
npm run preview    # sert le build (avec service worker)
npm run icons      # régénère les icônes PNG
```

La géolocalisation exige HTTPS (ou `localhost`). Pour tester sur le téléphone, le plus simple est d'utiliser la version déployée.

## Déployer

Chaque `push` sur `main` lance le workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) : installation, tests, build, puis publication sur GitHub Pages.
Dans les paramètres du dépôt, *Settings › Pages › Source* doit être sur **GitHub Actions**.

Si tu renommes le dépôt, change `REPO` dans [`vite.config.ts`](vite.config.ts) (le `base` doit valoir `/<nom-du-repo>/`).

## Organisation du code

```
src/
  core/        logique pure et testée : géométrie, projection sur le tracé, navigation,
               estimation du temps, instructions, GPX, similarité, formats
  routing/     interface RoutingProvider + implémentation OpenRouteService, génération des boucles
  geocoding/   recherche d'adresse (ORS/Pelias, repli Nominatim limité à 1 requête/s)
  storage/     réglages (localStorage), favoris/historique/cache et sortie en cours (IndexedDB)
  ui/          écrans : planification, propositions, navigation, résumé, mes parcours/réglages
  map/         Leaflet, fonds de carte (OSM, CyclOSM, OpenTopoMap), styles des tracés
sw/sw.js       service worker (liste de préchargement injectée au build)
tests/         tests Vitest
```

Pour brancher un autre moteur (GraphHopper, BRouter…), il suffit d'implémenter `RoutingProvider` (`src/routing/types.ts`).

## Comment les préférences sont appliquées

L'API publique d'OpenRouteService ne permet pas de tout demander directement. L'app combine donc deux leviers :

1. **Côté serveur**, ce qu'ORS accepte :
   - **Marche, toujours** : un peu de `quiet`, pour s'éloigner des grosses routes (sauf si « Routes » est choisi).
   - **Marche** : `green` (privilégier les zones vertes) et `quiet` (éviter le bruit), utilisés pour « Nature / forêt », « Calme » et, à moitié, pour « Chemins » et « Terre ».
   - **Vélo** : `steepness_difficulty` (0 pour « Plat », 3 pour « Vallonné »).
   - **Les deux** : `avoid_features: ["steps"]` pour « Sans escaliers ».
2. **Côté app** : l'app calcule **6 boucles**, puis 4 de plus si moins de 3 sont satisfaisantes. Elle note chacune d'après les informations renvoyées par ORS (types de voie, revêtement, verdure, bruit, D+ par km, écart à la distance cible) et garde les 3 meilleures. Elle retire des points (`src/core/quality.ts`) pour la part du parcours faite deux fois sur le même chemin (× 0,5) et, à pied, pour la part sur une grosse route (× 1) ou une petite route (× 0,3). Une grosse route est un grand axe ou une route numérotée (D, N, M). La note (« Filtres : 78 % ») et le détail s'affichent sur chaque carte.

Limites :
- Choisir le revêtement à la source (le « custom model » d'ORS) n'est pas possible sur l'API publique : ce filtre ne fait que trier les boucles proposées.
- À vélo, ORS ne fournit pas de donnée « verdure ». La nature est estimée d'après la part de chemins et de sol naturel.
- Pour la terre à vélo, le type **VTT** donne de bien meilleurs résultats.
- Si le serveur refuse ces options, l'app réessaie sans elles. Le tri se fait alors seulement dans l'app, et un message le signale.
- Une génération consomme 6 à 10 requêtes du quota ORS.

## Écarts avec le cahier des charges (doc officielle ORS, décembre 2026)

- **Adresse de l'API** : `api.openrouteservice.org` est fermée depuis le 24/11/2026 (réponse 410). L'app utilise `https://api.heigit.org/openrouteservice` (modifiable dans *Réglages › Avancé*). Le géocodeur est sur `https://api.heigit.org/pelias/v1`.
- **Longueur des boucles** : l'API publique limite les boucles (`round_trip`) à **100 km**. Le curseur vélo va donc de 5 à 100 km (et non 120).
- **Nom du paramètre** : la doc récente écrit `round-trip`, l'API historique `round_trip`. L'app envoie `round_trip` et bascule automatiquement sur l'autre orthographe si le serveur refuse.
- **Profil VAE** (`cycling-electric`) : absent de certaines pages de la doc récente. S'il est refusé, l'app affiche un message ; choisis alors « Vélo de ville ».
- **Quotas** : la doc ne publie plus de chiffres ; les erreurs 429 sont gérées avec un message clair.

## Limites connues sur iPhone

- **Le GPS s'arrête quand l'écran est verrouillé ou que Safari passe en arrière-plan** (limite des web apps sur iOS). L'app garde l'écran allumé pendant la navigation (Wake Lock, iOS 16.4+) et recalcule la position dès le retour au premier plan. Garde l'écran allumé pour un suivi continu. La marche n'est pas perdue pour autant, mais la portion faite app fermée est tracée en ligne droite.
- La première annonce vocale doit suivre un geste : elle est lancée au clic sur « Démarrer ». Vérifie que le mode silencieux n'est pas activé.
- Pas de vibration sur iOS (`navigator.vibrate` n'existe pas) : l'alerte hors parcours est visuelle et vocale.
- Le partage du fichier GPX passe par la feuille de partage d'iOS (Fichiers, AirDrop, applis GPS…).

## Crédits

Itinéraires © openrouteservice.org by HeiGIT · Données © contributeurs OpenStreetMap · Fonds CyclOSM et OpenTopoMap · Carte Leaflet, rotation par [leaflet-rotate](https://github.com/Raruto/leaflet-rotate) (licence GPL-3.0).
