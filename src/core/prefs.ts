/**
 * Préférences de parcours (type de voies, sol, dénivelé, nature, calme).
 *
 * Deux leviers, car l'API publique ORS ne sait pas tout faire :
 * 1. côté serveur, ce qu'ORS accepte (`options.profile_params.weightings` :
 *    `green` et `quiet` pour la marche, `steepness_difficulty` pour le vélo ;
 *    `avoid_features: ['steps']`). Le « custom_model » qui permettrait de
 *    favoriser un revêtement n'est pas disponible sur l'API publique ;
 * 2. côté app : on demande plus de boucles que nécessaire, on note chacune
 *    d'après ses informations annexes (types de voie, revêtement, verdure,
 *    bruit, dénivelé) et on garde les meilleures.
 *
 * S'y ajoutent, toujours, les défauts à éviter (voir quality.ts) : allers-retours
 * et, à pied, grosses routes.
 */
import { qualityPenalty } from './quality';
import type { Activity, ExtraSummary, Profile, Route } from './route';
import { activityOf } from './route';

export type WayPref = 'any' | 'paths' | 'streets' | 'roads';
export type SurfacePref = 'any' | 'natural' | 'paved';
export type ClimbPref = 'any' | 'flat' | 'hilly';

export interface RoutePrefs {
  ways: WayPref;
  surface: SurfacePref;
  climb: ClimbPref;
  /** Nature, parcs, forêts. */
  green: boolean;
  /** Loin des axes bruyants. */
  quiet: boolean;
  avoidSteps: boolean;
}

export const DEFAULT_PREFS: RoutePrefs = {
  ways: 'any',
  surface: 'any',
  climb: 'any',
  green: false,
  quiet: false,
  avoidSteps: false,
};

export function normalizePrefs(p: Partial<RoutePrefs> | undefined): RoutePrefs {
  return { ...DEFAULT_PREFS, ...(p ?? {}) };
}

/** Vrai si au moins une préférence sert à trier les boucles. */
export function hasRankingPrefs(p: RoutePrefs): boolean {
  return p.ways !== 'any' || p.surface !== 'any' || p.climb !== 'any' || p.green || p.quiet;
}

export const WAY_LABELS: Record<WayPref, string> = { any: 'Indifférent', paths: 'Chemins', streets: 'Rues', roads: 'Routes' };
export const SURFACE_LABELS: Record<SurfacePref, string> = { any: 'Indifférent', natural: 'Terre', paved: 'Goudron' };
export const CLIMB_LABELS: Record<ClimbPref, string> = { any: 'Indifférent', flat: 'Plat', hilly: 'Vallonné' };

/** Résumé court : « chemins, terre, nature ». */
export function prefsSummary(p: RoutePrefs): string {
  const parts: string[] = [];
  if (p.ways !== 'any') parts.push(WAY_LABELS[p.ways].toLowerCase());
  if (p.surface !== 'any') parts.push(SURFACE_LABELS[p.surface].toLowerCase());
  if (p.climb !== 'any') parts.push(CLIMB_LABELS[p.climb].toLowerCase());
  if (p.green) parts.push('nature');
  if (p.quiet) parts.push('calme');
  if (p.avoidSteps) parts.push('sans escaliers');
  return parts.length ? parts.join(', ') : 'aucune';
}

// --- Options envoyées au serveur ---------------------------------------------

export interface ServerOptions {
  weightings?: { green?: number; quiet?: number; steepness_difficulty?: number };
  avoidFeatures?: string[];
}

/** Traduit les préférences en options ORS (vide si rien à envoyer). */
export function serverOptions(profile: Profile, p: RoutePrefs): ServerOptions {
  const out: ServerOptions = {};
  const w: NonNullable<ServerOptions['weightings']> = {};
  if (activityOf(profile) === 'walk') {
    // Les chemins et la terre se trouvent surtout dans les zones vertes.
    if (p.green) w.green = 1;
    else if (p.ways === 'paths' || p.surface === 'natural') w.green = 0.5;
    if (p.quiet) w.quiet = 1;
    // toujours un peu de « calme » : c'est ce qui éloigne le calcul des grosses routes
    else if (p.ways !== 'roads') w.quiet = 0.5;
  } else {
    // 0 = débutant (évite les pentes) … 3 = pro (les recherche)
    if (p.climb === 'flat') w.steepness_difficulty = 0;
    else if (p.climb === 'hilly') w.steepness_difficulty = 3;
  }
  if (Object.keys(w).length) out.weightings = w;
  if (p.avoidSteps) out.avoidFeatures = ['steps'];
  return out;
}

// --- Note d'une boucle ----------------------------------------------------------

/** Codes ORS « waytype » : 1 route nationale, 2 route, 3 rue, 4 sentier, 5 chemin agricole/forestier, 6 piste cyclable, 7 voie piétonne, 8 escaliers. */
const PATH_WAYS: Record<Activity, number[]> = { walk: [4, 5, 7, 8], bike: [4, 5, 6] };
/** Codes ORS « surface » : naturels (terre, gravier, herbe…) et revêtus. */
export const NATURAL_SURFACES = [2, 8, 9, 10, 11, 12, 15, 16, 17];
export const PAVED_SURFACES = [1, 3, 4, 14];

/** Part de la distance dont le code est dans `codes` (0–1), en ignorant les codes `ignore`. */
export function shareOf(summary: ExtraSummary[] | undefined, codes: number[], ignore: number[] = []): { share: number; known: number } {
  if (!summary?.length) return { share: 0, known: 0 };
  const total = summary.reduce((s, x) => s + x.distance, 0);
  const knownDist = summary.filter((x) => !ignore.includes(x.value)).reduce((s, x) => s + x.distance, 0);
  if (total <= 0 || knownDist <= 0) return { share: 0, known: 0 };
  const hit = summary.filter((x) => codes.includes(x.value)).reduce((s, x) => s + x.distance, 0);
  return { share: hit / knownDist, known: knownDist / total };
}

/** Moyenne pondérée par la distance d'une information 0–10 (verdure, bruit). */
export function meanLevel(summary: ExtraSummary[] | undefined): number | null {
  if (!summary?.length) return null;
  const total = summary.reduce((s, x) => s + x.distance, 0);
  if (total <= 0) return null;
  return summary.reduce((s, x) => s + x.value * x.distance, 0) / total;
}

/** Dénivelé positif par km au-delà duquel une boucle est « bien vallonnée ». */
const HILLY_REF: Record<Activity, number> = { walk: 50, bike: 20 };

export interface ScorePart {
  key: 'ways' | 'surface' | 'climb' | 'green' | 'quiet';
  /** 0 (ne correspond pas) à 1 (correspond parfaitement). */
  value: number;
  text: string;
}

export interface PrefScore {
  /** Note globale 0–1 (correspondance moyenne, moins une pénalité si la distance s'écarte trop). */
  total: number;
  /** Note servant au tri : `total` moins les défauts de la boucle (peut être négative). */
  rank: number;
  parts: ScorePart[];
}

const pct = (x: number) => `${Math.round(x * 100)} %`;

export function scoreRoute(r: Route, p: RoutePrefs, target?: number): PrefScore {
  const act = activityOf(r.profile);
  const parts: ScorePart[] = [];
  const ways = r.extras.waytype;

  if (p.ways !== 'any') {
    const codes = p.ways === 'paths' ? PATH_WAYS[act] : p.ways === 'streets' ? [3] : [1, 2];
    const { share } = shareOf(ways, codes, [0]);
    parts.push({ key: 'ways', value: share, text: `${pct(share)} ${WAY_LABELS[p.ways].toLowerCase()}` });
  }

  if (p.surface !== 'any') {
    const codes = p.surface === 'natural' ? NATURAL_SURFACES : PAVED_SURFACES;
    const { share, known } = shareOf(r.extras.surface, codes, [0]);
    if (known < 0.3) parts.push({ key: 'surface', value: 0.5, text: 'sol peu renseigné' });
    else parts.push({ key: 'surface', value: share, text: `${pct(share)} ${p.surface === 'natural' ? 'terre/gravier' : 'goudron'}` });
  }

  if (p.climb !== 'any') {
    const km = Math.max(0.1, r.distance / 1000);
    const perKm = r.ascent / km;
    const ratio = Math.min(1, perKm / HILLY_REF[act]);
    parts.push({ key: 'climb', value: p.climb === 'flat' ? 1 - ratio : ratio, text: `${Math.round(perKm)} m D+/km` });
  }

  if (p.green) {
    const lvl = meanLevel(r.extras.green);
    if (lvl !== null) parts.push({ key: 'green', value: lvl / 10, text: `verdure ${lvl.toFixed(1).replace('.', ',')}/10` });
    else {
      // Pas de donnée « verdure » à vélo : on prend chemins + sol naturel comme indice.
      const paths = shareOf(ways, [4, 5], [0]).share;
      const nat = shareOf(r.extras.surface, NATURAL_SURFACES, [0]).share;
      const v = (paths + nat) / 2;
      parts.push({ key: 'green', value: v, text: `nature ≈ ${pct(v)}` });
    }
  }

  if (p.quiet) {
    const lvl = meanLevel(r.extras.noise);
    if (lvl !== null) parts.push({ key: 'quiet', value: 1 - lvl / 10, text: `bruit ${lvl.toFixed(1).replace('.', ',')}/10` });
    else {
      const busy = shareOf(ways, [1, 2], [0]).share;
      parts.push({ key: 'quiet', value: 1 - busy, text: `${pct(1 - busy)} hors grands axes` });
    }
  }

  const base = parts.length ? parts.reduce((s, x) => s + x.value, 0) / parts.length : 1;
  const dev = target ? Math.abs(r.distance - target) / target : 0;
  const penalty = Math.min(0.5, Math.max(0, dev - 0.1) * 1.5);
  return { total: Math.max(0, base - penalty), rank: base - penalty - qualityPenalty(r, p.ways === 'roads'), parts };
}

/** Trie les boucles de la mieux à la moins bien notée (tri stable). */
export function rankRoutes(routes: Route[], p: RoutePrefs, target?: number): Route[] {
  return routes
    .map((r, i) => ({ r, i, s: scoreRoute(r, p, target).rank }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.r);
}
