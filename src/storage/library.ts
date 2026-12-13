/** Favoris (parcours sauvegardés) et historique des sorties. */
import type { LatLon } from '../core/geo';
import type { TrackPoint } from '../core/navigation';
import type { Profile, Route } from '../core/route';
import { idbAll, idbClear, idbDelete, idbSet } from './idb';

export interface Favorite {
  id: string;
  name: string;
  createdAt: number;
  route: Route;
  start: LatLon;
}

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
}

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function listFavorites(): Promise<Favorite[]> {
  return (await idbAll<Favorite>('favorites')).map((e) => e.value).sort((a, b) => b.createdAt - a.createdAt);
}
export const saveFavorite = (f: Favorite) => idbSet('favorites', f.id, f);
export const deleteFavorite = (id: string) => idbDelete('favorites', id);

export async function listHistory(): Promise<Outing[]> {
  return (await idbAll<Outing>('history')).map((e) => e.value).sort((a, b) => b.startedAt - a.startedAt);
}
export const saveOuting = (o: Outing) => idbSet('history', o.id, o);
export const deleteOuting = (id: string) => idbDelete('history', id);

export async function clearAllData(): Promise<void> {
  await Promise.all([idbClear('favorites'), idbClear('history'), idbClear('routeCache')]);
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  if ('caches' in window) {
    for (const k of await caches.keys()) if (k.includes('tiles')) await caches.delete(k);
  }
}
