// Mail, Calendar, Files and Recordings for the portal's own pages. Everything goes through the workspace app (Nextcloud)
// with the signed-in person's token, so people only ever see their own data. Recordings are read from the shared recordings volume.
import * as Store from './recstore.js';
import { readdir, readFile, stat } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { nc, enc, tag, unxml, NC_URL, calendars } from './nextcloud.js';
import { sanitize, toText } from './richtext.js';

class Http extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new Http(400, m);
const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return null; } };
const json = (method, body) => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;

// ================= MAIL =================
const tokenEmail = (t) => { try { return String(JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString()).email || '').toLowerCase(); } catch { return ''; } };
/** The person's own mailbox: the Mail account whose address is their sign-in email (falls back to the first account). */
async function account(t) {
  const acc = await j(await nc(t, '/apps/mail/api/accounts'));
  if (!Array.isArray(acc) || !acc.length) return null;
  const me = tokenEmail(t);
  return acc.find((a) => String(a.emailAddress || '').toLowerCase() === me) || acc[0];
}
/** Address the person would send from (null when Mail is not set up). */
export async function fromAddress(t) { const a = await account(t); return a ? String(a.emailAddress || '').toLowerCase() : null; }
const ROLE_ORDER = ['inbox', 'flagged', 'drafts', 'sent', 'archive', 'junk', 'trash'];
const folderSyncAt = new Map();   // person -> last forced folder re-read (a new shared inbox shows within 10 minutes, not 2 hours)
export async function boxes(t, { force = false } = {}) {
  const a = await account(t);
  if (!a) return { connected: false };
  const id = a.accountId ?? a.id, me = tokenEmail(t);
  if (!force && Date.now() - (folderSyncAt.get(me) || 0) > 10 * 60_000) force = true;
  if (force) { folderSyncAt.set(me, Date.now()); if (folderSyncAt.size > 5000) folderSyncAt.clear(); }
  // force: re-read the folder list from the mail server now (Mail otherwise does it only every 2 hours; Mail's API has no
  // option for it, the ghmailsso app does it on this header)
  const url = `/apps/mail/api/mailboxes?accountId=${enc(id)}`;
  let d = null;
  if (force) { try { d = await j(await nc(t, url, { headers: { 'X-GH-Folder-Sync': '1' }, timeout: 25000 })); } catch {} }
  if (!d) d = await j(await nc(t, url));
  const raw = d?.mailboxes || d || [];
  const delim = raw.find((b) => b.delimiter)?.delimiter || '/';
  // shared inboxes arrive as "Shared Folders/<inbox>/<folder>": show them as "<inbox> · <folder>"
  const nameOf = (b) => { const p = String(b.name).split(b.delimiter || delim); if (!/^shared folders$/i.test(p[0]) || p.length < 3) return b.displayName || p.pop();
    const sub = p.slice(2).join(' / '); return `${p[1].split('@')[0]} · ${/^inbox$/i.test(sub) ? 'Inbox' : sub}`; };
  // the "Shared Folders" and "Shared Folders/<address>" levels only hold the real folders: not listed
  raw.splice(0, raw.length, ...raw.filter((b) => { const p = String(b.name).split(b.delimiter || delim); return !(/^shared folders$/i.test(p[0]) && p.length < 3); }));
  const list = raw.map((b) => ({ id: b.databaseId ?? b.id, name: nameOf(b), path: b.name, shared: /^shared folders/i.test(String(b.name)),
    role: b.specialRole || (/^inbox$/i.test(b.name) ? 'inbox' : ''), unread: Number(b.unread || 0), total: Number(b.total || 0),
    depth: Math.max(0, String(b.name).split(b.delimiter || delim).length - 1) }));
  list.sort((x, y) => (ROLE_ORDER.indexOf(x.role) + 1 || 99) - (ROLE_ORDER.indexOf(y.role) + 1 || 99) || x.name.localeCompare(y.name));
  // shared inboxes the person may send as (the mail server lets group members send from the group address)
  const sendAs = [...new Set(list.filter((b) => b.shared).map((b) => String(b.path).split(delim)[1] || '').filter((x) => EMAIL.test(x)).map((x) => x.toLowerCase()))];
  return { connected: true, accountId: id, email: a.emailAddress, name: a.name, delimiter: delim, boxes: list, sendAs };
}
const who = (a) => (a || []).map((x) => ({ name: x.label || x.email, email: x.email || '' }));
// Mail returns tags as an object keyed by IMAP label ({"$label1": {...}}), or [] when there are none; it also tags every
// email $hasattachment / $hasnoattachment itself (not labels)
const tagsOf = (m) => Object.values(m.tags || {}).filter((x) => x && x.imapLabel && !/^\$(important|label1|has(no)?attachment)$/i.test(x.imapLabel)).map((x) => ({ label: x.imapLabel, name: x.displayName || x.imapLabel, color: x.color || '' }));
const slim = (m) => ({ tags: tagsOf(m), id: m.databaseId ?? m.id, subject: m.subject || '(no subject)', from: who(m.from)[0] || { name: 'Unknown', email: '' },
  to: who(m.to), date: (m.dateInt || 0) * 1000, unread: !m.flags?.seen, flagged: !!m.flags?.flagged, important: !!m.flags?.important,
  answered: !!m.flags?.answered, attachments: !!m.flags?.hasAttachments, preview: String(m.previewText || m.summary || '').slice(0, 180), thread: m.threadRootId || '' });
const boxSyncAt = new Map(), boxSyncWait = new Map();
/** Conversations, the way Gmail groups them: emails in one reply chain (same threadRootId), or with the same subject
 * (Re:/Fwd: left out) and the same other person, are one conversation. Returns the groups (each oldest first). */
const subj = (x) => String(x || '').replace(/^\s*((re|fw|fwd|aw|sv|wg|antw)\s*(\[\d+\])?\s*:\s*)+/i, '').trim().toLowerCase();
export function conversations(all, me) {
  const up = new Map(), first = new Map();
  const find = (x) => { while (up.get(x) !== x) { up.set(x, up.get(up.get(x))); x = up.get(x); } return x; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) up.set(a, b); };
  const GAP = 14 * 864e5;   // same subject + same person only joins emails at most 2 weeks apart (monthly "Invoice" stays separate)
  for (const m of [...all].sort((a, b) => a.date - b.date)) {
    up.set(m.id, up.get(m.id) ?? m.id);
    const mine = (m.from?.email || '').toLowerCase() === me;
    const other = (mine ? m.to?.[0]?.email : m.from?.email || '').toLowerCase();
    if (m.thread) { const k = `t:${m.thread}`; if (first.has(k)) join(m.id, first.get(k).id); else first.set(k, { id: m.id }); }
    if (subj(m.subject) && other) { const k = `s:${subj(m.subject)}|${other}`, prev = first.get(k);
      if (prev && m.date - prev.date <= GAP) join(m.id, prev.id); first.set(k, { id: m.id, date: m.date }); }
  }
  const groups = new Map();
  for (const m of all) { const r = find(m.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(m); }
  return [...groups.values()].map((g) => g.sort((a, b) => a.date - b.date));
}
/** One row per conversation: the newest email of this folder, with how many emails the conversation has (count, your
 * replies in Sent included via `extra`), how many are unread (unreadCount), who is in it (people, in order of their first
 * email, you as "me") and the email ids in this folder (ids: actions on the row act on all of them). */
export function groupThreads(list, me, extra = []) {
  const inList = new Set(list.map((m) => m.id));
  const all = [...list, ...extra.filter((m) => !inList.has(m.id))];
  const groupOf = new Map(); for (const g of conversations(all, me)) for (const m of g) groupOf.set(m.id, g);
  const out = [], done = new Set();
  for (const m of list) {   // newest first: the first email met is the row
    const g = groupOf.get(m.id); if (done.has(g)) continue; done.add(g);
    const here = g.filter((x) => inList.has(x.id));
    const people = []; for (const x of g) { const w = (x.from?.email || '').toLowerCase() === me ? 'me' : (x.from?.name || x.from?.email || ''); if (w && !people.includes(w)) people.push(w); }
    const unreadCount = here.filter((x) => x.unread).length;
    out.push({ ...m, count: g.length, unreadCount, unread: unreadCount > 0, ids: here.map((x) => x.id).reverse(), people,
      flagged: here.some((x) => x.flagged), attachments: here.some((x) => x.attachments) });
  }
  return out;
}
export async function messages(t, box, { cursor, q, limit = 40, fresh = false, threads = false } = {}) {
  if (!/^\d+$/.test(String(box))) throw bad('Pick a folder');
  const p = new URLSearchParams({ mailboxId: box, limit: String(Math.min(60, limit)) });
  if (/^\d+$/.test(String(cursor || ''))) p.set('cursor', cursor);
  if (q) p.set('filter', clean(q, 120));
  // bring the workspace's cache up to date first. A normal (partial) sync also drops mail that was deleted or moved on the
  // server (sorter, phone, other apps); init:true only adds new mail, so it is used just for a folder never synced (409).
  // several screens and devices ask at once (list, badge check, phone): one sync per folder every few seconds is enough
  const sk = `${tokenEmail(t)}|${box}|${q || ''}`;
  if (!cursor) {
    if (!fresh && Date.now() - (boxSyncAt.get(sk) || 0) < 4000) await boxSyncWait.get(sk)?.catch(() => {});
    else {
      boxSyncAt.set(sk, Date.now()); if (boxSyncAt.size > 20000) { boxSyncAt.clear(); boxSyncWait.clear(); }
      const sync = (init) => nc(t, `/apps/mail/api/mailboxes/${box}/sync`, json('POST', { ids: [], init, sortOrder: 'newest', query: q ? clean(q, 120) : null }));
      const run = (async () => { const r = await sync(false).catch(() => null); if (!r || !r.ok) await sync(true).catch(() => {}); })();
      boxSyncWait.set(sk, run); await run;
    }
  }
  const d = await j(await nc(t, `/apps/mail/api/messages?${p}`));
  const arr = Array.isArray(d) ? d : (d?.messages || []);
  const out = arr.map(slim); remember(t, out);
  if (!threads) return { messages: out, next: arr.length ? arr[arr.length - 1].dateInt : null };
  return { messages: groupThreads(out, tokenEmail(t), await sentFor(t)), next: arr.length ? arr[arr.length - 1].dateInt : null };
}
/** Your recent sent emails (kept in step with the server), to count your replies in each conversation. Not for the Sent folder itself. */
// The emails conversations are counted from: Inbox + its tabs + Sent. Kept a minute per person, so the row count and the
// opened conversation use exactly the same emails (and a list load costs no extra mail-server requests most of the time).
const poolCache = new Map();   // person → { at, list }
export const sentChanged = (t) => poolCache.delete(tokenEmail(t));   // after sending (or new mail): recount from fresh
async function pool(t) {
  const k = tokenEmail(t), c = poolCache.get(k); if (c && Date.now() - c.at < 60_000) return c.list;
  let list = [];
  try { const b = await boxes(t); const sent = b.connected ? b.boxes.find((x) => x.role === 'sent') : null;
    const [inb, snt] = await Promise.all([allMessages(t).then((r) => r.messages).catch(() => []), sent ? messages(t, sent.id, { limit: 60 }).then((r) => r.messages).catch(() => []) : []]);
    list = [...inb, ...snt]; } catch { list = []; }
  poolCache.set(k, { at: Date.now(), list }); if (poolCache.size > 5000) poolCache.clear();
  return list;
}
async function sentFor(t) { return pool(t);
}
/** "All mail": the Inbox and the sorter's tab folders as one list, newest first (each email says which tab it is in). */
const TAB_FOLDERS = ['transactions', 'updates', 'promotions', 'social'];
export async function allMessages(t, { cursor, threads = false } = {}) {
  let b = await boxes(t); if (!b.connected) throw bad('Add your mailbox in Mail first');
  const tabBox = (k) => b.boxes.find((x) => !x.role && !x.depth && x.path.toLowerCase() === k);
  // the sorter makes a tab folder on first use; Mail's folder list only refreshes every 10 min, so look again (at most once a minute)
  if (TAB_FOLDERS.some((k) => !tabBox(k)) && Date.now() - (folderSyncAt.get(tokenEmail(t)) || 0) > 60_000) b = await boxes(t, { force: true });
  const inbox = b.boxes.find((x) => x.role === 'inbox');
  const parts = [[inbox, 'primary'], ...TAB_FOLDERS.map((k) => [tabBox(k), k])].filter((x) => x[0]);
  const got = await Promise.all(parts.map(([bx, tab]) => messages(t, bx.id, { cursor, limit: 40 })
    .then((r) => r.messages.map((m) => ({ ...m, tab, box: bx.id }))).catch(() => [])));
  const all = got.flat().sort((x, y) => y.date - x.date).slice(0, 40);
  return { messages: threads ? groupThreads(all, tokenEmail(t), await sentFor(t)) : all, next: all.length >= 40 ? Math.floor(all[all.length - 1].date / 1000) : null };
}
/** Every email of the conversation an email belongs to (Inbox, its tabs and your Sent), oldest first, grouped the same
 * way as the list, plus any older replies the mail server links to it. */
export async function thread(t, id, box, { full = false } = {}) {
  if (!/^\d+$/.test(String(id))) throw bad('Bad message');
  const me = tokenEmail(t);
  const [base, page, self, linked] = await Promise.all([pool(t),
    /^\d+$/.test(String(box || '')) ? messages(t, box).then((r) => r.messages).catch(() => []) : [],
    nc(t, `/apps/mail/api/messages/${id}`).then(j).then((m) => (m ? [slim(m)] : [])).catch(() => []),
    // the reply chain as the mail server links it (any folder, any age): used to offer, and on request show, the full history
    nc(t, `/apps/mail/api/messages/${id}/thread`).then(j).then((d) => (Array.isArray(d) ? d : (d?.messages || [])).map(slim)).catch(() => [])]);
  let older = [];
  if (full) {   // older sent emails too (two more pages of Sent), for long conversations
    try { const b = await boxes(t); const sent = b.connected ? b.boxes.find((x) => x.role === 'sent') : null;
      let cur = sent ? base.filter((m) => m.from?.email?.toLowerCase() === me).reduce((x, m) => Math.min(x, Math.floor(m.date / 1000)), Infinity) : Infinity;
      for (let i = 0; sent && i < 2 && Number.isFinite(cur); i++) { const r = await messages(t, sent.id, { cursor: cur, limit: 60 }); older.push(...r.messages); cur = r.next; if (!r.messages.length) break; }
    } catch { /* what we have */ }
  }
  const byId = new Map(); for (const m of [...page, ...base, ...self, ...(full ? [...linked, ...older] : [])]) if (!byId.has(m.id)) byId.set(m.id, m);
  const g = conversations([...byId.values()], me).find((x) => x.some((m) => String(m.id) === String(id))) || self;
  const shown = new Set(g.map((m) => m.id));
  return { messages: [...g].sort((x, y) => x.date - y.date), olderAvailable: full ? 0 : linked.filter((m) => !shown.has(m.id)).length };
}
const strip = (html) => String(html || '').replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
// what each listed email looked like (per person), so one the inbox sorter just moved to another tab can be found again
const seenMail = new Map();
function remember(t, list) { const me = tokenEmail(t); for (const m of list) seenMail.set(`${me}|${m.id}`, { subject: m.subject, from: m.from?.email || '', date: m.date });
  if (seenMail.size > 50000) seenMail.clear(); }
async function movedCopy(t, id) {
  const was = seenMail.get(`${tokenEmail(t)}|${id}`); if (!was) return null;
  const all = await allMessages(t).catch(() => null);
  const hit = (all?.messages || []).find((m) => String(m.id) !== String(id) && m.subject === was.subject && (m.from?.email || '') === was.from && Math.abs(m.date - was.date) < 120_000);
  return hit ? hit.id : null;
}
export async function message(t, id, again = true) {
  if (!/^\d+$/.test(String(id))) throw bad('Bad message');
  // the sorter may have moved it to a tab folder a moment ago (it gets a new id there): open that copy instead
  if (again) try { return await message(t, id, false); } catch (e) {
    const nid = await movedCopy(t, id).catch(() => null); if (nid) return { ...(await message(t, nid, false)), movedFrom: Number(id) };
    throw e;
  }
  const gone = () => new Http(404, 'Email not found. It may have been moved or deleted.');
  // an id that is not theirs (403) or no longer exists (404) is "not found", not a workspace outage
  const res = await nc(t, `/apps/mail/api/messages/${id}/body`).catch((e) => { if (/-> (403|404)$/.test(e.message)) throw gone(); throw e; });
  const m = await j(res);
  if (!m) throw gone();
  let html = '';
  if (m.hasHtmlBody) {
    try { html = await (await nc(t, `/apps/mail/api/messages/${id}/html?plain=true`, { headers: { Accept: 'text/html' } })).text(); } catch {}
    html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  }
  // plain-text mail: Nextcloud Mail hands back the text with links already turned into <a> tags; keep only the words
  const plain = (b) => String(b || '').replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1').replace(/<br\s*\/?>/gi, '\n')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const text = m.hasHtmlBody ? strip(html || m.body) : plain(m.body);
  return { ...slim(m), cc: who(m.cc), bcc: who(m.bcc), replyTo: who(m.replyTo), messageId: m.messageId || '', mailboxId: m.mailboxId,
    html, text: text.slice(0, 200_000), attachments: (m.attachments || []).map((a) => ({ id: a.id, name: a.fileName || 'attachment', size: a.size || 0, mime: a.mime || '' })) };
}
export async function attachment(t, id, aid) {
  if (!/^\d+$/.test(String(id)) || !/^[\w.-]{1,40}$/.test(String(aid))) throw bad('Bad attachment');
  return nc(t, `/apps/mail/api/messages/${id}/attachment/${enc(aid)}`, { headers: { Accept: '*/*' }, timeout: 60_000 });
}
export async function flag(t, id, flags) {
  if (!/^\d+$/.test(String(id))) throw bad('Bad message');
  const f = {}; for (const k of ['seen', 'flagged', 'important']) if (k in flags) f[k] = !!flags[k];
  await nc(t, `/apps/mail/api/messages/${id}/flags`, json('PUT', { flags: f }));
  // read / unread: Mail updates the message but keeps the folder's unread number until its next sync; ask it to
  // recount the folder now, so every screen (phone badge, folder list) shows the right number straight away
  if ('seen' in f) await recount(t, id).catch(() => {});
  return { ok: true };
}
const boxOf = async (t, id) => { const m = await j(await nc(t, `/apps/mail/api/messages/${id}`, { timeout: 8000 })); return m?.mailboxId ?? m?.data?.mailboxId ?? null; };
// Mail's GET .../stats only returns the saved numbers; POST .../sync (changes only) ends with syncStats, which reads the
// folder's live STATUS from the mail server and saves it. A folder Mail has never opened answers 428 (not cached) and
// skips the recount: then a first (init) sync, as when the folder is opened.
async function statsNow(t, mb) {
  if (!mb) return;
  const sync = (init) => nc(t, `/apps/mail/api/mailboxes/${enc(mb)}/sync`, { ...json('POST', { ids: [], init, sortOrder: 'newest' }), timeout: 15000 });
  try { await sync(false); } catch (e) { if (/-> 428$/.test(String(e?.message))) await sync(true).catch(() => {}); }
}
// deleted mail goes to the account's Deleted folder: its unread number changes too
const trashOf = async (t) => (await account(t).catch(() => null))?.trashMailboxId ?? null;
async function recount(t, id) { await statsNow(t, await boxOf(t, id)); }
// ---------- folders ----------
const FOLDER = /^[^\u0000-\u001f\\*%"]{1,80}$/;
export async function createBox(t, name, parent) {
  const b = await boxes(t); if (!b.connected) throw bad('Add your mailbox in Mail first');
  name = clean(name, 80).trim(); if (!FOLDER.test(name) || name.includes(b.delimiter)) throw bad(`Folder names can't contain ${b.delimiter} or * % " \\`);
  const par = parent ? b.boxes.find((x) => String(x.id) === String(parent)) : null;
  const full = par ? `${par.path}${b.delimiter}${name}` : name;
  if (b.boxes.some((x) => x.path.toLowerCase() === full.toLowerCase())) throw bad('A folder with that name already exists');
  const r = await j(await nc(t, '/apps/mail/api/mailboxes', json('POST', { accountId: b.accountId, name: full })));
  return { ok: true, id: r?.databaseId ?? r?.id ?? null, path: full };
}
async function ownBox(t, id) {
  const b = await boxes(t); const x = b.boxes.find((y) => String(y.id) === String(id));
  if (!x) throw new Http(404, 'Folder not found');
  if (x.role) throw bad('Built-in folders (Inbox, Sent, Drafts…) can\'t be renamed or deleted');
  return { b, x };
}
export async function renameBox(t, id, name) {
  const { b, x } = await ownBox(t, id);
  name = clean(name, 80).trim(); if (!FOLDER.test(name) || name.includes(b.delimiter)) throw bad(`Folder names can't contain ${b.delimiter} or * % " \\`);
  const parts = x.path.split(b.delimiter); parts[parts.length - 1] = name;
  await nc(t, `/apps/mail/api/mailboxes/${enc(x.id)}`, json('PATCH', { name: parts.join(b.delimiter) }));
  return { ok: true };
}
export async function deleteBox(t, id) {
  const { b, x } = await ownBox(t, id);
  // the mail server refuses to delete a folder that still has folders inside (Mail then answers 500)
  if (b.boxes.some((y) => y.path.startsWith(`${x.path}${b.delimiter}`))) throw bad(`Delete or move the folders inside "${x.name}" first`);
  await nc(t, `/apps/mail/api/mailboxes/${enc(x.id)}`, { method: 'DELETE' });
  return { ok: true };
}
// ---------- labels (tags) ----------
const DEFAULT_LABELS = [['$label1', 'Important', '#e8475d'], ['$label2', 'Work', '#3b6ff0'], ['$label3', 'Personal', '#14a89c'], ['$label4', 'To do', '#f28a26'], ['$label5', 'Later', '#8a5cf0']];
export async function labels(t) {
  let list = null;
  try { const d = await j(await nc(t, '/apps/mail/api/tags')); const arr = Array.isArray(d) ? d : d?.tags; if (Array.isArray(arr)) list = arr; } catch {}
  if (!list) {   // Mail 5.x has no GET /api/tags: its page carries them as initial state (base64 JSON)
    try {
      const html = await (await nc(t, '/apps/mail/', { headers: { Accept: 'text/html' } })).text();
      const m = /id="initial-state-mail-tags" value="([^"]+)"/.exec(html);
      if (m) list = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')).filter((x) => !/^\$has(no)?attachment$/i.test(x?.imapLabel || ''));
    } catch {}
  }
  const out = new Map(DEFAULT_LABELS.map(([label, name, color]) => [label, { label, name, color }]));
  for (const x of list || []) if (x?.imapLabel) out.set(x.imapLabel, { label: x.imapLabel, name: x.displayName || x.imapLabel, color: x.color || out.get(x.imapLabel)?.color || '#64748b' });
  return [...out.values()].filter((x) => !/^\$(important|label1)$/i.test(x.label));   // the automatic "Important" guess is not a label people pick
}
export async function createLabel(t, name, color) {
  name = clean(name, 40).trim(); if (!name) throw bad('Name the label');
  color = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : '#64748b';
  const have = (await labels(t)).find((x) => x.name.toLowerCase() === name.toLowerCase()); if (have) return have;
  const r = await j(await nc(t, '/apps/mail/api/tags', json('POST', { displayName: name, color })));
  const x = r?.imapLabel ? r : r?.data;
  if (!x?.imapLabel) throw new Http(502, 'The label could not be created');
  return { label: x.imapLabel, name: x.displayName || name, color: x.color || color };
}
export async function setLabel(t, id, label, on) {
  if (!/^\d+$/.test(String(id)) || !/^\$?[\w-]{1,64}$/.test(String(label))) throw bad('Bad label');
  await nc(t, `/apps/mail/api/messages/${id}/tags/${enc(label)}`, { method: on ? 'PUT' : 'DELETE' });
  return { ok: true };
}

// ---------- out-of-office auto-reply (Nextcloud Mail writes a Sieve vacation rule on the mail server) ----------
export async function ooo(t) {
  const a = await account(t); if (!a) return { connected: false };
  const id = a.accountId ?? a.id;
  const r = await j(await nc(t, `/apps/mail/api/out-of-office/${enc(id)}`)).catch(() => null);
  const st = r?.state ?? r?.data?.state ?? r ?? {};
  return { connected: true, enabled: !!st.enabled, start: st.start || null, end: st.end || null, subject: st.subject || 'Out of office: ${subject}', message: st.message || '' };
}
export async function setOoo(t, body) {
  const a = await account(t); if (!a) throw bad('Add your mailbox in Mail first');
  const id = a.accountId ?? a.id;
  const enabled = !!body.enabled;
  const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toISOString() : null);
  const start = day(body.start) || new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
  const end = body.end ? day(body.end) : null;
  if (end && end < start) throw bad('The end date is before the start date');
  const message = clean(body.message, 10_000).trim();
  if (enabled && !message) throw bad('Write the message people will get');
  const subject = clean(body.subject, 200).trim() || 'Out of office: ${subject}';
  await nc(t, `/apps/mail/api/out-of-office/${enc(id)}`, json('POST', { enabled, start, end, subject, message }));
  return ooo(t);
}

// ---------- snooze (Nextcloud Mail moves the email to "Snoozed" and brings it back at the time) ----------
async function snoozeBox(t) {
  const b = await boxes(t); if (!b.connected) throw bad('Add your mailbox in Mail first');
  let x = b.boxes.find((y) => !y.role && /^snoozed$/i.test(y.path));
  if (!x) { await createBox(t, 'Snoozed'); x = (await boxes(t)).boxes.find((y) => /^snoozed$/i.test(y.path)); }
  if (!x) throw new Http(502, 'Could not set up snoozing');
  // Mail's wake-up job only brings back mail for accounts whose snooze folder is set (classic Mail sets it in its settings)
  const a = await account(t);
  if (a && Number(a.snoozeMailboxId) !== Number(x.id)) {
    await nc(t, `/apps/mail/api/accounts/${enc(a.accountId ?? a.id)}`, json('PATCH', { snoozeMailboxId: x.id }));
  }
  return x;
}
export async function snooze(t, id, until) {
  if (!/^\d+$/.test(String(id))) throw bad('Bad message');
  const at = Math.floor(Number(until) / 1000);
  if (!at || at * 1000 < Date.now() + 60_000 || at * 1000 > Date.now() + 366 * 864e5) throw bad('Pick a time in the future');
  const box = await snoozeBox(t);
  await nc(t, `/apps/mail/api/messages/${id}/snooze`, json('POST', { unixTimestamp: at, destMailboxId: box.id }));
  return { ok: true, until: at * 1000 };
}
export async function unsnooze(t, id) {
  if (!/^\d+$/.test(String(id))) throw bad('Bad message');
  await nc(t, `/apps/mail/api/messages/${id}/unsnooze`, json('POST', {}));
  return { ok: true };
}

export async function move(t, id, dest) {
  if (!/^\d+$/.test(String(id)) || !/^\d+$/.test(String(dest))) throw bad('Bad folder');
  const from = await boxOf(t, id).catch(() => null);
  await nc(t, `/apps/mail/api/messages/${id}/move`, { ...json('POST', { destFolderId: Number(dest) }), timeout: 25000 });
  await Promise.all([statsNow(t, from), statsNow(t, dest)]);   // both folders' unread numbers right away
  return { ok: true };
}
export async function remove(t, id) {
  if (!/^\d+$/.test(String(id))) throw bad('Bad message');
  const from = await boxOf(t, id).catch(() => null);
  // Moving to Deleted over IMAP can take longer than a normal request: wait up to 25 s, and if the answer still
  // doesn't come, check: when the email is gone or already in Deleted, it worked (don't show "Could not delete").
  try { await nc(t, `/apps/mail/api/messages/${id}`, { method: 'DELETE', timeout: 25000 }); }
  catch (e) {
    const tr = await trashOf(t);
    const now = await boxOf(t, id).catch((x) => (/-> 404$/.test(String(x?.message)) ? 'gone' : undefined));
    if (!(now === 'gone' || (tr && now === tr && from !== tr))) throw e;   // only 'not found' or 'now in Deleted' count as deleted
  }
  Promise.all([statsNow(t, from), trashOf(t).then((tr) => (tr && tr !== from ? statsNow(t, tr) : null))]).catch(() => {});   // recount in the background
  return { ok: true };
}
/** Several emails at once: read, unread, star, unstar, delete, archive or move (dest = folder id). Folder counts recounted once. */
export async function bulk(t, body) {
  const ids = [...new Set([].concat(body.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  const action = String(body.action || ''), dest = Number(body.dest) || 0, box = Number(body.box) || 0;
  if (!ids.length) throw bad('Pick at least one email');
  if (!['read', 'unread', 'star', 'unstar', 'delete', 'move'].includes(action)) throw bad('Unknown action');
  if (action === 'move' && !dest) throw bad('Pick a folder');
  const one = (id) => action === 'read' || action === 'unread' ? nc(t, `/apps/mail/api/messages/${id}/flags`, json('PUT', { flags: { seen: action === 'read' } }))
    : action === 'star' || action === 'unstar' ? nc(t, `/apps/mail/api/messages/${id}/flags`, json('PUT', { flags: { flagged: action === 'star' } }))
    : action === 'delete' ? nc(t, `/apps/mail/api/messages/${id}`, { method: 'DELETE', timeout: 25000 })
    : nc(t, `/apps/mail/api/messages/${id}/move`, { ...json('POST', { destFolderId: dest }), timeout: 25000 });
  let done = 0; const failed = [];
  for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map((id) => one(id).then(() => { done++; }, () => failed.push(id))));
  await Promise.all([statsNow(t, box || null), action === 'move' ? statsNow(t, dest) : null,
    action === 'delete' ? trashOf(t).then((tr) => (tr && tr !== box ? statsNow(t, tr) : null)) : null]);
  return { ok: true, done, failed };
}
/** Mark every email in a folder as read. */
export async function readAll(t, box) {
  if (!/^\d+$/.test(String(box))) throw bad('Bad folder');
  try { await nc(t, `/apps/mail/api/mailboxes/${box}/read`, { method: 'POST' }); }
  catch {   // older Mail: mark the unread ones one by one (newest 500)
    const ids = []; let cursor = null;
    for (let page = 0; page < 10 && ids.length < 500; page++) {
      const r = await messages(t, box, { cursor, limit: 50 }); ids.push(...r.messages.filter((m) => m.unread).map((m) => m.id));
      if (!r.next || !r.messages.length) break; cursor = r.next;
    }
    if (ids.length) await bulk(t, { ids, action: 'read', box });
  }
  await statsNow(t, box);
  return { ok: true };
}
const addrs = (v) => String(v || '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
  const m = /^(.*?)<([^>]+)>$/.exec(s); const email = (m ? m[2] : s).trim(), label = (m ? m[1] : '').replace(/"/g, '').trim() || email;
  if (!EMAIL.test(email)) throw bad(`"${s.slice(0, 60)}" is not an email address`);
  return { label, email };
});
export async function send(t, body) {
  const a = await account(t); if (!a) throw bad('Add your mailbox in Mail first');
  const to = addrs(body.to), cc = addrs(body.cc), bcc = addrs(body.bcc);
  if (!to.length) throw bad('Add at least one recipient');
  const subject = clean(body.subject, 300).replace(/[\r\n]/g, ' ');
  // rich text from the composer (sanitized here), or plain text from the apps / AI connector
  const rich = body.html ? sanitize(clean(body.html, 1_000_000)) : '';
  const html = rich && toText(rich) ? `<div>${rich}</div>` : clean(body.text, 500_000).split(/\n{2,}/).map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`).join('');
  const text = rich && toText(rich) ? toText(rich) : clean(body.text, 500_000);
  const attachments = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 20)
    .filter((x) => /^\d+$/.test(String(x?.id))).map((x) => ({ id: Number(x.id), type: 'local', fileName: clean(x.name, 200) }));
  if (!text.trim() && !attachments.length) throw bad('Write a message or attach a file');
  const sendAt = Number(body.sendAt) > Date.now() + 60_000 ? Math.floor(Number(body.sendAt) / 1000) : null;
  const from = clean(body.from, 254).toLowerCase().trim();
  if (from && from !== String(a.emailAddress || '').toLowerCase()) {
    if (attachments.length) throw bad('Attachments from a shared inbox are not supported yet. Send without them, or from your own address.');
    if (sendAt) throw bad('Send later is not available from a shared inbox yet.');
    return sendAsShared(t, from, { to, cc, bcc, subject, html, text, inReplyTo: clean(body.inReplyTo, 500) });
  }
  const ob = await j(await nc(t, '/apps/mail/api/outbox', json('POST', { accountId: a.accountId ?? a.id, subject, bodyPlain: text, bodyHtml: html, editorBody: html,
    isHtml: true, smimeSign: false, smimeEncrypt: false, to, cc, bcc, attachments, inReplyToMessageId: clean(body.inReplyTo, 500) || null, sendAt, requestMdn: false, isPgpMime: false })));
  const oid = ob?.data?.id ?? ob?.id;
  if (!oid) throw new Http(502, 'Mail could not queue the message');
  if (!sendAt) await nc(t, `/apps/mail/api/outbox/${oid}`, { method: 'POST' });
  return { ok: true, scheduled: !!sendAt };
}
/** Upload one attachment for a message being written (kept by Mail until the message is sent). */
export async function attach(t, name, bytes, type) {
  const a = await account(t); if (!a) throw bad('Add your mailbox in Mail first');
  const fname = clean(name, 200).replace(/[\\/]/g, '_').trim() || 'file';
  const fd = new FormData(); fd.append('attachment', new Blob([bytes], { type: type || 'application/octet-stream' }), fname);
  const r = await j(await nc(t, '/apps/mail/api/attachments', { method: 'POST', body: fd, timeout: 60000 }));
  const id = r?.id ?? r?.data?.id;
  if (!id) throw new Http(502, 'The file could not be attached');
  return { id, name: fname, size: bytes.length };
}

// ================= CALENDAR =================
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const fold = (l) => { const out = []; let s = l; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };
/** IANA zone name if valid (e.g. "Asia/Dubai"), else null. */
export const validTz = (z) => { try { return z && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(z) ? (new Intl.DateTimeFormat('en-US', { timeZone: z }), String(z)) : null; } catch { return null; } };
// wall-clock time of ms in zone tz as 20261204T130000, and that zone's UTC offset at ms as +0400
const zoneParts = (ms, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  .formatToParts(new Date(ms)).reduce((a, x) => ((a[x.type] = x.value), a), {});
const local = (ms, tz) => { const p = zoneParts(ms, tz); return `${p.year}${p.month}${p.day}T${p.hour}${p.minute}${p.second}`; };
const offset = (ms, tz) => { const p = zoneParts(ms, tz); const m = Math.round((Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000);
  const a = Math.abs(m); return `${m < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}${String(a % 60).padStart(2, '0')}`; };
const REPEAT = { daily: 'DAILY', weekly: 'WEEKLY', weekdays: 'WEEKLY;BYDAY=MO,TU,WE,TH,FR', monthly: 'MONTHLY', yearly: 'YEARLY' };
export function ics({ uid, title, start, end, allDay, location, description, organizer, attendees = [], alarmMin = 10, method, tz, repeat, quiet }) {
  // timed events carry the person's time zone (TZID + VTIMEZONE), so invitation and reminder emails show e.g. "1:00 PM (Asia/Dubai)", not UTC
  const zone = !allDay && validTz(tz) && tz !== 'UTC' && tz !== 'Etc/UTC' ? tz : null;
  const d = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GlobalHostia//Workspace//EN', 'CALSCALE:GREGORIAN', ...(method ? [`METHOD:${method}`] : []),
    // one fixed-offset rule (the offset at the event's start) describes a single, non-repeating event exactly
    ...(zone ? ['BEGIN:VTIMEZONE', `TZID:${zone}`, 'BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offset(start, zone)}`, `TZOFFSETTO:${offset(start, zone)}`, 'END:STANDARD', 'END:VTIMEZONE'] : []),
    'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${stamp(Date.now())}`,
    allDay ? `DTSTART;VALUE=DATE:${d(start)}` : zone ? `DTSTART;TZID=${zone}:${local(start, zone)}` : `DTSTART:${stamp(start)}`,
    allDay ? `DTEND;VALUE=DATE:${d(Math.max(end, start + 864e5))}` : zone ? `DTEND;TZID=${zone}:${local(end, zone)}` : `DTEND:${stamp(end)}`,
    `SUMMARY:${icsText(title)}`];
  if (REPEAT[repeat]) L.push(`RRULE:FREQ=${REPEAT[repeat]}`);
  if (location) L.push(`LOCATION:${icsText(location)}`);
  if (description) L.push(`DESCRIPTION:${icsText(description)}`);
  if (organizer?.email) L.push(`ORGANIZER;CN=${icsText(organizer.name || organizer.email)}:mailto:${organizer.email}`);
  for (const a of attendees) L.push(`ATTENDEE;CN=${icsText(a)};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE${quiet ? ';SCHEDULE-AGENT=CLIENT' : ''}:mailto:${a}`);
  if (alarmMin >= 0) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${Math.round(alarmMin)}M`, 'END:VALARM');
  // the workspace only emails reminders for EMAIL alarms (DISPLAY = app/phone notification only)
  if (alarmMin >= 0) L.push('BEGIN:VALARM', 'ACTION:EMAIL', `SUMMARY:${icsText(title)}`, 'DESCRIPTION:Reminder', `TRIGGER:-PT${Math.round(alarmMin)}M`, 'END:VALARM');
  L.push('END:VEVENT', 'END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
export async function createEvent(t, user, body) {
  const title = clean(body.title, 200).trim(); if (!title) throw bad('Add a title');
  const start = Number(body.start), end = Number(body.end) || start + 3600_000;
  if (!(start > 0) || end <= start) throw bad('Check the start and end time');
  const attendees = [...new Set(String(body.attendees || '').split(/[\s,;]+/).map((s) => s.toLowerCase()).filter(Boolean))].slice(0, 100);
  for (const a of attendees) if (!EMAIL.test(a)) throw bad(`"${a}" is not an email address`);
  // a brand-new person's calendar is created by the workspace on first use: if it is not there yet (or the first save fails), wait a moment and try once more
  const pick = (cals) => cals.find((c) => c.href === body.calendar) || cals.find((c) => /\/personal\/?$/.test(c.href)) || cals[0];
  let cal = pick(await calendars(t, user.id).catch(() => []));
  if (!cal) { await new Promise((r) => setTimeout(r, 1500)); cal = pick(await calendars(t, user.id)); }
  if (!cal) throw bad('No calendar to save to');
  const uid = `${randomUUID()}@globalhostia`;
  const data = ics({ uid, title, start, end, allDay: !!body.allDay, location: clean(body.location, 300), description: clean(body.description, 5000),
    organizer: attendees.length ? { name: user.name, email: user.email } : null, attendees: attendees.filter((a) => a !== user.email.toLowerCase()), alarmMin: Number(body.alarm ?? 10), quiet: !!body.quiet, repeat: REPEAT[body.repeat] ? body.repeat : undefined,
    tz: validTz(body.tz) || validTz(process.env.WORKSPACE_TIMEZONE) || 'UTC' });
  const href = `${cal.href.replace(/\/?$/, '/')}${enc(uid.split('@')[0])}.ics`;
  const put = () => nc(t, href, { method: 'PUT', body: data, headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' } });
  await put().catch(async (e) => { if (/-> 4\d\d$/.test(e.message) && !/-> 40[78]$/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 1500)); return put().catch((e2) => { if (!/-> 412$/.test(e2.message)) throw e2; }); });   // 412 on the retry: the first save did land
  return { ok: true, invited: attendees.length, href };
}
export async function deleteEvent(t, user, href) {
  href = String(href || '');
  // the agenda gives hrefs as Nextcloud sends them ('@' in the user id not encoded): compare the decoded path
  let plain; try { plain = decodeURIComponent(href); } catch { throw bad('Bad event'); }
  if (!plain.startsWith(`/remote.php/dav/calendars/${user.id}/`) || !/\.ics$/.test(plain) || plain.includes('..')) throw bad('Bad event');
  await nc(t, href, { method: 'DELETE' });
  return { ok: true };
}

// ================= FILES =================
const safePath = (p) => {
  const s = '/' + String(p || '').split('/').filter((x) => x && x !== '.' && x !== '..').join('/');
  if (s.length > 1000 || /[\u0000-\u001f]/.test(s)) throw bad('Bad path');
  return s;
};
const davPath = (uid, p) => `/remote.php/dav/files/${enc(uid)}${safePath(p).split('/').map(enc).join('/')}`;
const PROPS = '<d:displayname/><d:getlastmodified/><d:getcontentlength/><d:getcontenttype/><d:resourcetype/><oc:fileid/><oc:size/><oc:favorite/><oc:share-types/>';
function entries(xml, uid) {
  return tag(xml, 'response').map((r) => {
    const href = unxml(tag(r, 'href')[0] || '');
    const path = decodeURIComponent(href.replace(new RegExp(`^.*?/files/${uid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '')).replace(/\/$/, '') || '/';
    const dir = /<(?:[a-z0-9]+:)?collection\s*\/>/i.test(r);
    return { path, name: path.split('/').pop() || 'Files', dir, size: Number(tag(r, 'size')[0] || tag(r, 'getcontentlength')[0] || 0),
      modified: Date.parse(unxml(tag(r, 'getlastmodified')[0])) || 0, type: unxml(tag(r, 'getcontenttype')[0] || ''), id: tag(r, 'fileid')[0] || '',
      favorite: tag(r, 'favorite')[0] === '1', shared: /share-type/.test(tag(r, 'share-types')[0] || '') };
  });
}
export async function list(t, uid, p) {
  const r = await nc(t, davPath(uid, p), { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop>${PROPS}</d:prop></d:propfind>` });
  const all = entries(await r.text(), uid), here = safePath(p);
  return { path: here, items: all.filter((e) => e.path !== here && e.path !== here.replace(/\/$/, '')).sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name)) };
}
export async function search(t, uid, q) {
  q = clean(q, 80).replace(/[%_<>&]/g, '');
  if (!q) return { items: [] };
  const body = `<?xml version="1.0" encoding="UTF-8"?><d:searchrequest xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:basicsearch>
<d:select><d:prop>${PROPS}</d:prop></d:select><d:from><d:scope><d:href>/files/${enc(uid)}</d:href><d:depth>infinity</d:depth></d:scope></d:from>
<d:where><d:like><d:prop><d:displayname/></d:prop><d:literal>%${q}%</d:literal></d:like></d:where>
<d:orderby><d:order><d:prop><d:getlastmodified/></d:prop><d:descending/></d:order></d:orderby><d:limit><d:nresults>60</d:nresults></d:limit></d:basicsearch></d:searchrequest>`;
  const r = await nc(t, '/remote.php/dav/', { method: 'SEARCH', headers: { 'Content-Type': 'text/xml' }, body });
  return { items: entries(await r.text(), uid) };
}
export const download = (t, uid, p) => nc(t, davPath(uid, p), { headers: { Accept: '*/*' }, timeout: 300_000 });
export const upload = (t, uid, p, stream, len) => nc(t, davPath(uid, p), { method: 'PUT', body: stream, duplex: 'half', timeout: 900_000,
  headers: { 'Content-Type': 'application/octet-stream', ...(len ? { 'Content-Length': String(len) } : {}) } });
export async function mkdir(t, uid, p) { await nc(t, davPath(uid, p), { method: 'MKCOL' }); return { ok: true }; }
export async function del(t, uid, p) { if (safePath(p) === '/') throw bad('Bad path'); await nc(t, davPath(uid, p), { method: 'DELETE' }); return { ok: true }; }
export async function rename(t, uid, from, to) {
  if (safePath(from) === '/') throw bad('Bad path');
  await nc(t, davPath(uid, from), { method: 'MOVE', headers: { Destination: NC_URL + davPath(uid, to), Overwrite: 'F' } });
  return { ok: true };
}
const OCS = '/ocs/v2.php/apps/files_sharing/api/v1/shares';
const shareView = (s) => ({ id: s.id, path: s.path, name: String(s.path || '').split('/').pop(), type: Number(s.share_type), url: s.url || '', with: s.share_with_displayname || s.share_with || '',
  expires: s.expiration ? Date.parse(s.expiration) : null, password: !!s.password, canEdit: (Number(s.permissions) & 2) === 2, by: s.displayname_owner || '', dir: s.item_type === 'folder' });
export async function share(t, body) {
  const p = new URLSearchParams({ path: safePath(body.path) });
  const email = String(body.email || '').trim().toLowerCase();
  if (email) { if (!EMAIL.test(email)) throw bad('Enter an email address'); p.set('shareType', '4'); p.set('shareWith', email); }
  else p.set('shareType', '3');
  p.set('permissions', body.edit ? (body.dir ? '15' : '3') : '1');
  if (body.expires && /^\d{4}-\d{2}-\d{2}$/.test(body.expires)) p.set('expireDate', body.expires);
  if (body.password) p.set('password', clean(body.password, 128));
  const r = await j(await nc(t, `${OCS}?format=json`, { method: 'POST', body: p.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(async (e) => { throw bad(/400|403/.test(e.message) ? 'That share is not allowed (check the password rules or the date)' : e.message); }));
  return shareView(r?.ocs?.data || {});
}
export async function shares(t) {
  const [mine, withMe] = await Promise.all([j(await nc(t, `${OCS}?format=json`)), j(await nc(t, `${OCS}?format=json&shared_with_me=true`))]);
  return { mine: (mine?.ocs?.data || []).map(shareView), withMe: (withMe?.ocs?.data || []).map(shareView) };
}
export async function unshare(t, id) { if (!/^\d+$/.test(String(id))) throw bad('Bad share'); await nc(t, `${OCS}/${id}?format=json`, { method: 'DELETE' }); return { ok: true }; }

// ================= RECORDINGS =================
// Stored in GlobalHostia Object Storage when REC_S3_BUCKET is set, else in /recordings (recstore.js decides).
const RFILE = Store.FILE;
export const KEEP_DAYS = Math.max(1, Number(process.env.RECORDING_KEEP_DAYS) || 7);
const expiresAt = (at) => at + KEEP_DAYS * 864e5;
const metaCache = new Map();                     // a recording's details never change once written
async function meta(file) {
  if (metaCache.has(file)) return metaCache.get(file);
  for (const f of [`${file}.json`, `${file.replace(/\.mp4$/, '')}.json`]) {
    try { const t = await Store.readText(f); if (!t) continue; const m = JSON.parse(t); if (metaCache.size > 2000) metaCache.clear(); metaCache.set(file, m); return m; } catch {}
  }
  return null;
}
const readOpt = (f) => Store.readText(f).catch(() => '');
const isDone = async (n) => !!(await Store.head(`${n}.done`).catch(() => null)) || !!((await readOpt(`${n.replace(/\.mp4$/, '')}.txt`)) || (await readOpt(`${n}.txt`)));
const has = async (n) => !!(await Store.head(n).catch(() => null));
/** AI notes state of a recording: none (video only, no AI notes recorder) | preparing | ready (transcript or summary exists)
 *  | nospeech (finished, nothing was said) | failed */
async function aiState(file, m) {
  const base = file.replace(/\.mp4$/, '');
  if (await has(`${base}.txt`) || await has(`${base}.summary.md`) || await has(`${file}.txt`)) return 'ready';
  if (recKind(m) === 'video') return 'none';
  const done = await has(`${file}.done`) ? (await readOpt(`${file}.done`)).trim() : null;
  if (done === null) return 'preparing';
  if (done === 'video-only') return 'none';
  return done === 'error' ? 'failed' : 'nospeech';
}
export async function recordings(email) {
  email = String(email).toLowerCase();
  let vids = []; try { vids = (await Store.list()).filter((v) => RFILE.test(v.file)); } catch (e) { console.error('recordings list', e?.name || 'error'); return []; }
  const out = [];
  for (const v of vids) {
    const m = await meta(v.file); if (!m || !(m.emails || []).map((x) => String(x).toLowerCase()).includes(email)) continue;
    out.push({ file: v.file, title: m.title || m.room || 'Meeting', room: m.room || '', at: v.at, expires: expiresAt(v.at), keepDays: KEEP_DAYS, size: v.size, people: (m.emails || []).length, kind: recKind(m), ...await (async () => { const ai = await aiState(v.file, m); return { ai, ready: ai === 'ready' }; })() });
  }
  return out.sort((a, b) => b.at - a.at);
}
// video = recording only; notes = audio for AI notes (transcript + summary); both = older recordings that had both
const recKind = (m) => (m.notes === true ? 'notes' : m.notes === false ? 'video' : 'both');
export async function recording(email, file) {
  if (!RFILE.test(file)) throw bad('Bad recording');
  const m = await meta(file);
  if (!m || !(m.emails || []).map((x) => String(x).toLowerCase()).includes(String(email).toLowerCase())) throw new Http(404, 'Recording not found');
  const base = file.replace(/\.mp4$/, '');
  const pick = async (ext) => (await readOpt(`${file}${ext}`)) || (await readOpt(`${base}${ext}`));
  const st = await Store.head(file).catch(() => null); const at = st?.at || Date.now();
  const notesRaw = await pick('.notes.json');
  return { file, title: m.title || m.room || 'Meeting', room: m.room || '', kind: recKind(m), at, expires: expiresAt(at), keepDays: KEEP_DAYS, size: st?.size || 0, emails: m.emails || [], transcript: await pick('.txt'), vtt: await pick('.vtt'), summary: await pick('.summary.md'),
    notes: (() => { try { return JSON.parse(notesRaw) || null; } catch { return null; } })(), doc: !!(await Store.head(`${base}.notes.docx`).catch(() => null)), done: await isDone(file), ai: await aiState(file, m) };
}
/** delete a recording for everyone who received it: video, details, transcript, captions, summary and notes */
export async function deleteRecording(email, file) {
  await recording(email, file);                    // only someone who received it
  const n = await Store.remove(file); metaCache.delete(file); return { ok: true, removed: n };
}
// the meeting notes document (quick notes, summary notes, transcript) written by the transcriber
export const notesDocName = (file) => { if (!RFILE.test(file)) throw bad('Bad recording'); return `${file.replace(/\.mp4$/, '')}.notes.docx`; };
export const notesDocPath = (file) => Store.pathOf(notesDocName(file));
export const recordingPath = (file) => { if (!RFILE.test(file)) throw bad('Bad recording'); return Store.pathOf(file); };
export { Store };

// ================= PEOPLE (contacts + company directory) =================
const vval = (card, key) => { const m = new RegExp(`^${key}(?:;[^:\\n]*)?:(.*)$`, 'im').exec(card); return m ? m[1].trim().replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ') : ''; };
const vall = (card, key) => [...card.matchAll(new RegExp(`^${key}(?:;[^:\\n]*)?:(.*)$`, 'gim'))].map((m) => m[1].trim());
function parseCard(card, href, book) {
  const n = vval(card, 'N').split(';');
  return { href, book, uid: vval(card, 'UID'), name: vval(card, 'FN') || [n[1], n[0]].filter(Boolean).join(' ') || '(no name)', emails: vall(card, 'EMAIL').map((e) => e.toLowerCase()),
    phones: vall(card, 'TEL'), org: vval(card, 'ORG').replace(/;+$/, ''), title: vval(card, 'TITLE'), note: vval(card, 'NOTE').slice(0, 500) };
}
export async function people(t, uid, companyDomains = []) {
  const home = `/remote.php/dav/addressbooks/users/${enc(uid)}/`;
  const r = await nc(t, home, { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/></d:prop></d:propfind>' });
  const books = tag(await r.text(), 'response').filter((x) => /addressbook\s*\/>/i.test(x)).map((x) => ({ href: unxml(tag(x, 'href')[0]).replace(/^https?:\/\/[^/]+/, ''), name: unxml(tag(x, 'displayname')[0] || '') }));
  const q = '<?xml version="1.0"?><c:addressbook-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag/><c:address-data/></d:prop></c:addressbook-query>';
  const read = async (href, book) => { try { const rr = await nc(t, href, { method: 'REPORT', headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: q, timeout: 15000 });
    return tag(await rr.text(), 'response').map((x) => parseCard(unxml(tag(x, 'address-data')[0] || '').replace(/\r?\n[ \t]/g, ''), unxml(tag(x, 'href')[0] || ''), book)); } catch { return []; } };
  const mine = (await Promise.all(books.map((b) => read(b.href, 'mine')))).flat();
  // company directory: Nextcloud's system address book, limited to the person's own company domains (never other companies)
  const dir = companyDomains.length ? (await read('/remote.php/dav/addressbooks/system/system/system/', 'company'))
    .filter((c) => c.emails.some((e) => companyDomains.includes(e.split('@')[1]))) : [];
  const sort = (a) => a.sort((x, y) => x.name.localeCompare(y.name));
  return { company: sort(dir), contacts: sort(mine), books: books.map((b) => b.href) };
}
const vesc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
export async function saveContact(t, uid, b) {
  const name = clean(b.name, 120).trim(); if (!name) throw bad('Enter a name');
  const email = clean(b.email, 254).trim().toLowerCase(); if (email && !EMAIL.test(email)) throw bad('That email address does not look right');
  const id = randomUUID();
  const card = ['BEGIN:VCARD', 'VERSION:3.0', `UID:${id}`, `FN:${vesc(name)}`, `N:${vesc(name.split(' ').slice(1).join(' '))};${vesc(name.split(' ')[0])};;;`,
    ...(email ? [`EMAIL;TYPE=WORK:${email}`] : []), ...(b.phone ? [`TEL;TYPE=CELL:${vesc(clean(b.phone, 40))}`] : []),
    ...(b.org ? [`ORG:${vesc(clean(b.org, 120))}`] : []), ...(b.title ? [`TITLE:${vesc(clean(b.title, 120))}`] : []), ...(b.note ? [`NOTE:${vesc(clean(b.note, 500))}`] : []), 'END:VCARD'].join('\r\n') + '\r\n';
  await nc(t, `/remote.php/dav/addressbooks/users/${enc(uid)}/contacts/${id}.vcf`, { method: 'PUT', body: card, headers: { 'Content-Type': 'text/vcard; charset=utf-8', 'If-None-Match': '*' } });
  return { ok: true };
}
export async function deleteContact(t, uid, href) {
  href = String(href || '');
  if (!href.startsWith(`/remote.php/dav/addressbooks/users/${enc(uid)}/`) || !/\.vcf$/.test(href) || href.includes('..')) throw bad('Bad contact');
  await nc(t, href, { method: 'DELETE' }); return { ok: true };
}

// ================= CHAT (Nextcloud Talk underneath) =================
const TALK = '/ocs/v2.php/apps/spreed/api';
const ocs = async (t, path, opt) => (await j(await nc(t, `${TALK}${path}${path.includes('?') ? '&' : '?'}format=json`, opt)))?.ocs?.data;
const tok = (x) => { if (!/^[a-z0-9]{4,32}$/i.test(String(x))) throw bad('Bad conversation'); return x; };
const msgText = (m) => String(m.message || '').replace(/\{([\w-]+)\}/g, (_, k) => { const p = m.messageParameters?.[k]; return p ? (p.type === 'user' ? '@' : '') + (p.name || '') : ''; });
const msgView = (m) => ({ id: m.id, who: m.actorDisplayName || m.actorId, whoId: m.actorId, text: msgText(m), at: (m.timestamp || 0) * 1000, system: !!m.systemMessage,
  kind: m.systemMessage || '', file: m.messageParameters?.file ? { name: m.messageParameters.file.name, path: m.messageParameters.file.path, mime: m.messageParameters.file.mimetype || '', size: Number(m.messageParameters.file.size) || 0 } : null,
  reactions: m.reactions && !Array.isArray(m.reactions) ? m.reactions : {}, mine: Array.isArray(m.reactionsSelf) ? m.reactionsSelf : [],
  // a reply shows the message it answers; a reaction's system message carries the updated message as its parent
  parent: m.parent && !m.parent.deleted ? (m.systemMessage ? msgView(m.parent) : { id: m.parent.id, who: m.parent.actorDisplayName || m.parent.actorId, text: msgText(m.parent).slice(0, 200) }) : null });
export async function rooms(t) {
  const d = (await ocs(t, '/v4/room')) || [];
  return d.filter((r) => r.type !== 4 && r.type !== 6).map((r) => ({ token: r.token, name: r.displayName || r.name, type: r.type === 1 ? 'person' : 'group', other: r.type === 1 ? r.name : '',
    unread: r.unreadMessages || 0, mention: !!r.unreadMention, last: r.lastMessage ? { who: r.lastMessage.actorDisplayName, text: msgText(r.lastMessage).slice(0, 120), at: (r.lastMessage.timestamp || 0) * 1000 } : null,
    at: (r.lastActivity || 0) * 1000, favorite: !!r.isFavorite,
    call: r.hasCall ? (r.callStartTime || r.lastActivity || 0) * 1000 : 0, inCall: (r.participantFlags || 0) > 0 })).sort((a, b) => (b.favorite - a.favorite) || b.at - a.at);
}
/** Read receipts: the newest message everyone in the conversation has read (Talk's lastCommonReadMessage). */
export async function seen(t, token) { tok(token); const r = (await ocs(t, `/v4/room/${token}`)) || {}; return { read: Number(r.lastCommonReadMessage || 0) }; }

/** One search box for everything: mail, chat messages, files and contacts (Nextcloud unified search, in parallel). */
export async function everything(t, q) {
  q = clean(q, 100).trim(); if (q.length < 2) return { mail: [], chat: [], files: [], people: [] };
  const run = async (provider) => {
    try { const r = await nc(t, `/ocs/v2.php/search/providers/${provider}/search?term=${encodeURIComponent(q)}&limit=8&format=json`, { timeout: 8000 });
      return (await r.json())?.ocs?.data?.entries || []; } catch { return []; }
  };
  const [mail, chat, files, people] = await Promise.all(['mail', 'talk-message', 'files', 'contacts'].map(run));
  const num = (s, re) => { const m = String(s || '').match(re); return m ? Number(m[1]) : 0; };
  return {
    mail: mail.map((e) => ({ id: num(e.resourceUrl, /thread\/(\d+)/) || num(e.resourceUrl, /\/(\d+)(?:[?#].*)?$/), title: e.title || '', sub: e.subline || '' })).filter((x) => x.id),
    chat: chat.map((e) => ({ token: String(e.resourceUrl || '').match(/\/call\/([a-z0-9]+)/i)?.[1] || '', title: e.title || '', sub: e.subline || '' })).filter((x) => x.token),
    files: files.map((e) => ({ path: String(e.attributes?.path || '').replace(/^\/+/, '/'), title: e.title || '', sub: e.subline || '', dir: e.attributes?.type === 'folder' || /folder/.test(e.icon || '') })).filter((x) => x.path),
    people: people.map((e) => ({ title: e.title || '', sub: e.subline || '', email: (String(e.subline || '').match(/[^\s<>]+@[^\s<>]+/) || [''])[0] })),
  };
}
/** People in one conversation (Nextcloud user ids, lower case). */
export async function participants(t, token) {
  tok(token); const d = (await ocs(t, `/v4/room/${token}/participants`)) || [];
  return d.filter((p) => p.actorType === 'users').map((p) => String(p.actorId).toLowerCase());
}
export async function chat(t, token, after) {
  tok(token);
  if (after) {
    try { const d = await ocs(t, `/v1/chat/${token}?lookIntoFuture=1&limit=100&timeout=20&lastKnownMessageId=${Number(after) || 0}&setReadMarker=1`, { timeout: 26000 });
      return (d || []).map(msgView); } catch { return []; }           // 304 = nothing new
  }
  const d = (await ocs(t, `/v1/chat/${token}?lookIntoFuture=0&limit=80&setReadMarker=1`)) || [];
  // Talk only moves the read marker on the "wait for new messages" call, not on a history load: opening a chat marks it read here
  const last = Math.max(0, ...d.map((m) => Number(m.id) || 0));
  if (last) await ocs(t, `/v1/chat/${token}/read`, json('POST', { lastReadMessage: last })).catch(() => {});
  return d.map(msgView).reverse();
}
export async function post(t, token, text, replyTo) {
  tok(token); text = clean(text, 32000).trim(); if (!text) throw bad('Write a message');
  const body = { message: text }; if (Number(replyTo) > 0) body.replyTo = Number(replyTo);
  return msgView((await ocs(t, `/v1/chat/${token}`, json('POST', body))) || { message: text });
}
/** Posts a file from the person's Files into a conversation (a Talk room share); it shows in the chat as an attachment. */
export async function chatFile(t, token, path, caption) {
  tok(token);
  const p = new URLSearchParams({ path: safePath(path), shareType: '10', shareWith: token });
  const cap = clean(caption || '', 2000).trim(); if (cap) p.set('talkMetaData', JSON.stringify({ caption: cap }));
  await nc(t, `${OCS}?format=json`, { method: 'POST', body: p.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
    .catch((e) => { throw bad(/403|404/.test(e.message) ? 'That file could not be shared in this chat' : e.message); });
  return { ok: true };
}
/** Adds or removes one emoji reaction on a message; returns the message's reactions afterwards. */
export async function react(t, token, id, emoji, on) {
  tok(token); id = Number(id); emoji = String(emoji || '').trim();
  if (!(id > 0) || !emoji || emoji.length > 16) throw bad('Bad reaction');
  const d = await ocs(t, `/v1/reaction/${token}/${id}`, json(on === false ? 'DELETE' : 'POST', { reaction: emoji }));
  const reactions = {}; for (const [k, v] of Object.entries(d || {})) reactions[k] = Array.isArray(v) ? v.length : Number(v) || 0;
  return { reactions };
}
export async function openRoom(t, body) {
  const ids = [...new Set((body.users || []).map((u) => clean(u, 200)).filter(Boolean))].slice(0, 50);
  if (!ids.length) throw bad('Pick at least one person');
  if (ids.length === 1 && !body.name) {
    try { return { token: (await ocs(t, '/v4/room', json('POST', { roomType: 1, invite: ids[0] }))).token }; }
    catch (e) { if (/404/.test(String(e?.message))) throw bad('This person has not signed in to the workspace yet. Ask them to sign in once, then try again.'); throw e; }
  }
  const r = await ocs(t, '/v4/room', json('POST', { roomType: 2, roomName: clean(body.name, 200) || 'Group chat' }));
  for (const u of ids) await nc(t, `${TALK}/v4/room/${r.token}/participants?format=json`, json('POST', { newParticipant: u, source: 'users' })).catch(() => {});
  return { token: r.token };
}

// ---------- bring your old calendar and contacts (.ics / .vcf exported from Google, Outlook, Apple) ----------
function unfold(t) { return String(t || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, ''); }
export async function importCalendar(t, user, text) {
  const src = unfold(text); if (!/BEGIN:VCALENDAR/.test(src)) throw bad('That file is not a calendar (.ics)');
  const head = (src.match(/BEGIN:VCALENDAR[\s\S]*?(?=BEGIN:VEVENT)/) || [''])[0].replace(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE\n?/g, '').replace(/X-WR-[^\n]*\n/g, '');
  const tz = (src.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE\n?/g) || []).join('');
  const events = src.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || [];
  if (!events.length) throw bad('No events found in that file');
  if (events.length > 5000) throw bad('That file has more than 5,000 events. Split it or ask GlobalHostia support.');
  const cals = await calendars(t, user.id);
  const cal = cals.find((c) => /\/personal\/?$/.test(c.href)) || cals[0]; if (!cal) throw bad('No calendar to import into');
  let added = 0, skipped = 0;
  const base = head.includes('VERSION') ? head.replace(/BEGIN:VCALENDAR\n?/, '') : 'VERSION:2.0\nPRODID:-//GlobalHostia//Import//EN\n';
  for (const ev of events) {
    const uid = ((ev.match(/\nUID:([^\n]+)/) || [])[1] || randomUUID()).trim();
    const file = createHash('sha1').update(uid).digest('hex');
    const body = `BEGIN:VCALENDAR\n${base}${tz}${ev}\nEND:VCALENDAR\n`.replace(/\n/g, '\r\n');
    try { await nc(t, `${cal.href.replace(/\/?$/, '/')}${file}.ics`, { method: 'PUT', body, headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' } }); added++; }
    catch { skipped++; }   // already there, or an event the calendar server refused
  }
  return { ok: true, added, skipped };
}
export async function importContacts(t, uid, text) {
  const cards = unfold(text).match(/BEGIN:VCARD[\s\S]*?END:VCARD/g) || [];
  if (!cards.length) throw bad('No contacts found in that file (.vcf)');
  if (cards.length > 10000) throw bad('That file has more than 10,000 contacts. Split it or ask GlobalHostia support.');
  let added = 0, skipped = 0;
  for (const c of cards) {
    const id = ((c.match(/\nUID:([^\n]+)/) || [])[1] || randomUUID()).trim();
    const file = createHash('sha1').update(id).digest('hex');
    const card = (/\nUID:/.test(c) ? c : c.replace('BEGIN:VCARD', `BEGIN:VCARD\nUID:${id}`)).replace(/\n/g, '\r\n') + '\r\n';
    try { await nc(t, `/remote.php/dav/addressbooks/users/${enc(uid)}/contacts/${file}.vcf`, { method: 'PUT', body: card, headers: { 'Content-Type': 'text/vcard; charset=utf-8', 'If-None-Match': '*' } }); added++; }
    catch { skipped++; }
  }
  return { ok: true, added, skipped };
}

// ================= INBOX TABS (the sorter service moves new mail to Promotions / Social / Updates) =================
const SORT_DIR = `${process.env.IMPORT_DIR || '/imports'}/sorter`;
const sortFile = (email) => `${SORT_DIR}/${createHash('sha1').update(email).digest('hex')}.json`;
async function sortLoad(email) { try { return JSON.parse(await readFile(sortFile(email), 'utf8')); } catch { return { senders: {}, domains: {} }; } }
async function sortSave(email, p) { const { mkdir, writeFile, rename } = await import('node:fs/promises'); await mkdir(SORT_DIR, { recursive: true });
  const f = sortFile(email); await writeFile(`${f}.tmp`, JSON.stringify(p)); await rename(`${f}.tmp`, f); }
export async function sortGet(t) { const p = await sortLoad(tokenEmail(t)); return { on: !p.off, rules: Object.keys(p.senders || {}).length }; }
export async function sortSet(t, body) { const me = tokenEmail(t), p = await sortLoad(me); p.off = !body.on; await sortSave(me, p); return { on: !p.off }; }
/** New mail arrived: ask the sorter for a quick pass for this person (it checks every second). */
export async function sortAsk(email) { const { mkdir, writeFile } = await import('node:fs/promises'); await mkdir(`${SORT_DIR}/now`, { recursive: true });
  await writeFile(`${SORT_DIR}/now/${createHash('sha1').update(String(email).toLowerCase()).digest('hex')}`, '1').catch(() => {}); }
/** When the sorter last finished this person's mailbox (ms), or 0. */
export async function sortRanAt(email) { try { return Number(await readFile(`${SORT_DIR}/ran/${createHash('sha1').update(String(email).toLowerCase()).digest('hex')}`, 'utf8')) || 0; } catch { return 0; } }
/** Is sorting into tabs on for this person (it is unless they turned it off)? */
export async function sortOn(email) { const p = await sortLoad(String(email).toLowerCase()); return !p.off; }
/** The person moved mail from `sender` to a tab (primary | promotions | social | updates): new mail from them goes there too. */
export async function sortLearn(t, body) {
  const me = tokenEmail(t), sender = String(body.sender || '').toLowerCase().trim(), cat = String(body.tab || '');
  if (!EMAIL.test(sender) || !['primary', 'transactions', 'promotions', 'social', 'updates', 'junk'].includes(cat)) throw bad('Bad sender or tab');
  const p = await sortLoad(me); p.senders = { ...(p.senders || {}), [sender]: cat };
  const keys = Object.keys(p.senders); if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete p.senders[k];
  await sortSave(me, p); return { ok: true };
}

// ================= SEND FROM A SHARED INBOX =================
// Nextcloud Mail removes any alias it did not provision, so mail from a shared inbox goes straight to the mail server:
// submitted as the person (master login "<person>%<master>"), where the mail server only accepts a From the person may
// use (a group they are in), then a copy is saved in the shared inbox's Sent folder so the whole team sees the reply.
const MASTER = { user: process.env.STALWART_MASTER_USER || 'mailmaster', pass: process.env.STALWART_MASTER_PASSWORD || '' };
const MAILHOST = process.env.MAIL_INTERNAL_HOST || 'stalwart';
async function sendAsShared(t, from, m) {
  if (!MASTER.pass) throw new Http(503, 'Sending from a shared inbox is not set up (STALWART_MASTER_PASSWORD)');
  const me = tokenEmail(t); if (!me) throw new Http(401, 'Sign in again');
  const { default: nodemailer } = await import('nodemailer');
  const { default: MailComposer } = await import('nodemailer/lib/mail-composer');
  const list = (a) => a.map((x) => (typeof x === 'string' ? x : x.label && x.label !== x.email ? { name: x.label, address: x.email } : x.email));
  const msg = { from, to: list(m.to), cc: list(m.cc), bcc: list(m.bcc), subject: m.subject, text: m.text, html: m.html, headers: { 'X-GH-Sent-By': me } };
  if (m.inReplyTo) { msg.inReplyTo = m.inReplyTo; msg.references = m.inReplyTo; }
  const auth = { user: `${me}%${MASTER.user}`, pass: MASTER.pass };
  const tx = nodemailer.createTransport({ host: MAILHOST, port: 587, secure: false, requireTLS: true, auth, tls: { rejectUnauthorized: false } });
  try { await tx.sendMail(msg); }
  catch (e) { throw new Http(/5\d\d/.test(String(e.responseCode)) ? 403 : 502, /5\d\d/.test(String(e.responseCode)) ? `You are not allowed to send from ${from}` : 'The mail server did not accept the message. Try again.'); }
  // the team's copy (best effort)
  try {
    const raw = await new MailComposer({ ...msg, bcc: undefined }).compile().build();
    const { ImapFlow } = await import('imapflow');
    const im = new ImapFlow({ host: MAILHOST, port: 993, secure: true, tls: { rejectUnauthorized: false }, auth, logger: false });
    await im.connect();
    try {
      const boxes = await im.list();
      const sent = boxes.find((b) => b.path.toLowerCase() === `shared folders/${from}/sent`) || boxes.find((b) => b.path.toLowerCase() === `shared folders/${from}/sent items`);
      const path = sent?.path || boxes.find((b) => b.specialUse === '\\Sent')?.path || 'Sent';
      await im.append(path, raw, ['\\Seen']);
    } finally { await im.logout().catch(() => {}); }
  } catch (e) { console.warn('shared send copy', e?.message || e); }
  return { ok: true, scheduled: false, from };
}
/** Same as sortLearn, for a person by email (admin released their email out of Junk). */
export async function sortLearnFor(email, sender, tab = 'primary') {
  email = String(email).toLowerCase(); sender = String(sender || '').toLowerCase().trim(); if (!EMAIL.test(sender)) return;
  const p = await sortLoad(email); p.senders = { ...(p.senders || {}), [sender]: tab }; await sortSave(email, p);
}

// ---------- notes: Markdown files in the person's Notes folder (the same folder the Nextcloud Notes app uses) ----------
const NOTES = '/Notes';
const noteTitle = (s) => clean(s, 120).replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
export async function notes(t, uid) {
  await nc(t, davPath(uid, NOTES), { method: 'MKCOL' }).catch(() => {});
  const { items } = await list(t, uid, NOTES).catch(() => ({ items: [] }));
  const files = items.filter((f) => !f.dir && /\.(md|txt)$/i.test(f.name)).sort((a, b) => b.modified - a.modified).slice(0, 200);
  const out = [];
  for (let i = 0; i < files.length; i += 8) {               // previews, a few at a time
    out.push(...await Promise.all(files.slice(i, i + 8).map(async (f) => {
      let text = ''; if (i < 60) { try { const r = await download(t, uid, f.path); text = (await r.text()).slice(0, 600); } catch {} }
      return { path: f.path, title: f.name.replace(/\.(md|txt)$/i, ''), text, modified: f.modified, favorite: !!f.favorite };
    })));
  }
  return out;
}
export async function note(t, uid, p) {
  if (!safePath(p).startsWith(NOTES + '/')) throw bad('Bad note');
  const r = await download(t, uid, p); return { path: safePath(p), text: await r.text() };
}
/** Creates or saves a note; a new title renames the file. Returns the note's path. */
export async function saveNote(t, uid, body) {
  const title = noteTitle(body?.title) || 'Untitled note', text = String(body?.text ?? '').slice(0, 500_000);
  let path = body?.path ? safePath(body.path) : '';
  if (path && !path.startsWith(NOTES + '/')) throw bad('Bad note');
  await nc(t, davPath(uid, NOTES), { method: 'MKCOL' }).catch(() => {});
  const want = `${NOTES}/${title}.md`;
  if (path && path !== want) { try { await rename(t, uid, path, want); path = want; } catch { /* name taken: keep the old file name */ } }
  if (!path) {
    path = want;
    for (let n = 2; n < 50; n++) { const r = await nc(t, davPath(uid, path), { method: 'HEAD' }).catch(() => null); if (!r) break; path = `${NOTES}/${title} ${n}.md`; }
  }
  const buf = Buffer.from(text, 'utf8');
  await upload(t, uid, path, buf, buf.length);
  return { path, title: path.split('/').pop().replace(/\.(md|txt)$/i, ''), modified: Date.now() };
}
export async function deleteNote(t, uid, p) { if (!safePath(p).startsWith(NOTES + '/')) throw bad('Bad note'); return del(t, uid, p); }

// set one guest's answer (ACCEPTED / DECLINED) on an event in the owner's calendar
export async function setAttendee(t, href, email, status) {
  if (!/^\/remote\.php\/dav\/calendars\/[^?#]+\.ics$/.test(href)) throw bad('Unknown event');
  const r = await nc(t, href, { headers: { Accept: 'text/calendar' } }); const etag = r.headers.get('etag');
  const lines = (await r.text()).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const who = String(email).toLowerCase(); let hit = false;
  const out = lines.map((l) => { if (!/^ATTENDEE[;:]/i.test(l) || !l.toLowerCase().includes(`mailto:${who}`)) return l; hit = true;
    return l.replace(/;PARTSTAT=[^;:]*/i, '').replace(/;RSVP=TRUE/i, '').replace(/^ATTENDEE/i, `ATTENDEE;PARTSTAT=${status}`); });
  if (!hit) throw bad('You are not on this meeting');
  await nc(t, href, { method: 'PUT', body: out.join('\r\n'), headers: { 'Content-Type': 'text/calendar; charset=utf-8', ...(etag ? { 'If-Match': etag } : {}) } });
  const title = (out.find((l) => /^SUMMARY[;:]/i.test(l)) || '').replace(/^SUMMARY[^:]*:/i, '').replace(/\\([,;\\])/g, '$1');
  return { ok: true, title };
}
