// Live updates: one WebSocket per open page or app (/api/live). Instead of every tab and phone asking "anything new?"
// every few seconds, the server keeps one small watcher per signed-in person while they have something open, and
// pushes what changed: new mail, unread counts, chat unread, and "mail changed" the moment any of their devices reads,
// moves, deletes or sends. Each page/app then refreshes only what it shows.
import { WebSocketServer } from 'ws';

const PING = 25_000, MAIL_EVERY = 5_000, CHAT_EVERY = 10_000, MAX_CONNS = 20;
let onNew = null;   // (email, token, ids) => warm summaries for new mail
let prefsOf = null; // (email) => { alert: [tabs], summary: [tabs] } — tabs besides Primary that also alert / get summaries
const people = new Map();   // email -> { conns:Set<{ws,tok}>, timer, sig, chatSig, chatAt, busy }

/** @param {{ server: import('http').Server, auth: (req) => Promise<null|{ email: string, tok: () => Promise<string|null> }>, W: any }} o */
export function start({ server, auth, W, newMail, prefs }) {
  onNew = newMail || null; prefsOf = prefs || null;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on('upgrade', async (req, socket, head) => {
    if (!String(req.url || '').startsWith('/api/live')) return;   // only this path; leave other upgrades alone
    let who = null; try { who = await auth(req); } catch { who = null; }
    if (!who) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => join(who, ws, W));
  });
  // keep connections open through proxies, drop dead ones
  setInterval(() => { for (const p of people.values()) for (const c of p.conns) {
    if (c.alive === false) { try { c.ws.terminate(); } catch { /* gone */ } continue; }
    c.alive = false; try { c.ws.ping(); } catch { /* gone */ } } }, PING).unref();
}

function send(c, msg) { try { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); } catch { /* gone */ } }
function all(email, msg) { const p = people.get(email); if (p) for (const c of p.conns) send(c, msg); }

function join(who, ws, W) {
  const email = who.email.toLowerCase();
  let p = people.get(email); if (!p) { p = { conns: new Set(), timer: 0, sig: '', chatSig: '', chatAt: 0, busy: false }; people.set(email, p); }
  // at most 20 open pages/apps per person: the oldest one closes (it reconnects if still in use)
  if (p.conns.size >= MAX_CONNS) { const old = p.conns.values().next().value; p.conns.delete(old); try { old.ws.close(4000, 'too many'); } catch { /* gone */ } }
  const c = { ws, tok: who.tok, alive: true }; p.conns.add(c);
  ws.on('pong', () => { c.alive = true; });
  ws.on('message', () => { c.alive = true; });   // clients may send "ping" text
  ws.on('close', () => { p.conns.delete(c); if (!p.conns.size) { clearTimeout(p.timer); people.delete(email); } });
  ws.on('error', () => {});
  send(c, { t: 'hello' });
  // the newcomer gets the current state at once; the watcher starts if it is the first
  if (p.sig) send(c, JSON.parse(p.last || 'null') || { t: 'noop' });
  if (!p.timer) loop(email, W, 0);
}

function loop(email, W, wait) {
  const p = people.get(email); if (!p) return;
  clearTimeout(p.timer);
  // while new mail waits for the sorter, look every 1.5 s so the alert comes right after it is sorted
  p.timer = setTimeout(() => check(email, W).finally(() => { if (people.get(email) === p) loop(email, W, p.pending?.length ? 1500 : MAIL_EVERY); }), wait);
}

async function check(email, W) {
  const p = people.get(email); if (!p || p.busy) return; p.busy = true;
  try {
    // any open connection's sign-in will do (they are all this person)
    let t = null; for (const c of p.conns) { t = await c.tok().catch(() => null); if (t) break; }
    if (!t) return;
    let b = await W.boxes(t).catch(() => null);
    let inbox = b?.connected && b.boxes.find((x) => x.role === 'inbox');
    if (inbox) {
      // list first (it syncs the folder), then the counts, so the new email and its unread number arrive together
      // the sorter's last run is read before the list, so a list read after it shows where pending mail ended up
      const ranAt = p.pending?.length ? await W.sortRanAt(email).catch(() => 0) : 0;
      const sorted = p.pending?.some((q) => ranAt >= q.at);
      const m = await W.messages(t, inbox.id, { limit: 6, fresh: sorted }).catch(() => null);
      const b2 = await W.boxes(t).catch(() => null); if (b2?.connected) { b = b2; inbox = b.boxes.find((x) => x.role === 'inbox') || inbox; }
      const latest = (m?.messages || []).map((x) => ({ id: x.id, from: x.from?.name || x.from?.email || '', subject: x.subject, unread: x.unread, date: x.date }));
      const sig = `${inbox.unread}|${latest.map((x) => `${x.id}${x.unread ? 'u' : ''}`).join(',')}|${b.boxes.map((x) => `${x.id}:${x.unread}`).join(',')}`;
      if (sig !== p.sig) {
        const msg = { t: 'mail', unread: inbox.unread, latest, boxes: b.boxes.map((x) => ({ id: x.id, unread: x.unread })) };
        // new = a higher id than any seen before and received in the last hour (not "missing from the last check":
        // an older email can drop out of the newest few and come back when another one is moved away)
        const first = p.maxId == null, top = Math.max(0, ...latest.map((x) => x.id));
        // right after this person moved mail themselves (Not spam, Updates → Primary…), an email back in the Inbox gets a new
        // id: count only mail that really just arrived (last 2 minutes), so their own move doesn't alert
        const window = Date.now() - (p.ownMoveAt || 0) < 30_000 ? 2 * 60_000 : 60 * 60_000;
        const fresh = first ? [] : latest.filter((x) => x.unread && x.id > p.maxId && Date.now() - x.date < window);
        p.maxId = Math.max(p.maxId || 0, top);
        p.sig = sig; p.last = JSON.stringify(msg); all(email, msg);
        // new mail lands in the Inbox first and the sorter may move it to a tab: ask it to sort now, and alert only once
        // we know where it stays (Primary: alert here; moved to a tab: that tab's own alert, if switched on)
        if (fresh.length) {
          if (await W.sortOn(email).catch(() => false)) { p.pending = [...(p.pending || []), ...fresh.map((x) => ({ x, at: Date.now() }))].slice(-20); W.sortAsk(email).catch(() => {}); }
          else confirm(email, t, fresh);
        }
      }
      if (p.pending?.length) {
        const now = Date.now(), here = new Set(latest.map((x) => x.id));
        const done = p.pending.filter((q) => ranAt >= q.at || now - q.at > 25_000);
        if (done.length) { p.pending = p.pending.filter((q) => !done.includes(q)); const stay = done.filter((q) => here.has(q.x.id)).map((q) => q.x); if (stay.length) confirm(email, t, stay); }
      }
      await tabs(email, p, t, b, W);
    }
    if (Date.now() - p.chatAt >= CHAT_EVERY) {
      p.chatAt = Date.now();
      const rooms = await W.rooms(t).catch(() => null);
      if (rooms) {
        const unread = rooms.reduce((n, r) => n + (r.unread || 0), 0);
        const sig = rooms.filter((r) => r.unread || r.call).map((r) => `${r.token}:${r.unread}:${r.call ? 1 : 0}`).join(',');
        if (sig !== p.chatSig) { p.chatSig = sig; all(email, { t: 'chat', unread, rooms: rooms.filter((r) => r.unread).slice(0, 10).map((r) => ({ token: r.token, name: r.name, unread: r.unread, last: r.last })) }); }
      }
    }
  } finally { p.busy = false; }
}

// inbox tabs the person chose (Settings → Mail → Inbox tabs): new mail sorted there also alerts and/or gets a summary.
// The tab's list is only read when its unread number went up, so this costs nothing while nothing new arrives.
const TAB = /^(transactions|updates|promotions|social)$/i;
async function tabs(email, p, t, b, W) {
  if (!prefsOf) return;
  if (!p.prefs || Date.now() - p.prefsAt > 60_000) { p.prefs = await prefsOf(email).catch(() => ({ alert: [], summary: [] })); p.prefsAt = Date.now(); }
  const want = new Set([...(p.prefs.alert || []), ...(p.prefs.summary || [])]); if (!want.size) return;
  p.tabUnread ||= {}; p.tabMax ||= {};
  for (const bx of b.boxes) {
    const k = !bx.role && !bx.depth && TAB.test(bx.path) ? bx.path.toLowerCase() : ''; if (!k || !want.has(k)) continue;
    const before = p.tabUnread[k]; p.tabUnread[k] = bx.unread;
    if (before == null || bx.unread <= before) { if (before == null) { const m = await W.messages(t, bx.id, { limit: 4 }).catch(() => null); p.tabMax[k] = Math.max(0, ...(m?.messages || []).map((x) => x.id)); } continue; }
    const m = await W.messages(t, bx.id, { limit: 4 }).catch(() => null); if (!m) continue;
    const fresh = m.messages.filter((x) => x.unread && x.id > (p.tabMax[k] || 0)); p.tabMax[k] = Math.max(p.tabMax[k] || 0, ...m.messages.map((x) => x.id));
    if (!fresh.length) continue;
    if (p.prefs.alert.includes(k)) all(email, { t: 'tabmail', tab: k, items: fresh.map((x) => ({ id: x.id, from: x.from?.name || x.from?.email || '', subject: x.subject, unread: true, date: x.date })) });
    if (p.prefs.summary.includes(k) && onNew) Promise.resolve(onNew(email, t, fresh.slice(0, 3).map((x) => x.id))).catch(() => {});
  }
}
// one alert per new email (sound + notification on every open page/app) and its summary written ahead
function confirm(email, t, items) {
  all(email, { t: 'alertmail', items });
  if (onNew) Promise.resolve(onNew(email, t, items.slice(0, 3).map((x) => x.id))).catch(() => {});
}
/** The person changed which tabs alert: read it again on the next check. */
export function prefsChanged(email) { const p = people.get(String(email || '').toLowerCase()); if (p) p.prefsAt = 0; }
/** Something changed for this person (read, moved, deleted, sent, chat sent): tell all their open pages and apps now,
 *  then check again shortly for the new counts. */
export function changed(email, what = 'mail', W) {
  email = String(email || '').toLowerCase(); const p = people.get(email); if (!p) return;
  all(email, { t: 'changed', what }); if (what === 'mail') p.ownMoveAt = Date.now();
  if (W) { p.sig = ''; p.chatAt = 0; loop(email, W, 600); }
}
/** Tell everyone of a company who has Workspace open (their address is on one of its domains). */
export function company(domains, msg) {
  const ds = (domains || []).map((d) => `@${String(d).toLowerCase()}`);
  for (const [email] of people) if (ds.some((d) => email.endsWith(d))) all(email, msg);
}
export const stats = () => ({ people: people.size, conns: [...people.values()].reduce((n, p) => n + p.conns.size, 0) });
