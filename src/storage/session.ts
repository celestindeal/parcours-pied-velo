/** Sauvegarde de l'état en cours (sortie, propositions), pour survivre à la fermeture de l'app. */
import type { LatLon } from '../core/geo';
import type { RoutePrefs } from '../core/prefs';
import type { Profile, Route } from '../core/route';
import type { ActiveSession } from '../core/session';
import { idbDelete, idbGet, idbSet } from './idb';

/** Écran des propositions, tel qu'il était affiché. */
export interface ResultsDraft {
  routes: Route[];
  selected: number;
  start: (LatLon & { label: string; kind: 'gps' | 'search' | 'map' }) | null;
  request: { profile: Profile; length: number; prefs: RoutePrefs } | null;
  nextSeed: number;
}

const NAV = 'navigation';
const RESULTS = 'results';

/** Lecture au démarrage : ne doit jamais bloquer l'app, même si le stockage ne répond pas. */
function readSafely<T>(key: string): Promise<T | undefined> {
  const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 4000));
  return Promise.race([idbGet<T>('session', key).catch(() => undefined), timeout]);
}

export const loadSession = () => readSafely<ActiveSession>(NAV);
export const saveSession = (s: ActiveSession) => idbSet('session', NAV, s);
export const clearSession = () => idbDelete('session', NAV);

export const loadResults = () => readSafely<ResultsDraft>(RESULTS);
export const saveResults = (d: ResultsDraft) => idbSet('session', RESULTS, d);
export const clearResults = () => idbDelete('session', RESULTS);
