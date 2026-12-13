/**
 * Recherche d'adresse : ORS (Pelias, même clé) puis Nominatim en repli.
 * Nominatim impose au plus 1 requête par seconde : on espace les appels.
 */
import type { LatLon } from '../core/geo';

export interface Place extends LatLon {
  label: string;
  detail?: string;
}

export const ORS_GEOCODE_BASE = 'https://api.heigit.org/pelias/v1';

let lastNominatim = 0;
let orsDisabled = false;

async function orsAutocomplete(text: string, key: string, focus: LatLon | null, signal?: AbortSignal): Promise<Place[]> {
  const p = new URLSearchParams({ text, size: '6', lang: 'fr' });
  if (focus) {
    p.set('focus.point.lat', focus.lat.toFixed(4));
    p.set('focus.point.lon', focus.lon.toFixed(4));
  }
  const res = await fetch(`${ORS_GEOCODE_BASE}/autocomplete?${p}`, { headers: { Authorization: key }, signal });
  if (res.status === 401 || res.status === 403) {
    orsDisabled = true; // clé sans accès au géocodeur : on passe sur Nominatim
    throw new Error('ors-forbidden');
  }
  if (!res.ok) throw new Error(`ors-${res.status}`);
  const json = (await res.json()) as {
    features?: Array<{ geometry: { coordinates: [number, number] }; properties: { label?: string; name?: string; locality?: string; region?: string } }>;
  };
  return (json.features ?? []).map((f) => ({
    lon: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    label: f.properties.name ?? f.properties.label ?? '',
    detail: [f.properties.locality, f.properties.region].filter(Boolean).join(', ') || f.properties.label,
  }));
}

async function nominatim(text: string, focus: LatLon | null, signal?: AbortSignal): Promise<Place[]> {
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  lastNominatim = Date.now();
  const p = new URLSearchParams({ q: text, format: 'jsonv2', limit: '6', 'accept-language': 'fr', addressdetails: '0' });
  if (focus) {
    // on favorise les résultats autour de la position (sans exclure les autres)
    const d = 0.5;
    p.set('viewbox', `${focus.lon - d},${focus.lat + d},${focus.lon + d},${focus.lat - d}`);
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { signal });
  if (!res.ok) throw new Error(`nominatim-${res.status}`);
  const json = (await res.json()) as Array<{ lat: string; lon: string; display_name: string; name?: string }>;
  return json.map((r) => {
    const parts = r.display_name.split(', ');
    return {
      lat: parseFloat(r.lat),
      lon: parseFloat(r.lon),
      label: r.name || parts[0],
      detail: parts.slice(1, 4).join(', '),
    };
  });
}

/** Recherche d'adresse : ORS si une clé est disponible, sinon (ou en cas d'échec) Nominatim. */
export async function searchPlaces(text: string, key: string, focus: LatLon | null, signal?: AbortSignal): Promise<Place[]> {
  const q = text.trim();
  if (q.length < 3) return [];
  if (key && !orsDisabled) {
    try {
      const r = await orsAutocomplete(q, key, focus, signal);
      if (r.length) return r;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
    }
  }
  return nominatim(q, focus, signal);
}

/** Debounce simple. */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
