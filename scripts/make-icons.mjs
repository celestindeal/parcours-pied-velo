// Génère les icônes PNG de l'app (sans dépendance) : fond vert, boucle blanche, point de départ.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Dessin en coordonnées normalisées [0,1], anti-crénelage par sur-échantillonnage 4×4.
function draw(u, v, scale) {
  // centrage + réduction (zone de sécurité pour les icônes « maskable »)
  const x = (u - 0.5) / scale + 0.5;
  const y = (v - 0.5) / scale + 0.5;
  const bg = [15, 118, 110];
  // boucle : ellipse un peu penchée (anneau)
  const cx = 0.5, cy = 0.53, rx = 0.3, ry = 0.24;
  const a = -0.35;
  const dx = x - cx, dy = y - cy;
  const px = dx * Math.cos(a) - dy * Math.sin(a);
  const py = dx * Math.sin(a) + dy * Math.cos(a);
  const d = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2);
  const ring = Math.abs(d - 1) * Math.min(rx, ry) < 0.045;
  // point de départ (cercle orange bordé de blanc) en bas à gauche de la boucle
  const sx = cx + (-rx * 0.72) * Math.cos(-a) - (ry * 0.69) * Math.sin(-a);
  const sy = cy + (-rx * 0.72) * Math.sin(-a) + (ry * 0.69) * Math.cos(-a);
  const ds = Math.hypot(x - sx, y - sy);
  if (ds < 0.07) return [249, 115, 22];
  if (ds < 0.1) return [255, 255, 255];
  if (ring) return [255, 255, 255];
  return bg;
}

function render(size, { scale = 1, rounded = false } = {}) {
  const S = 4;
  return png(size, (X, Y) => {
    let r = 0, g = 0, b = 0, cov = 0;
    for (let i = 0; i < S; i++)
      for (let j = 0; j < S; j++) {
        const u = (X + (i + 0.5) / S) / size;
        const v = (Y + (j + 0.5) / S) / size;
        if (rounded) {
          const k = 0.22; // coins arrondis
          const qx = Math.max(Math.abs(u - 0.5) - (0.5 - k), 0);
          const qy = Math.max(Math.abs(v - 0.5) - (0.5 - k), 0);
          if (Math.hypot(qx, qy) > k) continue;
        }
        const c = draw(u, v, scale);
        r += c[0]; g += c[1]; b += c[2]; cov++;
      }
    if (!cov) return [0, 0, 0, 0];
    return [r / cov, g / cov, b / cov, Math.round((cov / (S * S)) * 255)];
  });
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', render(192, { rounded: true }));
writeFileSync('public/icons/icon-512.png', render(512, { rounded: true }));
writeFileSync('public/icons/icon-maskable-512.png', render(512, { scale: 0.78 }));
writeFileSync('public/icons/apple-touch-icon.png', render(180)); // iOS arrondit lui-même
console.log('Icônes générées dans public/icons/');
