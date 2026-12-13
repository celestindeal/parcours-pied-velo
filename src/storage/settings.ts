/** Réglages de l'utilisateur, stockés dans le localStorage du téléphone. */
import type { Units } from '../core/format';
import { DEFAULT_SPEEDS, type Speeds } from '../core/time';
import type { Activity, Profile } from '../core/route';
import { DEFAULT_PREFS, normalizePrefs, type RoutePrefs } from '../core/prefs';
import { ORS_DEFAULT_BASE } from '../routing/ors';

export type BaseLayer = 'osm' | 'cyclosm' | 'topo';

export interface Settings {
  orsKey: string;
  orsBase: string;
  speeds: Speeds;
  units: Units;
  voice: boolean;
  autoPause: boolean;
  baseLayer: BaseLayer;
  /** Derniers choix de planification, pour les retrouver au prochain lancement. */
  lastActivity: Activity;
  lastProfile: Record<Activity, Profile>;
  lastDistance: Record<Activity, number>;
  /** Préférences de parcours (voies, sol, dénivelé…), par activité. */
  prefs: Record<Activity, RoutePrefs>;
}

const KEY = 'boucles.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  orsKey: '',
  orsBase: ORS_DEFAULT_BASE,
  speeds: { ...DEFAULT_SPEEDS },
  units: 'metric',
  voice: true,
  autoPause: false,
  baseLayer: 'osm',
  lastActivity: 'walk',
  lastProfile: { walk: 'foot-walking', bike: 'cycling-regular' },
  lastDistance: { walk: 5, bike: 25 },
  prefs: { walk: { ...DEFAULT_PREFS }, bike: { ...DEFAULT_PREFS } },
};

let current: Settings | null = null;
const listeners = new Set<(s: Settings) => void>();

export function getSettings(): Settings {
  if (current) return current;
  let stored: Partial<Settings> = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
  } catch {
    stored = {};
  }
  current = {
    ...DEFAULT_SETTINGS,
    ...stored,
    speeds: { ...DEFAULT_SETTINGS.speeds, ...(stored.speeds ?? {}) },
    lastProfile: { ...DEFAULT_SETTINGS.lastProfile, ...(stored.lastProfile ?? {}) },
    lastDistance: { ...DEFAULT_SETTINGS.lastDistance, ...(stored.lastDistance ?? {}) },
    prefs: { walk: normalizePrefs(stored.prefs?.walk), bike: normalizePrefs(stored.prefs?.bike) },
  };
  // migration : l'ancienne adresse ORS est fermée depuis novembre 2026
  if (!current.orsBase || current.orsBase.includes('api.openrouteservice.org')) current.orsBase = ORS_DEFAULT_BASE;
  return current;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  current = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* stockage plein ou navigation privée */
  }
  listeners.forEach((l) => l(current!));
  return current;
}

export function onSettingsChange(l: (s: Settings) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function resetSettings(): void {
  localStorage.removeItem(KEY);
  current = null;
}
