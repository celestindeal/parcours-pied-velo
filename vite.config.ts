import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// Nom du dépôt GitHub : l'app est servie sous https://<utilisateur>.github.io/<repo>/
const REPO = 'parcours-pied-velo';

/** Génère sw.js avec la liste des fichiers à précharger (noms hachés par Vite). */
function serviceWorker(): Plugin {
  return {
    name: 'boucles-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const statics = [
        './',
        'manifest.webmanifest',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/apple-touch-icon.png',
        'icons/icon-maskable-512.png',
      ];
      const precache = [...new Set([...statics, ...files])];
      const version = Date.now().toString(36);
      const src = readFileSync(new URL('./sw/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  base: `/${REPO}/`,
  plugins: [serviceWorker()],
  build: { target: 'es2020', sourcemap: false },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
} as Parameters<typeof defineConfig>[0]);
