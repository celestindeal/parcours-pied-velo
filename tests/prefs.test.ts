import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PREFS,
  hasRankingPrefs,
  prefsSummary,
  rankRoutes,
  scoreRoute,
  serverOptions,
  shareOf,
  type RoutePrefs,
} from '../src/core/prefs';
import type { ExtraSummary, Profile, Route } from '../src/core/route';
import { buildLoopBody, OrsProvider, orsWeightingsIgnored } from '../src/routing/ors';
import { generateLoops } from '../src/routing/loops';
import type { LoopRequest, RoutingProvider } from '../src/routing/types';

const ex = (pairs: Array<[number, number]>): ExtraSummary[] => pairs.map(([value, distance]) => ({ value, distance, amount: 0 }));

function fakeRoute(o: Partial<Route> & { extras?: Route['extras'] } = {}, profile: Profile = 'foot-walking'): Route {
  return {
    coords: [
      { lat: 45, lon: 4 },
      { lat: 45.01, lon: 4 },
    ],
    distance: 5000,
    engineDuration: 3600,
    ascent: 50,
    descent: 50,
    steps: [],
    extras: {},
    profile,
    targetDistance: 5000,
    ...o,
  };
}

const prefs = (p: Partial<RoutePrefs>): RoutePrefs => ({ ...DEFAULT_PREFS, ...p });

describe('préférences : options serveur', () => {
  it('marche : verdure et calme', () => {
    // sans préférence : un peu de calme, pour s'éloigner des grosses routes
    expect(serverOptions('foot-walking', DEFAULT_PREFS)).toEqual({ weightings: { quiet: 0.5 } });
    expect(serverOptions('foot-walking', prefs({ ways: 'roads' }))).toEqual({});
    expect(serverOptions('cycling-road', DEFAULT_PREFS)).toEqual({});
    expect(serverOptions('foot-hiking', prefs({ green: true, quiet: true }))).toEqual({ weightings: { green: 1, quiet: 1 } });
    // « chemins » oriente aussi vers la verdure et le calme, sans forcer
    expect(serverOptions('foot-walking', prefs({ ways: 'paths' }))).toEqual({ weightings: { green: 0.5, quiet: 0.5 } });
  });
  it('vélo : pente selon le dénivelé voulu, escaliers évités', () => {
    expect(serverOptions('cycling-regular', prefs({ climb: 'flat' }))).toEqual({ weightings: { steepness_difficulty: 0 } });
    expect(serverOptions('cycling-mountain', prefs({ climb: 'hilly', avoidSteps: true }))).toEqual({
      weightings: { steepness_difficulty: 3 },
      avoidFeatures: ['steps'],
    });
    // pas de « green » à vélo : l'API ne le propose que pour la marche
    expect(serverOptions('cycling-regular', prefs({ green: true }))).toEqual({});
  });
  it('résumé et détection', () => {
    expect(prefsSummary(DEFAULT_PREFS)).toBe('aucune');
    expect(prefsSummary(prefs({ ways: 'paths', surface: 'natural', green: true }))).toBe('chemins, terre, nature');
    expect(hasRankingPrefs(prefs({ avoidSteps: true }))).toBe(false);
    expect(hasRankingPrefs(prefs({ climb: 'flat' }))).toBe(true);
  });
});

describe('préférences : note des boucles', () => {
  it('part de chemins en ignorant les voies inconnues', () => {
    expect(shareOf(ex([[4, 600], [3, 200], [0, 200]]), [4, 5, 7], [0])).toEqual({ share: 0.75, known: 0.8 });
  });
  it('chemins + terre : la boucle forestière gagne', () => {
    const p = prefs({ ways: 'paths', surface: 'natural' });
    const foret = fakeRoute({ extras: { waytype: ex([[5, 4000], [3, 1000]]), surface: ex([[11, 3500], [3, 1500]]) } });
    const ville = fakeRoute({ extras: { waytype: ex([[3, 4500], [4, 500]]), surface: ex([[3, 5000]]) } });
    const sf = scoreRoute(foret, p, 5000);
    const sv = scoreRoute(ville, p, 5000);
    expect(sf.total).toBeGreaterThan(0.7);
    expect(sv.total).toBeLessThan(0.1);
    expect(sf.parts.map((x) => x.text)).toEqual(['80 % chemins', '70 % terre/gravier']);
    expect(rankRoutes([ville, foret], p, 5000)[0]).toBe(foret);
  });
  it('sol peu renseigné : note neutre', () => {
    const r = fakeRoute({ extras: { surface: ex([[0, 4000], [3, 1000]]) } });
    expect(scoreRoute(r, prefs({ surface: 'natural' })).parts[0]).toMatchObject({ value: 0.5, text: 'sol peu renseigné' });
  });
  it('dénivelé : plat contre vallonné', () => {
    const plate = fakeRoute({ ascent: 20 });
    const bosses = fakeRoute({ ascent: 300 });
    expect(rankRoutes([bosses, plate], prefs({ climb: 'flat' }))[0]).toBe(plate);
    expect(rankRoutes([plate, bosses], prefs({ climb: 'hilly' }))[0]).toBe(bosses);
    expect(scoreRoute(bosses, prefs({ climb: 'hilly' })).parts[0].text).toBe('60 m D+/km');
  });
  it('verdure : donnée ORS à pied, indice chemins + sol à vélo', () => {
    const pied = fakeRoute({ extras: { green: ex([[8, 2500], [4, 2500]]) } });
    expect(scoreRoute(pied, prefs({ green: true })).parts[0]).toMatchObject({ value: 0.6, text: 'verdure 6,0/10' });
    const velo = fakeRoute({ extras: { waytype: ex([[5, 3000], [2, 2000]]), surface: ex([[10, 2000], [3, 3000]]) } }, 'cycling-mountain');
    expect(scoreRoute(velo, prefs({ green: true })).parts[0]).toMatchObject({ value: 0.5, text: 'nature ≈ 50 %' });
  });
  it('calme : bruit ORS ou part hors grands axes', () => {
    expect(scoreRoute(fakeRoute({ extras: { noise: ex([[2, 5000]]) } }), prefs({ quiet: true })).parts[0].value).toBeCloseTo(0.8);
    const velo = fakeRoute({ extras: { waytype: ex([[1, 1000], [3, 4000]]) } }, 'cycling-road');
    expect(scoreRoute(velo, prefs({ quiet: true })).parts[0].text).toBe('80 % hors grands axes');
  });
  it('une boucle trop longue ou trop courte est pénalisée', () => {
    const p = prefs({ ways: 'paths' });
    const ok = fakeRoute({ extras: { waytype: ex([[4, 5000]]) } });
    const tropLongue = fakeRoute({ distance: 8000, extras: { waytype: ex([[4, 8000]]) } });
    expect(scoreRoute(tropLongue, p, 5000).total).toBeLessThan(scoreRoute(ok, p, 5000).total);
    expect(rankRoutes([tropLongue, ok], p, 5000)[0]).toBe(ok);
  });
});

describe('préférences : requêtes ORS', () => {
  const req: LoopRequest = {
    start: { lat: 45, lon: 4 },
    profile: 'foot-walking',
    length: 8000,
    points: 3,
    seed: 7,
    options: { weightings: { green: 0.5, quiet: 1 }, avoidFeatures: ['steps'] },
  };
  it('corps de requête selon le niveau de repli', () => {
    const b0 = buildLoopBody(req, 'round_trip', 0) as { options: Record<string, unknown>; extra_info: string[] };
    expect(b0.options).toEqual({
      round_trip: { length: 8000, points: 3, seed: 7 },
      profile_params: { weightings: { green: { factor: 0.5 }, quiet: { factor: 1 } } },
      avoid_features: ['steps'],
    });
    expect(b0.extra_info).toEqual(['waytype', 'surface', 'steepness', 'green', 'noise']);
    const b1 = buildLoopBody(req, 'round_trip', 1) as { options: { profile_params: unknown } };
    expect(b1.options.profile_params).toEqual({ weightings: { green: 1, quiet: 1 } });
    const b2 = buildLoopBody(req, 'round_trip', 2) as { options: Record<string, unknown> };
    expect(b2.options.profile_params).toBeUndefined();
    expect(b2.options.avoid_features).toEqual(['steps']);
    const b3 = buildLoopBody(req, 'round_trip', 3) as { options: Record<string, unknown>; extra_info: string[] };
    expect(b3.options).toEqual({ round_trip: { length: 8000, points: 3, seed: 7 } });
    expect(b3.extra_info).toEqual(['waytype', 'surface', 'steepness']);
    // vélo : pas de verdure ni de bruit demandés
    const velo = buildLoopBody({ ...req, profile: 'cycling-regular', options: {} }, 'round_trip') as { extra_info: string[] };
    expect(velo.extra_info).toEqual(['waytype', 'surface', 'steepness']);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('si le serveur refuse les pondérations, on réessaie sans', async () => {
    const bodies: Array<{ options: Record<string, unknown> }> = [];
    const ok = {
      type: 'FeatureCollection',
      features: [
        {
          geometry: { coordinates: [[4, 45, 100], [4.01, 45, 110], [4, 45, 100]] },
          properties: { summary: { distance: 1580, duration: 1200 }, segments: [], extras: { green: { values: [], summary: [{ value: 9, distance: 1580, amount: 100 }] } } },
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { options: Record<string, unknown> };
        bodies.push(body);
        if (body.options.profile_params) {
          return new Response(JSON.stringify({ error: { code: 2003, message: 'Parameter weightings is incorrect' } }), { status: 400 });
        }
        return new Response(JSON.stringify(ok), { status: 200 });
      }),
    );
    const route = await new OrsProvider('test').loop(req);
    expect(bodies).toHaveLength(3); // { factor }, puis entiers, puis sans pondérations
    expect(bodies[2].options.avoid_features).toEqual(['steps']);
    expect(route.extras.green?.[0].value).toBe(9);
    expect(orsWeightingsIgnored()).toBe(true);
    // la fois suivante, on commence directement au bon niveau
    await new OrsProvider('test').loop({ ...req, seed: 8 });
    expect(bodies).toHaveLength(4);
  });
});

describe('génération avec préférences', () => {
  it('calcule plus de candidats et garde les mieux notés', async () => {
    const seen: LoopRequest[] = [];
    const provider: RoutingProvider = {
      name: 'faux-' + Math.random(),
      maxLoopLength: 100000,
      async loop(r) {
        seen.push(r);
        // seeds pairs : boucle en ville ; impairs : boucle en chemins. Tracés tous différents.
        const path = r.seed % 2 === 1;
        return fakeRoute({
          seed: r.seed,
          coords: [
            { lat: 45 + r.seed * 0.01, lon: 4 },
            { lat: 45 + r.seed * 0.01, lon: 4.02 },
          ],
          extras: { waytype: ex([[path ? 4 : 3, 5000]]) },
        });
      },
      async route() {
        throw new Error('inutile ici');
      },
    };
    const p = prefs({ ways: 'paths' });
    const { routes, nextSeed } = await generateLoops(provider, { lat: 45, lon: 4 }, 'foot-walking', 5000, {
      seed: 10,
      candidates: 6,
      options: { weightings: { green: 0.5 } },
      rank: (rs) => rankRoutes(rs, p, 5000),
    });
    expect(seen).toHaveLength(6);
    expect(seen.every((r) => r.options?.weightings?.green === 0.5)).toBe(true);
    expect(routes).toHaveLength(3);
    expect(routes.every((r) => (r.seed ?? 0) % 2 === 1)).toBe(true);
    expect(nextSeed).toBe(16);
  });
});
