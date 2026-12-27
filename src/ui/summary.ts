/** Écran 4 : résumé d'une sortie (juste terminée ou issue de l'historique). */
import { formatDate, formatDistance, formatDuration, formatElevation, formatSpeed } from '../core/format';
import { toGpx } from '../core/gpx';
import { profileLabel } from '../core/route';
import { routeOfOuting } from '../core/session';
import type { Outing } from '../storage/library';
import { getSettings } from '../storage/settings';
import type { Ctx } from './app';
import { $, esc, fileSafe, onActions, qs, shareOrDownload } from './dom';
import { isSaved, saveRoute } from './saveRoute';

export function mountSummary(ctx: Ctx, outing: Outing, justFinished: boolean): void {
  const units = getSettings().units;
  const avg = outing.movingTime > 0 ? (outing.distance / outing.movingTime) * 3.6 : 0;

  if (outing.track.length >= 2) {
    ctx.view.polyline(outing.track, { color: '#ffffff', weight: 9, opacity: 0.9 });
    ctx.view.polyline(outing.track, { color: '#0ea5e9', weight: 5, opacity: 1 });
  }

  const route = routeOfOuting(outing);
  const sheet = $('sheet');
  sheet.innerHTML = `
    <h2>${justFinished ? '🎉 Sortie terminée' : esc(outing.name)}</h2>
    <div class="muted small">${esc(formatDate(outing.startedAt))} · ${esc(profileLabel(outing.profile))}</div>
    <div class="navstats" style="margin:12px 0">
      <div><div class="k">Distance</div><div class="v">${formatDistance(outing.distance, units)}</div></div>
      <div><div class="k">Durée (hors pauses)</div><div class="v">${formatDuration(outing.movingTime)}</div></div>
      <div><div class="k">Vitesse moyenne</div><div class="v">${formatSpeed(avg, units)}</div></div>
      <div><div class="k">D+</div><div class="v">${formatElevation(outing.ascent, units)}</div></div>
      <div><div class="k">Durée totale</div><div class="v">${formatDuration(outing.totalTime)}</div></div>
      ${outing.plannedDistance ? `<div><div class="k">Prévu</div><div class="v">${formatDistance(outing.plannedDistance, units)}</div></div>` : ''}
    </div>
    ${justFinished ? `<div class="small muted" style="margin-bottom:8px">${outing.track.length >= 2 ? '✓ Enregistrée dans l’historique.' : 'Trace trop courte : rien n’a été enregistré.'}</div>` : ''}
    ${
      route
        ? `<button data-action="save" id="save-route" class="primary" style="width:100%">⭐ Enregistrer ce parcours</button>
    <div class="small muted" style="margin:6px 0 10px">Tu le retrouveras dans « Mes parcours » pour le refaire quand tu veux.</div>`
        : ''
    }
    <div class="row">
      <button data-action="gpx" class="grow" ${outing.track.length < 2 ? 'disabled' : ''}>⤓ Exporter GPX</button>
      <button data-action="done" class="grow">${justFinished ? 'Terminer' : '← Retour'}</button>
    </div>`;

  function markSaved(): void {
    const btn = qs<HTMLButtonElement>(sheet, '#save-route');
    btn.disabled = true;
    btn.textContent = '✓ Dans tes favoris';
  }
  if (route) {
    void isSaved(route).then((saved) => {
      if (saved && document.getElementById('save-route')) markSaved();
    });
  }

  onActions(sheet, {
    save: async () => {
      if (route && (await saveRoute(route, outing.start ?? route.coords[0]))) markSaved();
    },
    gpx: () =>
      void shareOrDownload(
        `${fileSafe(`${outing.name}-${new Date(outing.startedAt).toISOString().slice(0, 10)}`)}.gpx`,
        toGpx(outing.name, outing.track),
        'application/gpx+xml',
      ),
    done: () => ctx.go(justFinished ? { name: 'plan' } : { name: 'library', tab: 'history' }),
  });

  requestAnimationFrame(() => ctx.view.fit(outing.track, sheet.offsetHeight));
}
