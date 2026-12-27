/** Initialisation Leaflet, fonds de carte et styles des tracés. */
import L from 'leaflet';
import 'leaflet-rotate'; // après Leaflet, qu'il complète
import { twistFilter, unrotate } from '../core/bearing';
import type { LatLon, LatLonEle } from '../core/geo';
import type { BaseLayer } from '../storage/settings';

export const ROUTE_COLORS = ['#2563eb', '#db2777', '#ea580c', '#7c3aed', '#059669'];

const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">contributeurs OpenStreetMap</a>';

export const BASE_LAYERS: Record<BaseLayer, { name: string; make: () => L.TileLayer }> = {
  osm: {
    name: 'OpenStreetMap',
    make: () =>
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        crossOrigin: true,
        attribution: OSM_ATTR,
      }),
  },
  cyclosm: {
    name: 'CyclOSM (vélo)',
    make: () =>
      L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', {
        maxZoom: 20,
        subdomains: 'abc',
        crossOrigin: true,
        attribution: `<a href="https://www.cyclosm.org">CyclOSM</a> | Hébergement <a href="https://openstreetmap.fr">OSM France</a> | ${OSM_ATTR}`,
      }),
  },
  topo: {
    name: 'OpenTopoMap (rando)',
    make: () =>
      L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 17,
        subdomains: 'abc',
        crossOrigin: true,
        attribution: `Carte : &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>) | Données : ${OSM_ATTR}, SRTM`,
      }),
  },
};

export const toLL = (p: LatLon): L.LatLngTuple => [p.lat, p.lon];
export const fromLL = (p: L.LatLng): LatLon => ({ lat: p.lat, lon: p.lng });

export class MapView {
  readonly map: L.Map;
  private layers: Record<BaseLayer, L.TileLayer>;
  private userMarker: L.Marker | null = null;
  private accuracyCircle: L.Circle | null = null;
  private startMarker: L.Marker | null = null;
  /** Calque des éléments propres à l'écran courant (tracés…). */
  readonly overlay: L.LayerGroup;
  /** Deux doigts sont posés sur la carte (zoom ou rotation en cours). */
  gesturing = false;

  constructor(el: HTMLElement, base: BaseLayer, onBaseChange: (b: BaseLayer) => void) {
    this.map = L.map(el, {
      zoomControl: false,
      attributionControl: true,
      center: [46.6, 2.4], // France entière en attendant la position
      zoom: 6,
      tapHold: true,
      rotate: true,
      touchRotate: true,
      rotateControl: false, // remplacé par notre boussole
      pitchDrag: false,
    } as L.MapOptions);
    this.setupTwist(el);
    this.map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    this.layers = {
      osm: BASE_LAYERS.osm.make(),
      cyclosm: BASE_LAYERS.cyclosm.make(),
      topo: BASE_LAYERS.topo.make(),
    };
    this.layers[base].addTo(this.map);
    const named: Record<string, L.TileLayer> = {};
    (Object.keys(this.layers) as BaseLayer[]).forEach((k) => (named[BASE_LAYERS[k].name] = this.layers[k]));
    L.control.layers(named, undefined, { position: 'topleft' }).addTo(this.map);
    this.map.on('baselayerchange', (e: L.LayersControlEvent) => {
      const key = (Object.keys(this.layers) as BaseLayer[]).find((k) => this.layers[k] === e.layer);
      if (key) onBaseChange(key);
    });
    this.overlay = L.layerGroup().addTo(this.map);
  }

  /** Rotation à deux doigts : filtre les gestes qui ne sont que des zooms. */
  private setupTwist(el: HTMLElement): void {
    const map = this.map;
    const apply = map.setBearing.bind(map);
    let filter: ((wanted: number) => number | null) | null = null;
    map.setBearing = (degrees, options) => {
      const bearing = filter ? filter(degrees) : degrees;
      if (bearing !== null) apply(bearing, options);
    };
    const onTouch = (e: TouchEvent) => {
      const two = e.touches.length === 2;
      if (two && !this.gesturing) filter = twistFilter(map.getBearing());
      if (!two) filter = null;
      this.gesturing = two;
    };
    // en capture : avant que Leaflet ne traite le geste
    el.addEventListener('touchstart', onTouch, { capture: true, passive: true });
    document.addEventListener('touchend', onTouch, { capture: true, passive: true });
    document.addEventListener('touchcancel', onTouch, { capture: true, passive: true });
  }

  /** Boussole : montre le nord et y ramène la carte. Cachée quand le nord est en haut. */
  attachCompass(button: HTMLElement): void {
    const update = () => {
      const b = this.map.getBearing();
      button.classList.toggle('hidden', b === 0);
      button.style.setProperty('--bearing', `${b}deg`);
    };
    this.map.on('rotate', update);
    button.addEventListener('click', () => this.map.resetNorth());
    update();
  }

  getBearing(): number {
    return this.map.getBearing();
  }

  setBearing(degrees: number): void {
    this.map.setBearing(degrees);
  }

  /** Place `p` à `dy` pixels au-dessus du centre de l'écran, quelle que soit l'orientation. */
  centerOn(p: LatLon, zoom: number, dy: number): void {
    const [ox, oy] = unrotate(0, dy, this.map.getBearing());
    const pt = this.map.project(toLL(p), zoom).add([ox, oy]);
    this.map.setView(this.map.unproject(pt, zoom), zoom, { animate: true });
  }

  setBase(base: BaseLayer): void {
    for (const [k, l] of Object.entries(this.layers)) {
      if (k === base) {
        if (!this.map.hasLayer(l)) l.addTo(this.map);
      } else if (this.map.hasLayer(l)) this.map.removeLayer(l);
    }
  }

  showUser(p: LatLon & { accuracy?: number }): void {
    const ll = toLL(p);
    if (!this.userMarker) {
      this.userMarker = L.marker(ll, {
        icon: L.divIcon({ className: '', html: '<div class="user-dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10] }),
        interactive: false,
        zIndexOffset: 1000,
        keyboard: false,
      }).addTo(this.map);
      this.accuracyCircle = L.circle(ll, { radius: p.accuracy ?? 0, color: '#2563eb', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(this.map);
    } else {
      this.userMarker.setLatLng(ll);
      this.accuracyCircle!.setLatLng(ll);
      this.accuracyCircle!.setRadius(p.accuracy ?? 0);
    }
  }

  showStart(p: LatLon | null): void {
    if (!p) {
      this.startMarker?.remove();
      this.startMarker = null;
      return;
    }
    if (!this.startMarker) {
      this.startMarker = L.marker(toLL(p), {
        icon: L.divIcon({ className: '', html: '<div class="start-pin"></div>', iconSize: [26, 26], iconAnchor: [13, 30] }),
        interactive: false,
        keyboard: false,
      }).addTo(this.map);
    } else this.startMarker.setLatLng(toLL(p));
  }

  polyline(coords: LatLonEle[], style: L.PolylineOptions): L.Polyline {
    return L.polyline(coords.map(toLL), style).addTo(this.overlay);
  }

  clearOverlay(): void {
    this.overlay.clearLayers();
  }

  /** Ajuste la vue sur des points, en tenant compte du panneau du bas. */
  fit(points: LatLon[], bottomPadding = 0, topPadding = 0): void {
    if (!points.length) return;
    const b = L.latLngBounds(points.map(toLL));
    this.map.fitBounds(b, {
      paddingTopLeft: [24, 24 + topPadding],
      paddingBottomRight: [24, 24 + bottomPadding],
      maxZoom: 17,
    });
  }
}

/** Style d'un tracé de proposition. */
export function routeStyle(color: string, selected: boolean): L.PolylineOptions {
  return selected
    ? { color, weight: 7, opacity: 0.95, lineJoin: 'round', lineCap: 'round' }
    : { color, weight: 5, opacity: 0.45, lineJoin: 'round', lineCap: 'round' };
}

/** Contour blanc sous un tracé, pour la lisibilité. */
export const CASING: L.PolylineOptions = { color: '#ffffff', weight: 11, opacity: 0.9, lineJoin: 'round', lineCap: 'round', interactive: false };
