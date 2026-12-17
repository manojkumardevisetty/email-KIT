// Share cards: the 1200×630 picture WhatsApp, LinkedIn, X, Telegram and Slack show for a booking, meeting or sign-in link.
// Each company picks one of five templates in the admin (Logo and colours); the card fills in its logo, name and colour.
// Text colour is chosen from the brand colour so it always reads; logos sit on a white tile so any logo shows.
import { Resvg } from '@resvg/resvg-js';

export const TEMPLATES = [
  { id: 'clean', name: 'Clean', hint: 'White card, logo on top, brand colour as a bottom band' },
  { id: 'bold', name: 'Bold', hint: 'The whole card in your brand colour' },
  { id: 'split', name: 'Split', hint: 'Big logo on a soft brand panel; best for wordmarks' },
  { id: 'night', name: 'Night', hint: 'Black card with your colour as an accent' },
  { id: 'personal', name: 'Personal', hint: 'The person’s photo up front; made for booking links' },
];
export const isTemplate = (t) => TEMPLATES.some((x) => x.id === t);

const W = 1200, H = 630, FONT = 'Inter, Noto Sans, Noto Sans Arabic, DejaVu Sans, sans-serif';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : '#5b34d0');
const rgb = (c) => { const n = parseInt(hex(c).slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const lum = (c) => { const v = rgb(c).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const tint = (c, a) => `rgb(${rgb(c).map((v) => Math.round(255 - (255 - v) * a)).join(',')})`;
const initials = (s) => String(s || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

// rough word wrap: Inter is about 0.54 em per character on average (bold a bit wider)
function wrap(text, size, width, lines = 2, bold = true) {
  const per = Math.max(4, Math.floor(width / (size * (bold ? 0.57 : 0.52))));
  const words = String(text || '').split(/\s+/).filter(Boolean), out = []; let cur = '';
  for (const w of words) {
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= per) cur += ' ' + w; else { out.push(cur); cur = w; }
    if (out.length === lines) break;
  }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && words.join(' ').length > out.join(' ').length) out[lines - 1] = out[lines - 1].replace(/\s*\S{0,3}$/, '').slice(0, per - 1) + '…';
  return out.map((l) => (l.length > per ? l.slice(0, per - 1) + '…' : l));
}
const textLines = (lines, x, y, size, lh, attrs) => lines.map((l, n) => `<text x="${x}" y="${y + n * lh}" font-size="${size}" ${attrs}>${esc(l)}</text>`).join('');

// SVG pictures are drawn to PNG first: text inside an embedded SVG gets no font otherwise
const rasters = new Map();
function raster(p) {
  if (!p?.buf || !/image\/(png|jpe?g|webp|svg\+xml)/.test(p.type || '')) return null;
  if (p.type !== 'image/svg+xml') return p;
  const k = p.buf.length + ':' + p.buf.subarray(0, 64).toString('base64');
  if (!rasters.has(k)) { try { rasters.set(k, { type: 'image/png', buf: new Resvg(p.buf, { font: { loadSystemFonts: true, defaultFontFamily: 'Inter' }, fitTo: { mode: 'width', value: 600 } }).render().asPng() }); } catch { rasters.set(k, null); } if (rasters.size > 200) rasters.delete(rasters.keys().next().value); }
  return rasters.get(k);
}
// the logo inside a white tile (or the company's initials on its colour when there is no logo)
function logoTile(x, y, s, r, logo, brand, name, plate = true) {
  const pad = Math.round(s * 0.14);
  const tile = plate ? `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${r}" fill="#ffffff"/>` : '';
  const img = raster(logo);
  if (img) return `${tile}<image x="${x + pad}" y="${y + pad}" width="${s - 2 * pad}" height="${s - 2 * pad}" preserveAspectRatio="xMidYMid meet" href="data:${img.type};base64,${img.buf.toString('base64')}"/>`;
  // no logo: the initials, on the brand colour (or brand-coloured initials on the white tile when the card is already that colour)
  if (plate) return `${tile}<text x="${x + s / 2}" y="${y + s / 2 + s * 0.13}" font-size="${Math.round(s * 0.36)}" font-weight="800" fill="${lum(brand) > 0.3 ? '#111111' : brand}" text-anchor="middle">${esc(initials(name))}</text>`;
  const ink = lum(brand) > 0.55 ? '#111111' : '#ffffff';
  return `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${r}" fill="${brand}"/><text x="${x + s / 2}" y="${y + s / 2 + s * 0.13}" font-size="${Math.round(s * 0.36)}" font-weight="800" fill="${ink}" text-anchor="middle">${esc(initials(name))}</text>`;
}
const personCircle = (cx, cy, r, photo, brand, name) => {
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r + 9}" fill="#ffffff"/><circle cx="${cx}" cy="${cy}" r="${r + 9}" fill="none" stroke="${brand}" stroke-width="5"/>`;
  const img = raster(photo);
  if (img) return `${ring}<clipPath id="pc"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath><image x="${cx - r}" y="${cy - r}" width="${2 * r}" height="${2 * r}" preserveAspectRatio="xMidYMid slice" clip-path="url(#pc)" href="data:${img.type};base64,${img.buf.toString('base64')}"/>`;
  return `${ring}<text x="${cx}" y="${cy + r * 0.34}" font-size="${Math.round(r * 0.9)}" font-weight="800" fill="${lum(brand) > 0.35 ? '#111111' : brand}" text-anchor="middle">${esc(initials(name))}</text>`;
};

/** The card as SVG. c = { template, color, company, logo:{buf,type}, kicker, title, sub, person, photo:{buf,type} } */
export function svg(c) {
  const tpl = isTemplate(c.template) ? c.template : 'clean', brand = hex(c.color), L = lum(brand);
  const on = L < 0.4 ? '#ffffff' : '#111111', name = String(c.company || 'Workspace').slice(0, 60);
  const title = c.title || '', sub = c.sub || '', kicker = String(c.kicker || '').toUpperCase();
  let body = '';
  if (tpl === 'clean') {
    const t = wrap(title, 64, 1040);
    body = `<rect width="${W}" height="${H}" fill="#ffffff"/>${logoTile(80, 72, 88, 20, c.logo, brand, name, false)}
      <text x="190" y="128" font-size="34" font-weight="700" fill="#111111">${esc(name)}</text>
      ${textLines(t, 80, 470 - (t.length - 1) * 74, 64, 74, 'font-weight="800" fill="#111111" letter-spacing="-1.2"')}
      <text x="80" y="530" font-size="32" fill="#555555">${esc(wrap(sub, 32, 1040, 1, false)[0] || '')}</text>
      <rect y="${H - 20}" width="${W}" height="20" fill="${brand}"/>`;
  } else if (tpl === 'bold') {
    const t = wrap(title, 68, 1040);
    body = `<rect width="${W}" height="${H}" fill="${brand}"/>${logoTile(80, 72, 104, 24, c.logo, brand, name)}
      <text x="208" y="138" font-size="34" font-weight="700" fill="${on}">${esc(name)}</text>
      ${textLines(t, 80, 480 - (t.length - 1) * 78, 68, 78, `font-weight="800" fill="${on}" letter-spacing="-1.4"`)}
      <text x="80" y="548" font-size="32" fill="${on}" fill-opacity="0.85">${esc(wrap(sub, 32, 1040, 1, false)[0] || '')}</text>`;
  } else if (tpl === 'split') {
    const t = wrap(title, 56, 640, 3), top = 315 - ((t.length * 66 + 110) / 2);
    body = `<rect width="${W}" height="${H}" fill="#ffffff"/><rect width="460" height="${H}" fill="${tint(brand, 0.12)}"/>
      ${logoTile(134, 170, 192, 44, c.logo, brand, name)}
      ${textLines(wrap(name, 32, 380, 2), 230, 432, 32, 40, 'font-weight="700" fill="#111111" text-anchor="middle"')}
      <text x="528" y="${top + 26}" font-size="26" font-weight="700" fill="${L > 0.35 ? '#111111' : brand}" letter-spacing="2">${esc(kicker)}</text>
      ${textLines(t, 528, top + 104, 56, 66, 'font-weight="800" fill="#111111" letter-spacing="-1"')}
      ${textLines(wrap(sub, 30, 620, 2, false), 528, top + 104 + t.length * 66 + 10, 30, 40, 'fill="#555555"')}`;
  } else if (tpl === 'night') {
    const t = wrap(title, 64, 1040), accent = L < 0.05 ? '#ffffff' : brand;
    body = `<rect width="${W}" height="${H}" fill="#0b0b0d"/><defs><radialGradient id="g" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${brand}" stop-opacity="${L < 0.05 ? 0.25 : 0.55}"/><stop offset="1" stop-color="${brand}" stop-opacity="0"/></radialGradient></defs>
      <circle cx="1060" cy="90" r="380" fill="url(#g)"/>${logoTile(80, 72, 96, 22, c.logo, brand, name)}
      <text x="200" y="132" font-size="34" font-weight="700" fill="#ffffff">${esc(name)}</text>
      <rect x="80" y="${396 - (t.length - 1) * 74}" width="112" height="8" rx="4" fill="${accent}"/>
      ${textLines(t, 80, 470 - (t.length - 1) * 74, 64, 74, 'font-weight="800" fill="#ffffff" letter-spacing="-1.2"')}
      <text x="80" y="530" font-size="32" fill="#b8b8c0">${esc(wrap(sub, 32, 1040, 1, false)[0] || '')}</text>`;
  } else {
    const t = wrap(title, 56, 640, 3), top = 315 - ((t.length * 66 + 140) / 2);
    body = `<rect width="${W}" height="${H}" fill="${tint(brand, 0.12)}"/>${personCircle(250, 315, 150, c.photo, brand, c.person || name)}
      ${textLines(t, 470, top + 56, 56, 66, 'font-weight="800" fill="#111111" letter-spacing="-1"')}
      ${textLines(wrap(sub, 30, 640, 2, false), 470, top + 56 + t.length * 66, 30, 40, 'fill="#444444"')}
      ${logoTile(470, top + 56 + t.length * 66 + 60, 56, 14, c.logo, brand, name)}
      <text x="542" y="${top + 56 + t.length * 66 + 98}" font-size="28" font-weight="700" fill="#111111">${esc(name)}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">${body}</svg>`;
}

// rendered cards are kept for a while (a link shared in a big group is fetched by many apps at once)
const cache = new Map();
export function png(c, key) {
  if (key && cache.has(key)) return cache.get(key);
  const out = new Resvg(svg(c), { font: { loadSystemFonts: true, defaultFontFamily: 'Inter' }, fitTo: { mode: 'width', value: W } }).render().asPng();
  if (key) { cache.set(key, out); if (cache.size > 300) cache.delete(cache.keys().next().value); }
  return out;
}
