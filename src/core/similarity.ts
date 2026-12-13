/** Comparaison de tracés, pour dédoublonner les propositions. */
import { haversine, resample, type LatLon } from './geo';

/**
 * Part des points de `a` (ré-échantillonné tous les `step` m) situés à moins de
 * `tolerance` m d'un point de `b`. 1 = tracés confondus.
 */
export function overlapRatio(a: LatLon[], b: LatLon[], step = 50, tolerance = 30): number {
  const ra = resample(a, step);
  const rb = resample(b, step / 2);
  if (ra.length === 0 || rb.length === 0) return 0;
  // grille simple pour accélérer la recherche
  const cell = 0.001; // ≈ 100 m
  const grid = new Map<string, LatLon[]>();
  for (const p of rb) {
    const k = `${Math.floor(p.lat / cell)}:${Math.floor(p.lon / cell)}`;
    const arr = grid.get(k);
    if (arr) arr.push(p);
    else grid.set(k, [p]);
  }
  let common = 0;
  for (const p of ra) {
    const gi = Math.floor(p.lat / cell);
    const gj = Math.floor(p.lon / cell);
    let found = false;
    for (let di = -1; di <= 1 && !found; di++) {
      for (let dj = -1; dj <= 1 && !found; dj++) {
        const arr = grid.get(`${gi + di}:${gj + dj}`);
        if (arr && arr.some((q) => haversine(p, q) <= tolerance)) found = true;
      }
    }
    if (found) common++;
  }
  return common / ra.length;
}

/** Deux tracés sont jugés similaires si l'un partage plus de `threshold` (80 %) de ses points avec l'autre. */
export function areSimilar(a: LatLon[], b: LatLon[], threshold = 0.8): boolean {
  return Math.max(overlapRatio(a, b), overlapRatio(b, a)) > threshold;
}
