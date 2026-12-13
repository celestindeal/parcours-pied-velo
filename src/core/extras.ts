/** Lecture des informations annexes ORS (type de voie, revêtement). */
import type { ExtraSummary } from './route';

/** Codes ORS « waytype » regroupés en grandes familles lisibles. */
export function waytypeFamily(code: number): string {
  switch (code) {
    case 1:
    case 2:
      return 'route';
    case 3:
      return 'rue';
    case 4:
    case 5:
    case 7:
    case 8:
      return 'chemins';
    case 6:
      return 'piste cyclable';
    case 9:
      return 'bac';
    default:
      return 'autre';
  }
}

/** Codes ORS « surface » regroupés. */
export function surfaceFamily(code: number): string {
  if ([1, 3, 4, 14].includes(code)) return 'revêtu';
  if ([5, 6, 7].includes(code)) return 'pavés/autre dur';
  if ([2, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18].includes(code)) return 'non revêtu';
  return 'inconnu';
}

export interface Share {
  label: string;
  percent: number;
}

/** Regroupe un résumé ORS par famille et renvoie les parts triées (en %). */
export function groupShares(summary: ExtraSummary[] | undefined, family: (code: number) => string): Share[] {
  if (!summary || summary.length === 0) return [];
  const total = summary.reduce((s, x) => s + x.distance, 0);
  if (total <= 0) return [];
  const m = new Map<string, number>();
  for (const x of summary) m.set(family(x.value), (m.get(family(x.value)) ?? 0) + x.distance);
  return [...m.entries()]
    .map(([label, d]) => ({ label, percent: Math.round((d / total) * 100) }))
    .filter((s) => s.percent > 0)
    .sort((a, b) => b.percent - a.percent);
}

/** « 60 % chemins, 40 % route » (on masque les familles marginales et « autre »/« inconnu » si possible). */
export function sharesText(shares: Share[], max = 3): string {
  const main = shares.filter((s) => s.label !== 'autre' && s.label !== 'inconnu');
  const list = (main.length ? main : shares).slice(0, max);
  return list.map((s) => `${s.percent} % ${s.label}`).join(', ');
}
