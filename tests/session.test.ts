import { describe, expect, it } from 'vitest';
import { twistFilter, unrotate, wrap180 } from '../src/core/bearing';
import { initialNavState, updateNavigation, type Fix, type NavState } from '../src/core/navigation';
import { prepareRoute, routeName, type Route } from '../src/core/route';
import { buildOuting, isStale, routeOfOuting, sameRoute, STALE_AFTER, withoutGap, type ActiveSession } from '../src/core/session';

const M = 1 / 111195; // ≈ 1 m en latitude
const T0 = 1_000_000;

/** Ligne droite vers le nord : 2 km, un point tous les 100 m. */
const route: Route = {
  coords: Array.from({ length: 21 }, (_, i) => ({ lat: 45 + i * 100 * M, lon: 4, ele: 100 + i })),
  distance: 2000,
  engineDuration: 1600,
  ascent: 20,
  descent: 0,
  steps: [{ type: 10, instruction: 'Arrivée', name: '', distance: 0, start: 20, end: 20 }],
  extras: {},
  profile: 'foot-walking',
};
const pr = prepareRoute(route);
const fix = (meters: number, seconds: number, speed: number | null = 1.25): Fix => ({
  lat: 45 + meters * M,
  lon: 4,
  accuracy: 8,
  timestamp: T0 + seconds * 1000,
  speed,
});
const walk = (nav: NavState, fixes: Fix[]) => fixes.reduce((s, f) => updateNavigation(s, pr, f).state, nav);
const session = (nav: NavState): ActiveSession => ({
  route,
  current: route,
  start: { lat: 45, lon: 4 },
  startedAt: T0,
  updatedAt: T0 + 80_000,
  doneOffset: 0,
  nav,
  bearing: 0,
});

describe('reprise d’une sortie', () => {
  const before = walk(initialNavState(), [fix(0, 0), fix(50, 40), fix(100, 80)]);

  it('continue comme si l’app n’avait pas été fermée', () => {
    const restored = structuredClone(session(before)).nav;
    const rest = [fix(150, 120), fix(200, 160)];
    expect(walk(restored, rest)).toEqual(walk(before, rest));
    expect(walk(restored, rest).along).toBeCloseTo(200, 0);
  });

  it('compte le trajet fait app fermée, même si on est à l’arrêt au retour', () => {
    const s = walk(before, [fix(900, 720, 0)]);
    expect(s.along).toBeCloseTo(900, 0);
    expect(s.trackDistance).toBeCloseTo(900, 0);
  });

  it('ne prend pas l’imprécision du GPS à l’arrêt pour un trajet', () => {
    expect(walk(before, [fix(115, 1280, 0)]).trackDistance).toBeCloseTo(100, 0);
  });

  it('ne demande confirmation que pour une vieille sortie', () => {
    const s = session(before);
    expect(isStale(s, s.updatedAt + 3600_000)).toBe(false);
    expect(isStale(s, s.updatedAt + STALE_AFTER + 1)).toBe(true);
  });

  it('ignore le temps écoulé quand on reprend une vieille sortie', () => {
    const s = walk(withoutGap(session(before)).nav, [fix(120, 90_000)]);
    expect(s.movingTime).toBe(80);
    expect(s.trackDistance).toBeCloseTo(100, 0);
  });
});

describe('refaire une sortie', () => {
  const outing = buildOuting(session(walk(initialNavState(), [fix(0, 0), fix(100, 80)])), 'x', T0 + 90_000);

  it('garde le parcours prévu, avec ses instructions', () => {
    expect(outing.totalTime).toBe(90);
    expect(outing.name).toBe(routeName({ profile: 'foot-walking', distance: outing.distance }));
    expect(routeOfOuting(outing)).toBe(route);
  });

  it('retombe sur la trace GPS pour les anciennes sorties', () => {
    const { route: _r, start: _s, ...old } = outing;
    const r = routeOfOuting(old)!;
    expect(r.distance).toBeCloseTo(100, 0);
    expect(updateNavigation(initialNavState(), prepareRoute(r), fix(40, 0)).state.along).toBeCloseTo(40, 0);
    expect(routeOfOuting({ ...old, track: [] })).toBeNull();
  });

  it('reconnaît un parcours déjà enregistré', () => {
    expect(sameRoute(route, structuredClone(route))).toBe(true);
    expect(sameRoute(route, { ...route, coords: route.coords.slice(1) })).toBe(false);
  });
});

describe('rotation de la carte', () => {
  it('ramène les angles entre -180 et 180', () => {
    expect([190, -190, 720, 180].map(wrap180)).toEqual([-170, 170, 0, 180]);
  });

  it('ne tourne pas pendant un simple zoom', () => {
    const f = twistFilter(0);
    expect([3, -6, 9].map(f)).toEqual([null, null, null]);
  });

  it('tourne sans à-coup une fois le seuil passé, et se recale sur le nord', () => {
    const f = twistFilter(0);
    expect(f(10)).toBe(0);
    expect(f(30)).toBe(20);
    expect(f(60)).toBe(50);
    expect(f(13)).toBe(0);
  });

  it('passe par le sud et par le nord sans saut', () => {
    const f = twistFilter(170);
    expect(f(190)).toBe(180);
    expect(f(200)).toBe(-170);
    expect(twistFilter(350)(330)).toBe(-20);
  });

  it('convertit un décalage d’écran', () => {
    const [x, y] = unrotate(0, 10, 90);
    expect(x).toBeCloseTo(10);
    expect(y).toBeCloseTo(0);
  });
});
