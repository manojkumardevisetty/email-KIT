// GlobalHostia Meet - joins rooms on LiveKit, records to /recordings and hands recordings to the transcriber.
// Tokens are short-lived and scoped to one room. Recording writes <room>-<time>.mp4 plus a .json sidecar
// (room, title, who to email the transcript to), which the transcriber picks up when the file is complete.
import express from 'express';
import { AccessToken, DataPacket_Kind, EgressClient, EncodedFileOutput, EncodedFileType, EncodingOptions, RoomServiceClient, S3Upload } from 'livekit-server-sdk';
import { staticOptions, versioned } from './assetver.js';
// Video recordings: the person talking fills the frame (a big tile makes the recorder receive the sharpest
// camera layer instead of a small grid copy), encoded at 1080p30, ~4.5 Mbit/s, keyframe every 2 s.
const VIDEO_REC = { layout: 'speaker', encodingOptions: new EncodingOptions({ width: 1920, height: 1080, framerate: 30, videoBitrate: 4500, keyFrameInterval: 2, audioBitrate: 128, audioFrequency: 48000 }) };
import * as Store from './recstore.js';
import { writeFile, readFile, stat, readdir, unlink, mkdir, rename } from 'node:fs/promises';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { LIVEKIT_URL, LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET } = process.env;
const LIVEKIT_HTTP = process.env.LIVEKIT_HTTP || 'http://127.0.0.1:7880';
const BRAND = process.env.BRAND_NAME || 'GlobalHostia Workspace';
const PORTAL = (process.env.PORTAL_INTERNAL || 'http://portal:3000').replace(/\/$/, '');
const PUBLIC_APP = process.env.PORTAL_PUBLIC || '';
const FRAMERS = (() => { try { const h = new URL(PUBLIC_APP).hostname; return ` https://${h} https://*.${h.replace(/^[^.]+\./, '')}`; } catch { return ''; } })();
const BASE_HOST = (() => { try { return new URL(PUBLIC_APP).hostname.replace(/^[^.]+\./, ''); } catch { return 'invalid'; } })();
async function brandFor(q) {                       // company look from the Home app (name, colour, logo)
  try {
    const r = await fetch(`${PORTAL}/brand/for?${new URLSearchParams(q)}`, { headers: MEET_SECRET ? { 'x-meet-secret': MEET_SECRET } : {}, signal: AbortSignal.timeout(2500) });
    const b = await r.json();
    if (!b?.name) return null;
    if (b.logo && PUBLIC_APP) b.logo = PUBLIC_APP + b.logo.replace(/^https?:\/\/[^/]+/, '');
    return b;
  } catch { return null; }
}
// Meetings are for subscribers (owner, 4 Dec 2026): only a signed-in GlobalHostia Workspace user with Meet in their plan
// can start one. The Home app (portal) proves that with a short-lived ticket signed with MEET_SECRET (same value on both);
// guests can still join with a link, but they wait until a subscriber has started the meeting and lets them in.
const MEET_SECRET = process.env.MEET_SECRET || '';
function acctOk(t) {                                // "<base64url json {a,x}>.<hmac>" from the portal's /api/w/meet/me
  if (!MEET_SECRET || typeof t !== 'string' || t.length > 800) return '';
  const [body, sig] = t.split('.'); if (!body || !sig) return '';
  const want = createHmac('sha256', MEET_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(want); if (a.length !== b.length || !timingSafeEqual(a, b)) return '';
  try { const j = JSON.parse(Buffer.from(body, 'base64url').toString()); return j && EMAIL.test(String(j.a)) && Number(j.x) > Date.now() ? String(j.a).toLowerCase() : ''; } catch { return ''; }
}
function ticketOk(t, room) {                       // "<base64url json {r,x}>.<hmac>"
  if (!MEET_SECRET || typeof t !== 'string' || t.length > 600) return null;
  const [body, sig] = t.split('.'); if (!body || !sig) return null;
  const want = createHmac('sha256', MEET_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(want); if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try { const j = JSON.parse(Buffer.from(body, 'base64url').toString()); return j && (j.r === room || j.r === '*') && Number(j.x) > Date.now() ? j : null; } catch { return null; }
}
const fromPortal = (req) => { const k = String(req.get('x-meet-secret') || ''); return !!MEET_SECRET && k.length === MEET_SECRET.length && timingSafeEqual(Buffer.from(k), Buffer.from(MEET_SECRET)); };
if (!MEET_SECRET) console.warn('MEET_SECRET is not set: nobody can start a meeting until it is (same value as the portal)');
if (!LIVEKIT_URL || !KEY || !SECRET) { console.error('LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are required'); process.exit(1); }

const egress = new EgressClient(LIVEKIT_HTTP, KEY, SECRET);
const roomSvc = new RoomServiceClient(LIVEKIT_HTTP, KEY, SECRET);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8kb' }));
// a company's own web address (workspace.client.com, registered in its admin) may show Meet inside its page too
const hostOk = new Map();                          // host -> { ok, at }
async function companyHost(host) {
  if (!/^[a-z0-9.-]{3,253}$/.test(host)) return false;
  const c = hostOk.get(host); if (c && Date.now() - c.at < 10 * 60_000) return c.ok;
  const ok = !!(await brandFor({ host })); hostOk.set(host, { ok, at: Date.now() }); if (hostOk.size > 500) hostOk.delete(hostOk.keys().next().value);
  return ok;
}
app.use(async (req, res, next) => {
  // the workspace (app.<domain> and company addresses on the same domain) shows Meet inside its own page; nobody else may frame it
  let extra = '';
  let h = ''; try { h = new URL(req.get('referer') || '').hostname.toLowerCase(); } catch { /* no referer */ }
  if (!h || h === req.hostname || FRAMERS.includes(h)) h = String(req.query.via || '').toLowerCase();   // reloads inside the frame carry ?via=
  if (h && !FRAMERS.includes(h) && !h.endsWith(`.${BASE_HOST}`) && await companyHost(h)) extra = ` https://${h}`;
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': `frame-ancestors 'self'${FRAMERS}${extra}`,
    'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)' });
  if (extra) res.vary('Referer');
  next();
});
app.use(express.static('public', staticOptions));   // pages go through the preview-card handler below

const ROOM = /^[a-z0-9][a-z0-9-]{2,62}$/;
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
// room -> { emails:Set, egressId, file, title, hostKey, open, waiting: Map(id -> { name, email, at, status, token }) }
const rooms = new Map();
const key = () => randomBytes(18).toString('base64url');
const roomOf = (name) => { let r = rooms.get(name); if (!r) { r = { name, emails: new Set(), hostKey: null, open: false, waiting: new Map() }; rooms.set(name, r); } return r; };
// a personal room's host key is derived from its code, so a saved #host= link still works after a restart
const personalKey = (room) => (MEET_SECRET ? createHmac('sha256', MEET_SECRET).update(`personal-host|${room}`).digest('hex').slice(0, 32) : '');
// personal codes that were replaced (the person asked for a new link): nobody can host them or join them again.
// Kept in the recordings volume, in a folder the recordings clean-up does not touch.
const RETIRED_FILE = '/recordings/.meet/retired.json';
const retired = new Set((() => { try { return JSON.parse(readFileSync(RETIRED_FILE, 'utf8')); } catch { return []; } })());
async function retire(room) {
  retired.add(room); rooms.delete(room);
  try { await mkdir('/recordings/.meet', { recursive: true }); await writeFile(`${RETIRED_FILE}.tmp`, JSON.stringify([...retired])); await rename(`${RETIRED_FILE}.tmp`, RETIRED_FILE); }
  catch (e) { console.warn('meet: could not save retired codes', e.message); }
}
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isHost = (r, k) => {
  if (!r || !k || retired.has(r.name)) return false;
  if (r.hostKey) return same(k, r.hostKey);
  const p = personalKey(r.name || ''); if (p && same(k, p)) { r.hostKey = p; return true; }
  return false;
};
async function tokenFor(room, name, host, email = '') {
  const at = new AccessToken(KEY, SECRET, { identity: `${name}#${randomBytes(3).toString('hex')}`, name, ttl: '6h',
    metadata: JSON.stringify({ host: !!host, ...(email ? { email } : {}) }) });
  at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, roomAdmin: !!host });
  return at.toJwt();
}
// Attendance: every 30 s, who is in each live call (joined / last seen). When the call is over the report goes to the
// Home app, which emails the host(s) and shows it with the recording.
const isBot = (p) => p.kind === 2 || p.kind === 4 || /^(EG_|egress|recorder|notes)/i.test(p.identity || '');
async function attendanceTick() {
  const live = await roomSvc.listRooms().catch(() => null); if (!live) return;
  const now = Date.now(), open = new Set();
  for (const lr of live) {
    const name = String(lr.name || ''); if (!ROOM.test(name)) continue;
    const ppl = (await roomSvc.listParticipants(name).catch(() => [])).filter((p) => !isBot(p)); if (!ppl.length) continue;
    open.add(name); const r = roomOf(name); r.att ||= { start: now, people: new Map() };
    for (const p of ppl) {
      let meta = {}; try { meta = JSON.parse(p.metadata || '{}'); } catch {}
      const joined = Number(p.joinedAt) ? Number(p.joinedAt) * 1000 : now;
      const a = r.att.people.get(p.identity) || { name: p.name || String(p.identity).split('#')[0], email: String(meta.email || ''), host: !!meta.host, first: joined, last: now };
      a.last = now; if (meta.host) a.host = true; r.att.people.set(p.identity, a);
      if (joined < r.att.start) r.att.start = joined;
    }
  }
  for (const [name, r] of rooms) if (r.att && !open.has(name) && now - Math.max(...[...r.att.people.values()].map((a) => a.last)) > 60e3) await finishAttendance(name, r).catch(() => {});
}
async function finishAttendance(name, r) {
  const att = r.att; r.att = null; if (!att || !att.people.size) return;
  const people = [...att.people.values()];
  const end = Math.max(...people.map((a) => a.last));
  if (people.length < 2 && end - att.start < 5 * 60e3) return;       // a quick test call alone: no report
  const hosts = [...new Set([...(r.hostEmails || []), ...people.filter((a) => a.host && a.email).map((a) => a.email)])];
  if (!hosts.length || !MEET_SECRET) return;
  await fetch(`${PORTAL}/internal/attendance`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-meet-secret': MEET_SECRET },
    body: JSON.stringify({ room: name, start: att.start, end, hosts, people }), signal: AbortSignal.timeout(10_000) })
    .then((x) => { if (!x.ok) console.warn('attendance', name, x.status); }).catch((e) => console.warn('attendance', name, e.message));
}
setInterval(() => attendanceTick().catch((e) => console.warn('attendance tick', e.message)), 30_000).unref();

// Recordings are kept for RECORDING_KEEP_DAYS (default 7) after the meeting, then deleted with their transcript,
// captions, summary and notes. Deleted recordings cannot be restored. Runs at start and every hour.
const KEEP_DAYS = Math.max(1, Number(process.env.RECORDING_KEEP_DAYS) || 7);
async function sweepRecordings() {
  // works the same on the local disk and in the Object Storage bucket (recstore.js)
  let all; try { all = await Store.listAll(); } catch (e) { console.error('recordings sweep', e?.name || 'error'); return; }
  const cutoff = Date.now() - KEEP_DAYS * 864e5; let gone = 0;
  for (const v of all.filter((x) => Store.FILE.test(x.name) && x.at <= cutoff)) { await Store.remove(v.name).catch((e) => console.error('recordings delete', e?.name || 'error')); gone++; }
  // leftovers with no video (failed or cancelled recordings): transcripts, captions, notes, metadata
  const videos = new Set(all.filter((x) => Store.FILE.test(x.name)).map((x) => x.name.replace(/\.mp4$/, '')));
  const orphans = all.filter((x) => !x.name.endsWith('.mp4') && /^[\w.-]+$/.test(x.name) && x.at <= cutoff
    && !videos.has(x.name.replace(/\.mp4\..*$/, '').replace(/\.(json|txt|vtt|summary\.md|notes\.json|notes\.docx|done|md)$/, '')));
  await Store.removeNames(orphans).catch((e) => console.error('recordings delete', e?.name || 'error'));
  if (gone || orphans.length) console.log(`recordings: deleted ${gone} older than ${KEEP_DAYS} days${orphans.length ? `, ${orphans.length} leftover file(s) with no video` : ''}${Store.s3on ? ' (object storage)' : ''}`);
}
sweepRecordings(); setInterval(sweepRecordings, 3600e3).unref?.();

setInterval(() => {                                // forget waiting-room requests after 15 minutes
  const old = Date.now() - 15 * 60_000;
  for (const r of rooms.values()) for (const [id, w] of r.waiting) if (w.at < old) r.waiting.delete(id);
}, 60_000).unref();
const hits = new Map();
const limited = (ip, max = 30) => {               // simple per-IP limit: max requests per minute
  const now = Date.now(), w = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  w.push(now); hits.set(ip, w); return w.length > max;
};

// Phones' meeting countdown (portal only): how many people are in a call right now. Recorders and bots are not counted.
app.get('/api/presence/:room', async (req, res) => {
  if (!fromPortal(req)) return res.status(403).json({ error: 'forbidden' });
  const room = String(req.params.room || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(room)) return res.status(400).json({ error: 'bad room' });
  const list = await roomSvc.listParticipants(room).catch(() => []);
  res.set('Cache-Control', 'no-store').json({ n: list.filter((p) => !/^(EG_|egress|recorder|notes)/i.test(p.identity || '') && p.kind !== 2 && p.kind !== 4).length });
});
app.get('/api/config', async (req, res) => {
  const room = String(req.query.room || '').toLowerCase();
  const b = (ROOM.test(room) && rooms.get(room)?.brand) || await brandFor({ host: req.hostname });
  res.json({ brand: b?.name ? `${b.name} Workspace` : BRAND, company: b || null, url: LIVEKIT_URL, home: PUBLIC_APP || null, retired: ROOM.test(room) && retired.has(room) });
});

app.post('/api/room/retire', async (req, res) => {   // portal only: the person's old personal code stops working
  if (!fromPortal(req)) return res.status(403).json({ error: 'Not allowed.' });
  const room = String(req.body?.room || '').toLowerCase(); if (!ROOM.test(room)) return res.status(400).json({ error: 'Bad meeting code.' });
  await retire(room); res.json({ ok: true });
});
app.post('/api/room', (req, res) => {              // a fresh, hard-to-guess room name: abc-defg-hij; the creator is the host
  if (limited(req.ip, 20)) return res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
  // only the Home app (on behalf of a signed-in subscriber) or a valid subscriber ticket may create a meeting
  if (!fromPortal(req) && !ticketOk(req.body?.ticket, '*')) return res.status(403).json({ error: 'Sign in to your GlobalHostia Workspace to start a meeting.', signIn: true });
  const em = String(req.body?.email || '').toLowerCase();
  // a person's own meeting link never changes: its code and host key come from their email (portal only), so it survives restarts
  if (req.body?.personal && fromPortal(req) && EMAIL.test(em)) {
    // a–z from the HMAC bytes (26^10 codes); the version lets the person reset their link (new code and host key)
    const code = (v) => { const d = [...createHmac('sha256', MEET_SECRET).update(`personal-room|${em}|${v}`).digest()].map((x) => String.fromCharCode(97 + (x % 26))).join(''); return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7, 10)}`; };
    // a retired code is never handed out again (e.g. a deleted and re-created address starts from version 0)
    let v = Math.max(0, Math.floor(Number(req.body?.version) || 0)), room = code(v);
    for (let i = 0; i < 100 && retired.has(room); i++) room = code(++v);
    const r = roomOf(room); r.hostKey = personalKey(room);
    brandFor({ domain: em.split('@')[1] }).then((b) => { if (b) r.brand = b; }).catch(() => {});
    return res.json({ room, hostKey: r.hostKey, personal: true });
  }
  const b = randomBytes(8).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '');
  const room = `${b.slice(0, 3)}-${b.slice(3, 7)}-${b.slice(7, 10)}`.padEnd(12, 'x');
  const r = roomOf(room); r.hostKey = key();
  if (fromPortal(req) && EMAIL.test(em)) brandFor({ domain: em.split('@')[1] }).then((b) => { if (b) r.brand = b; }).catch(() => {});
  res.json({ room, hostKey: r.hostKey });
});

app.post('/api/token', async (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
  const room = String(req.body?.room || '').toLowerCase();
  const name = clean(req.body?.name, 60);
  const email = clean(req.body?.email, 254).toLowerCase();
  if (!ROOM.test(room) || !name) return res.status(400).json({ error: 'Enter your name and a valid meeting code.' });
  if (retired.has(room)) return res.status(410).json({ error: 'This meeting link is no longer in use. Ask the person who invited you for their new link.', retired: true });
  if (email && !EMAIL.test(email)) return res.status(400).json({ error: 'That email address does not look right.' });
  const r = roomOf(room);
  if (email && r.emails.size < 200) r.emails.add(email);
  // the signed-in Workspace account (sent by the Meet website), so the recording lands in that person's Recordings
  // (a ticket the portal signed for that address; a plain address typed by the browser is not accepted here)
  const acct = acctOk(req.body?.account);
  if (acct && acct !== email && r.emails.size < 200) { r.emails.add(acct); for (const h of holders(r)) if (h.egressId) savePending(r, h); }
  let hostKey = String(req.body?.hostKey || '');
  // a Workspace subscriber (signed ticket for this room) hosts; anyone else waits until a host has started it and lets them in
  if (ticketOk(req.body?.ticket, room)) { if (!r.hostKey) r.hostKey = key(); hostKey = r.hostKey; }
  const host = isHost(r, hostKey);
  if (host && email && !r.brand) r.brand = await brandFor({ domain: email.split('@')[1] });
  if (!host && r.locked) return res.status(423).json({ error: 'The host has locked this meeting. Ask them to unlock it to join.', locked: true });
  if (host || r.open) {
    if (host && email) { r.hostEmails ||= new Set(); r.hostEmails.add(email); if (acct) r.hostEmails.add(acct); }
    return res.json({ token: await tokenFor(room, name, host, acct || email), url: LIVEKIT_URL, recording: !!r.egressId, notes: !!r.nrec?.egressId, host, hostKey: host ? hostKey : undefined });
  }
  if (r.waiting.size >= 50) return res.status(429).json({ error: 'The waiting room is full. Try again shortly.' });
  const id = key();
  r.waiting.set(id, { name, email, at: Date.now(), status: 'waiting' });
  res.json({ waiting: true, id, noHost: !r.hostKey });
});

// waiting room: the guest polls, the host lets people in
app.get('/api/lobby/:room/:id', async (req, res) => {
  const r = rooms.get(String(req.params.room).toLowerCase());
  const w = r?.waiting.get(req.params.id);
  if (!w) return res.json({ status: 'gone' });
  w.at = Date.now();
  if (w.status === 'admitted') { r.waiting.delete(req.params.id); return res.json({ status: 'admitted', token: w.token, url: LIVEKIT_URL, recording: !!r.egressId, notes: !!r.nrec?.egressId }); }
  if (w.status === 'denied') { r.waiting.delete(req.params.id); return res.json({ status: 'denied' }); }
  res.json({ status: 'waiting' });
});
app.delete('/api/lobby/:room/:id', (req, res) => { rooms.get(String(req.params.room).toLowerCase())?.waiting.delete(req.params.id); res.json({ ok: true }); });
app.post('/api/host/:room', async (req, res) => {
  const room = String(req.params.room).toLowerCase(), r = rooms.get(room);
  if (!isHost(r, String(req.body?.hostKey || ''))) return res.status(403).json({ error: 'Only the host can do this.' });
  const { action, id } = req.body || {};
  if (action === 'admit' || action === 'deny') {
    const w = r.waiting.get(String(id));
    if (w && w.status === 'waiting') {
      if (action === 'admit') { w.token = await tokenFor(room, w.name, false, w.email); w.status = 'admitted'; } else w.status = 'denied';
    }
  } else if (action === 'admitAll') {
    for (const w of r.waiting.values()) if (w.status === 'waiting') { w.token = await tokenFor(room, w.name, false, w.email); w.status = 'admitted'; }
  } else if (action === 'open') r.open = !!req.body?.open;
  else if (action === 'lock') {                      // locked: nobody new can join or knock; people waiting are turned away
    r.locked = !!req.body?.locked; if (r.locked) for (const w of r.waiting.values()) if (w.status === 'waiting') w.status = 'denied';
  } else if (action === 'makeHost') {                // hand host rights to someone in the call (the host can then leave and the call goes on)
    const who = String(req.body?.identity || '');
    const p = (await roomSvc.listParticipants(room).catch(() => [])).find((x) => x.identity === who);
    if (!p) return res.status(404).json({ error: 'That person is no longer in the call.' });
    let meta = {}; try { meta = JSON.parse(p.metadata || '{}'); } catch {}
    try {
      await roomSvc.updateParticipant(room, who, JSON.stringify({ ...meta, host: true }));
      // the host key only goes to that person (sent by the server, so the browser can tell it is genuine)
      await roomSvc.sendData(room, new TextEncoder().encode(JSON.stringify({ hostKey: r.hostKey })), DataPacket_Kind.RELIABLE, { destinationIdentities: [who], topic: 'host' });
    } catch (e) { console.error('make host', e?.message || e); return res.status(502).json({ error: 'Could not make them a host. Try again.' }); }
  } else if (action === 'muteAll' || action === 'remove') {
    const me = String(req.body?.me || ''), who = String(req.body?.identity || '');
    const list = await roomSvc.listParticipants(room).catch(() => []);
    for (const p of list) {
      if (p.identity === me) continue;
      if (action === 'remove' && p.identity === who) { await roomSvc.removeParticipant(room, p.identity).catch(() => {}); break; }
      if (action === 'muteAll') for (const t of p.tracks || []) if (t.type === 0 /* audio */ && !t.muted) await roomSvc.mutePublishedTrack(room, p.identity, t.sid, true).catch(() => {});
    }
  }
  else if (action === 'muteOne') {                 // host turns off one person's mic, camera or screen share (they can turn it back on)
    const who = String(req.body?.identity || ''), what = String(req.body?.what || '');
    const SRC = { mic: [2], cam: [1], share: [3, 4] }[what];
    if (!SRC) return res.status(400).json({ error: 'Choose mic, camera or screen share.' });
    const p = (await roomSvc.listParticipants(room).catch(() => [])).find((x) => x.identity === who);
    if (!p) return res.status(404).json({ error: 'That person is no longer in the call.' });
    for (const t of p.tracks || []) if (SRC.includes(Number(t.source)) && !t.muted) await roomSvc.mutePublishedTrack(room, who, t.sid, true).catch(() => {});
  }
  else if (action === 'end') {                       // host ends the meeting: everyone is disconnected, waiting people are sent away
    for (const h of holders(r)) if (h.egressId) {    // save each recorder exactly as "stop" does, so the notes are still emailed
      await egress.stopEgress(h.egressId).catch((e) => console.error('record stop', e?.message || e));
      const job = jobOf(r, h, room); h.lastRecording = { file: h.file, status: 'saving' }; finishRecording(h, job); delete h.egressId;
    }
    for (const w of r.waiting.values()) w.status = 'denied';
    r.ended = Date.now();
    finishAttendance(room, r).catch(() => {});
    await roomSvc.deleteRoom(room).catch((e) => console.warn('end meeting', room, e.message));
    return res.json({ ok: true, ended: true });
  }
  res.json({ ok: true, open: r.open, locked: !!r.locked, waiting: [...r.waiting].filter(([, w]) => w.status === 'waiting').map(([wid, w]) => ({ id: wid, name: w.name })) });
});

/* ---------- two separate recorders per meeting (so plans can offer them separately) ----------
   video: the meeting as an .mp4 (speaker layout, 1080p30); kept in Recordings; NOT transcribed.
   notes: audio only (<room>-<time>-notes.mp4); the transcriber writes the transcript, summary, decisions and action
          items and emails them. Either, both or neither can run; both start off. */
const KINDS = ['video', 'notes'];
const kindOf = (v) => (v === 'notes' ? 'notes' : 'video');
const holder = (r, kind) => (kind === 'notes' ? (r.nrec ||= { kind: 'notes' }) : r);
const holders = (r) => [r, r.nrec].filter(Boolean);
const jobOf = (r, h, room) => ({ id: h.egressId, file: h.file, meta: { room: room || r.room, title: r.title, emails: [...r.emails], file: h.file, notes: h.kind === 'notes', kind: h.kind === 'notes' ? 'notes' : 'video' } });
const LABEL = { video: 'Recording', notes: 'AI notes' };
// per plan (portal/brands.js): 'notes' = AI meeting notes (Business, Pro), 'recordings' = call video (Pro). Unknown plan = refuse.
// hosts are signed-in subscribers; a host with no company (staff) keeps everything, a company without its plan's features is refused
const allowed = (r, kind) => { const b = r.brand; if (!b) return true; return Array.isArray(b.features) && b.features.includes(kind === 'notes' ? 'notes' : 'recordings'); };

app.post('/api/record/start', async (req, res) => {
  if (limited(req.ip, 10)) return res.status(429).json({ error: 'Too many requests.' });
  const room = String(req.body?.room || '').toLowerCase(); const kind = kindOf(req.body?.kind);
  if (!ROOM.test(room)) return res.status(400).json({ error: 'Bad meeting code.' });
  const r = rooms.get(room);
  if (!r) return res.status(404).json({ error: 'Join the meeting first.' });
  if (!isHost(r, String(req.body?.hostKey || ''))) return res.status(403).json({ error: `Only the host can turn on ${LABEL[kind].toLowerCase()}.` });
  if (!allowed(r, kind)) return res.status(403).json({ error: `${LABEL[kind]} is not part of your plan. Ask your company admin to upgrade.` });
  const h = holder(r, kind);
  if (h.egressId) return res.json({ ok: true, already: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = kind === 'notes' ? `${room}-${stamp}-notes.mp4` : `${room}-${stamp}.mp4`;
  try {
    const info = await egress.startRoomCompositeEgress(room,
      { file: Store.s3on
        // straight into the private Object Storage bucket: nothing is written to this server's disk
        ? new EncodedFileOutput({ fileType: EncodedFileType.MP4, filepath: Store.egressKey(file), output: { case: 's3', value: new S3Upload(Store.egressS3()) } })
        : new EncodedFileOutput({ fileType: EncodedFileType.MP4, filepath: `/out/${file}` }) },
      kind === 'notes' ? { audioOnly: true } : VIDEO_REC);
    r.room = room; r.title = clean(req.body?.title, 120) || r.title || room;
    Object.assign(h, { egressId: info.egressId, recStarted: Date.now(), file }); savePending(r, h);
    res.json({ ok: true });
  } catch (e) {
    const msg = String(e?.message || e); console.error('record start', kind, msg);
    const busy = /no response|resources|cpu|unavailable|timeout/i.test(msg);
    res.status(503).json({ error: busy ? 'The recorder is not available right now. Try again in a minute; if it keeps happening, ask GlobalHostia support.' : `${LABEL[kind]} could not start: ${msg.slice(0, 160)}` });
  }
});

// A recorder in progress keeps a copy of its details on disk, so a restart while it is finishing does not leave
// an .mp4 without its .json (who gets the notes). On start-up, finished leftovers get their details written.
const PENDING = '/recordings/.meet/pending';
async function savePending(r, h = r) {
  if (!h.egressId || !h.file) return;
  try { await mkdir(PENDING, { recursive: true }); await writeFile(`${PENDING}/${h.file}.json`, JSON.stringify({ ...jobOf(r, h).meta, egressId: h.egressId, recStarted: h.recStarted, hostKey: r.hostKey || '' }), 'utf8'); }
  catch (e) { console.error('pending', e?.message || e); }
}
const dropPending = (file) => unlink(`${PENDING}/${file}.json`).catch(() => {});
async function recoverPending() {
  let names; try { names = await readdir(PENDING); } catch { return; }
  for (const n of names.filter((x) => /^[\w.-]{3,160}\.mp4\.json$/.test(x))) {
    const file = n.replace(/\.json$/, '');
    if ([...rooms.values()].some((r) => holders(r).some((h) => h.file === file && h.egressId))) continue;   // still recording here
    // still recording after a restart: take it back into the room, so Stop works and the end is saved as usual
    let pm = null; try { pm = JSON.parse(await readFile(`${PENDING}/${n}`, 'utf8')); } catch {}
    if (pm?.egressId && ROOM.test(String(pm.room || '')) && !(await Store.head(`${file}.json`).catch(() => null))) {
      const info = (await egress.listEgress({ egressId: pm.egressId }).catch(() => []))[0];
      if (info && Number(info.status) <= 2) {                                           // 0 starting, 1 active, 2 ending
        const r = roomOf(pm.room); const h = holder(r, pm.notes ? 'notes' : 'video');
        if (!h.egressId) { Object.assign(h, { egressId: pm.egressId, file, recStarted: pm.recStarted || Date.now() }); r.room = pm.room; r.title = r.title || pm.title || pm.room; for (const e of pm.emails || []) if (EMAIL.test(e)) r.emails.add(e); if (!r.hostKey && pm.hostKey) r.hostKey = pm.hostKey; console.log('recording resumed after restart', file); }
        continue;
      }
    }
    const v = await Store.head(file).catch(() => null);
    if (await Store.head(`${file}.json`).catch(() => null)) { await dropPending(file); continue; }
    if (!v) { const p = await stat(`${PENDING}/${n}`).catch(() => null); if (p && Date.now() - p.mtimeMs > 6 * 3600_000) await dropPending(file); continue; }
    if (!v.size || Date.now() - v.at < 120_000) continue;                          // still being written: next round
    try { const { egressId, recStarted, hostKey, ...meta } = pm || {}; await Store.write(`${file}.json`, JSON.stringify(meta), 'application/json'); await dropPending(file); console.log('recording recovered after restart', file); }
    catch (e) { console.error('recover', file, e?.name || 'error'); }
  }
}
setTimeout(recoverPending, 5_000); setInterval(recoverPending, 5 * 60_000);

async function finishRecording(h, job) {
  for (let i = 0; i < 90; i++) {                                    // up to ~3 minutes for the recorder to finish writing
    await new Promise((ok) => setTimeout(ok, 2000));
    let info; try { info = (await egress.listEgress({ egressId: job.id }))[0]; } catch (e) { console.error('record status', e?.message || e); continue; }
    const st = Number(info?.status);                                 // 3 = complete, 4 = failed, 5 = aborted, 6 = limit reached
    if (st === 3 || st === 6) {
      const ok = await Store.head(job.file).then((x) => !!x && x.size > 0).catch(() => false);
      if (!ok) { h.lastRecording = { file: job.file, status: 'failed', error: 'The recording file is missing.' }; console.error('record missing file', job.file); return; }
      await Store.write(`${job.file}.json`, JSON.stringify(job.meta), 'application/json').catch((e) => console.error('sidecar', e?.name || 'error'));
      dropPending(job.file); h.lastRecording = { file: job.file, status: 'saved' }; return;
    }
    if (st === 4 || st === 5) { dropPending(job.file); h.lastRecording = { file: job.file, status: 'failed', error: String(info?.error || 'Recording failed').slice(0, 200) }; console.error('record failed', info?.error); return; }
  }
  h.lastRecording = { file: job.file, status: 'failed', error: 'The recorder did not finish in time.' };
}
// a recorder can stop on its own (everyone left, "Source closed", time limit): still save it and send the notes
setInterval(async () => {
  for (const [room, r] of rooms) for (const h of holders(r)) {
    if (!h.egressId) continue;
    let info; try { info = (await egress.listEgress({ egressId: h.egressId }))[0]; } catch { continue; }
    const st = Number(info?.status);
    if (st >= 3 || (info && st === 0 && !info.startedAt && Date.now() - (h.recStarted || 0) > 600e3)) {
      const job = jobOf(r, h, room);
      console.log('recording ended by itself', room, h.kind || 'video', st);
      h.lastRecording = { file: h.file, status: 'saving' }; delete h.egressId; finishRecording(h, job);
    }
  }
}, 20e3).unref?.();
app.get('/api/record/status/:room', (req, res) => { const r = rooms.get(String(req.params.room).toLowerCase()); res.json((r && (kindOf(req.query.kind) === 'notes' ? r.nrec : r)?.lastRecording) || {}); });

app.post('/api/record/stop', async (req, res) => {
  const room = String(req.body?.room || '').toLowerCase(); const kind = kindOf(req.body?.kind);
  const r = rooms.get(room); const h = r && (kind === 'notes' ? r.nrec : r);
  if (!h?.egressId) return res.json({ ok: true });
  if (!isHost(r, String(req.body?.hostKey || ''))) return res.status(403).json({ error: `Only the host can stop ${LABEL[kind].toLowerCase()}.` });
  try { await egress.stopEgress(h.egressId); } catch (e) { console.error('record stop', e?.message || e); }
  // sidecar for the transcriber, written only once the file is really complete
  const job = jobOf(r, h, room); h.lastRecording = { file: h.file, status: 'saving' };
  finishRecording(h, job); delete h.egressId;
  res.json({ ok: true });
});

// a device could not run a feature (e.g. background effects on an iPhone): one line in the Meet log, so it can be fixed
app.post('/api/clientlog', (req, res) => {
  if (limited(`log:${req.ip}`, 10)) return res.status(429).end();
  console.warn('client', clean(req.body?.where, 40), '|', clean(req.body?.msg, 400), '|', clean(req.get('user-agent'), 200));
  res.json({ ok: true });
});
app.get('/healthz', (_req, res) => res.send('ok'));
// a shared meeting link shows a preview card in WhatsApp, Slack, LinkedIn and others (like Google Meet's):
// title, short description and the company logo (PNG/JPG) of the host's company, or the GlobalHostia Meet image
const PAGE = versioned(readFileSync('public/index.html', 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ogImg = new Map();                          // logo url -> usable in previews (png/jpeg)?
async function previewLogo(url) {
  if (!url) return null;
  if (ogImg.has(url)) return ogImg.get(url) ? url : null;
  let ok = false;
  try { const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(2000) }); ok = r.ok && /image\/(png|jpe?g)/i.test(r.headers.get('content-type') || ''); } catch {}
  ogImg.set(url, ok); if (ogImg.size > 500) ogImg.clear();
  return ok ? url : null;
}
app.get(['/', '/:room'], async (req, res, next) => {
  if (req.params.room && !ROOM.test(req.params.room)) return next();
  const room = (req.params.room || '').toLowerCase(), r = room ? rooms.get(room) : null, b = r?.brand;
  const origin = `https://${req.hostname}`;
  const company = b?.name ? `${b.name} Workspace` : BRAND;
  const desc = b?.description ? `${b.description} Join the meeting from your browser or the app.` : `Real-time meetings by ${company}. Join from your browser or the app: share your video, screen and chat with everyone in the call.`;
  // the company's share card (picked in its admin): logo, name, colour and the meeting code, 1200×630 for every chat app
  const img = PUBLIC_APP ? `${PUBLIC_APP.replace(/\/$/, '')}/og/meet.png?${new URLSearchParams({ ...(b?.slug ? { b: b.slug } : {}), ...(room ? { code: room } : {}), v: String(b?.updated || 0) })}` : ((await previewLogo(b?.logo)) || `${origin}/og.png`);
  const html = PAGE.replace(/<meta property="og:site_name" content="[^"]*">/, `<meta property="og:site_name" content="${esc(company)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:image:width"[^\n]*\n/, img.endsWith('/og.png') ? '$&' : '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">\n')
    .replace('<meta name="twitter:card" content="summary">', img.endsWith('/og.png') ? '<meta name="twitter:card" content="summary">' : `<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(img)}">`)
    .replace('<meta property="og:title" content="Meet">', `<meta property="og:title" content="${esc(room ? `Join the meeting · ${company}` : `Meet · ${company}`)}">`)
    .replace('<meta property="og:image" content="/og.png">', `<meta property="og:image" content="${esc(img)}"><meta property="og:url" content="${origin}/${room}">`);
  res.set('Cache-Control', 'no-cache').type('html').send(html);
});

app.set('trust proxy', 'loopback, uniquelocal');
app.listen(Number(process.env.PORT || 3000), () => console.log(`${BRAND} Meet listening`));
