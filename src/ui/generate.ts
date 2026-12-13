/** Génération des boucles en tenant compte des préférences de l'utilisateur. */
import { hasRankingPrefs, rankRoutes, serverOptions, type RoutePrefs } from '../core/prefs';
import type { Profile, Route } from '../core/route';
import { generateLoops } from '../routing/loops';
import type { Ctx, Start } from './app';

/** Boucles calculées avant tri quand des préférences sont actives (au lieu de 3). */
export const CANDIDATES_WITH_PREFS = 6;

export function generateForPrefs(
  ctx: Ctx,
  start: Start,
  profile: Profile,
  length: number,
  prefs: RoutePrefs,
  signal: AbortSignal,
): Promise<{ routes: Route[]; nextSeed: number }> {
  const ranking = hasRankingPrefs(prefs);
  return generateLoops(ctx.provider(), start, profile, length, {
    seed: ctx.nextSeed,
    signal,
    candidates: ranking ? CANDIDATES_WITH_PREFS : 3,
    options: serverOptions(profile, prefs),
    rank: ranking ? (rs) => rankRoutes(rs, prefs, length) : undefined,
  });
}
