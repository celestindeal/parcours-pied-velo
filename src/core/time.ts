/** Estimation des durées. Fonctions pures. */
import { activityOf, type Profile } from './route';

export interface Speeds {
  /** km/h */
  walk: number;
  hike: number;
  bikeCity: number;
  bikeRoad: number;
  bikeMtb: number;
  bikeElectric: number;
}

export const DEFAULT_SPEEDS: Speeds = {
  walk: 4.5,
  hike: 4.5,
  bikeCity: 15,
  bikeRoad: 22,
  bikeMtb: 12,
  bikeElectric: 20,
};

/** Vitesse de base (km/h) pour un profil. */
export function baseSpeed(profile: Profile, speeds: Speeds = DEFAULT_SPEEDS): number {
  switch (profile) {
    case 'foot-walking':
      return speeds.walk;
    case 'foot-hiking':
      return speeds.hike;
    case 'cycling-regular':
      return speeds.bikeCity;
    case 'cycling-road':
      return speeds.bikeRoad;
    case 'cycling-mountain':
      return speeds.bikeMtb;
    case 'cycling-electric':
      return speeds.bikeElectric;
  }
}

/**
 * Pénalité de dénivelé (s).
 * - Marche : règle de Naismith, +1 h par 600 m de D+.
 * - Vélo : +1 min par 10 m de D+.
 */
export function climbPenalty(profile: Profile, ascent: number): number {
  if (ascent <= 0) return 0;
  return activityOf(profile) === 'walk' ? (ascent / 600) * 3600 : (ascent / 10) * 60;
}

/** Durée estimée (s) d'un parcours, avant le départ. */
export function estimateDuration(
  profile: Profile,
  distanceM: number,
  ascentM: number,
  speeds: Speeds = DEFAULT_SPEEDS,
): number {
  const v = baseSpeed(profile, speeds) / 3.6; // m/s
  return distanceM / v + climbPenalty(profile, ascentM);
}

/**
 * Vitesse utilisée pendant la navigation : elle glisse progressivement de la
 * vitesse théorique vers la vitesse réelle de l'utilisateur, à mesure que le
 * temps en mouvement augmente (poids plein au bout de `fullAfter` secondes).
 */
export function blendedSpeed(
  theoreticalKmh: number,
  actualKmh: number | null,
  movingSeconds: number,
  fullAfter = 900,
): number {
  if (actualKmh === null || !isFinite(actualKmh) || actualKmh <= 0.5) return theoreticalKmh;
  const w = Math.max(0, Math.min(1, movingSeconds / fullAfter)) * 0.85;
  return (1 - w) * theoreticalKmh + w * actualKmh;
}

/** Temps restant (s) d'après la distance et le D+ restants. */
export function remainingTime(
  profile: Profile,
  remainingDistanceM: number,
  remainingAscentM: number,
  speedKmh: number,
): number {
  const v = Math.max(0.5, speedKmh) / 3.6;
  return remainingDistanceM / v + climbPenalty(profile, remainingAscentM);
}

/** Échantillon pour la moyenne mobile de vitesse en mouvement. */
export interface MovingSample {
  /** horodatage (ms) */
  t: number;
  /** distance parcourue depuis l'échantillon précédent (m) */
  d: number;
  /** durée depuis l'échantillon précédent (s) */
  dt: number;
}

/**
 * Vitesse moyenne réelle (km/h) sur la fenêtre `windowS` (5 min par défaut),
 * en ne gardant que les échantillons « en mouvement » (pauses exclues).
 */
export function rollingMovingSpeed(samples: MovingSample[], now: number, windowS = 300): number | null {
  let d = 0;
  let dt = 0;
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    if (now - s.t > windowS * 1000) break;
    d += s.d;
    dt += s.dt;
  }
  if (dt < 20) return null; // pas assez de données
  return (d / dt) * 3.6;
}
