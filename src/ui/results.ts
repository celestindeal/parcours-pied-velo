/** Écran 2 : choix parmi les parcours proposés. */
import type L from 'leaflet';
import { groupShares, sharesText, surfaceFamily, waytypeFamily } from '../core/extras';
import { formatDeviation, formatDistance, formatDuration, formatElevation } from '../core/format';
import { toGpx } from '../core/gpx';
import { profileLabel, routeName, type Route } from '../core/route';
import { estimateDuration } from '../core/time';
import { CASING, ROUTE_COLORS, routeStyle } from '../map/map';
import { hasRankingPrefs, prefsSummary, scoreRoute } from '../core/prefs';
import { qualityNotes } from '../core/quality';
import { orsWeightingsIgnored } from '../routing/ors';
import { userMessage } from '../routing/errors';
import { clearResults, saveResults } from '../storage/session';
import { getSettings } from '../storage/settings';
import type { Ctx } from './app';
import { speak } from './device';
import { $, esc, fileSafe, onActions, qs, shareOrDownload, toast } from './dom';
import { generateForPrefs } from './generate';
import { elevationSvg } from './profile';
import { saveRoute } from './saveRoute';

export function mountResults(ctx: Ctx): () => void {
  const units = getSettings().units;
  const lines: L.Polyline[] = [];
  let busy = false;
  const abort = new AbortController();

  $('top').innerHTML = '';
  $('fab').innerHTML = '';
  const sheet = $('sheet');

  function cardHtml(r: Route, i: number): string {
    const color = ROUTE_COLORS[i % ROUTE_COLORS.length];
    const s = getSettings();
    const ours = estimateDuration(r.profile, r.distance, r.ascent, s.speeds);
    const target = r.targetDistance ?? ctx.request?.length ?? 0;
    const off = target ? Math.abs(r.distance - target) / target : 0;
    const ways = sharesText(groupShares(r.extras.waytype, waytypeFamily));
    const surf = sharesText(groupShares(r.extras.surface, surfaceFamily), 2);
    const prefs = ctx.request?.prefs;
    const score = prefs && hasRankingPrefs(prefs) ? scoreRoute(r, prefs, target || undefined) : null;
    const match = score
      ? `<div class="match" title="Correspondance avec tes préférences"><b>Filtres : ${Math.round(score.total * 100)} %</b> <span class="small">${esc(score.parts.map((p) => p.text).join(' · '))}</span></div>`
      : '';
    const notes = qualityNotes(r);
    return `<div class="card ${i === ctx.selected ? 'on' : ''}" style="--c:${color}" data-action="select" data-i="${i}">
      <div class="card-head"><span class="dot"></span>Parcours ${i + 1}
        ${off > 0.2 ? '<span class="badge">distance approximative</span>' : ''}</div>
      <div><span class="big">${formatDistance(r.distance, units)}</span>
        ${target ? `<span class="muted small"> (${formatDeviation(r.distance, target)} / cible ${formatDistance(target, units)})</span>` : ''}</div>
      <div class="stats">
        <div>⏱ <b>${formatDuration(ours)}</b> <span class="muted small">(ORS : ${formatDuration(r.engineDuration)})</span></div>
        <div>↗ <b>${formatElevation(r.ascent, units)}</b> &nbsp;↘ <b>${formatElevation(r.descent, units)}</b></div>
        ${ways ? `<div style="grid-column:1/-1">🛤 ${esc(ways)}</div>` : ''}
        ${surf ? `<div style="grid-column:1/-1" class="muted small">Revêtement : ${esc(surf)}</div>` : ''}
      </div>
      ${match}
      ${notes.length ? `<div class="small notes">${notes.join(' · ')}</div>` : ''}
      ${elevationSvg(r.coords)}
    </div>`;
  }

  /** Garde les propositions : le téléphone peut fermer l'app dès qu'on en change. */
  function remember(): void {
    if (abort.signal.aborted) return;
    const { routes, selected, start, request, nextSeed } = ctx;
    saveResults({ routes, selected, start, request, nextSeed }).catch(() => undefined);
  }

  function render(): void {
    remember();
    const profile = ctx.request?.profile ?? ctx.routes[0]?.profile;
    const prefs = ctx.request?.prefs;
    const prefLine = prefs && prefsSummary(prefs) !== 'aucune' ? ` · ${esc(prefsSummary(prefs))}` : '';
    const ignored =
      prefs && orsWeightingsIgnored() && hasRankingPrefs(prefs)
        ? '<p class="muted small" style="margin:0 0 6px">Le serveur n’a pas accepté certaines préférences : les boucles sont seulement triées par l’app.</p>'
        : '';
    sheet.innerHTML = `
      <div class="row" style="margin-bottom:6px">
        <button class="ghost" data-action="back" aria-label="Modifier la demande">← Modifier</button>
        <div class="grow muted small" style="text-align:right">${profile ? esc(profileLabel(profile)) : ''}${prefLine} · ${ctx.routes.length} proposition${ctx.routes.length > 1 ? 's' : ''}</div>
      </div>
      ${ignored}
      <div class="cards" id="cards">${ctx.routes.map(cardHtml).join('')}</div>
      <div class="actions">
        <button class="primary" data-action="start">▶ Démarrer</button>
        <button data-action="more" ${ctx.request ? '' : 'disabled'}>🔄 Autres</button>
        <button data-action="save">⭐ Sauver</button>
        <button data-action="gpx">⤓ GPX</button>
      </div>`;
    drawRoutes();
    const cards = qs(sheet, '#cards');
    const card = cards.children[ctx.selected] as HTMLElement | undefined;
    card?.scrollIntoView({ inline: 'center', block: 'nearest' });
    // Sélection en faisant défiler les cartes
    let t: ReturnType<typeof setTimeout>;
    cards.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const mid = cards.scrollLeft + cards.clientWidth / 2;
        let best = 0;
        let bestD = Infinity;
        Array.from(cards.children).forEach((c, i) => {
          const el = c as HTMLElement;
          const d = Math.abs(el.offsetLeft + el.offsetWidth / 2 - mid);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        if (best !== ctx.selected) select(best, false);
      }, 120);
    });
  }

  function drawRoutes(): void {
    ctx.view.clearOverlay();
    lines.length = 0;
    const order = ctx.routes.map((_, i) => i).filter((i) => i !== ctx.selected);
    order.push(ctx.selected); // le parcours sélectionné au-dessus
    for (const i of order) {
      const r = ctx.routes[i];
      const color = ROUTE_COLORS[i % ROUTE_COLORS.length];
      if (i === ctx.selected) ctx.view.polyline(r.coords, CASING);
      const line = ctx.view.polyline(r.coords, routeStyle(color, i === ctx.selected));
      line.on('click', () => select(i, true));
      lines[i] = line;
    }
    if (ctx.start) ctx.view.showStart(ctx.start);
  }

  function select(i: number, scroll: boolean): void {
    if (abort.signal.aborted) return; // défilement encore en cours au changement d'écran
    ctx.selected = i;
    remember();
    sheet.querySelectorAll('.card').forEach((c, j) => c.classList.toggle('on', j === i));
    drawRoutes();
    if (scroll) (qs(sheet, '#cards').children[i] as HTMLElement)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }

  function fitAll(): void {
    const pts = ctx.routes.flatMap((r) => r.coords.filter((_, k) => k % 5 === 0));
    ctx.view.fit(pts, sheet.offsetHeight);
  }

  onActions(sheet, {
    select: (el) => select(Number(el.dataset.i), false),
    back: () => ctx.go({ name: 'plan' }),
    start: () => {
      const route = ctx.routes[ctx.selected];
      if (!route) return;
      // iOS : la première lecture vocale doit suivre un geste de l'utilisateur
      if (getSettings().voice) speak('Navigation démarrée');
      ctx.go({ name: 'nav', route });
    },
    more: () => void more(),
    save: () => {
      const r = ctx.routes[ctx.selected];
      if (r) void saveRoute(r, ctx.start ?? r.coords[0]);
    },
    gpx: () => {
      const r = ctx.routes[ctx.selected];
      if (!r) return;
      const name = routeName(r);
      void shareOrDownload(`${fileSafe(name)}.gpx`, toGpx(name, r.coords), 'application/gpx+xml');
    },
  });

  async function more(): Promise<void> {
    if (busy || !ctx.request || !ctx.start) return;
    busy = true;
    const btn = qs<HTMLButtonElement>(sheet, '[data-action="more"]');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    try {
      const { profile, length, prefs } = ctx.request;
      const { routes, nextSeed } = await generateForPrefs(ctx, ctx.start, profile, length, prefs, abort.signal);
      ctx.routes = routes;
      ctx.nextSeed = nextSeed;
      ctx.selected = 0;
      render();
      fitAll();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(userMessage(e), 'error');
    } finally {
      busy = false;
      if (document.body.contains(btn)) {
        btn.disabled = false;
        btn.textContent = '🔄 Autres';
      }
    }
  }

  if (!ctx.routes.length) {
    queueMicrotask(() => ctx.go({ name: 'plan' }));
    return () => undefined;
  }
  render();
  requestAnimationFrame(fitAll);

  return () => {
    abort.abort();
    clearResults().catch(() => undefined);
    ctx.view.showStart(null);
  };
}
