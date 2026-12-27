/** Rotation de la carte avec deux doigts. Fonctions pures (angles en degrés). */

/** Ramène un angle dans ]-180, 180]. */
export function wrap180(deg: number): number {
  const a = ((deg % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
}

/** Rotation des doigts à partir de laquelle la carte se met à tourner. */
export const TWIST_THRESHOLD = 10;
/** La carte se recale sur le nord quand elle en est à moins de cet angle. */
export const NORTH_MAGNET = 5;

/**
 * Filtre d'un geste à deux doigts : un simple zoom ne doit pas faire tourner la
 * carte. Elle ne tourne qu'au-delà de `TWIST_THRESHOLD`, sans à-coup, et se
 * recale sur le nord quand elle en est proche.
 *
 * @param start orientation de la carte au début du geste
 * @returns fonction donnant l'orientation à appliquer, ou `null` s'il ne faut pas tourner
 */
export function twistFilter(start: number): (wanted: number) => number | null {
  let slack: number | null = null;
  return (wanted) => {
    const delta = wrap180(wanted - start);
    if (slack === null) {
      if (Math.abs(delta) < TWIST_THRESHOLD) return null;
      slack = Math.sign(delta) * TWIST_THRESHOLD;
    }
    const bearing = wrap180(start + delta - slack);
    return Math.abs(bearing) < NORTH_MAGNET ? 0 : bearing;
  };
}

/** Convertit un décalage à l'écran en décalage sur la carte non tournée. */
export function unrotate(x: number, y: number, bearing: number): [number, number] {
  const a = (-bearing * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}
