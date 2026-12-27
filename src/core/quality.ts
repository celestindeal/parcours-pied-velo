/**
 * Défauts d'une boucle, pénalisés même sans préférence choisie :
 * - les allers-retours sur un même chemin ;
 * - à pied, la marche le long des grosses routes (nationales, départementales).
 * Ce sont des pénalités, pas des interdictions : s'il n'y a pas mieux autour du
 * départ, la boucle est quand même proposée.
 */
import { resample, type LatLon } from './geo';
import type { Route, Step } from './route';
import { activityOf } from './route';

// --- Allers-retours -------------------------------------------------------------

const STEP = 10;
/** Deux passages à moins de cette distance suivent le même chemin (ou ses deux trottoirs) (m). */
const SAME_WAY = 15;
/** Écart minimal le long du parcours entre deux passages : évite de compter les virages serrés (m). */
const MIN_GAP = 60;
/** Alignement minimal (cosinus) : un simple croisement n'est pas un aller-retour. */
const ALIGNED = 0.8;

const retraceCache = new WeakMap<LatLon[], number>();

/** Part de la distance (0–1) faite sur un chemin emprunté deux fois. Un aller-retour complet vaut 1. */
export function retraceShare(coords: LatLon[]): number {
  let share = retraceCache.get(coords);
  if (share === undefined) retraceCache.set(coords, (share = computeRetrace(coords)));
  return share;
}

function computeRetrace(coords: LatLon[]): number {
  const pts = resample(coords, STEP);
  if (pts.length < 3) return 0;
  const ky = 111195;
  const kx = ky * Math.cos((pts[0].lat * Math.PI) / 180);
  const samples: Array<{ x: number; y: number; ux: number; uy: number }> = [];
  const grid = new Map<string, number[]>();
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = (pts[i].lon - pts[0].lon) * kx;
    const ay = (pts[i].lat - pts[0].lat) * ky;
    const dx = (pts[i + 1].lon - pts[0].lon) * kx - ax;
    const dy = (pts[i + 1].lat - pts[0].lat) * ky - ay;
    const len = Math.hypot(dx, dy) || 1;
    const s = { x: ax + dx / 2, y: ay + dy / 2, ux: dx / len, uy: dy / len };
    samples.push(s);
    const key = `${Math.floor(s.x / SAME_WAY)}:${Math.floor(s.y / SAME_WAY)}`;
    const cell = grid.get(key);
    if (cell) cell.push(i);
    else grid.set(key, [i]);
  }
  const twice = samples.filter((s, i) => {
    const gx = Math.floor(s.x / SAME_WAY);
    const gy = Math.floor(s.y / SAME_WAY);
    for (let cx = gx - 1; cx <= gx + 1; cx++) {
      for (let cy = gy - 1; cy <= gy + 1; cy++) {
        for (const j of grid.get(`${cx}:${cy}`) ?? []) {
          if (Math.abs(i - j) * STEP < MIN_GAP) continue;
          const o = samples[j];
          if (Math.hypot(o.x - s.x, o.y - s.y) <= SAME_WAY && Math.abs(o.ux * s.ux + o.uy * s.uy) >= ALIGNED) return true;
        }
      }
    }
    return false;
  });
  return twice.length / samples.length;
}

// --- Grosses routes ---------------------------------------------------------------

/** Distances (m) faites sur la chaussée ou au bord des routes. */
export interface RoadExposure {
  /** Nationales, départementales et autres routes numérotées. */
  big: number;
  /** Autres routes (communales, petites routes de campagne). */
  small: number;
}

/** Numéro de route en France : « D 1007 », « RD12 », « N 7 », « M 6 » (métropole)… */
const ROAD_REF = /(^|[\s,;(])R?[NDM]\s?\d+/;

/**
 * Le type de voie ORS « route » mélange départementales et petites routes de
 * campagne : on les distingue par leur numéro, présent dans le nom des étapes.
 *
 * @param waytypes portions [début, fin, code] (1 = grand axe, 2 = route)
 * @param cum distances cumulées du tracé
 */
export function roadExposure(waytypes: Array<[number, number, number]>, steps: Step[], cum: number[]): RoadExposure {
  const out: RoadExposure = { big: 0, small: 0 };
  const numbered = steps.filter((s) => ROAD_REF.test(s.name));
  const last = cum.length - 1;
  for (const [from, to, code] of waytypes) {
    if (code !== 1 && code !== 2) continue;
    for (let i = from; i < Math.min(to, last); i++) {
      const d = cum[i + 1] - cum[i];
      if (code === 1 || numbered.some((s) => i >= s.start && i < s.end)) out.big += d;
      else out.small += d;
    }
  }
  return out;
}

/** Part du parcours (0–1) sur les grosses et les petites routes. */
export function roadShares(r: Route): RoadExposure {
  if (r.roads && r.distance > 0) return { big: Math.min(1, r.roads.big / r.distance), small: Math.min(1, r.roads.small / r.distance) };
  // parcours calculés avant que l'app ne lise les numéros de route
  const ways = r.extras.waytype ?? [];
  const total = ways.reduce((s, x) => s + x.distance, 0);
  const of = (code: number) => (total > 0 ? ways.filter((x) => x.value === code).reduce((s, x) => s + x.distance, 0) / total : 0);
  return { big: of(1), small: of(2) };
}

// --- Pénalité ------------------------------------------------------------------------

const RETRACE_WEIGHT = 0.5;
const BIG_ROAD_WEIGHT = 1;
const SMALL_ROAD_WEIGHT = 0.3;

/** À retrancher de la note d'une boucle. `roadsWanted` : l'utilisateur a demandé des routes. */
export function qualityPenalty(r: Route, roadsWanted = false): number {
  let p = RETRACE_WEIGHT * retraceShare(r.coords);
  if (activityOf(r.profile) === 'walk' && !roadsWanted) {
    const { big, small } = roadShares(r);
    p += BIG_ROAD_WEIGHT * big + SMALL_ROAD_WEIGHT * small;
  }
  return p;
}

/** Boucle sans défaut notable : inutile d'en chercher d'autres. */
export function isCleanLoop(r: Route, roadsWanted = false): boolean {
  if (retraceShare(r.coords) > 0.15) return false;
  return activityOf(r.profile) !== 'walk' || roadsWanted || roadShares(r).big <= 0.1;
}

/** Défauts à signaler sur la carte d'une proposition (à partir de 5 %). */
export function qualityNotes(r: Route): string[] {
  const notes: string[] = [];
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const back = retraceShare(r.coords);
  if (back >= 0.05) notes.push(`↩ ${pct(back)} en aller-retour`);
  if (activityOf(r.profile) === 'walk') {
    const { big } = roadShares(r);
    if (big >= 0.05) notes.push(`🚗 ${pct(big)} sur grosse route`);
  }
  return notes;
}
