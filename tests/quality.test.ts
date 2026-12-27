import { describe, expect, it } from 'vitest';
import { cumulativeDistances, type LatLon } from '../src/core/geo';
import { DEFAULT_PREFS, rankRoutes } from '../src/core/prefs';
import { isCleanLoop, qualityNotes, qualityPenalty, retraceShare, roadExposure } from '../src/core/quality';
import type { Profile, Route, Step } from '../src/core/route';
import { generateLoops } from '../src/routing/loops';
import { parseOrsGeojson } from '../src/routing/ors';
import type { RoutingProvider } from '../src/routing/types';

const KY = 111195;
const KX = KY * Math.cos((45 * Math.PI) / 180);
/** Tracé à partir de points en mètres (x vers l'est, y vers le nord). */
const path = (...pts: Array<[number, number]>): LatLon[] => pts.map(([x, y]) => ({ lat: 45 + y / KY, lon: 4 + x / KX }));
const square = path([0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]);
/** Même carré, avec un crochet de 500 m aller puis 500 m retour. */
const spur = path([0, 0], [1000, 0], [1500, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]);

function route(coords: LatLon[], o: Partial<Route> = {}, profile: Profile = 'foot-walking'): Route {
  const cum = cumulativeDistances(coords);
  return { coords, distance: cum[cum.length - 1], engineDuration: 0, ascent: 0, descent: 0, steps: [], extras: {}, profile, ...o };
}

describe('allers-retours', () => {
  it('aucun sur une vraie boucle', () => {
    expect(retraceShare(square)).toBeLessThan(0.01);
  });
  it('un aller-retour complet compte entièrement', () => {
    expect(retraceShare(path([0, 0], [2000, 0], [0, 0]))).toBeGreaterThan(0.95);
  });
  it('mesure un crochet dans une boucle', () => {
    expect(retraceShare(spur)).toBeCloseTo(0.2, 1);
  });
  it('compte aussi le retour par l’autre trottoir, mais pas la rue parallèle', () => {
    expect(retraceShare(path([0, 0], [1000, 0], [1000, 10], [0, 10]))).toBeGreaterThan(0.9);
    expect(retraceShare(path([0, 0], [1000, 0], [1000, 40], [0, 40]))).toBeLessThan(0.05);
  });
  it('un croisement (boucle en huit) n’est pas un aller-retour', () => {
    expect(retraceShare(path([0, 0], [1000, 1000], [1000, 0], [0, 1000], [0, 0]))).toBeLessThan(0.01);
  });
  it('reste rapide sur 100 km', () => {
    const t = performance.now();
    retraceShare(path([0, 0], [25000, 0], [25000, 25000], [0, 25000], [0, 0]));
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('grosses routes', () => {
  const step = (name: string, start: number, end: number): Step => ({ type: 6, instruction: '', name, distance: 0, start, end });
  const cum = [0, 100, 300, 600, 1000, 1500];

  it('distingue les départementales des petites routes', () => {
    const steps = [step('Route de Vienne, D 1007', 0, 1), step('Chemin du Puits', 1, 2), step('D12E', 2, 3), step('Rue du 8 Mai 1945', 3, 5)];
    // code 2 = route, 3 = rue, 1 = grand axe
    expect(roadExposure([[0, 3, 2], [3, 4, 3], [4, 5, 1]], steps, cum)).toEqual({ big: 100 + 300 + 500, small: 200 });
  });
  it('est lue dans la réponse ORS', () => {
    const r = parseOrsGeojson(
      {
        features: [
          {
            geometry: { coordinates: [[4, 45], [4.01, 45], [4.02, 45]] },
            properties: {
              segments: [{ steps: [{ distance: 1, duration: 1, type: 11, instruction: '', name: 'RD 42', way_points: [0, 1] }, { distance: 1, duration: 1, type: 6, instruction: '', name: '-', way_points: [1, 2] }] }],
              extras: { waytypes: { values: [[0, 2, 2]], summary: [{ value: 2, distance: 1572, amount: 100 }] } },
            },
          },
        ],
      },
      'foot-walking',
    );
    expect(r.roads!.big).toBeCloseTo(r.distance / 2, 0);
    expect(r.roads!.small).toBeCloseTo(r.distance / 2, 0);
  });
  it('pénalisées à pied seulement, et pas si on demande des routes', () => {
    const big = { roads: { big: 2000, small: 0 } };
    expect(qualityPenalty(route(square, big))).toBeCloseTo(0.5, 1);
    expect(qualityPenalty(route(square, big), true)).toBeLessThan(0.01);
    expect(qualityPenalty(route(square, big, 'cycling-road'))).toBeLessThan(0.01);
    expect(qualityNotes(route(square, big))).toEqual(['🚗 50 % sur grosse route']);
    expect(qualityNotes(route(square, big, 'cycling-road'))).toEqual([]);
  });
});

describe('choix des boucles', () => {
  it('sans préférence, la boucle propre passe devant', () => {
    const clean = route(square);
    const back = route(spur);
    const road = route(square, { roads: { big: 1200, small: 0 } });
    expect(rankRoutes([road, back, clean], DEFAULT_PREFS)).toEqual([clean, back, road]);
    expect([clean, back, road].map((r) => isCleanLoop(r))).toEqual([true, false, false]);
  });

  const run = (good: (seed: number) => boolean) => {
    const seeds: number[] = [];
    const provider: RoutingProvider = {
      name: 'faux-' + Math.random(),
      maxLoopLength: 1e5,
      async loop(q) {
        seeds.push(q.seed);
        const y = q.seed * 5000;
        const pts: Array<[number, number]> = good(q.seed) ? [[0, y], [1000, y], [1000, y + 1000], [0, y]] : [[0, y], [2000, y], [0, y]];
        return route(path(...pts), { seed: q.seed });
      },
      async route() {
        throw new Error('inutile ici');
      },
    };
    return generateLoops(provider, { lat: 45, lon: 4 }, 'foot-walking', 5000, {
      seed: 0,
      candidates: 6,
      more: 4,
      isGood: (r) => isCleanLoop(r),
      rank: (rs) => rankRoutes(rs, DEFAULT_PREFS),
    }).then((r) => ({ ...r, seeds }));
  };

  it('s’arrête à 6 calculs quand il y a assez de bonnes boucles', async () => {
    const { routes, seeds } = await run((s) => s >= 3);
    expect(seeds).toHaveLength(6);
    expect(routes.map((r) => r.seed)).toEqual([3, 4, 5]);
  });
  it('en cherchent 4 de plus sinon', async () => {
    const { routes, seeds, nextSeed } = await run((s) => s >= 7);
    expect(seeds).toHaveLength(10);
    expect(routes.map((r) => r.seed)).toEqual([7, 8, 9]);
    expect(nextSeed).toBe(10);
  });
  it('propose quand même des allers-retours s’il n’y a pas le choix', async () => {
    const { routes } = await run(() => false);
    expect(routes).toHaveLength(3);
  });
});
