/** Contexte partagé entre les écrans et navigation de l'un à l'autre. */
import type { LatLon } from '../core/geo';
import type { RoutePrefs } from '../core/prefs';
import type { Profile, Route } from '../core/route';
import type { ActiveSession } from '../core/session';
import { MapView } from '../map/map';
import { OrsProvider } from '../routing/ors';
import type { RoutingProvider } from '../routing/types';
import type { Outing } from '../storage/library';
import { getSettings, updateSettings } from '../storage/settings';
import { $, clearActions, trackSheetHeight } from './dom';
import type { Position } from './device';

export interface Start extends LatLon {
  label: string;
  kind: 'gps' | 'search' | 'map';
}

export type Screen =
  | { name: 'plan' }
  | { name: 'results' }
  | { name: 'nav'; route: Route; resume?: ActiveSession }
  | { name: 'summary'; outing: Outing; justFinished: boolean }
  | { name: 'library'; tab?: 'favorites' | 'history' | 'settings'; firstRun?: boolean };

export interface Ctx {
  view: MapView;
  start: Start | null;
  lastPosition: Position | null;
  routes: Route[];
  selected: number;
  nextSeed: number;
  request: { profile: Profile; length: number; prefs: RoutePrefs } | null;
  go(screen: Screen): void;
  provider(): RoutingProvider;
}

type Mount = (ctx: Ctx, screen: Screen) => (() => void) | void;

export function createApp(screens: Record<Screen['name'], Mount>): Ctx {
  const settings = getSettings();
  const view = new MapView($('map'), settings.baseLayer, (b) => updateSettings({ baseLayer: b }));
  view.attachCompass($('compass'));
  trackSheetHeight();
  let unmount: (() => void) | void = undefined;

  const ctx: Ctx = {
    view,
    start: null,
    lastPosition: null,
    routes: [],
    selected: 0,
    nextSeed: Math.floor(Math.random() * 1000),
    request: null,
    go(screen) {
      if (unmount) {
        const u = unmount;
        unmount = undefined;
        u();
      }
      clearActions();
      for (const id of ['top', 'fab', 'sheet', 'page']) $(id).innerHTML = '';
      $('sheet').className = '';
      view.clearOverlay();
      view.setBearing(0);
      unmount = screens[screen.name](ctx, screen);
      // le panneau du bas change de taille : Leaflet doit le savoir
      requestAnimationFrame(() => view.map.invalidateSize());
    },
    provider() {
      const s = getSettings();
      return new OrsProvider(s.orsKey.trim(), s.orsBase);
    },
  };
  return ctx;
}
