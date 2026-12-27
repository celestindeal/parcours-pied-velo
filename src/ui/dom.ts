/** Petits utilitaires DOM (pas de framework). */

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function $(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} introuvable`);
  return e;
}

export function qs<T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): T {
  const e = root.querySelector<T>(sel);
  if (!e) throw new Error(`${sel} introuvable`);
  return e;
}

/** Gestionnaires posés par l'écran courant, retirés au changement d'écran. */
const screenListeners: Array<() => void> = [];

/**
 * Associe des gestionnaires de clic aux éléments portant `data-action`.
 * Les conteneurs (#sheet, #fab…) sont réutilisés d'un écran à l'autre : les
 * gestionnaires sont donc retirés par `clearActions()` à chaque changement d'écran.
 */
export function onActions(root: HTMLElement, handlers: Record<string, (el: HTMLElement, ev: Event) => void>): void {
  const listener = (ev: Event) => {
    const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!t || !root.contains(t)) return;
    const h = handlers[t.dataset.action!];
    if (h) {
      ev.preventDefault();
      h(t, ev);
    }
  };
  root.addEventListener('click', listener);
  screenListeners.push(() => root.removeEventListener('click', listener));
}

/** Retire les gestionnaires de clic de l'écran précédent. */
export function clearActions(): void {
  for (const off of screenListeners.splice(0)) off();
}

export function toast(message: string, kind: 'info' | 'error' = 'info', ms = 3500): void {
  const box = $('toast');
  const d = document.createElement('div');
  d.textContent = message;
  if (kind === 'error') d.className = 'error';
  box.appendChild(d);
  setTimeout(() => d.remove(), kind === 'error' ? Math.max(ms, 6000) : ms);
}

/** Boîte de dialogue simple. Renvoie l'index du bouton choisi (ou -1 si fermée). */
export function dialog(title: string, message: string, buttons: Array<{ label: string; kind?: 'primary' | 'danger' }>): Promise<number> {
  return new Promise((resolve) => {
    const m = $('modal');
    m.innerHTML = `<div class="backdrop"><div class="dialog" role="dialog" aria-modal="true">
      <h2>${esc(title)}</h2><p>${message}</p>
      <div class="row">${buttons.map((b, i) => `<button data-i="${i}" class="${b.kind ?? ''}">${esc(b.label)}</button>`).join('')}</div>
    </div></div>`;
    const close = (i: number) => {
      m.innerHTML = '';
      resolve(i);
    };
    m.querySelectorAll<HTMLButtonElement>('button[data-i]').forEach((b) => b.addEventListener('click', () => close(Number(b.dataset.i))));
    qs(m, '.backdrop').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) close(-1);
    });
  });
}

export async function confirmDialog(title: string, message: string, ok = 'Confirmer', danger = false): Promise<boolean> {
  return (await dialog(title, message, [{ label: 'Annuler' }, { label: ok, kind: danger ? 'danger' : 'primary' }])) === 1;
}

/** Demande un texte. Renvoie `null` si l'utilisateur annule. */
export function promptDialog(title: string, label: string, value: string, ok: string): Promise<string | null> {
  return new Promise((resolve) => {
    const m = $('modal');
    // en haut de l'écran : le clavier du téléphone couvre le bas
    m.innerHTML = `<div class="backdrop from-top"><form class="dialog" role="dialog" aria-modal="true">
      <h2>${esc(title)}</h2>
      <label class="field"><span>${esc(label)}</span><input type="text" maxlength="80" value="${esc(value)}" autocomplete="off" enterkeyhint="done"></label>
      <div class="row"><button type="button" data-cancel>Annuler</button><button type="submit" class="primary">${esc(ok)}</button></div>
    </form></div>`;
    const input = qs<HTMLInputElement>(m, 'input');
    const close = (v: string | null) => {
      m.innerHTML = '';
      resolve(v);
    };
    input.addEventListener('focus', () => input.select());
    qs(m, 'form').addEventListener('submit', (e) => {
      e.preventDefault();
      close(input.value.trim());
    });
    qs(m, '[data-cancel]').addEventListener('click', () => close(null));
    qs(m, '.backdrop').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) close(null);
    });
  });
}

/** Télécharge (ou partage, sur iPhone) un fichier texte. */
export async function shareOrDownload(filename: string, content: string, mime: string): Promise<void> {
  const blob = new Blob([content], { type: mime });
  const file = typeof File !== 'undefined' ? new File([blob], filename, { type: mime }) : null;
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (file && nav.canShare?.({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Nom de fichier sûr. */
export function fileSafe(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

/** Met à jour la variable CSS indiquant la hauteur du panneau bas (pour décaler l'attribution). */
export function trackSheetHeight(): void {
  const sheet = $('sheet');
  const update = () => document.documentElement.style.setProperty('--sheet-h', `${sheet.offsetHeight}px`);
  new ResizeObserver(update).observe(sheet);
  update();
}
