/** Modèle d'un parcours, indépendant du moteur de calcul. */
import { formatDistance } from './format';
import { cumulativeDistances, haversine, type LatLonEle } from './geo';

export type Activity = 'walk' | 'bike';

export type Profile =
  | 'foot-walking'
  | 'foot-hiking'
  | 'cycling-regular'
  | 'cycling-road'
  | 'cycling-mountain'
  | 'cycling-electric';

export interface Step {
  /** Code de manœuvre (codes ORS : 0 gauche, 1 droite, …, 10 arrivée, 11 départ). */
  type: number;
  instruction: string;
  name: string;
  /** Distance de l'étape (m). */
  distance: number;
  /** Index du point du tracé où commence l'étape (= lieu de la manœuvre). */
  start: number;
  /** Index du point où finit l'étape. */
  end: number;
}

/** Répartition d'une information annexe (type de voie, revêtement…), en % de la distance. */
export interface ExtraSummary {
  value: number;
  distance: number;
  amount: number;
}

export interface Route {
  coords: LatLonEle[];
  /** Distance totale (m), recalculée à partir de la géométrie. */
  distance: number;
  /** Durée renvoyée par le moteur (s), pour comparaison. */
  engineDuration: number;
  ascent: number;
  descent: number;
  steps: Step[];
  extras: {
    waytype?: ExtraSummary[];
    surface?: ExtraSummary[];
    steepness?: ExtraSummary[];
    /** Verdure 0–10 (marche uniquement). */
    green?: ExtraSummary[];
    /** Bruit 0–10 (marche uniquement). */
    noise?: ExtraSummary[];
  };
  /** Distances sur les grosses et petites routes (m), si connues. */
  roads?: { big: number; small: number };
  profile: Profile;
  /** Distance demandée (m), si boucle. */
  targetDistance?: number;
  seed?: number;
}

export const PROFILES: Record<Activity, { id: Profile; label: string }[]> = {
  walk: [
    { id: 'foot-walking', label: 'Balade' },
    { id: 'foot-hiking', label: 'Randonnée' },
  ],
  bike: [
    { id: 'cycling-regular', label: 'Vélo de ville' },
    { id: 'cycling-road', label: 'Route' },
    { id: 'cycling-mountain', label: 'VTT' },
    { id: 'cycling-electric', label: 'VAE' },
  ],
};

export function activityOf(profile: Profile): Activity {
  return profile.startsWith('foot') ? 'walk' : 'bike';
}

export function profileLabel(profile: Profile): string {
  for (const list of Object.values(PROFILES)) {
    const p = list.find((x) => x.id === profile);
    if (p) return p.label;
  }
  return profile;
}

/** Nom proposé par défaut : « Boucle à pied de 5,2 km ». */
export function routeName(r: Pick<Route, 'profile' | 'distance'>): string {
  const act = activityOf(r.profile) === 'walk' ? 'à pied' : 'à vélo';
  return `Boucle ${act} de ${formatDistance(r.distance)}`;
}

/** Données précalculées pour suivre un parcours rapidement. */
export interface PreparedRoute {
  route: Route;
  cum: number[];
  total: number;
  /** ascentFrom[i] = D+ cumulé restant depuis le point i jusqu'à la fin. */
  ascentFrom: number[];
}

export function prepareRoute(route: Route): PreparedRoute {
  const cum = cumulativeDistances(route.coords);
  const n = route.coords.length;
  const ascentFrom = new Array<number>(n).fill(0);
  for (let i = n - 2; i >= 0; i--) {
    const a = route.coords[i].ele;
    const b = route.coords[i + 1].ele;
    const up = a !== undefined && b !== undefined && b > a ? b - a : 0;
    ascentFrom[i] = ascentFrom[i + 1] + up;
  }
  return { route, cum, total: n ? cum[n - 1] : 0, ascentFrom };
}

/** D+ et D- calculés à partir des altitudes, avec un petit seuil anti-bruit. */
export function elevationGain(coords: LatLonEle[], threshold = 2): { ascent: number; descent: number } {
  let ascent = 0;
  let descent = 0;
  let ref: number | undefined;
  for (const c of coords) {
    if (c.ele === undefined) continue;
    if (ref === undefined) {
      ref = c.ele;
      continue;
    }
    const d = c.ele - ref;
    if (d >= threshold) {
      ascent += d;
      ref = c.ele;
    } else if (d <= -threshold) {
      descent -= d;
      ref = c.ele;
    }
  }
  return { ascent: Math.round(ascent), descent: Math.round(descent) };
}

/**
 * Concatène deux parcours (ex. : détour pour rejoindre le tracé + suite du tracé).
 * Les index des étapes du second sont décalés.
 */
export function concatRoutes(a: Route, b: Route): Route {
  // si le dernier point de `a` est le premier de `b`, on ne le duplique pas
  const lastA = a.coords[a.coords.length - 1];
  const joined = lastA && b.coords[0] && haversine(lastA, b.coords[0]) < 1;
  const offset = joined ? a.coords.length - 1 : a.coords.length;
  const coords = a.coords.concat(joined ? b.coords.slice(1) : b.coords);
  const stepsA = a.steps.filter((s) => s.type !== 10); // on retire « arrivée »
  const stepsB = b.steps
    .filter((s) => s.type !== 11) // on retire « départ »
    .map((s) => ({ ...s, start: s.start + offset, end: s.end + offset }));
  const { ascent, descent } = elevationGain(coords);
  const r: Route = {
    ...b,
    coords,
    steps: stepsA.concat(stepsB),
    ascent,
    descent,
    engineDuration: a.engineDuration + b.engineDuration,
    distance: 0,
  };
  r.distance = prepareRoute(r).total;
  return r;
}

/** Extrait la portion d'un parcours à partir de l'index de point `from`. */
export function sliceRoute(route: Route, from: number): Route {
  const coords = route.coords.slice(from);
  const steps = route.steps
    .filter((s) => s.end > from)
    .map((s) => ({ ...s, start: Math.max(0, s.start - from), end: s.end - from }));
  const { ascent, descent } = elevationGain(coords);
  const r: Route = { ...route, coords, steps, ascent, descent, distance: 0 };
  r.distance = prepareRoute(r).total;
  return r;
}
