/** Géométrie de base : distances, projections locales. Fonctions pures. */

export interface LatLon {
  lat: number;
  lon: number;
}

export interface LatLonEle extends LatLon {
  /** Altitude en mètres, si connue. */
  ele?: number;
}

const R = 6371008.8; // rayon terrestre moyen (m)
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Distance orthodromique (formule de haversine), en mètres. */
export function haversine(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Cap (en degrés, 0 = nord, sens horaire) de a vers b. */
export function bearing(a: LatLon, b: LatLon): number {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Distances cumulées le long d'une polyligne (cum[0] = 0). */
export function cumulativeDistances(points: LatLon[]): number[] {
  const cum = new Array<number>(points.length);
  if (points.length === 0) return cum;
  cum[0] = 0;
  for (let i = 1; i < points.length; i++) {
    cum[i] = cum[i - 1] + haversine(points[i - 1], points[i]);
  }
  return cum;
}

export function polylineLength(points: LatLon[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += haversine(points[i - 1], points[i]);
  return d;
}

export interface SegmentProjection {
  /** Point projeté sur le segment. */
  point: LatLon;
  /** Position relative sur le segment, entre 0 et 1. */
  t: number;
  /** Distance du point au segment, en mètres. */
  distance: number;
}

/**
 * Projette p sur le segment [a, b]. On travaille dans un plan local
 * (équirectangulaire centré sur a), largement suffisant à l'échelle d'un segment.
 */
export function projectOnSegment(p: LatLon, a: LatLon, b: LatLon): SegmentProjection {
  const cosLat = Math.cos(toRad(a.lat));
  const ax = 0;
  const ay = 0;
  const bx = toRad(b.lon - a.lon) * cosLat * R;
  const by = toRad(b.lat - a.lat) * R;
  const px = toRad(p.lon - a.lon) * cosLat * R;
  const py = toRad(p.lat - a.lat) * R;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  const distance = Math.hypot(px - qx, py - qy);
  const point = {
    lat: a.lat + t * (b.lat - a.lat),
    lon: a.lon + t * (b.lon - a.lon),
  };
  return { point, t, distance };
}

/** Point situé à une distance donnée le long de la polyligne. */
export function pointAtDistance(points: LatLon[], cum: number[], d: number): { point: LatLon; index: number } {
  if (points.length === 0) throw new Error('polyligne vide');
  if (d <= 0) return { point: points[0], index: 0 };
  const last = points.length - 1;
  if (d >= cum[last]) return { point: points[last], index: last };
  // recherche dichotomique du segment
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = cum[hi] - cum[lo];
  const t = segLen === 0 ? 0 : (d - cum[lo]) / segLen;
  return {
    point: {
      lat: points[lo].lat + t * (points[hi].lat - points[lo].lat),
      lon: points[lo].lon + t * (points[hi].lon - points[lo].lon),
    },
    index: lo,
  };
}

/** Ré-échantillonne une polyligne tous les `step` mètres (utile pour comparer deux tracés). */
export function resample(points: LatLon[], step: number): LatLon[] {
  if (points.length < 2) return points.slice();
  const cum = cumulativeDistances(points);
  const total = cum[cum.length - 1];
  const out: LatLon[] = [];
  for (let d = 0; d <= total; d += step) out.push(pointAtDistance(points, cum, d).point);
  return out;
}

/**
 * Simplification Douglas-Peucker (tolérance en mètres). Sert à alléger
 * les traces enregistrées avant stockage.
 */
export function simplify<T extends LatLon>(points: T[], tolerance: number): T[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = projectOnSegment(points[i], points[s], points[e]).distance;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}
