/** Génération de fichiers GPX 1.1. */
import type { LatLonEle } from './geo';

export interface GpxPoint extends LatLonEle {
  /** Horodatage (ms), pour une trace enregistrée. */
  t?: number;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Construit un GPX contenant une trace (`trk`). */
export function toGpx(name: string, points: GpxPoint[], description = ''): string {
  const pts = points
    .map((p) => {
      const ele = p.ele !== undefined && isFinite(p.ele) ? `<ele>${p.ele.toFixed(1)}</ele>` : '';
      const time = p.t !== undefined ? `<time>${new Date(p.t).toISOString()}</time>` : '';
      return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}${time}</trkpt>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Boucles — parcours à pied et à vélo" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(name)}</name>${description ? `<desc>${escapeXml(description)}</desc>` : ''}</metadata>
  <trk>
    <name>${escapeXml(name)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}
