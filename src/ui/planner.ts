/** Écran 1 : planification (départ, activité, distance). */
import type L from 'leaflet';
import {
  CLIMB_LABELS,
  DEFAULT_PREFS,
  hasRankingPrefs,
  prefsSummary,
  SURFACE_LABELS,
  WAY_LABELS,
  type RoutePrefs,
} from '../core/prefs';
import { PROFILES, profileLabel, type Activity, type Profile } from '../core/route';
import { fromLL } from '../map/map';
import { debounce, searchPlaces, type Place } from '../geocoding/geocoder';
import { RoutingError, userMessage } from '../routing/errors';
import { getSettings, updateSettings } from '../storage/settings';
import type { Ctx } from './app';
import { getPosition, locationPermission, LocationError } from './device';
import { $, dialog, esc, onActions, qs, toast } from './dom';
import { CANDIDATES_WITH_PREFS, generateForPrefs } from './generate';

const RANGES: Record<Activity, { min: number; max: number; step: number }> = {
  walk: { min: 1, max: 30, step: 0.5 },
  // le cahier des charges prévoyait 120 km, mais l'API ORS limite les boucles à 100 km
  bike: { min: 5, max: 100, step: 1 },
};

let autoLocated = false;

export function mountPlanner(ctx: Ctx): () => void {
  const s = getSettings();
  let activity: Activity = s.lastActivity;
  let profile: Profile = s.lastProfile[activity];
  let distance = s.lastDistance[activity];
  let prefs: RoutePrefs = { ...s.prefs[activity] };
  let busy = false;
  const abort = new AbortController();

  $('fab').innerHTML = `
    <button class="round" data-action="library" aria-label="Mes parcours et réglages">☰</button>
    <button class="round" data-action="center" aria-label="Centrer sur ma position">◎</button>`;

  const sheet = $('sheet');
  sheet.innerHTML = `
    <div class="row">
      <button data-action="locate">📍 Ma position</button>
      <div class="search-wrap grow">
        <input type="search" id="search" placeholder="Rechercher une adresse…" autocomplete="off" enterkeyhint="search" aria-label="Adresse de départ">
      </div>
    </div>
    <ul class="suggestions" id="suggest"></ul>
    <div class="start-line" id="start-line"></div>
    <div class="activity">
      <button data-action="activity" data-v="walk">🚶 Marche</button>
      <button data-action="activity" data-v="bike">🚴 Vélo</button>
    </div>
    <details class="subtype" id="subtype"><summary id="subtype-sum"></summary><div class="chips" id="chips"></div></details>
    <details class="subtype" id="prefs-box"><summary id="prefs-sum"></summary><div id="prefs"></div></details>
    <div class="distance">
      <input type="range" id="dist-range" aria-label="Distance">
      <input type="number" id="dist-num" inputmode="decimal" aria-label="Distance en km">
      <span>km</span>
    </div>
    <button class="primary" data-action="generate" id="generate" style="width:100%">Générer des parcours</button>`;

  const range = qs<HTMLInputElement>(sheet, '#dist-range');
  const num = qs<HTMLInputElement>(sheet, '#dist-num');
  const search = qs<HTMLInputElement>(sheet, '#search');
  const suggest = qs(sheet, '#suggest');

  function renderStart(): void {
    const line = qs(sheet, '#start-line');
    if (!ctx.start) {
      line.innerHTML = `<span class="muted">Choisis un départ : ta position, une adresse, ou <b>appui long sur la carte</b>.</span>`;
    } else {
      const acc = ctx.start.kind === 'gps' && ctx.lastPosition ? ` <span class="muted small">(±${Math.round(ctx.lastPosition.accuracy)} m)</span>` : '';
      line.innerHTML = `Départ : <b>${esc(ctx.start.label)}</b>${acc}`;
    }
    ctx.view.showStart(ctx.start);
  }

  function renderActivity(): void {
    sheet.querySelectorAll<HTMLElement>('[data-action="activity"]').forEach((b) => b.classList.toggle('on', b.dataset.v === activity));
    qs(sheet, '#subtype-sum').textContent = `Type : ${profileLabel(profile)} ▾`;
    qs(sheet, '#chips').innerHTML = PROFILES[activity]
      .map((p) => `<button data-action="profile" data-v="${p.id}" class="${p.id === profile ? 'on' : ''}">${esc(p.label)}</button>`)
      .join('');
    const r = RANGES[activity];
    range.min = num.min = String(r.min);
    range.max = num.max = String(r.max);
    range.step = num.step = String(r.step);
    distance = Math.min(r.max, Math.max(r.min, distance));
    range.value = num.value = String(distance);
    renderPrefs();
  }

  function chipGroup<K extends 'ways' | 'surface' | 'climb'>(title: string, key: K, labels: Record<RoutePrefs[K], string>): string {
    const buttons = (Object.keys(labels) as RoutePrefs[K][])
      .map((v) => `<button data-action="pref" data-k="${key}" data-v="${v}" class="${prefs[key] === v ? 'on' : ''}">${esc(labels[v])}</button>`)
      .join('');
    return `<div class="pref-row"><span class="pref-title">${title}</span><div class="chips">${buttons}</div></div>`;
  }

  function renderPrefs(): void {
    const summary = prefsSummary(prefs);
    qs(sheet, '#prefs-sum').innerHTML = `Préférences : <b class="${summary === 'aucune' ? '' : 'pref-on'}">${esc(summary)}</b>&nbsp;▾`;
    const toggle = (k: 'green' | 'quiet' | 'avoidSteps', label: string) =>
      `<button data-action="toggle" data-k="${k}" class="${prefs[k] ? 'on' : ''}" aria-pressed="${prefs[k]}">${label}</button>`;
    const hints: string[] = [];
    if (activity === 'bike' && prefs.surface === 'natural' && profile !== 'cycling-mountain') {
      hints.push('Astuce : le type « VTT » emprunte beaucoup plus de chemins de terre.');
    }
    if (activity === 'bike' && prefs.green) hints.push('À vélo, la nature est estimée d’après les chemins et le sol (pas de donnée « verdure »).');
    if (hasRankingPrefs(prefs)) {
      hints.push(`L’app calcule ${CANDIDATES_WITH_PREFS} boucles et garde les 3 qui correspondent le mieux (le calcul est un peu plus long).`);
    }
    qs(sheet, '#prefs').innerHTML = `
      ${chipGroup('Voies', 'ways', WAY_LABELS)}
      ${chipGroup('Sol', 'surface', SURFACE_LABELS)}
      ${chipGroup('Dénivelé', 'climb', CLIMB_LABELS)}
      <div class="chips">
        ${toggle('green', '🌳 Nature / forêt')}
        ${toggle('quiet', '🤫 Calme')}
        ${toggle('avoidSteps', 'Sans escaliers')}
        ${summary !== 'aucune' ? '<button class="ghost" data-action="pref-reset">Tout effacer</button>' : ''}
      </div>
      ${hints.map((h) => `<p class="muted small pref-hint">${esc(h)}</p>`).join('')}`;
  }

  function setPrefs(p: RoutePrefs): void {
    prefs = p;
    updateSettings({ prefs: { ...getSettings().prefs, [activity]: prefs } });
    renderPrefs();
  }

  function setDistance(v: number): void {
    const r = RANGES[activity];
    if (!isFinite(v)) return;
    distance = Math.min(r.max, Math.max(r.min, Math.round(v / r.step) * r.step));
    range.value = String(distance);
    updateSettings({ lastDistance: { ...getSettings().lastDistance, [activity]: distance } });
  }

  async function locate(silent = false): Promise<void> {
    const btn = qs<HTMLButtonElement>(sheet, '[data-action="locate"]');
    btn.innerHTML = '<span class="spinner"></span> Position…';
    try {
      const p = await getPosition();
      ctx.lastPosition = p;
      ctx.start = { lat: p.lat, lon: p.lon, label: 'Ma position', kind: 'gps' };
      ctx.view.showUser(p);
      ctx.view.map.setView([p.lat, p.lon], Math.max(ctx.view.map.getZoom(), 15));
      renderStart();
      if (p.accuracy > 100) toast(`Position imprécise (±${Math.round(p.accuracy)} m). Tu peux ajuster le départ par appui long sur la carte.`);
    } catch (e) {
      if (!silent) toast(e instanceof LocationError ? e.message : 'Position indisponible.', 'error');
    } finally {
      if (document.body.contains(btn)) btn.textContent = '📍 Ma position';
    }
  }

  // --- Recherche d'adresse (debounce : Nominatim impose 1 requête/s) ---------
  let searchAbort: AbortController | null = null;
  let places: Place[] = [];
  const runSearch = debounce(async (q: string) => {
    searchAbort?.abort();
    searchAbort = new AbortController();
    try {
      places = await searchPlaces(q, getSettings().orsKey, ctx.lastPosition ?? ctx.start, searchAbort.signal);
      suggest.innerHTML = places.length
        ? places.map((p, i) => `<li data-action="pick" data-i="${i}">${esc(p.label)}<small>${esc(p.detail ?? '')}</small></li>`).join('')
        : q.length >= 3
          ? '<li class="muted">Aucun résultat</li>'
          : '';
    } catch (e) {
      if ((e as Error).name !== 'AbortError') suggest.innerHTML = '<li class="muted">Recherche indisponible (réseau ?)</li>';
    }
  }, 450);
  search.addEventListener('input', () => {
    if (search.value.trim().length < 3) {
      suggest.innerHTML = '';
      return;
    }
    runSearch(search.value);
  });

  // --- Appui long sur la carte = partir d'ici ---------------------------------
  const onLongPress = (e: L.LeafletMouseEvent) => {
    const p = fromLL(e.latlng);
    ctx.start = { ...p, label: `Point choisi sur la carte`, kind: 'map' };
    renderStart();
    toast('Départ placé ici.');
  };
  ctx.view.map.on('contextmenu', onLongPress);

  range.addEventListener('input', () => {
    num.value = range.value;
    setDistance(Number(range.value));
  });
  num.addEventListener('change', () => {
    setDistance(Number(num.value.replace(',', '.')));
    num.value = String(distance);
  });

  onActions(sheet, {
    locate: () => void locate(),
    activity: (el) => {
      activity = el.dataset.v as Activity;
      profile = getSettings().lastProfile[activity];
      distance = getSettings().lastDistance[activity];
      prefs = { ...getSettings().prefs[activity] };
      updateSettings({ lastActivity: activity });
      renderActivity();
    },
    profile: (el) => {
      profile = el.dataset.v as Profile;
      updateSettings({ lastProfile: { ...getSettings().lastProfile, [activity]: profile } });
      renderActivity();
      (qs(sheet, '#subtype') as HTMLDetailsElement).open = false;
    },
    pick: (el) => {
      const p = places[Number(el.dataset.i)];
      if (!p) return;
      ctx.start = { lat: p.lat, lon: p.lon, label: p.label, kind: 'search' };
      suggest.innerHTML = '';
      search.value = '';
      search.blur();
      ctx.view.map.setView([p.lat, p.lon], 15);
      renderStart();
    },
    pref: (el) => setPrefs({ ...prefs, [el.dataset.k as string]: el.dataset.v }),
    toggle: (el) => {
      const k = el.dataset.k as 'green' | 'quiet' | 'avoidSteps';
      setPrefs({ ...prefs, [k]: !prefs[k] });
    },
    'pref-reset': () => setPrefs({ ...DEFAULT_PREFS }),
    generate: () => void generate(),
  });

  onActions($('fab'), {
    library: () => ctx.go({ name: 'library' }),
    center: () => {
      if (ctx.lastPosition) ctx.view.map.setView([ctx.lastPosition.lat, ctx.lastPosition.lon], Math.max(ctx.view.map.getZoom(), 15));
      else void locate();
    },
  });

  async function generate(): Promise<void> {
    if (busy) return;
    if (!ctx.start) {
      toast('Choisis d’abord un point de départ.', 'error');
      return;
    }
    if (!getSettings().orsKey.trim()) {
      const r = await dialog(
        'Clé OpenRouteService requise',
        'Pour calculer des parcours, l’app a besoin d’une clé gratuite OpenRouteService. Elle reste enregistrée uniquement sur ton téléphone.',
        [{ label: 'Plus tard' }, { label: 'Saisir ma clé', kind: 'primary' }],
      );
      if (r === 1) ctx.go({ name: 'library', tab: 'settings' });
      return;
    }
    busy = true;
    const btn = qs<HTMLButtonElement>(sheet, '#generate');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Calcul des boucles…';
    try {
      const length = distance * 1000;
      const { routes, nextSeed } = await generateForPrefs(ctx, ctx.start, profile, length, prefs, abort.signal);
      ctx.routes = routes;
      ctx.selected = 0;
      ctx.nextSeed = nextSeed;
      ctx.request = { profile, length, prefs: { ...prefs } };
      ctx.go({ name: 'results' });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      if (e instanceof RoutingError && (e.kind === 'invalid-key' || e.kind === 'no-key')) {
        const r = await dialog('Clé refusée', esc(userMessage(e)), [{ label: 'Fermer' }, { label: 'Ouvrir les réglages', kind: 'primary' }]);
        if (r === 1) ctx.go({ name: 'library', tab: 'settings' });
      } else toast(userMessage(e), 'error');
    } finally {
      busy = false;
      if (document.body.contains(btn)) {
        btn.disabled = false;
        btn.textContent = 'Générer des parcours';
      }
    }
  }

  renderStart();
  renderActivity();
  if (ctx.start) ctx.view.map.setView([ctx.start.lat, ctx.start.lon], Math.max(ctx.view.map.getZoom(), 14));
  if (ctx.lastPosition) ctx.view.showUser(ctx.lastPosition);

  // Position pré-sélectionnée si l'autorisation est déjà accordée (sinon, il faut un geste : bouton).
  if (!ctx.start && !autoLocated) {
    autoLocated = true;
    void locationPermission().then((st) => {
      if (st === 'granted') void locate(true);
    });
  }

  return () => {
    abort.abort();
    searchAbort?.abort();
    ctx.view.map.off('contextmenu', onLongPress);
    ctx.view.showStart(null);
  };
}
