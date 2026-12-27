/** Sortie en cours : tout ce qu'il faut pour la reprendre si le téléphone a fermé l'app. */
import { simplify, type LatLon } from './geo';
import { remainingAscent, type NavState, type TrackPoint } from './navigation';
import { elevationGain, prepareRoute, routeName, type Profile, type Route } from './route';

export interface ActiveSession {
  /** Parcours choisi au départ. */
  route: Route;
  /** Tracé suivi actuellement (différent de `route` après un recalcul). */
  current: Route;
  start: LatLon;
  startedAt: number;
  updatedAt: number;
  /** Distance faite sur les tracés précédents, après un recalcul (m). */
  doneOffset: number;
  nav: NavState;
  /** Orientation de la carte (degrés). */
  bearing: number;
}

/** Sortie terminée, telle qu'elle est gardée dans l'historique. */
export interface Outing {
  id: string;
  name: string;
  startedAt: number;
  endedAt: number;
  profile: Profile;
  /** Distance réellement parcourue (m). */
  distance: number;
  /** Durée en mouvement, hors pauses (s). */
  movingTime: number;
  /** Durée totale, pauses comprises (s). */
  totalTime: number;
  ascent: number;
  track: TrackPoint[];
  plannedDistance?: number;
  /** Parcours suivi, pour pouvoir le refaire (absent des anciennes sorties). */
  route?: Route;
  start?: LatLon;
}

/** Au-delà de cette durée sans nouvelle, on demande avant de reprendre la sortie. */
export const STALE_AFTER = 3 * 3600 * 1000;

export function isStale(s: ActiveSession, now: number): boolean {
  return now - s.updatedAt > STALE_AFTER;
}

/**
 * Reprise d'une vieille sortie : le temps écoulé depuis la dernière position ne
 * doit compter ni comme distance ni comme durée.
 */
export function withoutGap(s: ActiveSession): ActiveSession {
  return { ...s, nav: { ...s.nav, lastFix: null, awaySince: null, slowSince: null, speedKmh: 0 } };
}

export function buildOuting(s: ActiveSession, id: string, endedAt: number): Outing {
  const { nav, route } = s;
  const pr = prepareRoute(s.current);
  const hasEle = nav.track.some((t) => t.ele !== undefined);
  const climbed = hasEle ? nav.climbed : Math.max(0, (pr.ascentFrom[0] ?? 0) - remainingAscent(pr, nav.along));
  const recorded = nav.track.length > 1 ? nav.track[nav.track.length - 1].t - nav.track[0].t : 0;
  return {
    id,
    name: routeName({ ...route, distance: nav.trackDistance }),
    startedAt: s.startedAt,
    endedAt,
    profile: route.profile,
    distance: nav.trackDistance,
    movingTime: nav.movingTime,
    totalTime: Math.max(endedAt - s.startedAt, recorded) / 1000,
    ascent: Math.round(climbed),
    track: simplify(nav.track, 3),
    plannedDistance: route.distance,
    route,
    start: { lat: s.start.lat, lon: s.start.lon },
  };
}

/**
 * Parcours à refaire à partir d'une sortie : celui qui était prévu ou, pour les
 * sorties enregistrées avant que l'app ne le garde, la trace GPS (sans instructions).
 */
export function routeOfOuting(o: Outing): Route | null {
  if (o.route) return o.route;
  if (o.track.length < 2) return null;
  const coords = o.track.map(({ lat, lon, ele }) => (ele === undefined ? { lat, lon } : { lat, lon, ele }));
  const r: Route = {
    coords,
    distance: 0,
    engineDuration: o.movingTime,
    ascent: o.ascent,
    descent: elevationGain(coords, 3).descent,
    steps: [],
    extras: {},
    profile: o.profile,
  };
  r.distance = prepareRoute(r).total;
  return r;
}

/** Deux parcours identiques ? (sert à ne pas enregistrer deux fois le même) */
export function sameRoute(a: Route, b: Route): boolean {
  if (a.profile !== b.profile || a.coords.length !== b.coords.length) return false;
  return a.coords.every((p, i) => p.lat === b.coords[i].lat && p.lon === b.coords[i].lon);
}
