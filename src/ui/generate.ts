/** Génération des boucles en tenant compte des préférences de l'utilisateur. */
import { rankRoutes, serverOptions, type RoutePrefs } from '../core/prefs';
import { isCleanLoop } from '../core/quality';
import type { Profile, Route } from '../core/route';
import { generateLoops } from '../routing/loops';
import type { Ctx, Start } from './app';

/** Boucles calculées avant tri : l'app en garde 3. */
const CANDIDATES = 6;
/** Boucles supplémentaires si les premières ont trop d'allers-retours ou de grosses routes. */
const MORE = 4;

export function generateForPrefs(
  ctx: Ctx,
  start: Start,
  profile: Profile,
  length: number,
  prefs: RoutePrefs,
  signal: AbortSignal,
): Promise<{ routes: Route[]; nextSeed: number }> {
  return generateLoops(ctx.provider(), start, profile, length, {
    seed: ctx.nextSeed,
    signal,
    candidates: CANDIDATES,
    more: MORE,
    isGood: (r) => isCleanLoop(r, prefs.ways === 'roads'),
    options: serverOptions(profile, prefs),
    rank: (rs) => rankRoutes(rs, prefs, length),
  });
}
