/**
 * Interface commune aux moteurs de calcul d'itinéraire. L'UI ne connaît que
 * cette interface : on pourra brancher GraphHopper, BRouter… sans la modifier.
 */
import type { LatLon } from '../core/geo';
import type { ServerOptions } from '../core/prefs';
import type { Profile, Route } from '../core/route';

export interface LoopRequest {
  start: LatLon;
  profile: Profile;
  /** Longueur visée (m). */
  length: number;
  /** Nombre de points intermédiaires (forme de la boucle). */
  points: number;
  seed: number;
  /** Préférences transmises au moteur (pondérations, éléments à éviter). */
  options?: ServerOptions;
}

export interface RoutingProvider {
  readonly name: string;
  /** Longueur maximale d'une boucle acceptée par le moteur (m). */
  readonly maxLoopLength: number;
  loop(req: LoopRequest, signal?: AbortSignal): Promise<Route>;
  /** Itinéraire simple d'un point à un autre (retour au parcours, fin de boucle). */
  route(from: LatLon, to: LatLon, profile: Profile, signal?: AbortSignal): Promise<Route>;
}
