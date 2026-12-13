/**
 * Implémentation OpenRouteService.
 *
 * Écarts constatés par rapport au cahier des charges (doc officielle, déc. 2026) :
 * - l'ancienne adresse api.openrouteservice.org est fermée depuis le 24/11/2026
 *   (réponse 410) : on utilise https://api.heigit.org/openrouteservice ;
 * - la longueur maximale d'une boucle (round trip) est de 100 km sur l'API publique.
 */
import type { LatLon, LatLonEle } from '../core/geo';
import { elevationGain, prepareRoute, type ExtraSummary, type Profile, type Route, type Step } from '../core/route';
import { RoutingError } from './errors';
import type { LoopRequest, RoutingProvider } from './types';

export const ORS_DEFAULT_BASE = 'https://api.heigit.org/openrouteservice';
export const ORS_MAX_LOOP = 100_000;

interface OrsStep {
  distance: number;
  duration: number;
  type: number;
  instruction: string;
  name?: string;
  way_points: [number, number];
}

interface OrsExtra {
  values: Array<[number, number, number]>;
  summary: ExtraSummary[];
}

interface OrsFeature {
  geometry: { coordinates: number[][] };
  properties: {
    ascent?: number;
    descent?: number;
    summary?: { distance?: number; duration?: number };
    segments?: Array<{ distance: number; duration: number; steps?: OrsStep[] }>;
    extras?: Record<string, OrsExtra>;
  };
}

/** Clé JSON de l'option boucle : la doc récente mentionne « round-trip », l'API historique « round_trip ». */
let roundTripKey: 'round_trip' | 'round-trip' = 'round_trip';

export class OrsProvider implements RoutingProvider {
  readonly name = 'OpenRouteService';
  readonly maxLoopLength = ORS_MAX_LOOP;

  constructor(
    private apiKey: string,
    private baseUrl: string = ORS_DEFAULT_BASE,
  ) {}

  async loop(req: LoopRequest, signal?: AbortSignal): Promise<Route> {
    if (req.length > this.maxLoopLength) {
      throw new RoutingError('too-far', `La boucle est limitée à ${this.maxLoopLength / 1000} km par OpenRouteService.`);
    }
    const body = (key: string) => ({
      coordinates: [[req.start.lon, req.start.lat]],
      options: { [key]: { length: Math.round(req.length), points: req.points, seed: req.seed } },
      ...COMMON,
    });
    let json: unknown;
    try {
      json = await this.post(req.profile, body(roundTripKey), signal);
    } catch (e) {
      // Si l'API refuse le nom du paramètre, on tente l'autre orthographe.
      if (e instanceof RoutingError && e.kind === 'bad-request' && /round/i.test(e.detail ?? '')) {
        roundTripKey = roundTripKey === 'round_trip' ? 'round-trip' : 'round_trip';
        json = await this.post(req.profile, body(roundTripKey), signal);
      } else throw e;
    }
    const route = parseOrsGeojson(json, req.profile);
    route.targetDistance = req.length;
    route.seed = req.seed;
    return route;
  }

  async route(from: LatLon, to: LatLon, profile: Profile, signal?: AbortSignal): Promise<Route> {
    const json = await this.post(
      profile,
      {
        coordinates: [
          [from.lon, from.lat],
          [to.lon, to.lat],
        ],
        ...COMMON,
      },
      signal,
    );
    return parseOrsGeojson(json, profile);
  }

  private async post(profile: Profile, body: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!this.apiKey) throw new RoutingError('no-key', 'Aucune clé OpenRouteService : renseigne-la dans les réglages.');
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v2/directions/${profile}/geojson`, {
        method: 'POST',
        headers: {
          Authorization: this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json, application/geo+json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new RoutingError('network', 'Pas de connexion au serveur d’itinéraires. Vérifie ton réseau puis réessaie.');
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* réponse non JSON */
    }
    if (res.ok) return json;
    throw toRoutingError(res.status, json, text);
  }
}

const COMMON = {
  elevation: true,
  instructions: true,
  language: 'fr',
  units: 'm',
  extra_info: ['waytype', 'surface', 'steepness'],
};

/** Traduit une réponse d'erreur ORS en erreur lisible. */
export function toRoutingError(status: number, json: unknown, text = ''): RoutingError {
  const err = (json as { error?: unknown } | null)?.error;
  const code = typeof err === 'object' && err ? (err as { code?: number }).code : undefined;
  const msg =
    typeof err === 'string' ? err : typeof err === 'object' && err ? String((err as { message?: string }).message ?? '') : text.slice(0, 200);
  if (status === 401 || status === 403) {
    return new RoutingError(
      'invalid-key',
      'Clé OpenRouteService refusée (invalide ou non activée). Vérifie-la dans les réglages.',
      msg,
    );
  }
  if (status === 429) {
    return new RoutingError(
      'quota',
      'Quota OpenRouteService atteint. Patiente une minute (ou jusqu’à demain si le quota journalier est épuisé), puis réessaie.',
      msg,
    );
  }
  if (code === 2010 || code === 2009 || code === 2099) {
    return new RoutingError(
      'no-route',
      'Aucun parcours trouvé depuis ce point. Essaie un point de départ sur une rue ou un chemin, ou une autre distance.',
      msg,
    );
  }
  if (code === 2004) {
    return new RoutingError('too-far', 'Distance trop grande pour le serveur d’itinéraires. Réduis la distance.', msg);
  }
  if (status >= 500) {
    return new RoutingError('server', 'Le serveur d’itinéraires rencontre un problème. Réessaie dans quelques instants.', msg);
  }
  return new RoutingError('bad-request', `Requête refusée par le serveur d’itinéraires${msg ? ` : ${msg}` : '.'}`, msg);
}

/** Convertit une réponse GeoJSON ORS en `Route`. */
export function parseOrsGeojson(json: unknown, profile: Profile): Route {
  const feature = (json as { features?: OrsFeature[] } | null)?.features?.[0];
  if (!feature || !feature.geometry?.coordinates?.length) {
    throw new RoutingError('no-route', 'Aucun parcours trouvé. Essaie une autre distance ou un autre point de départ.');
  }
  const coords: LatLonEle[] = feature.geometry.coordinates.map((c) => ({
    lon: c[0],
    lat: c[1],
    ele: c.length > 2 && isFinite(c[2]) ? c[2] : undefined,
  }));
  const props = feature.properties ?? {};
  const steps: Step[] = [];
  for (const seg of props.segments ?? []) {
    for (const s of seg.steps ?? []) {
      steps.push({
        type: s.type,
        instruction: s.instruction ?? '',
        name: s.name && s.name !== '-' ? s.name : '',
        distance: s.distance ?? 0,
        start: s.way_points?.[0] ?? 0,
        end: s.way_points?.[1] ?? 0,
      });
    }
  }
  const ex = props.extras ?? {};
  const gain = elevationGain(coords);
  const route: Route = {
    coords,
    distance: 0,
    engineDuration: props.summary?.duration ?? 0,
    ascent: Math.round(props.ascent ?? gain.ascent),
    descent: Math.round(props.descent ?? gain.descent),
    steps,
    extras: {
      waytype: (ex.waytypes ?? ex.waytype)?.summary,
      surface: ex.surface?.summary,
      steepness: ex.steepness?.summary,
    },
    profile,
  };
  route.distance = props.summary?.distance ?? prepareRoute(route).total;
  return route;
}
