/** Instructions de guidage : flèches, prochaine manœuvre, textes. */
import type { PreparedRoute, Step } from './route';

/** Flèche associée à un code de manœuvre ORS. */
export function arrowFor(type: number): string {
  switch (type) {
    case 0:
      return '←'; // gauche
    case 1:
      return '→'; // droite
    case 2:
      return '↰'; // franchement à gauche
    case 3:
      return '↱'; // franchement à droite
    case 4:
      return '↖'; // légèrement à gauche
    case 5:
      return '↗'; // légèrement à droite
    case 6:
      return '↑'; // tout droit
    case 7:
    case 8:
      return '⟳'; // rond-point
    case 9:
      return '⤸'; // demi-tour
    case 10:
      return '🏁'; // arrivée
    case 11:
      return '↑'; // départ
    case 12:
      return '↖'; // serrer à gauche
    case 13:
      return '↗'; // serrer à droite
    default:
      return '↑';
  }
}

export interface UpcomingStep {
  step: Step;
  index: number;
  /** Distance avant la manœuvre (m). */
  distance: number;
}

/**
 * Prochaine instruction : première étape dont le point de manœuvre est situé
 * après la position projetée (`along`). On ignore l'étape « départ ».
 */
export function nextStep(pr: PreparedRoute, along: number, epsilon = 3): UpcomingStep | null {
  const steps = pr.route.steps;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.type === 11) continue;
    const at = s.type === 10 ? pr.total : pr.cum[Math.min(s.start, pr.cum.length - 1)];
    if (at > along + epsilon) return { step: s, index: i, distance: at - along };
  }
  return null;
}

/** Arrondi « parlé » d'une distance : 10 m en dessous de 200 m, 50 m au-delà. */
export function roundSpoken(m: number): number {
  if (m < 200) return Math.max(10, Math.round(m / 10) * 10);
  if (m < 1000) return Math.round(m / 50) * 50;
  return Math.round(m / 100) * 100;
}

export function spokenDistance(m: number): string {
  const r = roundSpoken(m);
  if (r >= 1000) {
    const km = (r / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
    return `${km} kilomètre${r >= 2000 ? 's' : ''}`;
  }
  return `${r} mètres`;
}

/** Met la première lettre de l'instruction en minuscule pour l'insérer dans une phrase. */
export function lowerFirst(s: string): string {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** Texte affiché dans le bandeau : « Dans 120 m, tournez à droite sur … ». */
export function bannerText(up: UpcomingStep, formatDistance: (m: number) => string): string {
  if (up.step.type === 10) return `Dans ${formatDistance(up.distance)}, arrivée`;
  return `Dans ${formatDistance(up.distance)}, ${lowerFirst(up.step.instruction)}`;
}
