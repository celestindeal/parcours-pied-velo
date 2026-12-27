/** Génération de plusieurs boucles différentes, avec cache et dédoublonnage. */
import type { LatLon } from '../core/geo';
import type { ServerOptions } from '../core/prefs';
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
    JSON.stringify(req.options ?? {}),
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
  /** Nombre de boucles renvoyées. */
  count?: number;
  /** Nombre de boucles calculées (≥ count) avant tri : plus de choix quand des préférences sont actives. */
  candidates?: number;
  /** Options de préférence transmises au moteur. */
  options?: ServerOptions;
  /** Une boucle satisfaisante. S'il y en a moins de `count`, on en calcule `more` de plus. */
  isGood?: (r: Route) => boolean;
  more?: number;
  /** Tri des candidats, du meilleur au moins bon. */
  rank?: (routes: Route[]) => Route[];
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
 * Lance `candidates` requêtes en parallèle (seeds différents), écarte les
 * boucles trop similaires (> 80 % de points communs), en calcule `more` de plus
 * si trop peu sont satisfaisantes (`isGood`), relance au plus
 * `extraAttempts` fois pour en avoir au moins `count`, puis trie avec `rank`
 * et garde les `count` meilleures.
 */
export async function generateLoops(
  provider: RoutingProvider,
  start: LatLon,
  profile: Profile,
  length: number,
  opts: GenerateOptions = {},
): Promise<{ routes: Route[]; nextSeed: number }> {
  const count = opts.count ?? 3;
  const pool = Math.max(count, opts.candidates ?? count);
  const extra = opts.extraAttempts ?? 2;
  let seed = opts.seed ?? Math.floor(Math.random() * 1000);
  const mk = (i: number, s: number): LoopRequest => ({ start, profile, length, points: pointsFor(i), seed: s, options: opts.options });

  const routes: Route[] = [];
  let lastError: unknown = null;
  const accept = (r: Route) => {
    if (!routes.some((x) => areSimilar(x.coords, r.coords))) routes.push(r);
  };
  const collect = (results: PromiseSettledResult<Route>[]) => {
    for (const r of results) {
      if (r.status === 'fulfilled') accept(r.value);
      else lastError = r.reason;
    }
  };
  const fatal = (e: unknown) => e instanceof RoutingError && ['invalid-key', 'no-key', 'quota', 'network', 'too-far'].includes(e.kind);

  // Avec des options de préférence, une première requête seule permet au
  // fournisseur de découvrir ce que le serveur accepte avant d'envoyer les autres.
  let first = 0;
  if (opts.options && (opts.options.weightings || opts.options.avoidFeatures)) {
    collect(await Promise.allSettled([cachedLoop(provider, mk(0, seed), opts.signal)]));
    first = 1;
    if (routes.length === 0 && fatal(lastError)) throw lastError;
  }
  collect(await Promise.allSettled(Array.from({ length: pool - first }, (_, k) => cachedLoop(provider, mk(first + k, seed + first + k), opts.signal))));
  let attempt = pool;
  seed += pool;
  opts.onProgress?.(routes.length, count);

  // Erreurs bloquantes : inutile de réessayer.
  if (routes.length === 0 && fatal(lastError)) throw lastError;

  // Trop de défauts (aller-retour, grosses routes) : on tente d'autres boucles,
  // sauf si le serveur vient de refuser des requêtes.
  const { isGood, more = 0 } = opts;
  if (isGood && more > 0 && !fatal(lastError) && !opts.signal?.aborted && routes.filter(isGood).length < count) {
    const from = attempt;
    const base = seed;
    attempt += more;
    seed += more;
    collect(await Promise.allSettled(Array.from({ length: more }, (_, k) => cachedLoop(provider, mk(from + k, base + k), opts.signal))));
  }

  let tries = 0;
  while (routes.length < count && tries < extra) {
    tries++;
    try {
      const req = mk(attempt, seed);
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
  const ranked = opts.rank ? opts.rank(routes) : routes;
  return { routes: ranked.slice(0, count), nextSeed: seed };
}
