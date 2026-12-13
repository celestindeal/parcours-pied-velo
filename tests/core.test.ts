import { describe, expect, it } from 'vitest';
import { cumulativeDistances, haversine, pointAtDistance, projectOnSegment, simplify, type LatLonEle } from '../src/core/geo';
import { projectOnRoute, nearestPointAhead } from '../src/core/projection';
import { concatRoutes, elevationGain, prepareRoute, sliceRoute, type Route, type Step } from '../src/core/route';
import {
  checkFix,
  initialNavState,
  remainingAscent,
  updateNavigation,
  type Fix,
  type NavEvent,
  type NavState,
} from '../src/core/navigation';
import { nextStep, roundSpoken, bannerText } from '../src/core/instructions';
import { blendedSpeed, estimateDuration, remainingTime, rollingMovingSpeed } from '../src/core/time';
import { toGpx } from '../src/core/gpx';
import { overlapRatio, areSimilar } from '../src/core/similarity';
import { groupShares, sharesText, waytypeFamily } from '../src/core/extras';
import { formatDistance, formatDuration, formatDeviation } from '../src/core/format';
import { parseOrsGeojson, toRoutingError } from '../src/routing/ors';

// ---------------------------------------------------------------------------
// Boucle synthétique : un carré d'environ 1 km de côté, départ = arrivée.
// ---------------------------------------------------------------------------
const LAT0 = 45.0;
const LON0 = 4.0;
const DLAT = 1000 / 111195; // ≈ 1 km en latitude
const DLON = 1000 / (111195 * Math.cos((LAT0 * Math.PI) / 180)); // ≈ 1 km en longitude

function square(): { route: Route; corners: number[] } {
  const corners: LatLonEle[] = [
    { lat: LAT0, lon: LON0, ele: 100 },
    { lat: LAT0, lon: LON0 + DLON, ele: 120 },
    { lat: LAT0 + DLAT, lon: LON0 + DLON, ele: 150 },
    { lat: LAT0 + DLAT, lon: LON0, ele: 130 },
    { lat: LAT0, lon: LON0, ele: 100 },
  ];
  const coords: LatLonEle[] = [];
  const cornerIdx: number[] = [];
  for (let c = 0; c < 4; c++) {
    const a = corners[c];
    const b = corners[c + 1];
    cornerIdx.push(coords.length);
    for (let i = 0; i < 20; i++) {
      const t = i / 20;
      coords.push({ lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon), ele: a.ele! + t * (b.ele! - a.ele!) });
    }
  }
  coords.push({ ...corners[4] });
  cornerIdx.push(coords.length - 1);
  const steps: Step[] = [
    { type: 11, instruction: 'Partez vers l’est', name: 'Rue A', distance: 1000, start: 0, end: cornerIdx[1] },
    { type: 0, instruction: 'Tournez à gauche sur Rue B', name: 'Rue B', distance: 1000, start: cornerIdx[1], end: cornerIdx[2] },
    { type: 0, instruction: 'Tournez à gauche sur Rue C', name: 'Rue C', distance: 1000, start: cornerIdx[2], end: cornerIdx[3] },
    { type: 0, instruction: 'Tournez à gauche sur Rue D', name: 'Rue D', distance: 1000, start: cornerIdx[3], end: cornerIdx[4] },
    { type: 10, instruction: 'Arrivée', name: '', distance: 0, start: cornerIdx[4], end: cornerIdx[4] },
  ];
  const route: Route = {
    coords,
    distance: 4000,
    engineDuration: 3200,
    ascent: 50,
    descent: 50,
    steps,
    extras: {},
    profile: 'foot-walking',
  };
  return { route, corners: cornerIdx };
}

/** Fixes simulés tous les `every` mètres le long du tracé, 1,25 m/s (4,5 km/h). */
function walk(route: Route, every = 25, lateral = 0): Fix[] {
  const cum = cumulativeDistances(route.coords);
  const total = cum[cum.length - 1];
  const fixes: Fix[] = [];
  let t = 1_000_000;
  for (let d = 0; d <= total + 0.1; d += every) {
    const { point } = pointAtDistance(route.coords, cum, Math.min(d, total));
    fixes.push({ lat: point.lat + lateral / 111195, lon: point.lon, accuracy: 8, timestamp: t, speed: 1.25 });
    t += (every / 1.25) * 1000;
  }
  return fixes;
}

function run(route: Route, fixes: Fix[], opts = {}): { states: NavState[]; events: NavEvent[] } {
  const pr = prepareRoute(route);
  let s = initialNavState();
  const states: NavState[] = [];
  const events: NavEvent[] = [];
  for (const f of fixes) {
    const r = updateNavigation(s, pr, f, opts);
    s = r.state;
    states.push(s);
    events.push(...r.events);
  }
  return { states, events };
}

describe('géométrie', () => {
  it('haversine : 1 degré de latitude ≈ 111 km', () => {
    expect(haversine({ lat: 45, lon: 4 }, { lat: 46, lon: 4 })).toBeCloseTo(111195, -2);
  });

  it('projection sur un segment', () => {
    const a = { lat: LAT0, lon: LON0 };
    const b = { lat: LAT0, lon: LON0 + DLON };
    const p = { lat: LAT0 + 50 / 111195, lon: LON0 + DLON / 2 };
    const r = projectOnSegment(p, a, b);
    expect(r.t).toBeCloseTo(0.5, 2);
    expect(r.distance).toBeCloseTo(50, 0);
  });

  it('projection bornée aux extrémités', () => {
    const r = projectOnSegment({ lat: LAT0, lon: LON0 - DLON }, { lat: LAT0, lon: LON0 }, { lat: LAT0, lon: LON0 + DLON });
    expect(r.t).toBe(0);
    expect(r.distance).toBeCloseTo(1000, -1);
  });

  it('longueur du carré ≈ 4 km', () => {
    const { route } = square();
    expect(prepareRoute(route).total).toBeCloseTo(4000, -1);
  });

  it('simplification Douglas-Peucker garde les coins', () => {
    const { route } = square();
    const s = simplify(route.coords, 5);
    expect(s.length).toBe(5);
  });

  it('D+ / D-', () => {
    const { route } = square();
    const g = elevationGain(route.coords);
    expect(g.ascent).toBeCloseTo(50, 0);
    expect(g.descent).toBeCloseTo(50, 0);
  });
});

describe('projection sur une boucle (départ = arrivée)', () => {
  const { route } = square();
  const pr = prepareRoute(route);

  it('au départ, la progression vaut 0 et non la longueur totale', () => {
    const p = projectOnRoute(pr, { lat: LAT0 + 2 / 111195, lon: LON0 }, 0);
    expect(p.along).toBeLessThan(10);
    expect(p.offset).toBeLessThan(5);
  });

  it('à la fin, la progression approche la longueur totale', () => {
    const p = projectOnRoute(pr, { lat: LAT0 + 5 / 111195, lon: LON0 }, 3950);
    expect(p.along).toBeGreaterThan(3980);
  });

  it('en partant, un léger recul GPS ne fait pas sauter à la fin', () => {
    // position un peu « avant » le départ, côté fin de boucle (ouest/nord)
    const p = projectOnRoute(pr, { lat: LAT0 + 10 / 111195, lon: LON0 - 1 / 78000 }, 0);
    expect(p.along).toBeLessThan(50);
  });

  it('hors parcours : la progression ne bouge pas', () => {
    const p = projectOnRoute(pr, { lat: LAT0 - 200 / 111195, lon: LON0 + DLON / 2 }, 400);
    expect(p.along).toBe(400);
    expect(p.offset).toBeGreaterThan(150);
  });

  it('raccourci vers l’avant : la progression saute en avant', () => {
    // au milieu du 3e côté alors qu'on était au 1er
    const p = projectOnRoute(pr, { lat: LAT0 + DLAT, lon: LON0 + DLON / 2 }, 200);
    expect(p.along).toBeGreaterThan(2400);
    expect(p.along).toBeLessThan(2600);
  });

  it('point le plus proche devant', () => {
    const p = nearestPointAhead(pr, { lat: LAT0 - 100 / 111195, lon: LON0 + DLON / 2 }, 100);
    expect(p.along).toBeGreaterThan(400);
    expect(p.along).toBeLessThan(600);
  });
});

describe('navigation complète sur la boucle', () => {
  const { route } = square();

  it('la distance restante diminue régulièrement et on arrive au départ', () => {
    const { states, events } = run(route, walk(route));
    const total = prepareRoute(route).total;
    let prevRemaining = Infinity;
    for (const s of states) {
      const rem = total - s.along;
      expect(rem).toBeLessThanOrEqual(prevRemaining + 0.001);
      prevRemaining = rem;
    }
    expect(states[0].along).toBeLessThan(5);
    expect(states[states.length - 1].arrived).toBe(true);
    expect(events.filter((e) => e.kind === 'arrived')).toHaveLength(1);
    expect(events.some((e) => e.kind === 'offRoute')).toBe(false);
    expect(states[states.length - 1].trackDistance).toBeCloseTo(4000, -2);
  });

  it('les instructions s’enchaînent et sont annoncées à ~150 m puis ~30 m', () => {
    const { events } = run(route, walk(route, 10));
    const texts = events.filter((e): e is { kind: 'announce'; text: string } => e.kind === 'announce').map((e) => e.text);
    expect(texts[0]).toMatch(/^Dans 1[45]0 mètres, tournez à gauche sur Rue B/);
    expect(texts[1]).toBe('Tournez à gauche sur Rue B');
    expect(texts.filter((t) => /Rue C/.test(t))).toHaveLength(2);
    expect(texts.filter((t) => /Rue D/.test(t))).toHaveLength(2);
    expect(texts.some((t) => /point de départ/.test(t))).toBe(true);
    expect(texts[texts.length - 1]).toMatch(/arrivée/i);
  });

  it('prochaine instruction selon la progression', () => {
    const pr = prepareRoute(route);
    expect(nextStep(pr, 0)!.step.name).toBe('Rue B');
    expect(nextStep(pr, 0)!.distance).toBeCloseTo(1000, -1);
    expect(nextStep(pr, 1500)!.step.name).toBe('Rue C');
    expect(nextStep(pr, 3990)!.step.type).toBe(10);
    expect(nextStep(pr, pr.total)).toBeNull();
    expect(bannerText(nextStep(pr, 880)!, (m) => `${Math.round(m)} m`)).toBe('Dans 120 m, tournez à gauche sur Rue B');
  });

  it('alerte hors parcours après 10 s à plus de 40 m, puis retour', () => {
    const fixes = walk(route, 25).slice(0, 10);
    const t0 = fixes[fixes.length - 1].timestamp;
    const away = { lat: LAT0 - 80 / 111195, lon: LON0 + 230 / 78600 };
    // 4 positions éloignées sur 12 s
    for (let i = 1; i <= 4; i++) fixes.push({ ...away, accuracy: 8, timestamp: t0 + i * 4000, speed: 0.2 });
    const { events, states } = run(route, fixes);
    const idx = events.findIndex((e) => e.kind === 'offRoute');
    expect(idx).toBeGreaterThan(-1);
    expect(states[states.length - 1].offRoute).toBe(true);
    // retour sur le tracé
    const back = run(route, fixes.concat({ lat: LAT0, lon: LON0 + 240 / 78600, accuracy: 6, timestamp: t0 + 30000, speed: 1 }));
    expect(back.events.some((e) => e.kind === 'backOnRoute')).toBe(true);
  });

  it('pas d’alerte si l’écart dure moins de 10 s', () => {
    const fixes = walk(route, 25).slice(0, 10);
    const t0 = fixes[fixes.length - 1].timestamp;
    fixes.push({ lat: LAT0 - 80 / 111195, lon: LON0 + 230 / 78600, accuracy: 8, timestamp: t0 + 4000 });
    fixes.push({ lat: LAT0, lon: LON0 + 240 / 78600, accuracy: 8, timestamp: t0 + 8000 });
    const { events } = run(route, fixes);
    expect(events.some((e) => e.kind === 'offRoute')).toBe(false);
  });

  it('pause automatique après 30 s sous 1 km/h', () => {
    const fixes = walk(route, 25).slice(0, 5);
    const last = fixes[fixes.length - 1];
    for (let i = 1; i <= 8; i++) fixes.push({ ...last, timestamp: last.timestamp + i * 5000, speed: 0 });
    const { events, states } = run(route, fixes, { autoPause: true });
    expect(events.some((e) => e.kind === 'autoPause')).toBe(true);
    expect(states[states.length - 1].autoPaused).toBe(true);
    // le temps en mouvement n'inclut pas la pause
    expect(states[states.length - 1].movingTime).toBeLessThan(4 * 20 + 35);
  });

  it('D+ restant', () => {
    const pr = prepareRoute(route);
    expect(remainingAscent(pr, 0)).toBe(50);
    expect(remainingAscent(pr, 2000)).toBe(0);
  });
});

describe('filtre des positions', () => {
  it('rejette une précision > 50 m', () => {
    expect(checkFix(null, { lat: 45, lon: 4, accuracy: 80, timestamp: 0 }, { maxAccuracy: 50, maxSpeedKmh: 90 })).toBe('accuracy');
  });
  it('rejette un saut aberrant', () => {
    const a = { lat: 45, lon: 4, accuracy: 5, timestamp: 0 };
    const b = { lat: 45.01, lon: 4, accuracy: 5, timestamp: 2000 }; // 1,1 km en 2 s
    expect(checkFix(a, b, { maxAccuracy: 50, maxSpeedKmh: 90 })).toBe('jump');
  });
  it('accepte un déplacement normal', () => {
    const a = { lat: 45, lon: 4, accuracy: 5, timestamp: 0 };
    const b = { lat: 45.0001, lon: 4, accuracy: 5, timestamp: 10000 };
    expect(checkFix(a, b, { maxAccuracy: 50, maxSpeedKmh: 90 })).toBe('ok');
  });
});

describe('estimation du temps', () => {
  it('marche : 4,5 km/h + Naismith', () => {
    // 9 km à 4,5 km/h = 2 h ; 600 m D+ = +1 h
    expect(estimateDuration('foot-walking', 9000, 600)).toBeCloseTo(3 * 3600, 0);
  });
  it('vélo de route : 22 km/h + 1 min / 10 m D+', () => {
    expect(estimateDuration('cycling-road', 22000, 100)).toBeCloseTo(3600 + 600, 0);
  });
  it('vitesse personnalisée', () => {
    expect(estimateDuration('foot-walking', 5000, 0, { walk: 5, hike: 4, bikeCity: 15, bikeRoad: 22, bikeMtb: 12, bikeElectric: 20 })).toBeCloseTo(3600, 0);
  });
  it('la vitesse glisse vers la vitesse réelle', () => {
    expect(blendedSpeed(4.5, 6, 0)).toBe(4.5);
    expect(blendedSpeed(4.5, 6, 450)).toBeGreaterThan(4.5);
    expect(blendedSpeed(4.5, 6, 450)).toBeLessThan(blendedSpeed(4.5, 6, 900));
    expect(blendedSpeed(4.5, null, 900)).toBe(4.5);
  });
  it('temps restant', () => {
    expect(remainingTime('foot-walking', 4500, 0, 4.5)).toBeCloseTo(3600, 0);
  });
  it('moyenne mobile sur 5 min, en mouvement', () => {
    const now = 1_000_000;
    const samples = Array.from({ length: 30 }, (_, i) => ({ t: now - (29 - i) * 10_000, d: 12.5, dt: 10 }));
    expect(rollingMovingSpeed(samples, now)).toBeCloseTo(4.5, 1);
    expect(rollingMovingSpeed([], now)).toBeNull();
  });
});

describe('GPX', () => {
  it('produit un GPX valide avec altitude et heure', () => {
    const gpx = toGpx('Boucle <test> & co', [
      { lat: 45, lon: 4, ele: 100, t: Date.UTC(2026, 0, 1) },
      { lat: 45.001, lon: 4.001 },
    ]);
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('<name>Boucle &lt;test&gt; &amp; co</name>');
    expect(gpx).toContain('<trkpt lat="45.000000" lon="4.000000"><ele>100.0</ele><time>2026-01-01T00:00:00.000Z</time></trkpt>');
    expect(gpx.match(/<trkpt/g)).toHaveLength(2);
  });
});

describe('similarité des tracés', () => {
  it('un tracé est identique à lui-même', () => {
    const { route } = square();
    expect(overlapRatio(route.coords, route.coords)).toBe(1);
    expect(areSimilar(route.coords, route.coords)).toBe(true);
  });
  it('deux boucles distinctes ne sont pas similaires', () => {
    const { route } = square();
    const other = route.coords.map((c) => ({ ...c, lat: c.lat - DLAT }));
    expect(areSimilar(route.coords, other)).toBe(false);
  });
});

describe('concaténation et découpe', () => {
  it('détour + suite du parcours', () => {
    const { route, corners } = square();
    const rest = sliceRoute(route, corners[2]);
    expect(rest.distance).toBeCloseTo(2000, -1);
    expect(rest.steps[0].start).toBe(0);
    const detour: Route = {
      ...route,
      coords: [{ lat: LAT0 + DLAT / 2, lon: LON0 + DLON + 0.001 }, route.coords[corners[2]]],
      steps: [
        { type: 11, instruction: 'Partez', name: '', distance: 100, start: 0, end: 1 },
        { type: 10, instruction: 'Arrivée', name: '', distance: 0, start: 1, end: 1 },
      ],
    };
    const joined = concatRoutes(detour, rest);
    expect(joined.coords.length).toBe(detour.coords.length + rest.coords.length - 1);
    expect(joined.steps.some((s) => s.type === 10 && s.start === 1)).toBe(false);
    expect(joined.steps.find((s) => s.name === 'Rue C')!.start).toBe(1);
  });
});

describe('informations annexes et formats', () => {
  it('répartition des types de voie', () => {
    const shares = groupShares(
      [
        { value: 4, distance: 3000, amount: 60 },
        { value: 2, distance: 2000, amount: 40 },
      ],
      waytypeFamily,
    );
    expect(sharesText(shares)).toBe('60 % chemins, 40 % route');
  });
  it('formats', () => {
    expect(formatDistance(850)).toBe('850 m');
    expect(formatDistance(4230)).toBe('4,2 km');
    expect(formatDuration(3900)).toBe('1 h 05');
    expect(formatDuration(45 * 60)).toBe('45 min');
    expect(formatDeviation(5600, 5000)).toBe('+12 %');
    expect(roundSpoken(147)).toBe(150);
  });
});

describe('ORS', () => {
  it('lit une réponse GeoJSON', () => {
    const r = parseOrsGeojson(
      {
        features: [
          {
            geometry: { coordinates: [[4, 45, 100], [4.01, 45, 110], [4, 45, 100]] },
            properties: {
              ascent: 10,
              descent: 10,
              summary: { distance: 1580, duration: 1200 },
              segments: [
                {
                  distance: 1580,
                  duration: 1200,
                  steps: [
                    { distance: 790, duration: 600, type: 11, instruction: 'Partez vers l’est', name: '-', way_points: [0, 1] },
                    { distance: 790, duration: 600, type: 9, instruction: 'Faites demi-tour', name: 'Rue X', way_points: [1, 2] },
                    { distance: 0, duration: 0, type: 10, instruction: 'Arrivée', name: '-', way_points: [2, 2] },
                  ],
                },
              ],
              extras: { waytypes: { values: [[0, 2, 3]], summary: [{ value: 3, distance: 1580, amount: 100 }] } },
            },
          },
        ],
      },
      'foot-walking',
    );
    expect(r.coords[1]).toEqual({ lat: 45, lon: 4.01, ele: 110 });
    expect(r.steps).toHaveLength(3);
    expect(r.steps[0].name).toBe('');
    expect(r.steps[1].start).toBe(1);
    expect(r.extras.waytype?.[0].value).toBe(3);
    expect(r.distance).toBe(1580);
  });
  it('erreurs lisibles', () => {
    expect(toRoutingError(401, { error: 'Authorization field missing' }).kind).toBe('invalid-key');
    expect(toRoutingError(403, { error: 'Access to this API has been disallowed' }).kind).toBe('invalid-key');
    expect(toRoutingError(429, null).kind).toBe('quota');
    expect(toRoutingError(404, { error: { code: 2010, message: 'Could not find routable point' } }).kind).toBe('no-route');
  });
});
