/**
 * Projection d'une position GPS sur le tracé.
 *
 * Point clé : sur une boucle, le départ et l'arrivée se confondent. Une simple
 * recherche du segment le plus proche ferait sauter la progression de 0 à 100 %.
 * On cherche donc d'abord dans une fenêtre glissante autour de la dernière
 * progression connue (un peu derrière, surtout devant).
 */
import { haversine, projectOnSegment, type LatLon } from './geo';
import type { PreparedRoute } from './route';

export interface RouteProjection {
  /** Index du segment [segment, segment + 1] sur lequel on est projeté. */
  segment: number;
  /** Point projeté. */
  point: LatLon;
  /** Distance cumulée jusqu'au point projeté (m). */
  along: number;
  /** Distance entre la position et le tracé (m). */
  offset: number;
}

export interface ProjectionOptions {
  /** Distance tolérée en arrière de la progression actuelle (m). */
  behind?: number;
  /** Taille de la fenêtre devant la progression actuelle (m). */
  ahead?: number;
  /** En deçà de cette distance au tracé, la fenêtre locale suffit (m). */
  onRouteThreshold?: number;
}

const DEFAULTS: Required<ProjectionOptions> = { behind: 30, ahead: 400, onRouteThreshold: 40 };

function bestInRange(pr: PreparedRoute, p: LatLon, fromAlong: number, toAlong: number): RouteProjection | null {
  const { coords } = pr.route;
  const cum = pr.cum;
  let best: RouteProjection | null = null;
  for (let i = 0; i < coords.length - 1; i++) {
    // on ignore les segments entièrement hors de la plage
    if (cum[i + 1] < fromAlong || cum[i] > toAlong) continue;
    const a = coords[i];
    const b = coords[i + 1];
    const segLen = cum[i + 1] - cum[i];
    const proj = projectOnSegment(p, a, b);
    let t = proj.t;
    let point = proj.point;
    let distance = proj.distance;
    if (segLen > 0) {
      // la projection doit rester dans la plage [fromAlong, toAlong]
      const tMin = Math.max(0, (fromAlong - cum[i]) / segLen);
      const tMax = Math.min(1, (toAlong - cum[i]) / segLen);
      if (t < tMin || t > tMax) {
        t = t < tMin ? tMin : tMax;
        point = { lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) };
        distance = haversine(p, point);
      }
    }
    const along = cum[i] + t * segLen;
    if (!best || distance < best.offset) {
      best = { segment: i, point, along, offset: distance };
    }
  }
  return best;
}

/**
 * Projette `p` sur le tracé en partant de la progression `currentAlong`.
 * - si la position est proche du tracé dans la fenêtre locale → on la retient ;
 * - sinon on cherche sur toute la suite du tracé (raccourci, retour au parcours) ;
 * - à défaut, on garde la progression actuelle (l'utilisateur est hors parcours).
 */
export function projectOnRoute(
  pr: PreparedRoute,
  p: LatLon,
  currentAlong: number,
  options: ProjectionOptions = {},
): RouteProjection {
  const o = { ...DEFAULTS, ...options };
  if (pr.route.coords.length < 2) {
    const only = pr.route.coords[0] ?? p;
    return { segment: 0, point: only, along: 0, offset: 0 };
  }
  const local = bestInRange(pr, p, currentAlong - o.behind, currentAlong + o.ahead);
  if (local && local.offset <= o.onRouteThreshold) return local;

  // Recherche élargie, uniquement vers l'avant.
  const forward = bestInRange(pr, p, currentAlong - o.behind, pr.total);
  if (forward && forward.offset <= o.onRouteThreshold) return forward;

  // Hors parcours : on ne fait pas bouger la progression, mais on renvoie la
  // vraie distance au tracé (la plus courte, toutes portions confondues).
  const anywhere = bestInRange(pr, p, 0, pr.total)!;
  const keep = local ?? forward ?? anywhere;
  return {
    segment: keep.segment,
    point: keep.point,
    along: Math.max(0, Math.min(pr.total, currentAlong)),
    offset: Math.min(anywhere.offset, keep.offset),
  };
}

/** Point du tracé le plus proche situé devant la progression (pour « revenir au parcours »). */
export function nearestPointAhead(pr: PreparedRoute, p: LatLon, currentAlong: number, minAhead = 0): RouteProjection {
  const r = bestInRange(pr, p, currentAlong + minAhead, pr.total);
  return r ?? bestInRange(pr, p, 0, pr.total)!;
}
