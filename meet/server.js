// GlobalHostia Meet - joins rooms on LiveKit, records to /recordings and hands recordings to the transcriber.
// Tokens are short-lived and scoped to one room. Recording writes <room>-<time>.mp4 plus a .json sidecar
// (room, title, who to email the transcript to), which the transcriber picks up when the file is complete.
import express from 'express';
import { AccessToken, EgressClient, EncodedFileOutput, EncodedFileType } from 'livekit-server-sdk';
import { writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const { LIVEKIT_URL, LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET } = process.env;
const LIVEKIT_HTTP = process.env.LIVEKIT_HTTP || 'http://127.0.0.1:7880';
const BRAND = process.env.BRAND_NAME || 'GlobalHostia Workspace';
if (!LIVEKIT_URL || !KEY || !SECRET) { console.error('LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are required'); process.exit(1); }

const egress = new EgressClient(LIVEKIT_HTTP, KEY, SECRET);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8kb' }));
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)' });
  next();
});
app.use(express.static('public', { maxAge: '1h' }));

const ROOM = /^[a-z0-9][a-z0-9-]{2,62}$/;
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
// room -> { emails:Set, egressId, file, title }
const rooms = new Map();
const hits = new Map();
const limited = (ip, max = 30) => {               // simple per-IP limit: max requests per minute
  const now = Date.now(), w = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  w.push(now); hits.set(ip, w); return w.length > max;
};

app.get('/api/config', (_req, res) => res.json({ brand: BRAND, url: LIVEKIT_URL }));

app.post('/api/room', (_req, res) => {             // a fresh, hard-to-guess room name: abc-defg-hij
  const b = randomBytes(8).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '');
  res.json({ room: `${b.slice(0, 3)}-${b.slice(3, 7)}-${b.slice(7, 10)}`.padEnd(12, 'x') });
});

app.post('/api/token', async (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
  const room = String(req.body?.room || '').toLowerCase();
  const name = clean(req.body?.name, 60);
  const email = clean(req.body?.email, 254).toLowerCase();
  if (!ROOM.test(room) || !name) return res.status(400).json({ error: 'Enter your name and a valid meeting code.' });
  if (email && !EMAIL.test(email)) return res.status(400).json({ error: 'That email address does not look right.' });
  const r = rooms.get(room) || { emails: new Set() };
  if (email) r.emails.add(email);
  rooms.set(room, r);
  const at = new AccessToken(KEY, SECRET, { identity: `${name}#${randomBytes(3).toString('hex')}`, name, ttl: '6h' });
  at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
  res.json({ token: await at.toJwt(), url: LIVEKIT_URL, recording: !!r.egressId });
});

app.post('/api/record/start', async (req, res) => {
  if (limited(req.ip, 10)) return res.status(429).json({ error: 'Too many requests.' });
  const room = String(req.body?.room || '').toLowerCase();
  if (!ROOM.test(room)) return res.status(400).json({ error: 'Bad meeting code.' });
  const r = rooms.get(room);
  if (!r) return res.status(404).json({ error: 'Join the meeting first.' });
  if (r.egressId) return res.json({ ok: true, already: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = `${room}-${stamp}.mp4`;
  try {
    const info = await egress.startRoomCompositeEgress(room,
      { file: new EncodedFileOutput({ fileType: EncodedFileType.MP4, filepath: `/out/${file}` }) },
      { layout: 'grid' });
    Object.assign(r, { egressId: info.egressId, file, title: clean(req.body?.title, 120) || room });
    res.json({ ok: true });
  } catch (e) {
    console.error('record start', e?.message || e);
    res.status(503).json({ error: 'Recording is busy right now (one recording at a time). Try again shortly.' });
  }
});

app.post('/api/record/stop', async (req, res) => {
  const room = String(req.body?.room || '').toLowerCase();
  const r = rooms.get(room);
  if (!r?.egressId) return res.json({ ok: true });
  try { await egress.stopEgress(r.egressId); } catch (e) { console.error('record stop', e?.message || e); }
  // sidecar for the transcriber: who gets the transcript + summary
  await writeFile(`/recordings/${r.file}.json`, JSON.stringify({ room, title: r.title, emails: [...r.emails], file: r.file }), 'utf8')
    .catch((e) => console.error('sidecar', e?.message || e));
  delete r.egressId;
  res.json({ ok: true });
});

app.get('/healthz', (_req, res) => res.send('ok'));
app.get('/:room', (req, res, next) => (ROOM.test(req.params.room) ? res.sendFile('index.html', { root: 'public' }) : next()));

app.set('trust proxy', 'loopback, uniquelocal');
app.listen(Number(process.env.PORT || 3000), () => console.log(`${BRAND} Meet listening`));
