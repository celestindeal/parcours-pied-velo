/**
 * Moteur de navigation : machine à états pure. L'UI lui passe chaque position
 * GPS et récupère le nouvel état + des événements (annonces vocales, hors
 * parcours, arrivée). Aucune dépendance au navigateur : testable avec Vitest.
 */
import { haversine } from './geo';
import { nextStep, spokenDistance, lowerFirst, type UpcomingStep } from './instructions';
import { projectOnRoute } from './projection';
import type { PreparedRoute } from './route';
import type { MovingSample } from './time';

export interface Fix {
  lat: number;
  lon: number;
  /** Précision horizontale (m). */
  accuracy: number;
  /** Altitude (m), si fournie. */
  altitude?: number | null;
  /** Vitesse instantanée fournie par le GPS (m/s), si disponible. */
  speed?: number | null;
  /** Horodatage (ms). */
  timestamp: number;
}

export interface TrackPoint {
  lat: number;
  lon: number;
  ele?: number;
  t: number;
}

export interface NavOptions {
  /** Précision au-delà de laquelle une position est ignorée (m). */
  maxAccuracy: number;
  /** Vitesse au-delà de laquelle un saut de position est jugé aberrant (km/h). */
  maxSpeedKmh: number;
  /** Distance au tracé au-delà de laquelle on est « hors parcours » (m). */
  offRouteDistance: number;
  /** Durée hors du tracé avant l'alerte (ms). */
  offRouteDelay: number;
  autoPause: boolean;
  /** Durée sous 1 km/h avant la pause automatique (ms). */
  autoPauseDelay: number;
  /** Distances d'annonce des manœuvres (m). */
  announceFar: number;
  announceNear: number;
}

export const DEFAULT_NAV_OPTIONS: NavOptions = {
  maxAccuracy: 50,
  maxSpeedKmh: 90,
  offRouteDistance: 40,
  offRouteDelay: 10_000,
  autoPause: false,
  autoPauseDelay: 30_000,
  announceFar: 150,
  announceNear: 30,
};

/** Durée sans position à partir de laquelle on parle de coupure du GPS (s). */
const GAP_SECONDS = 60;

export interface NavState {
  /** Progression le long du tracé courant (m). */
  along: number;
  /** Distance au tracé (m). */
  offset: number;
  /** Depuis quand on est à plus de `offRouteDistance` du tracé. */
  awaySince: number | null;
  offRoute: boolean;
  lastFix: Fix | null;
  /** Vitesse actuelle (km/h). */
  speedKmh: number;
  track: TrackPoint[];
  trackDistance: number;
  /** Temps en mouvement, hors pauses (s). */
  movingTime: number;
  samples: MovingSample[];
  manualPause: boolean;
  autoPaused: boolean;
  slowSince: number | null;
  /** Clés des annonces déjà faites (ex. « 4-far »). */
  announced: string[];
  arrived: boolean;
  /** D+ réellement grimpé (m), d'après les altitudes GPS. */
  climbed: number;
  lastEle: number | null;
}

export type NavEvent =
  | { kind: 'announce'; text: string }
  | { kind: 'offRoute' }
  | { kind: 'backOnRoute' }
  | { kind: 'arrived' }
  | { kind: 'autoPause' }
  | { kind: 'autoResume' }
  | { kind: 'rejected'; reason: 'accuracy' | 'jump' };

export function initialNavState(): NavState {
  return {
    along: 0,
    offset: 0,
    awaySince: null,
    offRoute: false,
    lastFix: null,
    speedKmh: 0,
    track: [],
    trackDistance: 0,
    movingTime: 0,
    samples: [],
    manualPause: false,
    autoPaused: false,
    slowSince: null,
    announced: [],
    arrived: false,
    climbed: 0,
    lastEle: null,
  };
}

/** Filtre simple : précision trop mauvaise ou saut de position impossible. */
export function checkFix(prev: Fix | null, fix: Fix, o: Pick<NavOptions, 'maxAccuracy' | 'maxSpeedKmh'>): 'ok' | 'accuracy' | 'jump' {
  if (!isFinite(fix.accuracy) || fix.accuracy > o.maxAccuracy) return 'accuracy';
  if (prev) {
    const dt = (fix.timestamp - prev.timestamp) / 1000;
    const d = haversine(prev, fix);
    // on tolère l'incertitude cumulée des deux positions
    const excess = d - (fix.accuracy + prev.accuracy);
    if (dt > 0 && excess > 0 && (excess / dt) * 3.6 > o.maxSpeedKmh) return 'jump';
  }
  return 'ok';
}

export function isPaused(s: NavState): boolean {
  return s.manualPause || s.autoPaused;
}

/** Traite une nouvelle position. Renvoie un nouvel état (l'ancien n'est pas modifié). */
export function updateNavigation(
  prev: NavState,
  pr: PreparedRoute,
  fix: Fix,
  options: Partial<NavOptions> = {},
): { state: NavState; events: NavEvent[] } {
  const o = { ...DEFAULT_NAV_OPTIONS, ...options };
  const events: NavEvent[] = [];
  const check = checkFix(prev.lastFix, fix, o);
  if (check !== 'ok') {
    events.push({ kind: 'rejected', reason: check });
    return { state: prev, events };
  }

  const s: NavState = {
    ...prev,
    track: prev.track,
    samples: prev.samples,
    announced: prev.announced,
  };

  // --- Vitesse et mouvement ------------------------------------------------
  const last = prev.lastFix;
  const dt = last ? Math.max(0, (fix.timestamp - last.timestamp) / 1000) : 0;
  const d = last ? haversine(last, fix) : 0;
  const computed = dt > 0 ? (d / dt) * 3.6 : 0;
  const gps = fix.speed !== undefined && fix.speed !== null && fix.speed >= 0 ? fix.speed * 3.6 : null;
  s.speedKmh = gps ?? computed;
  // Après une coupure (app en arrière-plan), la vitesse instantanée ne dit rien du
  // trajet fait entre-temps : on regarde aussi la distance entre les deux positions.
  const moving = s.speedKmh >= 1 || (dt > GAP_SECONDS && computed >= 1);

  // Pause automatique (< 1 km/h pendant 30 s)
  if (o.autoPause && !prev.manualPause) {
    if (!moving) {
      s.slowSince = prev.slowSince ?? fix.timestamp;
      if (!prev.autoPaused && fix.timestamp - s.slowSince >= o.autoPauseDelay) {
        s.autoPaused = true;
        events.push({ kind: 'autoPause' });
      }
    } else {
      s.slowSince = null;
      if (prev.autoPaused && s.speedKmh >= 2) {
        s.autoPaused = false;
        events.push({ kind: 'autoResume' });
      }
    }
  }

  if (last && !isPaused(s)) {
    s.movingTime = prev.movingTime + dt;
    if (moving) {
      s.trackDistance = prev.trackDistance + d;
      s.samples = prev.samples.concat({ t: fix.timestamp, d, dt });
      if (s.samples.length > 600) s.samples = s.samples.slice(-600);
    }
  }

  // Altitude : D+ réel (seuil de 3 m pour limiter le bruit GPS)
  if (fix.altitude !== undefined && fix.altitude !== null && isFinite(fix.altitude)) {
    if (s.lastEle === null) s.lastEle = fix.altitude;
    else if (Math.abs(fix.altitude - s.lastEle) >= 3) {
      if (!isPaused(s) && fix.altitude > s.lastEle) s.climbed = prev.climbed + (fix.altitude - s.lastEle);
      s.lastEle = fix.altitude;
    }
  }

  if (!isPaused(s)) {
    s.track = prev.track.concat({
      lat: fix.lat,
      lon: fix.lon,
      ele: fix.altitude ?? undefined,
      t: fix.timestamp,
    });
  }
  s.lastFix = fix;

  // --- Projection sur le tracé ---------------------------------------------
  const proj = projectOnRoute(pr, fix, prev.along, { onRouteThreshold: o.offRouteDistance });
  s.offset = proj.offset;
  // la progression n'avance que si l'on est sur le tracé
  if (proj.offset <= o.offRouteDistance) s.along = Math.max(proj.along, prev.along - 30);

  // --- Hors parcours (> 40 m pendant > 10 s) --------------------------------
  if (proj.offset > o.offRouteDistance) {
    s.awaySince = prev.awaySince ?? fix.timestamp;
    if (!prev.offRoute && fix.timestamp - s.awaySince >= o.offRouteDelay) {
      s.offRoute = true;
      events.push({ kind: 'offRoute' });
    }
  } else {
    s.awaySince = null;
    if (prev.offRoute) {
      s.offRoute = false;
      events.push({ kind: 'backOnRoute' });
    }
  }

  // --- Arrivée ---------------------------------------------------------------
  const remaining = pr.total - s.along;
  if (!prev.arrived && remaining <= 25 && s.along >= pr.total * 0.5) {
    s.arrived = true;
    events.push({ kind: 'arrived' });
    events.push({ kind: 'announce', text: 'Arrivée au point de départ. Bravo !' });
  }

  // --- Annonces des manœuvres -------------------------------------------------
  if (!s.offRoute && !s.arrived) {
    const up = nextStep(pr, s.along);
    if (up) {
      const text = announcementFor(up, o, s.announced);
      if (text) {
        s.announced = s.announced.concat(text.key);
        events.push({ kind: 'announce', text: text.text });
      }
    }
  }

  return { state: s, events };
}

function announcementFor(
  up: UpcomingStep,
  o: NavOptions,
  done: string[],
): { key: string; text: string } | null {
  const instr = up.step.type === 10 ? 'arrivée au point de départ' : lowerFirst(up.step.instruction);
  const nearKey = `${up.index}-near`;
  const farKey = `${up.index}-far`;
  if (up.distance <= o.announceNear) {
    if (done.includes(nearKey)) return null;
    return { key: nearKey, text: up.step.type === 10 ? 'Vous arrivez au point de départ.' : capitalize(instr) };
  }
  if (up.distance <= o.announceFar && up.distance > o.announceNear + 20) {
    if (done.includes(farKey) || done.includes(nearKey)) return null;
    return { key: farKey, text: `Dans ${spokenDistance(up.distance)}, ${instr}` };
  }
  return null;
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * Bascule sur un nouveau tracé (retour au parcours, fin de boucle recalculée) :
 * on repart de zéro sur ce tracé en conservant la trace, les temps et les distances.
 */
export function resetForNewRoute(s: NavState): NavState {
  return { ...s, along: 0, offset: 0, awaySince: null, offRoute: false, announced: [], arrived: false };
}

/** D+ restant (m) à partir de la progression `along`. */
export function remainingAscent(pr: PreparedRoute, along: number): number {
  const { cum, ascentFrom } = pr;
  let i = 0;
  while (i < cum.length - 1 && cum[i] < along) i++;
  return Math.round(ascentFrom[i] ?? 0);
}

/** Vitesse moyenne (km/h) hors pauses. */
export function averageSpeed(s: NavState): number {
  return s.movingTime > 0 ? (s.trackDistance / s.movingTime) * 3.6 : 0;
}
