/** Mise en forme des valeurs affichées (français). */

export type Units = 'metric' | 'imperial';

const MI = 1609.344;
const FT = 0.3048;

const nf = (digits: number) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Distance : « 850 m », « 4,2 km » (ou « 0,5 mi », « 2,6 mi »). */
export function formatDistance(m: number, units: Units = 'metric'): string {
  if (units === 'imperial') {
    const mi = m / MI;
    if (mi < 0.1) return `${Math.round(m / FT / 10) * 10} ft`;
    return `${nf(mi < 10 ? 1 : 0).format(mi)} mi`;
  }
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${nf(m < 100000 ? 1 : 0).format(m / 1000)} km`;
}

/** Distance courte pour le bandeau d'instruction : arrondi plus fin. */
export function formatShortDistance(m: number, units: Units = 'metric'): string {
  if (units === 'imperial') return formatDistance(m, units);
  if (m < 100) return `${Math.max(5, Math.round(m / 5) * 5)} m`;
  return formatDistance(m, units);
}

export function formatElevation(m: number, units: Units = 'metric'): string {
  return units === 'imperial' ? `${Math.round(m / FT)} ft` : `${Math.round(m)} m`;
}

export function formatSpeed(kmh: number, units: Units = 'metric'): string {
  return units === 'imperial' ? `${nf(1).format(kmh / 1.609344)} mph` : `${nf(1).format(kmh)} km/h`;
}

/** Durée : « 45 min », « 1 h 05 », « 3 h ». */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`;
}

/** Chronomètre : « 1:05:09 » ou « 12:30 ». */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

/** Heure : « 14 h 32 ». */
export function formatTimeOfDay(date: Date): string {
  return `${date.getHours()} h ${String(date.getMinutes()).padStart(2, '0')}`;
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Écart à la cible : « +6 % », « −12 % ». */
export function formatDeviation(actual: number, target: number): string {
  if (!target) return '';
  const pct = Math.round(((actual - target) / target) * 100);
  if (pct === 0) return 'pile la cible';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %`;
}
