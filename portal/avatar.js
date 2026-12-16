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
function goodIcon(f) {
  if (f.type !== 'image/png' || f.buf.length < 24 || f.buf.toString('ascii', 12, 16) !== 'IHDR') return false;
  const w = f.buf.readUInt32BE(16), h = f.buf.readUInt32BE(20);
  return w >= 96 && h >= 96 && w / h > 0.85 && w / h < 1.18;
}
const logos = new Map();   // one lookup per company, shared by everyone who writes from it
async function companyLogo(domain, base) {
  const b = (await bimi(domain)) || (domain !== base ? await bimi(base) : null); if (b) return b;
  // a site icon only when it is a real, square, big-enough PNG (tiny favicons look broken when enlarged)
  for (const host of [base, `www.${base}`]) { const f = await get(`https://${host}/apple-touch-icon.png`); if (f && goodIcon(f)) return f; }
  return null;
}
// ---------- the person's own picture: an uploaded photo/selfie, or one of the ready-made avatars ----------
const DIR = process.env.AVATAR_DIR || '/data/avatars';
const key = (email) => createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 32);
// 16 illustrated avatars (flat drawings on a circle: landscapes, shapes, animals), drawn here so they load instantly and never change
const PRESET = [
  // landscapes
  ['Mountains', '<rect width="96" height="96" fill="#cfe8ff"/><circle cx="68" cy="30" r="10" fill="#ffd166"/><path d="M0 78 30 38l18 24 12-14 36 30v18H0z" fill="#3a86ff"/><path d="M30 38l8 11-8 6-8-5z" fill="#fff"/><path d="M0 84c24-8 48-8 96 0v12H0z" fill="#2a9d8f"/>'],
  ['Sea at night', '<rect width="96" height="96" fill="#1d3557"/><circle cx="64" cy="30" r="12" fill="#f1faee"/><circle cx="70" cy="26" r="11" fill="#1d3557"/><circle cx="24" cy="20" r="1.5" fill="#fff"/><circle cx="40" cy="34" r="1.2" fill="#fff"/><path d="M0 62c16-6 32 6 48 0s32 6 48 0v34H0z" fill="#457b9d"/><path d="M0 74c16-6 32 6 48 0s32 6 48 0v22H0z" fill="#a8dadc"/>'],
  ['Desert', '<rect width="96" height="96" fill="#ffe8d6"/><circle cx="30" cy="34" r="13" fill="#ff9f1c"/><path d="M0 70c20-16 44-16 64 0s24 4 32-2v28H0z" fill="#e9c46a"/><path d="M0 80c30-12 60-12 96 0v16H0z" fill="#f4a261"/><path d="M70 50v20M66 56v-6M74 60v-6" stroke="#2a9d8f" stroke-width="4" stroke-linecap="round"/>'],
  ['City', '<rect width="96" height="96" fill="#ede7f6"/><path d="M10 96V52h14v44zM28 96V34h16v62zM48 96V46h12v50zM64 96V26h16v70zM84 96V58h10v38z" fill="#6d4cff"/><path d="M32 42h3M38 42h3M32 50h3M38 50h3M68 34h3M74 34h3M68 42h3M74 42h3M68 50h3M74 50h3" stroke="#ffd166" stroke-width="3"/>'],
  // shapes
  ['Rings', '<rect width="96" height="96" fill="#fde2e4"/><circle cx="48" cy="48" r="34" fill="none" stroke="#e5989b" stroke-width="10"/><circle cx="48" cy="48" r="16" fill="#b5838d"/>'],
  ['Bubbles', '<rect width="96" height="96" fill="#d8f3dc"/><circle cx="36" cy="40" r="22" fill="#52b788" opacity=".9"/><circle cx="60" cy="56" r="22" fill="#2d6a4f" opacity=".85"/><circle cx="62" cy="30" r="9" fill="#95d5b2"/>'],
  ['Stripes', '<rect width="96" height="96" fill="#fff3bf"/><path d="M-10 70 70-10M6 86 86 6M22 102 102 22" stroke="#fab005" stroke-width="10"/><path d="M-10 86 86-10" stroke="#f76707" stroke-width="10"/>'],
  ['Blocks', '<rect width="96" height="96" fill="#e3fafc"/><rect x="18" y="18" width="28" height="28" rx="6" fill="#15aabf"/><rect x="50" y="18" width="28" height="28" rx="14" fill="#ff8787"/><rect x="18" y="50" width="28" height="28" rx="14" fill="#ffd43b"/><rect x="50" y="50" width="28" height="28" rx="6" fill="#5c7cfa"/>'],
  // nature & space
  ['Leaf', '<rect width="96" height="96" fill="#e9f5db"/><path d="M26 70C26 36 50 22 74 22c0 30-16 50-48 48z" fill="#52b788"/><path d="M26 70 60 36" stroke="#2d6a4f" stroke-width="3" stroke-linecap="round"/>'],
  ['Flower', '<rect width="96" height="96" fill="#fff0f6"/><g fill="#f783ac"><circle cx="48" cy="30" r="12"/><circle cx="66" cy="44" r="12"/><circle cx="59" cy="64" r="12"/><circle cx="37" cy="64" r="12"/><circle cx="30" cy="44" r="12"/></g><circle cx="48" cy="48" r="9" fill="#ffd43b"/>'],
  ['Planet', '<rect width="96" height="96" fill="#1b1540"/><circle cx="20" cy="22" r="1.5" fill="#fff"/><circle cx="76" cy="70" r="1.5" fill="#fff"/><circle cx="72" cy="20" r="1" fill="#fff"/><circle cx="48" cy="48" r="20" fill="#8b6cff"/><ellipse cx="48" cy="50" rx="36" ry="9" fill="none" stroke="#22d3ee" stroke-width="4" transform="rotate(-18 48 50)"/>'],
  ['Rocket', '<rect width="96" height="96" fill="#e7f5ff"/><path d="M48 16c12 10 16 26 12 44H36c-4-18 0-34 12-44z" fill="#fff" stroke="#339af0" stroke-width="3"/><circle cx="48" cy="38" r="6" fill="#339af0"/><path d="M36 60l-8 10h10zM60 60l8 10H58z" fill="#ff6b6b"/><path d="M42 64h12l-6 14z" fill="#ffa94d"/>'],
  // animals
  ['Fox', '<rect width="96" height="96" fill="#fff4e6"/><path d="M20 26l14 20h28l14-20-4 34-24 18-24-18z" fill="#fd7e14"/><path d="M34 60l14 18 14-18-14 6z" fill="#fff"/><circle cx="38" cy="52" r="3" fill="#212529"/><circle cx="58" cy="52" r="3" fill="#212529"/><circle cx="48" cy="70" r="3" fill="#212529"/>'],
  ['Owl', '<rect width="96" height="96" fill="#f3f0ff"/><path d="M24 30l10 8h28l10-8v40c0 10-12 16-24 16S24 80 24 70z" fill="#7950f2"/><circle cx="38" cy="50" r="10" fill="#fff"/><circle cx="58" cy="50" r="10" fill="#fff"/><circle cx="38" cy="50" r="4" fill="#212529"/><circle cx="58" cy="50" r="4" fill="#212529"/><path d="M44 60h8l-4 6z" fill="#fab005"/>'],
  ['Cat', '<rect width="96" height="96" fill="#f8f9fa"/><path d="M22 34l10-14 10 12h12l10-12 10 14v26c0 14-12 22-26 22S22 74 22 60z" fill="#495057"/><circle cx="38" cy="52" r="4" fill="#fcc419"/><circle cx="58" cy="52" r="4" fill="#fcc419"/><path d="M44 62h8l-4 4z" fill="#ffa8a8"/><path d="M26 64h10M26 68h10M60 64h10M60 68h10" stroke="#ced4da" stroke-width="1.5"/>'],
  ['Panda', '<rect width="96" height="96" fill="#e6fcf5"/><circle cx="28" cy="28" r="10" fill="#212529"/><circle cx="68" cy="28" r="10" fill="#212529"/><circle cx="48" cy="52" r="28" fill="#fff"/><ellipse cx="38" cy="50" rx="7" ry="9" fill="#212529"/><ellipse cx="58" cy="50" rx="7" ry="9" fill="#212529"/><circle cx="38" cy="50" r="2.5" fill="#fff"/><circle cx="58" cy="50" r="2.5" fill="#fff"/><ellipse cx="48" cy="64" rx="5" ry="3.5" fill="#212529"/>'],
];
export const presets = () => PRESET.map(([name], n) => ({ n, name, svg: presetSvg(n) }));
function presetSvg(n) { const [, body] = PRESET[n] || PRESET[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><clipPath id="c"><circle cx="48" cy="48" r="48"/></clipPath><g clip-path="url(#c)">${body}</g></svg>`; }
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
export async function setCompany(email) { await save(email, { company: true }); }
export async function removeOwn(email) { await unlink(`${DIR}/${key(email)}.json`).catch(() => {}); }
export async function own(email) {
  try { const r = JSON.parse(await readFile(`${DIR}/${key(email)}.json`, 'utf8'));
    if (r.company && logoOf) { const l = await logoOf(email).catch(() => null); if (l) return { ...l, own: 'company', at: r.at }; }
    if (Number.isInteger(r.preset)) return { buf: Buffer.from(presetSvg(r.preset)), type: 'image/svg+xml', own: 'preset', preset: r.preset, at: r.at };
    if (r.data) return { buf: Buffer.from(r.data, 'base64'), type: r.type, own: 'photo', at: r.at };
  } catch {}
  return null;
}
let logoOf = null;   // set by the server: (email) => { buf, type } of the person's company logo
export const useCompanyLogo = (fn) => { logoOf = fn; };
const inflight = new Map();
export async function avatar(email) {
  const e = String(email || '').trim().toLowerCase(); if (!EMAIL.test(e)) return null;
  const mine = await own(e); if (mine) return mine;   // someone on GlobalHostia Workspace who set a picture
  const hit = cache.get(e); if (hit && Date.now() - hit.at < (hit.img ? TTL : NEG)) return hit.img;
  if (!inflight.has(e)) inflight.set(e, find(e).catch(() => null).then((img) => { inflight.delete(e); if (cache.size > MAXN) cache.delete(cache.keys().next().value); cache.set(e, { at: Date.now(), img }); return img; }));
  return inflight.get(e);
}
export const _t = { isPrivate, baseDomain, FREE };
