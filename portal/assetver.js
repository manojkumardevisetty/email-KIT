// Long-lived caching for /public files without stale pages after a deploy:
// pages (HTML) are sent with Cache-Control: no-cache, and every local script, stylesheet and image they reference gets
// ?v=<hash of the public folder>, so browsers keep those for a year and fetch new ones as soon as anything changes.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ASSET = /\b(src|href)="(\/(?!\/)[^"?#]+\.(?:js|mjs|css|svg|png|jpe?g|webp|ico|woff2?|webmanifest))"/g;

function hashDir(dir) {
  const h = createHash('sha256');
  const walk = (d) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); const s = statSync(p); if (s.isDirectory()) walk(p); else h.update(n).update(readFileSync(p)); } };
  try { walk(dir); } catch { /* missing folder: still a stable value */ }
  return h.digest('hex').slice(0, 12);
}

export const VERSION = process.env.ASSET_VERSION || hashDir('public');
/** add ?v=<VERSION> to every local asset in a page */
export const versioned = (html) => html.replace(ASSET, (_m, attr, path) => `${attr}="${path}?v=${VERSION}"`);
/** options for express.static: a year + immutable when asked for a versioned URL, otherwise revalidate every time */
export const staticOptions = {
  index: false, cacheControl: false,
  setHeaders: (res) => res.setHeader('Cache-Control', res.req?.query?.v ? 'public, max-age=31536000, immutable' : 'no-cache'),
};
const pages = new Map();
/** send public/<name> with versioned asset links (read once; files are baked into the image) */
export function pageHtml(name) {
  if (!pages.has(name)) pages.set(name, versioned(readFileSync(join('public', name), 'utf8')));
  return pages.get(name);
}
export function sendPage(res, name, headers = {}) {
  if (!pages.has(name)) pages.set(name, versioned(readFileSync(join('public', name), 'utf8')));
  res.set({ 'Cache-Control': 'no-cache', ...headers }).type('html').send(pages.get(name));
}
