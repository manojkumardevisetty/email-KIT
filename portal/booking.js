// Booking page ("Book a meeting with me", like Calendly). A person turns it on once with a sign-in that keeps an
// offline refresh token (encrypted, /data/booking). The public page /book/<slug> then shows free slots from their own
// calendar (busy times only, never event details) and a booking creates the event in their calendar with a Meet link,
// invites the guest and emails both. Only the person's own token is used, so Nextcloud decides what it may see.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, rename, unlink } from 'node:fs/promises';
import * as NC from './nextcloud.js';
import * as W from './work.js';

const env = process.env;
const DIR = env.BOOKING_DIR || '/data/booking';
const KEY = createHash('sha256').update(`booking:${env.PORTAL_SESSION_SECRET || ''}`).digest();
const seal = (s) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY, iv); const b = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return [iv, c.getAuthTag(), b].map((x) => x.toString('base64url')).join('.'); };
const open = (s) => { const [iv, tag, b] = String(s).split('.').map((x) => Buffer.from(x, 'base64url')); const d = createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(b), d.final()]).toString('utf8'); };
const fileOf = (email) => `${DIR}/${createHash('sha1').update(String(email).toLowerCase()).digest('hex')}.json`;
const atomic = async (f, data) => { const tmp = `${f}.${process.pid}.${Date.now()}.tmp`; await writeFile(tmp, data, { mode: 0o600 }); await rename(tmp, f); };
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const RESERVED = new Set(['admin', 'api', 'book', 'help', 'support', 'settings', 'login', 'auth', 'www', 'mail', 'meet', 'new', 'me']);
const TZ = (z) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return /^[A-Za-z_]+\/[A-Za-z_+\-/0-9]+$/.test(z) ? z : null; } catch { return null; } };

export const DEFAULTS = { enabled: true, title: 'Meeting', minutes: 30, durations: [30], days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00', tz: 'Asia/Dubai', notice: 4, ahead: 30, buffer: 10, note: '' };

let OIDC = null; export const useOidc = (fn) => { OIDC = fn; };
const bySlug = new Map();   // slug -> email (filled at start and on save)
let loaded = false;
async function loadAll() {
  if (loaded) return; loaded = true;
  await mkdir(DIR, { recursive: true }).catch(() => {});
  for (const f of await readdir(DIR).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    try { const r = JSON.parse(await readFile(`${DIR}/${f}`, 'utf8')); if (r.slug) bySlug.set(r.slug, r.email); } catch { /* skip broken */ }
  }
}
async function load(email) { try { return JSON.parse(await readFile(fileOf(email), 'utf8')); } catch { return null; } }
async function save(rec) { await mkdir(DIR, { recursive: true }); await atomic(fileOf(rec.email), JSON.stringify(rec)); bySlug.set(rec.slug, rec.email); }

/** The settings as the owner sees them (never the token). */
export const view = (rec, base) => rec ? { connected: !!rec.refresh, slug: rec.slug, url: `${base}/book/${rec.slug}`, ...DEFAULTS, ...rec.settings } : null;
export async function mine(email) { await loadAll(); return load(email); }

function makeSlug(user) {
  const base = String(user.name || user.email.split('@')[0]).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'meet';
  for (let i = 0; i < 20; i++) { const s = i ? `${base}-${randomBytes(2).toString('hex')}` : base; if (SLUG.test(s) && !RESERVED.has(s) && !bySlug.has(s)) return s; }
  return `meet-${randomBytes(4).toString('hex')}`;
}

/** After the booking sign-in: keep the refresh token and turn the page on. */
export async function connect(tokens, user, company) {
  await loadAll();
  if (!tokens.refresh_token) throw bad('This sign-in cannot be used for a booking page.');
  const old = await load(user.email);
  const rec = { email: user.email.toLowerCase(), user: { id: user.id, name: user.name, email: user.email.toLowerCase() }, company: company || old?.company || '',
    slug: old?.slug || makeSlug(user), refresh: seal(tokens.refresh_token), settings: { ...DEFAULTS, ...(old?.settings || {}), enabled: true }, at: Date.now() };
  await save(rec); return rec;
}
export async function update(email, body) {
  await loadAll();
  const rec = await load(email); if (!rec) throw bad('Turn on your booking page first.', 404);
  const s = { ...DEFAULTS, ...rec.settings };
  if ('enabled' in body) s.enabled = !!body.enabled;
  if (body.title != null) s.title = String(body.title).replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || 'Meeting';
  if (body.note != null) s.note = String(body.note).trim().slice(0, 500);
  if (Array.isArray(body.durations)) { const d = [...new Set(body.durations.map(Number).filter((m) => [15, 20, 30, 45, 60, 90].includes(m)))].sort((a, b) => a - b); if (d.length) { s.durations = d; s.minutes = d[0]; } }
  if (Array.isArray(body.days)) s.days = [...new Set(body.days.map(Number).filter((d) => d >= 0 && d <= 6))].sort();
  const hm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : null;
  if (body.from != null && hm(body.from)) s.from = hm(body.from);
  if (body.to != null && hm(body.to)) s.to = hm(body.to);
  if (s.to <= s.from) throw bad('The end of your hours must be after the start.');
  if (body.tz != null && TZ(body.tz)) s.tz = body.tz;
  if (body.notice != null) s.notice = Math.min(168, Math.max(0, Math.round(Number(body.notice) || 0)));
  if (body.ahead != null) s.ahead = Math.min(120, Math.max(1, Math.round(Number(body.ahead) || 30)));
  if (body.buffer != null) s.buffer = [0, 5, 10, 15, 30].includes(Number(body.buffer)) ? Number(body.buffer) : s.buffer;
  if (body.slug != null && body.slug !== rec.slug) {
    const n = String(body.slug).toLowerCase().trim();
    if (!SLUG.test(n) || RESERVED.has(n)) throw bad('Use 3–40 letters, numbers or dashes for your link.');
    if (bySlug.has(n) && bySlug.get(n) !== rec.email) throw bad('That link is taken. Try another.');
    bySlug.delete(rec.slug); rec.slug = n;
  }
  rec.settings = s; await save(rec); return rec;
}
export async function disconnect(email) {
  const rec = await load(email); if (!rec) return;
  bySlug.delete(rec.slug); await unlink(fileOf(email)).catch(() => {});
  try { await (await OIDC()).revoke(open(rec.refresh), 'refresh_token'); } catch { /* best effort */ }
}

// ---- the owner's token (refreshed with the kept offline token) ----
const cache = new Map();
async function token(rec) {
  const c = cache.get(rec.email); if (c && c.exp - Date.now() > 30_000) return c.access;
  let t;
  try { t = await (await OIDC()).refresh(open(rec.refresh)); }
  catch (e) { if (/invalid_grant|expired|revoked|not active|disabled/i.test(e.message || '')) { rec.refresh = null; await save(rec).catch(() => {}); } throw bad('This booking page is not available right now.', 503); }
  if (t.refresh_token) { rec.refresh = seal(t.refresh_token); await save(rec).catch(() => {}); }
  cache.set(rec.email, { access: t.access_token, exp: (t.expires_at || 0) * 1000 });
  return t.access_token;
}

// ---- public side ----
async function publicRec(slug) {
  await loadAll();
  const email = bySlug.get(String(slug || '').toLowerCase()); const rec = email && await load(email);
  if (!rec || !rec.settings?.enabled || !rec.refresh) throw bad('This booking page does not exist or is switched off.', 404);
  return rec;
}
/** wall-clock time in a zone -> UTC ms */
function zoned(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = (t) => { const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).reduce((a, x) => ((a[x.type] = x.value), a), {});
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t; };
  const o1 = off(guess); const t1 = guess - o1; const o2 = off(t1); return guess - o2;
}
export async function info(slug) {
  const rec = await publicRec(slug); const s = { ...DEFAULTS, ...rec.settings };
  return { name: rec.user.name || rec.email.split('@')[0], company: rec.company || '', title: s.title, durations: s.durations, tz: s.tz, note: s.note, days: s.days, ahead: s.ahead, from: s.from, to: s.to };
}
/** Free start times on one day (YYYY-MM-DD in the owner's zone) for a meeting of `minutes`. */
export async function slots(slug, day, minutes) {
  const rec = await publicRec(slug); const s = { ...DEFAULTS, ...rec.settings };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || '')); if (!m) throw bad('Pick a day');
  const len = s.durations.includes(Number(minutes)) ? Number(minutes) : s.durations[0];
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); if (!s.days.includes(wd)) return { day, minutes: len, slots: [] };
  const [fh, fm] = s.from.split(':').map(Number), [th, tm] = s.to.split(':').map(Number);
  const open0 = zoned(y, mo, d, fh, fm, s.tz), close0 = zoned(y, mo, d, th, tm, s.tz);
  const now = Date.now(); if (open0 > now + s.ahead * 86_400_000 || close0 < now) return { day, minutes: len, slots: [] };
  const busy = (await NC.agenda(await token(rec), rec.user.id, open0 - 3 * 3600e3, close0 + 3 * 3600e3).catch(() => null));
  if (!busy) throw bad('Could not read the calendar. Try again in a minute.', 503);
  const blocks = busy.filter((e) => !e.allDay).map((e) => [e.start - s.buffer * 60e3, e.end + s.buffer * 60e3]);
  const out = []; const step = len <= 20 ? 15 * 60e3 : len >= 60 ? 30 * 60e3 : 15 * 60e3;
  for (let t = open0; t + len * 60e3 <= close0; t += step) {
    if (t < now + s.notice * 3600e3) continue;
    if (blocks.some(([a, b]) => t < b && t + len * 60e3 > a)) continue;
    out.push(t);
  }
  return { day, minutes: len, tz: s.tz, slots: out };
}
const EMAIL = /^[^\s@<>"]{1,64}@[A-Za-z0-9.-]{1,200}\.[A-Za-z]{2,}$/;
export async function book(slug, body, meetBase) {
  const rec = await publicRec(slug); const s = { ...DEFAULTS, ...rec.settings };
  const name = String(body.name || '').replace(/[\r\n<>]+/g, ' ').trim().slice(0, 80), email = String(body.email || '').trim().toLowerCase(), note = String(body.note || '').replace(/\r/g, '').trim().slice(0, 1000);
  if (!name) throw bad('Add your name'); if (!EMAIL.test(email)) throw bad('Check your email address');
  if (email === rec.email) throw bad('Use a different email from the page owner.');
  const start = Number(body.start), len = s.durations.includes(Number(body.minutes)) ? Number(body.minutes) : s.durations[0];
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: s.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(start));
  const free = await slots(slug, day, len);
  if (!free.slots.includes(start)) throw bad('That time was just taken. Pick another one.', 409);
  const a = 'abcdefghijkmnopqrstuvwxyz23456789', c = [...randomBytes(10)].map((x) => a[x % a.length]).join('');
  const meet = `${String(meetBase).replace(/\/$/, '')}/${c.slice(0, 3)}-${c.slice(3, 7)}-${c.slice(7, 10)}`;
  const t = await token(rec);
  await W.createEvent(t, rec.user, { title: `${s.title} with ${name}`, start, end: start + len * 60e3, attendees: email, tz: s.tz, location: meet, alarm: 10,
    description: [`Booked by ${name} <${email}> through your booking page.`, note ? `Note from ${name}:\n${note}` : '', `Join online: ${meet}`].filter(Boolean).join('\n\n') });
  return { ok: true, meet, start, end: start + len * 60e3, tz: s.tz, owner: rec.user.name, ownerEmail: rec.email, title: s.title, name, email, note };
}
