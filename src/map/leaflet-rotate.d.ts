/** Types utilisés de `leaflet-rotate` (l'extension n'en fournit pas). */
import 'leaflet';

declare module 'leaflet' {
  interface MapOptions {
    rotate?: boolean;
    rotateControl?: boolean;
    touchRotate?: boolean;
    pitchDrag?: boolean;
  }
  interface Map {
    getBearing(): number;
    setBearing(degrees: number, options?: { animate?: boolean; duration?: number }): void;
    resetNorth(options?: { animate?: boolean; duration?: number }): this;
  }
}
