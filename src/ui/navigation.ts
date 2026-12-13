/** Écran 3 : navigation pendant la sortie. */
import type L from 'leaflet';
import { simplify, type LatLon } from '../core/geo';
import { formatDistance, formatDuration, formatElevation, formatShortDistance, formatSpeed, formatTimeOfDay } from '../core/format';
import { arrowFor, bannerText, nextStep } from '../core/instructions';
import {
  averageSpeed,
  initialNavState,
  isPaused,
  remainingAscent,
  resetForNewRoute,
  updateNavigation,
  type Fix,
  type NavEvent,
  type NavState,
} from '../core/navigation';
import { nearestPointAhead } from '../core/projection';
import { concatRoutes, prepareRoute, sliceRoute, type PreparedRoute, type Route } from '../core/route';
import { baseSpeed, blendedSpeed, remainingTime, rollingMovingSpeed } from '../core/time';
import { CASING, toLL } from '../map/map';
import { userMessage } from '../routing/errors';
import { newId, saveOuting, type Outing } from '../storage/library';
import { getSettings, updateSettings } from '../storage/settings';
import type { Ctx } from './app';
import { getPosition, keepScreenOn, speak, stopSpeaking, vibrate, wakeLockSupported, watchPosition, type Position } from './device';
import { $, confirmDialog, dialog, esc, onActions, qs, toast } from './dom';
import { routeName } from './results';

export function mountNavigation(ctx: Ctx, route: Route): () => void {
  const settings = getSettings();
  const units = settings.units;
  const profile = route.profile;
  const startPoint: LatLon = ctx.start ?? route.coords[0];
  const plannedDistance = route.distance;
  const startedAt = Date.now();

  let pr: PreparedRoute = prepareRoute(route);
  let nav: NavState = initialNavState();
  let doneOffset = 0; // distance faite sur les tracés précédents (après un recalcul)
  let follow = true;
  let voice = settings.voice;
  let lastPos: Position | null = null;
  let gpsNote = 'Recherche du signal GPS…';
  let rerouting = false;
  let ended = false;

  // ---------------------------------------------------------------- Carte
  const casing = ctx.view.polyline(route.coords, CASING);
  const passed = ctx.view.polyline([], { color: '#6b7280', weight: 6, opacity: 0.8, interactive: false });
  const remaining = ctx.view.polyline(route.coords, { color: '#2563eb', weight: 7, opacity: 0.95, interactive: false });
  const trackLine = ctx.view.polyline([], { color: '#0ea5e9', weight: 3, opacity: 0.9, dashArray: '2 6', interactive: false });
  ctx.view.showStart(startPoint);
  ctx.view.fit(route.coords, 220, 120);

  function redrawRoute(): void {
    casing.setLatLngs(pr.route.coords.map(toLL));
    updateSplit();
  }

  function updateSplit(): void {
    const coords = pr.route.coords;
    let i = 0;
    while (i < pr.cum.length - 1 && pr.cum[i + 1] <= nav.along) i++;
    const segLen = (pr.cum[i + 1] ?? pr.cum[i]) - pr.cum[i];
    const t = segLen > 0 ? (nav.along - pr.cum[i]) / segLen : 0;
    const a = coords[i];
    const b = coords[i + 1] ?? a;
    const mid: L.LatLngTuple = [a.lat + t * (b.lat - a.lat), a.lon + t * (b.lon - a.lon)];
    passed.setLatLngs([...coords.slice(0, i + 1).map(toLL), mid]);
    remaining.setLatLngs([mid, ...coords.slice(i + 1).map(toLL)]);
  }

  /** Centre la carte sur la position, au milieu de la zone visible (entre le bandeau et le panneau). */
  function followTo(p: LatLon): void {
    const map = ctx.view.map;
    const z = Math.max(map.getZoom(), 16);
    const h = map.getSize().y;
    const visibleCenter = (top.offsetHeight + (h - sheet.offsetHeight)) / 2;
    const pt = map.project([p.lat, p.lon], z).add([0, h / 2 - visibleCenter]);
    map.setView(map.unproject(pt, z), z, { animate: true });
  }

  const onDrag = () => {
    if (follow) {
      follow = false;
      renderFab();
    }
  };
  ctx.view.map.on('dragstart', onDrag);

  // ---------------------------------------------------------------- Interface
  const top = $('top');
  top.innerHTML = `
    <div class="instruction" id="instr"><div class="arrow" id="instr-arrow">↑</div>
      <div class="grow"><div class="dist" id="instr-dist"></div><div class="text" id="instr-text">Suivez le parcours</div></div></div>
    <div class="alert hidden" id="offroute">
      <b>Hors parcours.</b> <span id="off-dist"></span>
      <div class="row"><button data-action="rejoin">Revenir au parcours</button><button data-action="finish-loop">Recalculer la fin</button></div>
    </div>
    <div class="info-line" id="info"></div>`;

  const sheet = $('sheet');
  sheet.innerHTML = `
    <div class="navstats">
      <div><div class="k">Parcouru</div><div class="v" id="s-done"></div></div>
      <div><div class="k">Restant</div><div class="v" id="s-left"></div></div>
      <div><div class="k">Temps restant</div><div class="v" id="s-time"></div></div>
      <div><div class="k">Arrivée vers</div><div class="v" id="s-eta"></div></div>
      <div class="collapsible"><div class="k">Vitesse</div><div class="v" id="s-speed"></div></div>
      <div class="collapsible"><div class="k">Moyenne</div><div class="v" id="s-avg"></div></div>
      <div class="collapsible"><div class="k">D+ restant</div><div class="v" id="s-climb"></div></div>
      <div class="collapsible"><div class="k">Durée</div><div class="v" id="s-elapsed"></div></div>
    </div>
    <div class="navbtns">
      <button data-action="pause" id="b-pause">⏸ Pause</button>
      <button data-action="stop" class="danger">⏹ Terminer</button>
      <button data-action="voice" id="b-voice" aria-label="Voix"></button>
    </div>
    <div class="small muted collapsible" style="margin-top:8px">📱 Garde l’écran allumé pour un suivi continu${wakeLockSupported() ? '' : ' (verrouillage auto à désactiver dans Réglages › Luminosité)'}.</div>`;

  function renderFab(): void {
    $('fab').innerHTML = `${follow ? '' : '<button class="round" data-action="recenter" aria-label="Recentrer">◎</button>'}
      <button class="round" data-action="toggle-sheet" aria-label="Plus ou moins d’infos">${sheet.classList.contains('collapsed') ? '▴' : '▾'}</button>`;
    $('fab').style.top = 'auto';
    $('fab').style.bottom = `calc(${sheet.offsetHeight + 12}px)`;
  }

  const set = (id: string, html: string) => {
    const e = document.getElementById(id);
    if (e && e.innerHTML !== html) e.innerHTML = html;
  };

  function render(): void {
    const now = Date.now();
    const remDist = Math.max(0, pr.total - nav.along);
    const remAsc = remainingAscent(pr, nav.along);
    const theo = baseSpeed(profile, getSettings().speeds);
    const v = blendedSpeed(theo, rollingMovingSpeed(nav.samples, now), nav.movingTime);
    const remT = remainingTime(profile, remDist, remAsc, v);

    set('s-done', formatDistance(doneOffset + nav.along, units));
    set('s-left', formatDistance(remDist, units));
    set('s-time', nav.arrived ? 'Arrivé !' : formatDuration(remT));
    set('s-eta', nav.arrived ? '—' : formatTimeOfDay(new Date(now + remT * 1000)));
    set('s-speed', lastPos ? formatSpeed(nav.speedKmh, units) : '—');
    set('s-avg', nav.movingTime > 30 ? formatSpeed(averageSpeed(nav), units) : '—');
    set('s-climb', formatElevation(remAsc, units));
    set('s-elapsed', `${formatDuration(nav.movingTime)}${isPaused(nav) ? ' <small class="paused-tag">en pause</small>' : ''}`);
    set('b-pause', nav.manualPause ? '▶ Reprendre' : '⏸ Pause');
    set('b-voice', voice ? '🔊' : '🔇');

    const up = nextStep(pr, nav.along);
    if (nav.arrived) {
      set('instr-arrow', '🏁');
      set('instr-dist', 'Arrivé !');
      set('instr-text', 'Retour au point de départ. Appuie sur « Terminer » pour enregistrer la sortie.');
    } else if (up) {
      set('instr-arrow', arrowFor(up.step.type));
      set('instr-dist', formatShortDistance(up.distance, units));
      set('instr-text', esc(bannerText(up, (m) => formatShortDistance(m, units)).replace(/^Dans [^,]+, /, '')));
    } else {
      set('instr-arrow', '↑');
      set('instr-dist', '');
      set('instr-text', 'Suivez le parcours');
    }
    qs(top, '#offroute').classList.toggle('hidden', !nav.offRoute);
    set('off-dist', nav.offRoute ? `(à ${formatShortDistance(nav.offset, units)})` : '');
    set('info', esc(gpsNote) + (isPaused(nav) ? ' · <b class="paused-tag">Pause</b>' : ''));
  }

  // ---------------------------------------------------------------- GPS
  function handleEvents(events: NavEvent[]): void {
    for (const e of events) {
      switch (e.kind) {
        case 'announce':
          if (voice) speak(e.text);
          break;
        case 'offRoute':
          vibrate([200, 100, 200]);
          if (voice) speak('Attention, vous êtes sorti du parcours.');
          break;
        case 'backOnRoute':
          if (voice) speak('De retour sur le parcours.');
          toast('De retour sur le parcours 👍');
          break;
        case 'arrived':
          vibrate([300, 100, 300]);
          toast('🏁 Arrivé au point de départ !');
          break;
        case 'autoPause':
          toast('Pause automatique');
          break;
        case 'autoResume':
          toast('Reprise automatique');
          break;
        case 'rejected':
          break;
      }
    }
  }

  function onPosition(p: Position): void {
    if (ended) return;
    const fix: Fix = { lat: p.lat, lon: p.lon, accuracy: p.accuracy, altitude: p.altitude, speed: p.speed, timestamp: p.timestamp };
    const r = updateNavigation(nav, pr, fix, { autoPause: getSettings().autoPause });
    const rejected = r.events.find((e) => e.kind === 'rejected');
    if (rejected && rejected.kind === 'rejected') {
      gpsNote = rejected.reason === 'accuracy' ? `GPS imprécis (±${Math.round(p.accuracy)} m), position ignorée` : 'Position GPS aberrante ignorée';
    } else {
      gpsNote = `GPS ±${Math.round(p.accuracy)} m`;
      lastPos = p;
      ctx.lastPosition = p;
      nav = r.state;
      ctx.view.showUser(p);
      updateSplit();
      trackLine.setLatLngs(nav.track.map((t) => [t.lat, t.lon] as L.LatLngTuple));
      if (follow) followTo(p);
      handleEvents(r.events);
    }
    render();
  }

  const stopWatch = watchPosition(onPosition, (err) => {
    gpsNote = err.message;
    render();
    if (err.code === 'denied') void dialog('Localisation refusée', esc(err.message), [{ label: 'OK', kind: 'primary' }]);
  });

  // iOS suspend le GPS en arrière-plan : au retour, on relit tout de suite la position.
  const onVisible = () => {
    if (document.visibilityState === 'visible' && !ended) {
      getPosition(10000).then(onPosition, () => undefined);
    }
  };
  document.addEventListener('visibilitychange', onVisible);

  void keepScreenOn(true);
  const tick = setInterval(render, 1000);

  // ---------------------------------------------------------------- Recalculs
  async function reroute(kind: 'rejoin' | 'finish'): Promise<void> {
    if (rerouting) return;
    if (!lastPos) {
      toast('Position inconnue pour l’instant.', 'error');
      return;
    }
    rerouting = true;
    const btns = top.querySelectorAll<HTMLButtonElement>('#offroute button');
    btns.forEach((b) => (b.disabled = true));
    toast('Calcul de l’itinéraire…');
    try {
      const provider = ctx.provider();
      let next: Route;
      if (kind === 'rejoin') {
        // point du tracé le plus proche, situé devant soi
        const target = nearestPointAhead(pr, lastPos, nav.along, 20);
        const detour = await provider.route(lastPos, target.point, profile);
        const rest = sliceRoute(pr.route, target.segment + 1);
        next = concatRoutes(detour, rest);
      } else {
        next = await provider.route(lastPos, startPoint, profile);
      }
      doneOffset += nav.along;
      nav = resetForNewRoute(nav);
      pr = prepareRoute(next);
      redrawRoute();
      if (voice) speak(kind === 'rejoin' ? 'Itinéraire recalculé pour rejoindre le parcours.' : 'Itinéraire recalculé vers le point de départ.');
      render();
    } catch (e) {
      toast(userMessage(e), 'error');
    } finally {
      rerouting = false;
      btns.forEach((b) => (b.disabled = false));
    }
  }

  // ---------------------------------------------------------------- Fin
  async function finish(): Promise<void> {
    if (!(await confirmDialog('Terminer la sortie ?', 'La sortie sera enregistrée dans ton historique.', 'Terminer'))) return;
    ended = true;
    const endedAt = Date.now();
    const hasEle = nav.track.some((t) => t.ele !== undefined);
    const climbed = hasEle ? nav.climbed : Math.max(0, pr.ascentFrom[0] - remainingAscent(pr, nav.along));
    const outing: Outing = {
      id: newId(),
      name: routeName({ ...route, distance: nav.trackDistance }),
      startedAt,
      endedAt,
      profile,
      distance: nav.trackDistance,
      movingTime: nav.movingTime,
      totalTime: Math.max((endedAt - startedAt) / 1000, nav.track.length > 1 ? (nav.track[nav.track.length - 1].t - nav.track[0].t) / 1000 : 0),
      ascent: Math.round(climbed),
      track: simplify(nav.track, 3),
      plannedDistance,
    };
    if (outing.track.length >= 2) {
      try {
        await saveOuting(outing);
      } catch {
        toast('Impossible d’enregistrer la sortie (stockage plein ?).', 'error');
      }
    }
    ctx.go({ name: 'summary', outing, justFinished: true });
  }

  onActions(top, {
    rejoin: () => void reroute('rejoin'),
    'finish-loop': () => void reroute('finish'),
  });
  onActions(sheet, {
    pause: () => {
      nav = { ...nav, manualPause: !nav.manualPause, autoPaused: false, slowSince: null };
      if (voice) speak(nav.manualPause ? 'Pause' : 'Reprise');
      render();
    },
    stop: () => void finish(),
    voice: () => {
      voice = !voice;
      updateSettings({ voice });
      if (voice) speak('Guidage vocal activé');
      else stopSpeaking();
      render();
    },
  });
  onActions($('fab'), {
    recenter: () => {
      follow = true;
      if (lastPos) followTo(lastPos);
      renderFab();
    },
    'toggle-sheet': () => {
      sheet.classList.toggle('collapsed');
      renderFab();
    },
  });

  render();
  renderFab();
  const ro = new ResizeObserver(renderFab);
  ro.observe(sheet);

  return () => {
    ended = true;
    stopWatch();
    clearInterval(tick);
    ro.disconnect();
    document.removeEventListener('visibilitychange', onVisible);
    ctx.view.map.off('dragstart', onDrag);
    void keepScreenOn(false);
    stopSpeaking();
    $('fab').style.top = '';
    $('fab').style.bottom = '';
    ctx.view.showStart(null);
  };
}
