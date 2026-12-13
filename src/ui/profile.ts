/** Mini profil altimétrique en SVG. */
import { cumulativeDistances, type LatLonEle } from '../core/geo';

export function elevationSvg(coords: LatLonEle[], width = 300, height = 40): string {
  const pts = coords.filter((c) => c.ele !== undefined);
  if (pts.length < 2) return '';
  const cum = cumulativeDistances(pts);
  const total = cum[cum.length - 1] || 1;
  let min = Infinity;
  let max = -Infinity;
  for (const p of pts) {
    min = Math.min(min, p.ele!);
    max = Math.max(max, p.ele!);
  }
  // on garde au moins 30 m d'amplitude pour ne pas exagérer un terrain plat
  if (max - min < 30) {
    const mid = (max + min) / 2;
    min = mid - 15;
    max = mid + 15;
  }
  const step = Math.max(1, Math.floor(pts.length / width));
  const xy: string[] = [];
  for (let i = 0; i < pts.length; i += step) {
    const x = (cum[i] / total) * width;
    const y = height - 3 - ((pts[i].ele! - min) / (max - min)) * (height - 8);
    xy.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const line = `M${xy.join(' L')}`;
  const area = `${line} L${width},${height} L0,${height} Z`;
  return `<svg class="profile" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="Profil altimétrique : de ${Math.round(min)} à ${Math.round(max)} m">
    <path class="area" d="${area}"/><path class="line" d="${line}" vector-effect="non-scaling-stroke"/></svg>`;
}
