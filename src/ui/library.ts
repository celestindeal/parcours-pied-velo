/** Écran 5 : mes parcours (favoris, historique) et réglages. */
import { formatDate, formatDistance, formatDuration, formatElevation, formatSpeed, type Units } from '../core/format';
import { toGpx } from '../core/gpx';
import { profileLabel } from '../core/route';
import { routeOfOuting } from '../core/session';
import { estimateDuration, type Speeds } from '../core/time';
import { BASE_LAYERS } from '../map/map';
import { ORS_DEFAULT_BASE, OrsProvider } from '../routing/ors';
import { userMessage } from '../routing/errors';
import { clearAllData, deleteFavorite, deleteOuting, listFavorites, listHistory, type Favorite, type Outing } from '../storage/library';
import { getSettings, resetSettings, updateSettings, type BaseLayer } from '../storage/settings';
import type { Ctx } from './app';
import { speak } from './device';
import { $, confirmDialog, esc, fileSafe, onActions, qs, shareOrDownload, toast } from './dom';
import { saveRoute } from './saveRoute';

type Tab = 'favorites' | 'history' | 'settings';

export const ORS_SIGNUP_URL = 'https://account.heigit.org/';

const SPEED_FIELDS: Array<[keyof Speeds, string]> = [
  ['walk', 'Marche – balade'],
  ['hike', 'Marche – randonnée'],
  ['bikeCity', 'Vélo de ville'],
  ['bikeRoad', 'Vélo de route'],
  ['bikeMtb', 'VTT'],
  ['bikeElectric', 'VAE'],
];

export function mountLibrary(ctx: Ctx, initialTab: Tab = 'favorites', firstRun = false): () => void {
  let tab: Tab = initialTab;
  let favorites: Favorite[] = [];
  let history: Outing[] = [];
  const page = $('page');

  async function load(): Promise<void> {
    try {
      [favorites, history] = await Promise.all([listFavorites(), listHistory()]);
    } catch {
      toast('Stockage local indisponible (navigation privée ?).', 'error');
    }
    render();
  }

  function favoritesHtml(): string {
    if (!favorites.length) return '<div class="empty">Aucun favori pour l’instant.<br>Enregistre un parcours avec ⭐ à la fin d’une sortie, depuis l’historique ou depuis les propositions.</div>';
    const s = getSettings();
    return `<ul class="list">${favorites
      .map(
        (f) => `<li>
        <div class="title">${esc(f.name)}</div>
        <div class="small muted">${esc(profileLabel(f.route.profile))} · ${formatDistance(f.route.distance, s.units)} · ↗ ${formatElevation(f.route.ascent, s.units)} · ⏱ ${formatDuration(estimateDuration(f.route.profile, f.route.distance, f.route.ascent, s.speeds))} · ${esc(formatDate(f.createdAt))}</div>
        <div class="row" style="margin-top:8px">
          <button class="primary" data-action="fav-start" data-id="${f.id}" style="min-height:44px;font-size:1rem">▶ Lancer</button>
          <button data-action="fav-view" data-id="${f.id}">Voir</button>
          <button data-action="fav-gpx" data-id="${f.id}" aria-label="Exporter en GPX">⤓</button>
          <button data-action="fav-del" data-id="${f.id}" class="danger" aria-label="Supprimer">🗑</button>
        </div></li>`,
      )
      .join('')}</ul>`;
  }

  function historyHtml(): string {
    if (!history.length) return '<div class="empty">Aucune sortie enregistrée.<br>Elles apparaîtront ici à la fin de chaque navigation.</div>';
    const u = getSettings().units;
    return `<ul class="list">${history
      .map((o) => {
        const avg = o.movingTime > 0 ? (o.distance / o.movingTime) * 3.6 : 0;
        return `<li>
        <div class="title">${esc(formatDate(o.startedAt))}</div>
        <div class="small muted">${esc(profileLabel(o.profile))} · ${formatDistance(o.distance, u)} · ${formatDuration(o.movingTime)} · ${formatSpeed(avg, u)} · ↗ ${formatElevation(o.ascent, u)}</div>
        <div class="row" style="margin-top:8px">
          <button data-action="out-view" data-id="${o.id}">Voir</button>
          <button data-action="out-save" data-id="${o.id}" aria-label="Enregistrer dans les favoris" style="flex:0 0 52px">⭐</button>
          <button data-action="out-gpx" data-id="${o.id}" aria-label="Exporter en GPX">⤓ GPX</button>
          <button data-action="out-del" data-id="${o.id}" class="danger" aria-label="Supprimer">🗑</button>
        </div></li>`;
      })
      .join('')}</ul>`;
  }

  function settingsHtml(): string {
    const s = getSettings();
    return `
      ${
        firstRun
          ? `<div class="list"><li style="list-style:none">
          <b>Bienvenue !</b> Cette app génère des boucles à pied ou à vélo autour de toi, puis te guide pendant la sortie.
          Pour calculer les parcours, elle utilise <b>OpenRouteService</b>, un service gratuit qui demande une clé personnelle.</li></div>`
          : ''
      }
      <h3>Clé OpenRouteService</h3>
      <div class="small muted">
        1. Crée un compte gratuit sur <a href="${ORS_SIGNUP_URL}" target="_blank" rel="noopener">account.heigit.org</a>
        (ou via le <a href="https://playground.heigit.org/" target="_blank" rel="noopener">playground HeiGIT</a>).<br>
        2. Dans ton tableau de bord, copie ta clé (« API key / token »).<br>
        3. Colle-la ci-dessous. Elle reste <b>uniquement sur ce téléphone</b>.
      </div>
      <label class="field"><span>Clé API</span>
        <input type="text" id="set-key" value="${esc(s.orsKey)}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Colle ta clé ici"></label>
      <div class="row"><button data-action="save-key" class="primary grow" style="font-size:1rem;min-height:46px">Enregistrer la clé</button><button data-action="test-key">Tester</button></div>
      <div class="small" id="key-status" style="margin-top:6px"></div>

      <h3>Vitesses de base (km/h)</h3>
      <div class="stats">${SPEED_FIELDS.map(
        ([k, label]) => `<label class="field" style="margin:4px 0"><span>${label}</span>
          <input type="number" inputmode="decimal" min="1" max="60" step="0.5" data-speed="${k}" value="${s.speeds[k]}"></label>`,
      ).join('')}</div>
      <div class="small muted">Marche : + 1 h par 600 m de D+ (règle de Naismith). Vélo : + 1 min par 10 m de D+.</div>

      <h3>Affichage et guidage</h3>
      <label class="field"><span>Unités</span>
        <select id="set-units"><option value="metric" ${s.units === 'metric' ? 'selected' : ''}>Kilomètres / mètres</option>
        <option value="imperial" ${s.units === 'imperial' ? 'selected' : ''}>Miles / pieds</option></select></label>
      <label class="field"><span>Fond de carte par défaut</span>
        <select id="set-layer">${(Object.keys(BASE_LAYERS) as BaseLayer[])
          .map((k) => `<option value="${k}" ${s.baseLayer === k ? 'selected' : ''}>${esc(BASE_LAYERS[k].name)}</option>`)
          .join('')}</select></label>
      <label class="row" style="min-height:44px"><input type="checkbox" id="set-voice" ${s.voice ? 'checked' : ''} style="width:24px;height:24px"> <span class="grow">Guidage vocal</span>
        <button data-action="test-voice" type="button">Essayer</button></label>
      <label class="row" style="min-height:44px"><input type="checkbox" id="set-autopause" ${s.autoPause ? 'checked' : ''} style="width:24px;height:24px"> <span class="grow">Pause automatique (sous 1 km/h pendant 30 s)</span></label>

      <details style="margin-top:10px"><summary class="muted" style="min-height:40px">Avancé</summary>
        <label class="field"><span>Adresse du serveur OpenRouteService</span>
          <input type="url" id="set-base" value="${esc(s.orsBase)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <button data-action="reset-base">Adresse par défaut</button>
      </details>

      <h3>Données</h3>
      <div class="small muted">Réglages, favoris et historique sont stockés uniquement sur cet appareil.</div>
      <button data-action="wipe" class="danger" style="margin-top:8px;width:100%">Effacer mes données</button>
      <div class="small muted" style="margin-top:18px">Itinéraires : © openrouteservice.org by HeiGIT · Cartes : © contributeurs OpenStreetMap, CyclOSM, OpenTopoMap · Recherche : Pelias / Nominatim.</div>`;
  }

  function render(): void {
    page.innerHTML = `
      <div class="page-head"><h2>${firstRun ? 'Bienvenue' : 'Mes parcours'}</h2><button data-action="close" aria-label="Fermer">✕ Fermer</button></div>
      <div class="tabs" role="tablist">
        <button data-action="tab" data-tab="favorites" class="${tab === 'favorites' ? 'on' : ''}">⭐ Favoris</button>
        <button data-action="tab" data-tab="history" class="${tab === 'history' ? 'on' : ''}">🕓 Historique</button>
        <button data-action="tab" data-tab="settings" class="${tab === 'settings' ? 'on' : ''}">⚙️ Réglages</button>
      </div>
      <div id="tab-body">${tab === 'favorites' ? favoritesHtml() : tab === 'history' ? historyHtml() : settingsHtml()}</div>`;
    if (tab === 'settings') bindSettings();
  }

  function bindSettings(): void {
    page.querySelectorAll<HTMLInputElement>('[data-speed]').forEach((inp) =>
      inp.addEventListener('change', () => {
        const v = Number(inp.value.replace(',', '.'));
        if (!(v > 0 && v < 80)) {
          inp.value = String(getSettings().speeds[inp.dataset.speed as keyof Speeds]);
          return;
        }
        updateSettings({ speeds: { ...getSettings().speeds, [inp.dataset.speed!]: v } });
      }),
    );
    qs<HTMLSelectElement>(page, '#set-units').addEventListener('change', (e) => updateSettings({ units: (e.target as HTMLSelectElement).value as Units }));
    qs<HTMLSelectElement>(page, '#set-layer').addEventListener('change', (e) => {
      const b = (e.target as HTMLSelectElement).value as BaseLayer;
      updateSettings({ baseLayer: b });
      ctx.view.setBase(b);
    });
    qs<HTMLInputElement>(page, '#set-voice').addEventListener('change', (e) => updateSettings({ voice: (e.target as HTMLInputElement).checked }));
    qs<HTMLInputElement>(page, '#set-autopause').addEventListener('change', (e) => updateSettings({ autoPause: (e.target as HTMLInputElement).checked }));
    qs<HTMLInputElement>(page, '#set-base').addEventListener('change', (e) => {
      const v = (e.target as HTMLInputElement).value.trim();
      updateSettings({ orsBase: /^https:\/\//.test(v) ? v : ORS_DEFAULT_BASE });
    });
  }

  function saveKey(): string {
    const key = qs<HTMLInputElement>(page, '#set-key').value.trim();
    updateSettings({ orsKey: key });
    return key;
  }

  async function testKey(): Promise<void> {
    const key = saveKey();
    const status = qs(page, '#key-status');
    if (!key) {
      status.textContent = 'Saisis d’abord ta clé.';
      return;
    }
    status.innerHTML = '<span class="spinner"></span> Test en cours…';
    try {
      // petit itinéraire de 150 m à Paris : consomme une seule requête du quota
      await new OrsProvider(key, getSettings().orsBase).route({ lat: 48.8566, lon: 2.3522 }, { lat: 48.8578, lon: 2.3532 }, 'foot-walking');
      status.innerHTML = '✅ Clé valide, tout est prêt !';
    } catch (e) {
      status.innerHTML = `❌ ${esc(userMessage(e))}`;
    }
  }

  const byId = <T extends { id: string }>(list: T[], el: HTMLElement) => list.find((x) => x.id === el.dataset.id);

  onActions(page, {
    close: () => ctx.go({ name: 'plan' }),
    tab: (el) => {
      tab = el.dataset.tab as Tab;
      render();
    },
    'fav-start': (el) => {
      const f = byId(favorites, el);
      if (!f) return;
      ctx.start = { ...f.start, label: f.name, kind: 'map' };
      if (getSettings().voice) speak('Navigation démarrée');
      ctx.go({ name: 'nav', route: f.route });
    },
    'fav-view': (el) => {
      const f = byId(favorites, el);
      if (!f) return;
      ctx.start = { ...f.start, label: f.name, kind: 'map' };
      ctx.routes = [f.route];
      ctx.selected = 0;
      ctx.request = null;
      ctx.go({ name: 'results' });
    },
    'fav-gpx': (el) => {
      const f = byId(favorites, el);
      if (f) void shareOrDownload(`${fileSafe(f.name)}.gpx`, toGpx(f.name, f.route.coords), 'application/gpx+xml');
    },
    'fav-del': async (el) => {
      const f = byId(favorites, el);
      if (!f || !(await confirmDialog('Supprimer ce favori ?', esc(f.name), 'Supprimer', true))) return;
      await deleteFavorite(f.id);
      await load();
    },
    'out-view': (el) => {
      const o = byId(history, el);
      if (o) ctx.go({ name: 'summary', outing: o, justFinished: false });
    },
    'out-save': async (el) => {
      const o = byId(history, el);
      const route = o && routeOfOuting(o);
      if (!route) return;
      await saveRoute(route, o.start ?? route.coords[0]);
      favorites = await listFavorites();
    },
    'out-gpx': (el) => {
      const o = byId(history, el);
      if (o) void shareOrDownload(`${fileSafe(`${o.name}-${new Date(o.startedAt).toISOString().slice(0, 10)}`)}.gpx`, toGpx(o.name, o.track), 'application/gpx+xml');
    },
    'out-del': async (el) => {
      const o = byId(history, el);
      if (!o || !(await confirmDialog('Supprimer cette sortie ?', esc(formatDate(o.startedAt)), 'Supprimer', true))) return;
      await deleteOuting(o.id);
      await load();
    },
    'save-key': () => {
      const key = saveKey();
      toast(key ? 'Clé enregistrée sur ce téléphone.' : 'Clé effacée.');
      if (key && firstRun) ctx.go({ name: 'plan' });
    },
    'test-key': () => void testKey(),
    'test-voice': () => speak('Dans 150 mètres, tournez à droite sur le chemin des Bois.'),
    'reset-base': () => {
      updateSettings({ orsBase: ORS_DEFAULT_BASE });
      qs<HTMLInputElement>(page, '#set-base').value = ORS_DEFAULT_BASE;
    },
    wipe: async () => {
      if (
        !(await confirmDialog(
          'Effacer toutes mes données ?',
          'Clé API, réglages, favoris, historique et cartes en cache seront supprimés de ce téléphone. Action irréversible.',
          'Tout effacer',
          true,
        ))
      )
        return;
      await clearAllData();
      resetSettings();
      favorites = [];
      history = [];
      toast('Données effacées.');
      render();
    },
  });

  render();
  void load();
  return () => undefined;
}
