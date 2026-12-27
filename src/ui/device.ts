/** Fonctions liées à l'appareil : voix, écran allumé, vibration, géolocalisation. */
import type { LatLon } from '../core/geo';

// ---------------------------------------------------------------- Voix
let frVoice: SpeechSynthesisVoice | null = null;
function pickVoice(): void {
  if (!('speechSynthesis' in window)) return;
  const voices = speechSynthesis.getVoices();
  frVoice = voices.find((v) => v.lang === 'fr-FR' && v.localService) ?? voices.find((v) => v.lang?.startsWith('fr')) ?? null;
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

export function speechAvailable(): boolean {
  return 'speechSynthesis' in window;
}

/** Lit un texte à voix haute (fr-FR). Sur iOS, le premier appel doit suivre un geste de l'utilisateur. */
export function speak(text: string): void {
  if (!speechAvailable()) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'fr-FR';
  if (frVoice) u.voice = frVoice;
  u.rate = 1;
  speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  if (speechAvailable()) speechSynthesis.cancel();
}

// ---------------------------------------------------------------- Vibration (absente sur iOS)
export function vibrate(pattern: number | number[]): void {
  if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
}

// ---------------------------------------------------------------- Écran allumé
let lock: WakeLockSentinel | null = null;
let wanted = false;

async function requestLock(): Promise<void> {
  if (!wanted || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => {
      lock = null;
    });
  } catch {
    /* refusé (batterie faible…) : on réessaiera au retour au premier plan */
  }
}

export function wakeLockSupported(): boolean {
  return 'wakeLock' in navigator;
}

export async function keepScreenOn(on: boolean): Promise<void> {
  wanted = on;
  if (on) await requestLock();
  else if (lock) {
    await lock.release().catch(() => undefined);
    lock = null;
  }
}

// La Wake Lock est relâchée quand l'app passe en arrière-plan : on la redemande au retour.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wanted && !lock) void requestLock();
});

// ---------------------------------------------------------------- Stockage
/** Demande au navigateur de ne pas effacer les données de l'app pour gagner de la place. */
export function requestPersistentStorage(): void {
  void navigator.storage?.persist?.().catch(() => undefined);
}

// ---------------------------------------------------------------- Géolocalisation
export class LocationError extends Error {
  constructor(
    public code: 'denied' | 'unavailable' | 'timeout' | 'unsupported',
    message: string,
  ) {
    super(message);
  }
}

export function locationMessage(code: LocationError['code']): string {
  switch (code) {
    case 'denied':
      return 'Accès à la position refusé. Sur iPhone : Réglages › Confidentialité › Service de localisation › Safari : « Lorsque l’app est active ». Tu peux aussi choisir le départ sur la carte ou par adresse.';
    case 'timeout':
      return 'Position GPS introuvable pour l’instant. Mets-toi à découvert et réessaie.';
    case 'unsupported':
      return 'La géolocalisation n’est pas disponible sur cet appareil.';
    default:
      return 'Position indisponible. Vérifie que la localisation est activée.';
  }
}

function toError(e: GeolocationPositionError): LocationError {
  const code = e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable';
  return new LocationError(code, locationMessage(code));
}

export interface Position extends LatLon {
  accuracy: number;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  timestamp: number;
}

function toPos(p: GeolocationPosition): Position {
  return {
    lat: p.coords.latitude,
    lon: p.coords.longitude,
    accuracy: p.coords.accuracy,
    altitude: p.coords.altitude,
    speed: p.coords.speed,
    heading: p.coords.heading,
    timestamp: p.timestamp || Date.now(),
  };
}

export function getPosition(timeout = 15000): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new LocationError('unsupported', locationMessage('unsupported')));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(toPos(p)),
      (e) => reject(toError(e)),
      { enableHighAccuracy: true, timeout, maximumAge: 5000 },
    );
  });
}

export function watchPosition(onPos: (p: Position) => void, onError: (e: LocationError) => void): () => void {
  if (!('geolocation' in navigator)) {
    onError(new LocationError('unsupported', locationMessage('unsupported')));
    return () => undefined;
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onPos(toPos(p)),
    (e) => onError(toError(e)),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

/** État de l'autorisation de localisation, si le navigateur sait le dire. */
export async function locationPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    return (p?.state as 'granted' | 'denied' | 'prompt') ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
