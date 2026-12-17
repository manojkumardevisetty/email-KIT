// AI link: lets the GlobalHostia connector (Claude, ChatGPT; globalhostia.com/mcp) act for one workspace person.
// 1. The connector sends the person here (/link/start) after they typed their work email. They sign in with the normal
//    workspace sign-in (scope offline_access). We keep their refresh token, encrypted, in /data/links and send them back
//    to the connector with a one-time code.
// 2. The connector swaps the code for who they are (/api/link/exchange) and later runs tools for them (/api/link/call).
//    Both server-to-server calls carry WORKSPACE_LINK_SECRET. Every tool runs with the person's own token, so Nextcloud
//    and the company plan decide what they may see; a disabled user or a revoked sign-in stops working at once.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink, rename } from 'node:fs/promises';
const atomic = async (f, data) => { await writeFile(`${f}.tmp`, data, { mode: 0o600 }); await rename(`${f}.tmp`, f); };
import * as W from './work.js';
import * as NC from './nextcloud.js';
import * as AI from './ai.js';
import * as Brands from './brands.js';
import * as Admin from './admin.js';
import * as Prefs from './prefs.js';

const env = process.env;
const DIR = '/data/links';
const KEY = createHash('sha256').update(`link:${env.PORTAL_SESSION_SECRET || ''}`).digest();
const RETURN_HOSTS = String(env.LINK_RETURN_HOSTS || 'globalhostia.com,www.globalhostia.com').toLowerCase().split(/[\s,]+/).filter(Boolean);
const fileOf = (email) => `${DIR}/${createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 40)}.json`;
const seal = (s) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY, iv); const b = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return [iv, c.getAuthTag(), b].map((x) => x.toString('base64url')).join('.'); };
const open = (s) => { const [iv, tag, b] = String(s).split('.').map((x) => Buffer.from(x, 'base64url')); const d = createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(b), d.final()]).toString('utf8'); };

class Http extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }
const bad = (m) => new Http(400, m, 'invalid');

export const returnAllowed = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && RETURN_HOSTS.includes(u.hostname.toLowerCase()); } catch { return false; } };
export function secretOk(req) {
  const want = Buffer.from(String(env.WORKSPACE_LINK_SECRET || '')), got = Buffer.from(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  return want.length >= 32 && want.length === got.length && timingSafeEqual(want, got);
}

// ---------- link records ----------
export async function saveLink(tokens, user) {
  await mkdir(DIR, { recursive: true });
  await atomic(fileOf(user.email), JSON.stringify({ email: user.email.toLowerCase(), id: user.id, name: user.name, refresh: seal(tokens.refresh_token), at: Date.now() }), { mode: 0o600 });
}
async function loadLink(email) { try { return JSON.parse(await readFile(fileOf(email), 'utf8')); } catch { return null; } }
let OIDC = null;   // set by the server: used to revoke the kept sign-in of a linked mailbox
export const useOidc = (fn) => { OIDC = fn; };
// ends the kept Keycloak sign-in of a linked mailbox (best effort), then deletes the record
async function dropLinked(key) {
  const l = await loadLink(key);
  if (l?.refresh && OIDC) { try { await (await OIDC()).revoke(open(l.refresh), 'refresh_token'); } catch (e) { console.warn('link: revoke', key.split('>')[1], e.message); } }
  await unlink(fileOf(key)).catch(() => {}); cache.delete(key);
}
export async function dropLink(email) {
  const e = String(email).toLowerCase();
  await unlink(fileOf(e)).catch(() => {}); cache.delete(e);
  for (const m of await linkedOf(e)) await dropLinked(`${e}>${m.email}`);   // their linked mailboxes go with them
  await unlink(listOf(e)).catch(() => {});
  for (const k of [...cache.keys()]) if (k.startsWith(`${e}>`) || k.endsWith(`>${e}`)) cache.delete(k);
}

// ---------- linked mailboxes: one connector person also works in other mailboxes of the same company ----------
// The other mailbox's owner (or whoever holds its password, for a shared address) signs in once on a link the person
// gets from the assistant; that sign-in is kept as a separate record "<person>><mailbox>", never mixed with the mailbox's
// own connection. Every call re-checks the person's own sign-in and that both are still in the same company.
const listOf = (email) => `${DIR}/${createHash('sha256').update(`mbx:${String(email).toLowerCase()}`).digest('hex').slice(0, 40)}.json`;
async function linkedOf(email) { try { return JSON.parse(await readFile(listOf(email), 'utf8')); } catch { return []; } }
async function setLinked(email, list) { await mkdir(DIR, { recursive: true }); await atomic(listOf(email), JSON.stringify(list)); }
const mbxPending = new Map();   // k -> { by, email, at } (30 minutes)
const mbxUsed = new Map();      // k -> used at (kept 30 minutes so a second open says "already used")
setInterval(() => { const n = Date.now(); for (const [k, v] of mbxPending) if (n - v.at > 1800_000) mbxPending.delete(k); for (const [k, at] of mbxUsed) if (n - at > 1800_000) mbxUsed.delete(k); }, 60_000).unref();
export const mailboxLinkUsed = (k) => mbxUsed.has(String(k || ''));
const sameCompany = async (a, b) => { const [x, y] = await Promise.all([Brands.byEmail(a), Brands.byEmail(b)]); return !!x && !!y && x.slug === y.slug; };
export const peekMailboxLink = (k) => { const v = mbxPending.get(String(k || '')); return v && Date.now() - v.at < 1800_000 ? v : null; };
export async function finishMailboxLink(k, tokens, user) {
  const v = peekMailboxLink(k); if (!v) throw new Http(410, mailboxLinkUsed(k) ? 'This link has already been used. Ask the assistant for a new one if needed.' : 'This link has expired. Ask the assistant for a new one.', 'expired');
  if (user.email !== v.email) throw new Http(403, `You signed in as ${user.email}. Sign in as ${v.email} to link that mailbox.`, 'forbidden');
  if (!(await sameCompany(v.by, v.email))) throw new Http(403, 'Only mailboxes of the same company can be linked.', 'forbidden');
  mbxPending.delete(k); mbxUsed.set(k, Date.now());
  await mkdir(DIR, { recursive: true });
  await atomic(fileOf(`${v.by}>${v.email}`), JSON.stringify({ email: user.email, id: user.id, name: user.name, by: v.by, refresh: seal(tokens.refresh_token), at: Date.now() }));
  cache.delete(`${v.by}>${v.email}`);
  const l = (await linkedOf(v.by)).filter((m) => m.email !== v.email); l.push({ email: v.email, at: Date.now() }); await setLinked(v.by, l);
  console.log('link: mailbox linked', v.email, 'for', v.by);
  return v;
}

// one-time codes back to the connector (2 minutes)
const codes = new Map();
export function makeCode(user) { const c = randomBytes(24).toString('base64url'); codes.set(c, { user, at: Date.now() }); return c; }
export function takeCode(c) { const v = codes.get(String(c || '')); codes.delete(String(c || '')); return v && Date.now() - v.at < 120_000 ? v.user : null; }
setInterval(() => { const n = Date.now(); for (const [k, v] of codes) if (n - v.at > 120_000) codes.delete(k); }, 60_000).unref();

// access tokens per person, refreshed from the stored refresh token
const cache = new Map();
async function tokenFor(email, oidc) {
  const k = String(email).toLowerCase(), c = cache.get(k), linked = k.includes('>');
  if (c && c.exp - Date.now() > 30_000) return c;
  const l = await loadLink(k);
  const lost = linked ? `The link to ${k.split('>')[1]} has ended (password change, suspension or sign-out). Link it again with ws_mailbox_link.` : 'The workspace sign-in has ended (password change, suspension or sign-out). Connect again with the work email.';
  if (!l) throw new Http(401, linked ? `${k.split('>')[1]} is not linked. Link it with ws_mailbox_link.` : 'This person is not connected. Connect again with the work email.', linked ? 'not_linked' : 'auth');
  let t;
  try { t = await (await oidc()).refresh(open(l.refresh)); }
  catch { if (linked) { await unlink(fileOf(k)).catch(() => {}); cache.delete(k); } else await dropLink(k); throw new Http(401, lost, linked ? 'not_linked' : 'auth'); }
  if (t.refresh_token) await atomic(fileOf(k), JSON.stringify({ ...l, refresh: seal(t.refresh_token), at: Date.now() }), { mode: 0o600 }).catch(() => {});
  const v = { token: t.access_token, exp: (t.expires_at || 0) * 1000, user: { id: l.id, email: l.email, name: l.name } };
  cache.set(k, v); return v;
}

// ---------- tools ----------
const S = (v, n = 500) => String(v ?? '').slice(0, n);
const N = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const needNotes = (plan) => { if (!plan.features.includes('notes') && !plan.features.includes('recordings')) throw new Http(403, `Meeting notes are not part of this company's ${plan.name} plan.`, 'plan'); };
const need = (plan, f, what) => { if (!plan.features.includes(f)) throw new Http(403, `${what} is not part of this company's ${plan.name} plan.`, 'plan'); };
const ts = (t) => (t ? new Date(t).toISOString() : null);
// the person's time zone (their own, else the company's): a time the AI gives without an offset is read in it
const tzOf = async (user, brand) => W.validTz((await Prefs.get(user.email).catch(() => ({}))).timezone) || W.validTz(brand?.timezone) || W.validTz(process.env.WORKSPACE_TIMEZONE) || 'Asia/Dubai';
function zoneParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}
/** "2026-12-10T10:00" (no offset) = 10:00 in tz; "…+04:00" or "…Z" as given */
export function at(s, tz) {
  const v = String(s || '').trim(); if (!v) return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v);
  if (!m) return Date.parse(v);
  const want = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)); let ms = want;
  for (let i = 0; i < 3; i++) ms += want - zoneParts(ms, tz);
  return ms;
}
async function inbox(t) { const b = await W.boxes(t); if (!b.connected) throw new Http(409, 'This person has not added their mailbox in the workspace yet. They open Mail once in the workspace.', 'unavailable'); return b; }
const boxId = (b, name) => { const n = String(name || 'inbox').toLowerCase(); const x = b.boxes.find((m) => m.role === n || m.name.toLowerCase() === n) || (n === 'inbox' ? b.boxes[0] : null); if (!x) throw bad(`No folder "${name}". Folders: ${b.boxes.map((m) => m.role || m.name).join(', ')}`); return x; };

const TOOLS = {
  async mailboxes({ user }) {
    const l = await linkedOf(user.email);
    const out = [{ email: user.email, own: true, ok: true }];
    for (const m of l) out.push({ email: m.email, own: false, linked_at: ts(m.at), ok: !!(await loadLink(`${user.email}>${m.email}`)) });
    return { mailboxes: out, note: 'Pass mailbox to ws_mail_list, ws_mail_read, ws_mail_send and ws_mail_trash to work in a linked mailbox; ws_mail_list also takes mailbox "all".' };
  },
  async mailbox_link({ user }, a) {
    const email = S(a.email, 254).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('That is not a valid email address.');
    if (email === user.email) throw bad('That is your own mailbox; it is always available.');
    if (!(await sameCompany(user.email, email))) throw new Http(403, 'Only mailboxes of your own company can be linked.', 'forbidden');
    if ((await linkedOf(user.email)).length >= 20) throw bad('Up to 20 mailboxes can be linked. Unlink one first.');
    const k = randomBytes(24).toString('base64url'); mbxPending.set(k, { by: user.email, email, at: Date.now() });
    return { link: `${APP()}/link/mailbox?k=${k}`, note: `Open this link and sign in as ${email} (its owner, or whoever holds the password of a shared address). It works once, within 30 minutes. The password is never typed in the chat.` };
  },
  async mailbox_unlink({ user }, a) {
    const email = S(a.email, 254).trim().toLowerCase();
    await dropLinked(`${user.email}>${email}`);
    await setLinked(user.email, (await linkedOf(user.email)).filter((m) => m.email !== email));
    return { unlinked: email };
  },
  async whoami({ user, brand, plan }) {
    const tz = await tzOf(user, brand), pr = await Prefs.get(user.email).catch(() => ({}));
    return { email: user.email, name: user.name, company: brand?.name || null, plan: plan.name, apps: plan.apps, admin: !!brand && (brand.admins || []).includes(user.email),
      time_zone: tz, time_format: pr.hour12 ? '12-hour' : '24-hour', local_time_now: new Date().toLocaleString('en-GB', { timeZone: tz, dateStyle: 'full', timeStyle: 'short', hour12: !!pr.hour12 }) };
  },
  async mail_list({ t, user, all }, a) {
    if (all) {   // one combined list across my mailbox and every linked one, newest first
      const lim = Math.min(50, N(a.limit, 20)), out = [], skipped = [];
      if (all.skipped) skipped.push(...all.skipped);
      for (const x of all) {
        try { const r = await TOOLS.mail_list({ t: x.t }, { ...a, limit: lim }); out.push(...r.messages.map((m) => ({ mailbox: r.mailbox, ...m }))); }
        catch (e) { skipped.push({ mailbox: x.email, reason: e.message }); }
      }
      out.sort((p, q) => String(q.date).localeCompare(String(p.date)));
      return { mailbox: 'all', folder: String(a.folder || 'inbox'), messages: out.slice(0, lim), skipped };
    }
    const b = await inbox(t), box = boxId(b, a.folder);
    const r = await W.messages(t, box.id, { q: a.query ? S(a.query, 120) : undefined, limit: Math.min(50, N(a.limit, 20)) });
    let m = r.messages; if (a.unread_only) m = m.filter((x) => x.unread);
    return { mailbox: b.email, folder: box.role || box.name, folders: b.boxes.map((x) => ({ name: x.role || x.name, unread: x.unread })),
      messages: m.map((x) => ({ id: x.id, from: x.from, subject: x.subject, date: ts(x.date), unread: x.unread, flagged: x.flagged, attachments: x.attachments, preview: x.preview })) };
  },
  async mail_read({ t, plan }, a) {
    const m = await W.message(t, N(a.id, 0));
    const s = plan.features.includes('assistant') ? await AI.summarizeMail(m).catch(() => null) : null;
    return { id: m.id, from: m.from, to: m.to, cc: m.cc, subject: m.subject, date: ts(m.date), text: m.text.slice(0, 20000), attachments: m.attachments.map((x) => ({ name: x.name, size: x.size })), message_id: m.messageId, summary: s && s.points?.length ? s : undefined };
  },
  async mail_send({ t, user, brand }, a) {
    const tz = await tzOf(user, brand), sendAt = a.send_at ? at(a.send_at, tz) : undefined;
    if (a.send_at && !(sendAt > Date.now() + 60_000)) throw bad('send_at must be a future date-time, e.g. 2026-12-10T09:00 (in the person\'s time zone) or with an offset.');
    const r = await W.send(t, { to: [].concat(a.to || []).join(','), cc: [].concat(a.cc || []).join(','), bcc: '', subject: S(a.subject, 300), text: S(a.body, 100000), inReplyTo: a.reply_to_message_id ? S(a.reply_to_message_id, 500) : undefined, sendAt });
    return { sent: !r.scheduled, scheduled: r.scheduled, ...(r.scheduled ? { send_at: ts(sendAt), time_zone: tz, note: 'Goes out within about 5 minutes of this time.' } : {}) };
  },
  async mail_trash({ t }, a) { await W.remove(t, N(a.id, 0)); return { moved_to_trash: true }; },
  async calendar_events({ t, user }, a) {
    const from = a.from ? Date.parse(a.from) : Date.now() - 3600_000, to = a.to ? Date.parse(a.to) : from + 7 * 864e5;
    if (!(from > 0) || !(to > from) || to - from > 62 * 864e5) throw bad('Use a range of up to 62 days (from/to as ISO dates).');
    const ev = await NC.agenda(t, user.id, from, to);
    return { from: ts(from), to: ts(to), events: ev.map((e) => ({ title: e.title, start: ts(e.start), end: ts(e.end), all_day: e.allDay, location: e.location, meeting_link: e.meet || null, calendar: e.calendar, organizer: e.organizer, attendees: e.attendees, description: e.description?.slice(0, 500) })) };
  },
  async calendar_create({ t, user, brand, plan, links }, a) {
    const tz = await tzOf(user, brand), start = at(a.start, tz), end = a.end ? at(a.end, tz) : start + 3600_000;
    if (!(start > 0)) throw bad('start must be an ISO date-time, e.g. 2026-12-10T10:00:00+04:00');
    let meet = '';
    if (a.online !== false && plan.features.includes('meet')) { const c = randomBytes(10).toString('hex').replace(/[^a-z0-9]/g, ''); meet = `${(links.meetShare || links.meet).replace(/\/$/, '')}/${c.slice(0, 3)}-${c.slice(3, 7)}-${c.slice(7, 10)}`; }
    const r = await W.createEvent(t, user, { title: S(a.title, 200), start, end, allDay: !!a.all_day, attendees: [].concat(a.attendees || []).join(','), location: S(a.location, 300) || meet,
      description: [S(a.description, 5000), meet ? `Join online: ${meet}` : ''].filter(Boolean).join('\n\n'), alarm: N(a.reminder_minutes, 10), tz });
    return { created: true, invited: r.invited, meeting_link: meet || null, start: ts(start), time_zone: tz };
  },
  async files_list({ t, user, plan }, a) { need(plan, 'files', 'Files'); const r = await W.list(t, user.id, S(a.path || '/', 1000)); return { path: r.path, items: r.items.map((x) => ({ name: x.name, path: x.path, folder: x.dir, size: x.size, modified: ts(x.modified), shared: x.shared })) }; },
  async files_search({ t, user, plan }, a) { need(plan, 'files', 'Files'); const r = await W.search(t, user.id, S(a.query, 80)); return { items: r.items.map((x) => ({ name: x.name, path: x.path, folder: x.dir, size: x.size, modified: ts(x.modified) })) }; },
  async file_read({ t, user, plan }, a) {
    need(plan, 'files', 'Files');
    const path = S(a.path, 1000); if (!/\.(txt|md|csv|json|html?|xml|ics|vcf|log|ya?ml)$/i.test(path)) throw new Http(415, 'Only text files (txt, md, csv, json, html, xml) can be read here. Share a link to the file instead.', 'unsupported');
    const r = await W.download(t, user.id, path); const buf = Buffer.from(await r.arrayBuffer());
    return { path, size: buf.length, text: buf.subarray(0, 200_000).toString('utf8'), truncated: buf.length > 200_000 };
  },
  async file_share({ t, plan }, a) {
    need(plan, 'files', 'Files');
    const r = await W.share(t, { path: S(a.path, 1000), email: a.email ? S(a.email, 254) : '', edit: !!a.allow_edit, expires: a.expires ? S(a.expires, 10) : '', password: a.password ? S(a.password, 128) : '' });
    return { shared: true, url: r.url || null, with: r.with || null, expires: r.expires ? ts(r.expires) : null };
  },
  async chat_list({ t, plan }) { need(plan, 'chat', 'Chat'); const r = await W.rooms(t); return { conversations: r.map((x) => ({ id: x.token, name: x.name, type: x.type, unread: x.unread, last: x.last ? { who: x.last.who, text: x.last.text, at: ts(x.last.at) } : null })) }; },
  async chat_read({ t, plan }, a) { need(plan, 'chat', 'Chat'); const r = await W.chat(t, S(a.conversation_id, 40)); return { messages: r.slice(-Math.min(100, N(a.limit, 40))).map((m) => ({ who: m.who, text: m.text, at: ts(m.at), system: m.system })) }; },
  async chat_post({ t, plan }, a) { need(plan, 'chat', 'Chat'); await W.post(t, S(a.conversation_id, 40), S(a.text, 32000)); return { posted: true }; },
  async recordings({ user, plan }) { needNotes(plan); const r = (await W.recordings(user.email)).filter((x) => plan.features.includes('recordings') || x.kind !== 'video'); return { recordings: r.map((x) => ({ id: x.file, title: x.title, at: ts(x.at), people: x.people, transcript_ready: x.ready })) }; },
  async recording({ user, plan }, a) {
    needNotes(plan);
    const r = await W.recording(user.email, S(a.id, 200));
    const answer = a.question ? await AI.askMeeting({ title: r.title, transcript: r.transcript, question: S(a.question, 500) }) : undefined;
    return { id: r.file, title: r.title, summary: r.summary || null, transcript: r.transcript.slice(0, 60000), answer };
  },
  async people({ t, user, brand }, a) {
    const r = await W.people(t, user.id, brand?.domains || [user.email.split('@')[1]]);
    const q = String(a.query || '').toLowerCase(), f = (p) => !q || `${p.name} ${p.emails.join(' ')} ${p.title} ${p.org}`.toLowerCase().includes(q);
    const v = (p) => ({ name: p.name, emails: p.emails, phones: p.phones, title: p.title, company: p.org });
    return { colleagues: r.company.filter(f).slice(0, 100).map(v), contacts: r.contacts.filter(f).slice(0, 100).map(v) };
  },
  // ---- company admin (company admins and GlobalHostia staff only) ----
  async admin_overview({ admin }) { const o = await Admin.overview(admin); return { company: admin.b.name, plan: o.plan, mailboxes: o.mailboxes, storage_used_bytes: o.usedBytes, storage_allocated_bytes: o.allocatedBytes }; },
  async admin_users({ admin }) { return { users: (await Admin.users(admin)).map((u) => ({ email: u.email, name: u.name, active: u.enabled, admin: u.admin, mailbox_gb: Math.round(u.quota / 1024 ** 3), used_gb: +(u.used / 1024 ** 3).toFixed(2) })) }; },
  async admin_add_user({ admin }, a) {
    const [local, domain] = S(a.email, 254).toLowerCase().split('@');
    const r = await Admin.createUser(admin, { local, domain, first: S(a.first_name, 60), last: S(a.last_name, 60), quotaGb: N(a.mailbox_gb, 0) || undefined });
    return { created: r.email, temporary_password: reveal(admin, r.email, r.password) };
  },
  async admin_reset_password({ admin }, a) { const r = await Admin.resetPassword(admin, S(a.email, 254).toLowerCase()); return { reset: r.email, temporary_password: reveal(admin, r.email, r.password) }; },
  async admin_set_active({ admin }, a) { const r = await Admin.setEnabled(admin, S(a.email, 254).toLowerCase(), a.active !== false); return { ok: true, note: r.note }; },
};
const MAILBOX_TOOLS = new Set(['mail_list', 'mail_read', 'mail_send', 'mail_trash']);
const ADMIN = new Set(['admin_overview', 'admin_users', 'admin_add_user', 'admin_reset_password', 'admin_set_active']);

// temporary passwords never go into the chat: a one-time link on the admin page shows it once (10 minutes)
const reveals = new Map();
const APP = () => env.PORTAL_URL || `https://app.${env.BASE_DOMAIN}`;
function reveal(admin, email, password) {
  const k = randomBytes(18).toString('base64url'); reveals.set(k, { by: admin.who, email, password, at: Date.now() });
  return `Not shown in the chat. Open ${APP()}/admin/reveal/${k} (signed in as ${admin.who}, works once within 10 minutes) to see it.`;
}
export function takeReveal(k, who) { const r = reveals.get(k); if (!r || r.by !== who || Date.now() - r.at > 600_000) return null; reveals.delete(k); return r; }
setInterval(() => { const n = Date.now(); for (const [k, v] of reveals) if (n - v.at > 600_000) reveals.delete(k); }, 60_000).unref();

export async function call(email, tool, args, { oidc, links }) {
  const fn = TOOLS[tool];
  email = String(email || '').toLowerCase();
  if (!fn) throw new Http(404, `Unknown workspace tool: ${tool}`, 'not_found');
  let { token: t, user } = await tokenFor(email, oidc);
  const brand = await Brands.byEmail(user.email);
  const mb = String(args?.mailbox || '').trim().toLowerCase();
  let all = null;
  if (mb && mb !== user.email) {
    if (!MAILBOX_TOOLS.has(tool)) throw bad(`mailbox can only be used with the mail tools.`);
    const linked = (await linkedOf(user.email)).map((m) => m.email);
    if (mb === 'all') {
      if (tool !== 'mail_list') throw bad('mailbox "all" only works with ws_mail_list.');
      all = [{ email: user.email, t }];
      all.skipped = [];
      for (const m of linked) {
        try { if (!(await sameCompany(user.email, m))) { all.skipped.push({ mailbox: m, reason: 'No longer in the same company.' }); continue; } all.push({ email: m, t: (await tokenFor(`${user.email}>${m}`, oidc)).token }); }
        catch (e) { all.skipped.push({ mailbox: m, reason: e.message }); }
      }
    } else {
      if (!linked.includes(mb)) throw new Http(403, `${mb} is not linked to ${user.email}. Link it first with ws_mailbox_link.`, 'not_linked');
      if (!(await sameCompany(user.email, mb))) throw new Http(403, `${mb} is no longer in the same company.`, 'forbidden');
      const o = await tokenFor(`${user.email}>${mb}`, oidc); t = o.token; user = { ...o.user, email: mb };
    }
  }
  const plan = Brands.tierOf(brand);
  let admin = null;
  if (ADMIN.has(tool)) {
    try { admin = await Admin.context(user); } catch (e) { throw new Http(403, 'Only company admins can use admin tools.', 'forbidden'); }
    if (!admin.b) throw new Http(403, 'Only company admins can use admin tools.', 'forbidden');
  }
  try { return await fn({ t, user, brand, plan, links, admin, all }, args || {}); }
  catch (e) { if (e instanceof Http) throw e; throw new Http(e.status || 502, e.status ? e.message : 'The workspace did not answer. Try again in a moment.', e.status === 403 ? 'forbidden' : e.status === 404 ? 'not_found' : e.status ? 'invalid' : 'unavailable'); }
}
export { Http };
