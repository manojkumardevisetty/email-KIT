// Sender pictures for Mail and Home, like Gmail and Outlook show them:
//   1. the person's Gravatar photo (if they have one),
//   2. the company's verified brand logo (BIMI: TXT default._bimi.<domain>, the logo banks, PayPal, Google, etc. publish),
//   3. for company addresses (not Gmail/Outlook/Yahoo…), the company's site icon (apple-touch-icon, then favicon).
// No image → 404, and the page keeps the coloured letters. Results are cached (found 7 days, not found 1 day).
// Note: Google Workspace / Microsoft profile photos are private to Google/Microsoft; nobody else can fetch them.
// Safety: https only, no IP-literal hosts, every host must resolve to public addresses, 4 s timeout, 200 KB cap, images only.
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

const TTL = 7 * 864e5, NEG = 864e5, MAX = 200_000, MAXN = 5000;
const cache = new Map();
const FREE = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'yandex.com', 'mail.com', 'zoho.com', 'zohomail.com', 'hey.com', 'fastmail.com', 'tutanota.com', 'qq.com', '163.com']);
const EMAIL = /^[^\s@<>"']{1,64}@([a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+)$/i;

function isPrivate(ip) {
  if (net.isIPv6(ip)) { const x = ip.toLowerCase(); if (x.startsWith('::ffff:')) return isPrivate(x.slice(7));
    return x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe8') || x.startsWith('fe9') || x.startsWith('fea') || x.startsWith('feb') || x.startsWith('64:ff9b'); }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
async function publicHost(host) {
  if (!host || net.isIP(host) || !/^[a-z0-9.-]+$/i.test(host)) return false;
  const addrs = await dns.lookup(host, { all: true }).catch(() => []);
  return addrs.length > 0 && !addrs.some((a) => isPrivate(a.address));
}
async function get(url, hops = 2) {
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || !(await publicHost(u.hostname))) return null;
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 4000);
  try {
    const r = await fetch(u, { redirect: 'manual', signal: ac.signal, headers: { 'user-agent': 'GlobalHostia-Workspace-Avatar/1', accept: 'image/*' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location') && hops > 0) { clearTimeout(tm); return get(new URL(r.headers.get('location'), u).href, hops - 1); }
    if (!r.ok) return null;
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(type)) return null;
    const reader = r.body.getReader(); const parts = []; let n = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > MAX) { ac.abort(); return null; } parts.push(value); }
    return n > 60 ? { buf: Buffer.concat(parts), type } : null;
  } catch { return null; } finally { clearTimeout(tm); }
}
// example.co.uk → example.co.uk, mail.example.com → example.com (good enough for logos)
function baseDomain(d) { const p = d.split('.'); return p.length > 2 && p[p.length - 2].length <= 3 && p[p.length - 1].length === 2 ? p.slice(-3).join('.') : p.slice(-2).join('.'); }
async function bimi(domain) {
  const recs = await dns.resolveTxt(`default._bimi.${domain}`).catch(() => []);
  const txt = recs.map((r) => r.join('')).find((t) => /^v=BIMI1/i.test(t));
  const l = txt && /(?:^|;)\s*l=([^;\s]+)/i.exec(txt)?.[1];
  return l ? get(l) : null;
}
async function find(email) {
  const e = email.toLowerCase(); const domain = EMAIL.exec(e)[1]; const base = baseDomain(domain);
  const g = await get(`https://gravatar.com/avatar/${createHash('sha256').update(e).digest('hex')}?s=96&d=404`); if (g) return g;
  if (FREE.has(base)) return null;
  const hit = logos.get(base); if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG)) return hit.img;
  const img = await companyLogo(domain, base); if (logos.size > MAXN) logos.delete(logos.keys().next().value); logos.set(base, { at: Date.now(), img }); return img;
}
const logos = new Map();   // one lookup per company, shared by everyone who writes from it
async function companyLogo(domain, base) {
  const b = (await bimi(domain)) || (domain !== base ? await bimi(base) : null); if (b) return b;
  for (const host of [base, `www.${base}`]) {
    for (const path of ['/apple-touch-icon.png', '/favicon.ico']) { const f = await get(`https://${host}${path}`); if (f) return f; }
  }
  return null;
}
const inflight = new Map();
export async function avatar(email) {
  const e = String(email || '').trim().toLowerCase(); if (!EMAIL.test(e)) return null;
  const hit = cache.get(e); if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG)) return hit.img;
  if (!inflight.has(e)) inflight.set(e, find(e).catch(() => null).then((img) => { inflight.delete(e); if (cache.size > MAXN) cache.delete(cache.keys().next().value); cache.set(e, { at: Date.now(), img }); return img; }));
  return inflight.get(e);
}
export const _t = { isPrivate, baseDomain, FREE };
