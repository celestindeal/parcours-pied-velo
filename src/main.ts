import 'leaflet/dist/leaflet.css';
import './style.css';
import { getSettings } from './storage/settings';
import { createApp } from './ui/app';
import { mountLibrary } from './ui/library';
import { mountNavigation } from './ui/navigation';
import { mountPlanner } from './ui/planner';
import { mountResults } from './ui/results';
import { mountSummary } from './ui/summary';
import { toast } from './ui/dom';

const ctx = createApp({
  plan: (c) => mountPlanner(c),
  results: (c) => mountResults(c),
  nav: (c, s) => (s.name === 'nav' ? mountNavigation(c, s.route) : undefined),
  summary: (c, s) => (s.name === 'summary' ? mountSummary(c, s.outing, s.justFinished) : undefined),
  library: (c, s) => (s.name === 'library' ? mountLibrary(c, s.tab, s.firstRun) : undefined),
});

// Premier lancement : on demande la clé ORS.
if (!getSettings().orsKey) ctx.go({ name: 'library', tab: 'settings', firstRun: true });
else ctx.go({ name: 'plan' });

window.addEventListener('offline', () => toast('Hors connexion : la navigation continue, mais pas de nouveau calcul de parcours.', 'error'));
window.addEventListener('online', () => toast('Connexion rétablie.'));

// Service worker : uniquement en production (GitHub Pages).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}
