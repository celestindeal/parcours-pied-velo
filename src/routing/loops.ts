/** Génération de plusieurs boucles différentes, avec cache et dédoublonnage. */
import type { LatLon } from '../core/geo';
import type { Profile, Route } from '../core/route';
import { areSimilar } from '../core/similarity';
import { idbAll, idbDelete, idbGet, idbSet } from '../storage/idb';
import { RoutingError } from './errors';
import type { LoopRequest, RoutingProvider } from './types';

const CACHE_MAX = 40;

export function cacheKey(req: LoopRequest): string {
  return [
    req.start.lat.toFixed(4),
    req.start.lon.toFixed(4),
    req.profile,
    Math.round(req.length),
    req.points,
    req.seed,
  ].join('|');
}

interface CacheEntry {
  route: Route;
  at: number;
}

async function cachedLoop(provider: RoutingProvider, req: LoopRequest, signal?: AbortSignal): Promise<Route> {
  const key = `${provider.name}|${cacheKey(req)}`;
  try {
    const hit = await idbGet<CacheEntry>('routeCache', key);
    if (hit) return hit.route;
  } catch {
    /* cache indisponible : on continue */
  }
  const route = await provider.loop(req, signal);
  try {
    await idbSet<CacheEntry>('routeCache', key, { route, at: Date.now() });
    void pruneCache();
  } catch {
    /* quota de stockage : sans gravité */
  }
  return route;
}

async function pruneCache(): Promise<void> {
  const all = await idbAll<CacheEntry>('routeCache');
  if (all.length <= CACHE_MAX) return;
  all.sort((a, b) => a.value.at - b.value.at);
  for (const e of all.slice(0, all.length - CACHE_MAX)) await idbDelete('routeCache', e.key);
}

export interface GenerateOptions {
  count?: number;
  /** Premier seed ; les suivants sont dérivés. */
  seed?: number;
  /** Tentatives supplémentaires maximum si des boucles sont en double ou échouent. */
  extraAttempts?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** Nombre de points intermédiaires utilisé pour la i-ème proposition (varie la forme). */
export function pointsFor(i: number): number {
  return [3, 4, 5][i % 3];
}

/**
 * Lance `count` requêtes en parallèle (seeds différents), écarte les boucles
 * trop similaires (> 80 % de points communs) et relance au plus
 * `extraAttempts` fois pour compléter.
 */
export async function generateLoops(
  provider: RoutingProvider,
  start: LatLon,
  profile: Profile,
  length: number,
  opts: GenerateOptions = {},
): Promise<{ routes: Route[]; nextSeed: number }> {
  const count = opts.count ?? 3;
  const extra = opts.extraAttempts ?? 2;
  let seed = opts.seed ?? Math.floor(Math.random() * 1000);
  const mk = (i: number): LoopRequest => ({ start, profile, length, points: pointsFor(i), seed: seed + i });

  const results = await Promise.allSettled(Array.from({ length: count }, (_, i) => cachedLoop(provider, mk(i), opts.signal)));
  let attempt = count;
  seed += count;
  const routes: Route[] = [];
  let lastError: unknown = null;
  const accept = (r: Route) => {
    if (!routes.some((x) => areSimilar(x.coords, r.coords))) routes.push(r);
  };
  for (const r of results) {
    if (r.status === 'fulfilled') accept(r.value);
    else lastError = r.reason;
  }
  opts.onProgress?.(routes.length, count);

  // Erreurs bloquantes : inutile de réessayer.
  if (lastError instanceof RoutingError && ['invalid-key', 'no-key', 'quota', 'network', 'too-far'].includes(lastError.kind) && routes.length === 0) {
    throw lastError;
  }

  let tries = 0;
  while (routes.length < count && tries < extra) {
    tries++;
    try {
      const req: LoopRequest = { start, profile, length, points: pointsFor(attempt), seed };
      attempt++;
      seed++;
      accept(await cachedLoop(provider, req, opts.signal));
      opts.onProgress?.(routes.length, count);
    } catch (e) {
      lastError = e;
      if (e instanceof RoutingError && ['invalid-key', 'quota', 'network'].includes(e.kind)) break;
    }
  }

  if (routes.length === 0) {
    throw lastError ?? new RoutingError('no-route', 'Aucun parcours trouvé.');
  }
  return { routes, nextSeed: seed };
}
