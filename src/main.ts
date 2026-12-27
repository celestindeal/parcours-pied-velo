import 'leaflet/dist/leaflet.css';
import './style.css';
import { buildOuting, isStale, withoutGap, type ActiveSession } from './core/session';
import { formatDate } from './core/format';
import { newId, saveOuting } from './storage/library';
import { clearSession, loadResults, loadSession } from './storage/session';
import { getSettings } from './storage/settings';
import { createApp } from './ui/app';
import { mountLibrary } from './ui/library';
import { mountNavigation } from './ui/navigation';
import { mountPlanner } from './ui/planner';
import { mountResults } from './ui/results';
import { mountSummary } from './ui/summary';
import { dialog, toast } from './ui/dom';

const ctx = createApp({
  plan: (c) => mountPlanner(c),
  results: (c) => mountResults(c),
  nav: (c, s) => (s.name === 'nav' ? mountNavigation(c, s.route, s.resume) : undefined),
  summary: (c, s) => (s.name === 'summary' ? mountSummary(c, s.outing, s.justFinished) : undefined),
  library: (c, s) => (s.name === 'library' ? mountLibrary(c, s.tab, s.firstRun) : undefined),
});

/** Rouvre une sortie interrompue par la fermeture de l'app. */
async function resume(session: ActiveSession): Promise<void> {
  if (isStale(session, Date.now())) {
    const choice = await dialog('Sortie non terminée', `Une sortie du ${formatDate(session.startedAt)} est restée ouverte.`, [
      { label: 'La terminer' },
      { label: 'Reprendre', kind: 'primary' },
    ]);
    if (choice === 0) {
      const outing = buildOuting(session, newId(), session.updatedAt);
      try {
        if (outing.track.length >= 2) await saveOuting(outing);
        await clearSession();
      } catch {
        toast('Impossible d’enregistrer la sortie (stockage plein ?).', 'error');
      }
      ctx.go({ name: 'summary', outing, justFinished: true });
      return;
    }
    session = withoutGap(session);
  }
  ctx.start = { lat: session.start.lat, lon: session.start.lon, label: 'Départ de la sortie', kind: 'map' };
  ctx.go({ name: 'nav', route: session.route, resume: session });
}

/** Premier écran : on revient là où l'utilisateur en était quand le téléphone a fermé l'app. */
async function boot(): Promise<void> {
  const [session, draft] = await Promise.all([loadSession(), loadResults()]);
  if (session) return resume(session);
  // Premier lancement : on demande la clé ORS.
  if (!getSettings().orsKey) return ctx.go({ name: 'library', tab: 'settings', firstRun: true });
  if (draft?.routes.length) {
    Object.assign(ctx, draft);
    return ctx.go({ name: 'results' });
  }
  ctx.go({ name: 'plan' });
}
void boot();

window.addEventListener('offline', () => toast('Hors connexion : la navigation continue, mais pas de nouveau calcul de parcours.', 'error'));
window.addEventListener('online', () => toast('Connexion rétablie.'));

// Service worker : uniquement en production (GitHub Pages).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}
