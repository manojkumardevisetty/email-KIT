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
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';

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
// ---------- the person's own picture: an uploaded photo/selfie, or one of the ready-made avatars ----------
const DIR = process.env.AVATAR_DIR || '/data/avatars';
const key = (email) => createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 32);
const PRESET = [['🦊', '#f97316', '#fde68a'], ['🐼', '#334155', '#cbd5e1'], ['🦁', '#d97706', '#fef3c7'], ['🐯', '#ea580c', '#fed7aa'], ['🐨', '#64748b', '#e2e8f0'], ['🐸', '#16a34a', '#bbf7d0'],
  ['🐙', '#db2777', '#fbcfe8'], ['🦉', '#7c3aed', '#ddd6fe'], ['🌵', '#15803d', '#d9f99d'], ['🚀', '#2563eb', '#bfdbfe'], ['🌈', '#0891b2', '#a5f3fc'], ['⚡', '#ca8a04', '#fef08a']];
export const presets = () => PRESET.map((_, n) => ({ n, svg: presetSvg(n) }));
function presetSvg(n) { const [e, a, b] = PRESET[n] || PRESET[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/><text x="48" y="64" font-size="46" text-anchor="middle">${e}</text></svg>`; }
// real images only (checked by their first bytes, not by what the browser claims)
function sniff(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
export async function setOwn(email, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100) throw Object.assign(new Error('Pick a photo.'), { status: 400 });
  if (buf.length > 3_000_000) throw Object.assign(new Error('That photo is too big. Pick one under 3 MB.'), { status: 413 });
  const type = sniff(buf); if (!type) throw Object.assign(new Error('Use a JPG, PNG or WebP photo.'), { status: 415 });
  await save(email, { type, data: buf.toString('base64') });
}
export async function setPreset(email, n) {
  n = Number(n); if (!Number.isInteger(n) || !PRESET[n]) throw Object.assign(new Error('Pick one of the avatars.'), { status: 400 });
  await save(email, { preset: n });
}
async function save(email, rec) {
  await mkdir(DIR, { recursive: true, mode: 0o700 }); const f = `${DIR}/${key(email)}.json`;
  await writeFile(`${f}.tmp`, JSON.stringify({ ...rec, at: Date.now() }), { mode: 0o600 }); await rename(`${f}.tmp`, f);
}
export async function removeOwn(email) { await unlink(`${DIR}/${key(email)}.json`).catch(() => {}); }
export async function own(email) {
  try { const r = JSON.parse(await readFile(`${DIR}/${key(email)}.json`, 'utf8'));
    if (Number.isInteger(r.preset)) return { buf: Buffer.from(presetSvg(r.preset)), type: 'image/svg+xml', own: 'preset', preset: r.preset, at: r.at };
    if (r.data) return { buf: Buffer.from(r.data, 'base64'), type: r.type, own: 'photo', at: r.at };
  } catch {}
  return null;
}
const inflight = new Map();
export async function avatar(email) {
  const e = String(email || '').trim().toLowerCase(); if (!EMAIL.test(e)) return null;
  const mine = await own(e); if (mine) return mine;   // someone on GlobalHostia Workspace who set a picture
  const hit = cache.get(e); if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG)) return hit.img;
  if (!inflight.has(e)) inflight.set(e, find(e).catch(() => null).then((img) => { inflight.delete(e); if (cache.size > MAXN) cache.delete(cache.keys().next().value); cache.set(e, { at: Date.now(), img }); return img; }));
  return inflight.get(e);
}
export const _t = { isPrivate, baseDomain, FREE };
