// Meeting countdown on phones, run by the server so it starts, changes and ends with the app closed.
// iPhone: a Live Activity started through APNs (the phone's push-to-start token), then updated and ended with the
//   activity's own token. Android: a data push that the app turns into its pinned meeting card.
// It starts when the person's reminder is due (their 10/15/30 min setting), follows the calendar every minute
// (cancelled → red then gone, moved → new time), and turns live only when someone is really in the Meet call.
import http2 from 'node:http2';
import { createPrivateKey, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const KEY_ID = process.env.APNS_KEY_ID || '', TEAM = process.env.APNS_TEAM_ID || '';
const BUNDLE = process.env.APNS_BUNDLE || 'com.globalhostia.workspace';
const HOST = process.env.APNS_HOST || 'https://api.push.apple.com';
const MEET = (process.env.MEET_INTERNAL || 'http://meet:3000').replace(/\/$/, ''), SECRET = process.env.MEET_SECRET || '';
export const AFTER = 10 * 60e3;                     // ends ten minutes after the start (or when you join)
const COLORS = ['#f59e0b', '#38bdf8', '#f472b6', '#a78bfa', '#34d399', '#fb7185'];

let key = null;
try {
  const pem = process.env.APNS_KEY ? process.env.APNS_KEY.replace(/\\n/g, '\n') : process.env.APNS_KEY_FILE ? readFileSync(process.env.APNS_KEY_FILE, 'utf8') : '';
  if (pem) key = createPrivateKey(pem);
} catch (e) { console.warn('[countdown] APNs key not readable:', e.message); }
export const apnsReady = () => !!(key && KEY_ID && TEAM);
if (!apnsReady()) console.warn('[countdown] APNS_KEY_ID / APNS_TEAM_ID / APNS_KEY_FILE not set: iPhone countdowns only start while the app is open');

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
let jwt = { v: '', at: 0 };
function bearer() {
  const now = Math.floor(Date.now() / 1000);
  if (jwt.v && now - jwt.at < 45 * 60) return jwt.v;      // Apple wants a new one at most hourly, at least every 20 min apart
  const head = `${b64({ alg: 'ES256', kid: KEY_ID })}.${b64({ iss: TEAM, iat: now })}`;
  const sig = createSign('SHA256').update(head).sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  jwt = { v: `${head}.${sig}`, at: now }; return jwt.v;
}
let conn = null;
function session() {
  if (!conn || conn.closed || conn.destroyed) {
    conn = http2.connect(HOST); conn.on('error', () => { conn = null; }); conn.on('goaway', () => { conn = null; });
    conn.setTimeout(10 * 60e3, () => { conn?.close(); conn = null; }); conn.unref();
  }
  return conn;
}
/** One Live Activity push. Resolves { status, reason } and never throws. */
export function apns(token, body) {
  if (!apnsReady() || !/^[0-9a-f]{32,400}$/i.test(String(token || ''))) return Promise.resolve({ status: 0, reason: 'not set up' });
  return new Promise((done) => {
    let req;
    try {
      req = session().request({ ':method': 'POST', ':path': `/3/device/${token}`, authorization: `bearer ${bearer()}`,
        'apns-topic': `${BUNDLE}.push-type.liveactivity`, 'apns-push-type': 'liveactivity', 'apns-priority': '10', 'content-type': 'application/json' });
    } catch (e) { conn = null; return done({ status: 0, reason: e.message }); }
    let status = 0, data = '';
    const t = setTimeout(() => { req.close(); done({ status: 0, reason: 'timeout' }); }, 15_000);
    req.on('response', (h) => { status = h[':status']; });
    req.on('data', (c) => { data += c; });
    req.on('end', () => { clearTimeout(t); let reason = ''; try { reason = JSON.parse(data).reason || ''; } catch { /* empty body on 200 */ } if (status !== 200) console.warn('[countdown] APNs', status, reason); done({ status, reason }); });
    req.on('error', (e) => { clearTimeout(t); done({ status: 0, reason: e.message }); });
    req.end(JSON.stringify(body));
  });
}

/** Who is in a Workspace Meet call right now (count only), or null if it cannot tell. */
export async function presence(meetUrl) {
  const code = codeOf(meetUrl);
  if (!code || !SECRET) return null;
  try {
    const r = await fetch(`${MEET}/api/presence/${encodeURIComponent(code.toLowerCase())}`, { headers: { 'x-meet-secret': SECRET }, signal: AbortSignal.timeout(3000) });
    return r.ok ? (await r.json()).n ?? null : null;
  } catch { return null; }
}

const initial = (email) => (String(email || '?').split('@')[0].replace(/[^a-z0-9]/gi, '')[0] || '?').toUpperCase();
const colorOf = (s) => COLORS[[...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const clock = (ms, tz) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || 'Asia/Dubai' });

/** What the phone shows (pure). state: soon | live | moved | cancelled. */
export function props(e, me, brand, { state = 'soon', inCall = 0, by = '', tz } = {}) {
  const people = [e.organizer, ...(e.attendees || [])].filter((x, i, a) => x && x !== me && a.indexOf(x) === i);
  const name = String(brand?.name || 'Workspace');
  return {
    key: `${e.uid}@${e.start}`, title: String(e.title || 'Meeting').slice(0, 60), start: e.start, end: e.end, at: clock(e.start, tz),
    state, by: String(by || '').split('@')[0].slice(0, 24), inCall: inCall | 0, online: !!e.meet,
    people: people.slice(0, 3).map((x) => ({ i: initial(x), c: colorOf(x) })), more: Math.max(0, people.length - 3),
    names: people.slice(0, 2).map((x) => x.split('@')[0]).join(', ') + (people.length > 2 ? ` +${people.length - 2}` : ''),
    company: name.slice(0, 30), logo: initial(name), brand: /^#[0-9a-f]{6}$/i.test(brand?.color || '') ? brand.color : '#5b34d0',
  };
}
const APP = (process.env.PORTAL_URL || `https://app.${process.env.BASE_DOMAIN || 'globalhostia.com'}`).replace(/\/$/, '');
const codeOf = (u) => /\/(?:meet\/)?([a-z0-9][a-z0-9-]{2,62})(?:[/?#]|$)/i.exec(String(u || '').replace(/^https?:\/\/[^/]+/i, ''))?.[1]?.toLowerCase() || '';
// a universal link (app.globalhostia.com/meet/<code>): opens the app's call on iPhone, and also works when the Mac
// shows the iPhone's countdown in its menu bar (an app-scheme link fails there)
export const link = (e) => (e?.meet && codeOf(e.meet) ? `${APP}/meet/${codeOf(e.meet)}` : 'globalhostia-workspace://calendar');
const alertFor = (p) => (p.state === 'cancelled' ? { title: `Cancelled: ${p.title}`, body: `${p.by ? `${p.by} cancelled ` : 'Cancelled '}the ${p.at} meeting.` }
  : p.state === 'moved' ? { title: `Moved: ${p.title}`, body: `Now at ${p.at}.` }
  : p.state === 'live' ? { title: `${p.title} has started`, body: `${p.inCall} in the call. Tap to join.` }
  : { title: `${p.title} at ${p.at}`, body: p.names ? `With ${p.names}.` : 'Starting soon.' });
const content = (p) => ({ name: 'MeetingActivity', props: JSON.stringify(p) });

/** iPhone Live Activity bodies (ActivityKit's push format for expo-widgets' LiveActivityAttributes). */
export function iosStart(p, e) {
  const now = Math.floor(Date.now() / 1000);
  return { aps: { timestamp: now, event: 'start', 'content-state': content(p), 'attributes-type': 'LiveActivityAttributes', attributes: { url: link(e) },
    'stale-date': Math.floor((e.start + AFTER) / 1000), 'relevance-score': 100, alert: { ...alertFor(p), sound: 'default' } } };
}
export function iosUpdate(p, { end = false, loud = false, dismissIn = 60 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return { aps: { timestamp: now, event: end ? 'end' : 'update', 'content-state': content(p), ...(end ? { 'dismissal-date': now + dismissIn } : { 'stale-date': Math.floor((p.start + AFTER) / 1000) }),
    ...(loud ? { alert: { ...alertFor(p), sound: 'default' } } : {}) } };
}
/** Android: a data push (no banner); the app posts, updates or removes its pinned card. Cancel and move also ring. */
export function androidPush(token, p, { end = false, loud = false, account } = {}) {
  const data = { kind: 'countdown', cd: JSON.stringify({ ...p, fin: end }), account };
  return loud ? { to: token, title: alertFor(p).title, body: alertFor(p).body, sound: 'default', priority: 'high', channelId: 'reminders', data }
    : { to: token, data, priority: 'high', _contentAvailable: true };
}

/**
 * One device, one minute (called by the push poller with the person's next-hour agenda).
 * Returns the new countdown memory for seen.cd. `send` posts Expo pushes; `fetchedAt` says the agenda is fresh.
 */
export async function step(d, events, brand, { send, now = Date.now(), agendaFresh = true } = {}) {
  const was = d.push.seen?.cd || null, me = String(d.user?.email || '').toLowerCase();
  const ios = d.push.plat === 'ios', lead = Math.min(60, Math.max(1, Number(d.push.remind) || 10)) * 60e3, tz = d.push.tz;
  const done = { ...(was?.done || {}) };
  for (const k of Object.keys(done)) if (done[k] < now - 86_400_000) delete done[k];
  // the running activity's own token: the app sends it after the activity starts (newer than the start = this one)
  const actTok = () => (d.push.act?.tok && (d.push.act.at || 0) >= (was?.startedAt || 0) - 5e3 ? d.push.act.tok : '');
  const push = async (p, e, opts = {}) => {
    if (ios) {
      if (opts.start) return (await apns(d.push.lat, iosStart(p, e))).status === 200;
      const tok = actTok();
      if (tok) return (await apns(tok, iosUpdate(p, opts))).status === 200;
      // no update token yet (app not opened since it started): ring the change as a normal notification
      if (opts.loud) await send([{ to: d.push.token, ...alertFor(p), sound: 'default', priority: 'high', interruptionLevel: 'time-sensitive', data: { account: me, kind: 'reminder', url: '/calendar' } }]);
      return true;
    }
    const r = await send([androidPush(d.push.token, p, { ...opts, account: me })]);
    return r.length > 0;
  };

  if (was?.key && !was.ended) {
    const cur = events.find((x) => x.uid === was.uid);
    // cancelled: gone from the calendar (cancelled events are dropped) while it should still be there
    if (!cur && agendaFresh && was.start + AFTER > now) {
      const p = { ...was.p, state: 'cancelled', by: '' };
      await push(p, null, { end: true, loud: true, dismissIn: 60, key: was.key });
      done[was.key] = now; return { done };
    }
    if (cur && cur.start !== was.start) {                                   // moved
      const p = props(cur, me, brand, { state: 'moved', tz });
      if (cur.start - now <= lead) {
        // still within the reminder: same card, new time (iPhone keeps the old activity, so its token stays)
        await push(p, cur, { loud: true, key: was.key });
        return { ...was, done, uid: cur.uid, start: cur.start, p, sig: JSON.stringify(p), movedAt: now };
      }
      await push(p, cur, { end: true, loud: true, dismissIn: 90, key: was.key });
      done[was.key] = now; return { done };
    }
    if (!cur || now > was.start + AFTER) {                                   // over
      if (was.p) await push({ ...was.p }, cur, { end: true, dismissIn: 0, key: was.key });
      done[was.key] = now; return { done };
    }
    // live: only when someone is really in the call
    const n = cur.meet && now >= cur.start - 5 * 60e3 ? await presence(cur.meet) : 0;
    const keepMoved = was.movedAt && now - was.movedAt < 120e3;
    const p = props(cur, me, brand, { state: n > 0 && now >= cur.start - 2 * 60e3 ? 'live' : keepMoved ? 'moved' : 'soon', inCall: n || 0, tz });
    const sig = JSON.stringify(p);
    if (sig !== was.sig) await push(p, cur, { loud: p.state === 'live' && was.p?.state !== 'live', key: was.key });
    return { ...was, done, p, sig };
  }

  // nothing running: start the next meeting whose reminder is due
  const e = events.filter((x) => !x.allDay && x.uid && x.start - now <= lead && x.start + 60e3 > now && !done[`${x.uid}@${x.start}`]).sort((a, b) => a.start - b.start)[0];
  if (!e) return { done };
  if (ios && !d.push.lat) return { done };                                 // iOS 17.1 or older: the app starts it while open
  const p = props(e, me, brand, { tz });
  const ok = await push(p, e, { start: true });
  if (!ok) return { done };
  return { done, key: p.key, uid: e.uid, start: e.start, p, sig: JSON.stringify(p), startedAt: now };
}
