// GlobalHostia Workspace home (app.BASE_DOMAIN): signs people in through the GlobalHostia sign-in (OIDC),
// then shows one home page with their mail, today's meetings, files, storage and a short briefing.
// Data is read live from the workspace app with the user's own token; nothing is stored here except the login session (memory).
import * as AssistCache from './assistcache.js';
import { sendPage, pageHtml, staticOptions } from './assetver.js';
import express from 'express';
import { Issuer, generators } from 'openid-client';
import { createHmac, randomBytes, timingSafeEqual, createHash, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto';
import * as NC from './nextcloud.js';
import * as Brands from './brands.js';
import * as Admin from './admin.js';
import * as Signin from './signin.js';
import { markLinks } from './linkcheck.js';
import * as Billing from './billing.js';
import * as W from './work.js';
import * as OG from './og.js';
import * as AI from './ai.js';
import * as Link from './link.js';
import * as Countdown from './countdown.js';
import * as Mobile from './mobile.js';
import * as Legal from './legal.js';
import * as Push from './push.js';
import * as Followup from './followup.js';
import * as RecShare from './recshare.js';
import * as Prefs from './prefs.js';
import * as Avatar from './avatar.js';
import * as MeetLink from './meetlink.js';
import * as Importer from './importer.js';
import * as Booking from './booking.js';
import { sendMail } from './mailops.js';
import * as Live from './live.js';
import * as WA from './whatsapp.js';
import * as Attendance from './attendance.js';
import { createReadStream, statSync, readFileSync } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { Readable } from 'node:stream';

const env = process.env;
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const BASE = env.BASE_DOMAIN;
const APP_URL = env.PORTAL_URL || `https://app.${BASE}`;
const ISSUER = env.OIDC_ISSUER || `https://id.${BASE}/realms/workspace`;
const SECRET = env.PORTAL_SESSION_SECRET;
if (!BASE || !env.OIDC_CLIENT_SECRET || !SECRET || SECRET.length < 32) {
  console.error('BASE_DOMAIN, OIDC_CLIENT_SECRET and PORTAL_SESSION_SECRET (32+ chars) are required'); process.exit(1);
}
const LINKS = {
  mail: '/mail', calendar: '/calendar', files: '/files', recordings: '/recordings',
  classicMail: `https://workspace.${BASE}/apps/mail/`, classicCalendar: `https://workspace.${BASE}/apps/calendar/`, classicFiles: `https://workspace.${BASE}/apps/files/`,
  chat: '/chat', classicChat: `https://workspace.${BASE}/apps/spreed/`, meet: `https://meet.${BASE}/`,
  contacts: '/people', classicContacts: `https://workspace.${BASE}/apps/contacts/`,
  tasks: `https://workspace.${BASE}/apps/deck/`, settings: '/settings', classicSettings: `https://workspace.${BASE}/settings/user`, account: `https://id.${BASE}/realms/workspace/account/`
};
// meeting links people share use the company's own web address when it has one (workspace.client.com/meet/<code>)
const linksFor = (b) => { const h = (b?.hosts || [])[0]; return { ...LINKS, meetShare: h ? `https://${h}/meet/` : LINKS.meet }; };

const SUPERS = String(env.PORTAL_SUPER_ADMINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
async function baseUrl(req) {
  const host = String(req.hostname || '').toLowerCase();
  if (host && host !== new URL(APP_URL).hostname && await Brands.byHost(host)) return `https://${host}`;
  return APP_URL;
}

// ---------- OIDC client (lazy, retried: the sign-in service may start after us) ----------
let client = null;
async function oidc() {
  if (client) return client;
  const issuer = await Issuer.discover(ISSUER);
  client = new issuer.Client({ client_id: env.OIDC_CLIENT_ID || 'workspace-app', client_secret: env.OIDC_CLIENT_SECRET,
    redirect_uris: [`${APP_URL}/auth/callback`], post_logout_redirect_uris: [`${APP_URL}/`], response_types: ['code'] });
  client[Symbol.for('openid-client.custom.clock_tolerance')] = 10;
  return client;
}
Link.useOidc(oidc);
Booking.useOidc(oidc);

// ---------- sessions (signed cookie -> in-memory record) ----------
const sessions = new Map(), pending = new Map();
// web sign-ins survive a restart or deploy: kept sealed (AES-256-GCM, key from the session secret) in /data/sessions.bin
const SESS_FILE = `${env.DATA_DIR || '/data'}/sessions.bin`;
const sessKey = () => createHash('sha256').update(`sessions:${SECRET}`).digest();
let sessDirty = false;
function sessSave() { sessDirty = true; }
setInterval(async () => {
  if (!sessDirty) return; sessDirty = false;
  try {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', sessKey(), iv);
    const body = Buffer.concat([c.update(JSON.stringify([...sessions])), c.final()]);
    await writeFile(`${SESS_FILE}.tmp`, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 }); await rename(`${SESS_FILE}.tmp`, SESS_FILE);
  } catch (e) { console.warn('sessions save', e?.message || e); }
}, 5000).unref();
try {
  const buf = readFileSync(SESS_FILE), d = createDecipheriv('aes-256-gcm', sessKey(), buf.subarray(0, 12)); d.setAuthTag(buf.subarray(12, 28));
  for (const [k, v] of JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString())) if (v.until > Date.now()) sessions.set(k, v);
  console.log(`sessions: ${sessions.size} web sign-ins kept from before the restart`);
} catch { /* first start, or the secret changed: everyone signs in again */ }
const _set = sessions.set.bind(sessions), _del = sessions.delete.bind(sessions);
sessions.set = (k, v) => { sessSave(); return _set(k, v); };
sessions.delete = (k) => { sessSave(); return _del(k); };
const sign = (v) => `${v}.${createHmac('sha256', SECRET).update(v).digest('base64url')}`;
const unsign = (s) => {
  const i = String(s || '').lastIndexOf('.'); if (i < 1) return null;
  const v = s.slice(0, i), a = Buffer.from(s.slice(i + 1)), b = Buffer.from(sign(v).slice(i + 1));
  return a.length === b.length && timingSafeEqual(a, b) ? v : null;
};
const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const setCookie = (res, name, val, maxAge) => res.append('Set-Cookie', `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (s.until < now) sessions.delete(k);
  sessSave();   // tokens refreshed in place since the last save
  for (const [k, p] of pending) if (p.at < now - 600_000) pending.delete(k);
}, 60_000).unref();

async function session(req) {
  const sid = unsign(cookies(req).ghs); const s = sid && sessions.get(sid);
  if (!s) return null;
  if (s.mobileBearer && s.tokens.expires_at * 1000 - Date.now() < 30_000) {   // web view opened from the app (iPad / Mac): tokens come from that device's sign-in
    const r = await Mobile.session(s.mobileBearer, oidc).catch(() => null);
    if (!r) { sessions.delete(sid); return null; }
    s.tokens = { access_token: r.tokens.access_token, expires_at: Math.floor(Date.now() / 1000) + 240 };
  } else if (s.tokens.expires_at * 1000 - Date.now() < 30_000) {            // refresh the access token shortly before it expires
    try { const c = await oidc(); s.tokens = await c.refresh(s.tokens.refresh_token); }
    catch { sessions.delete(sid); return null; }
  }
  s.until = Date.now() + 12 * 3600_000;
  return s;
}

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, uniquelocal');
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:" + REC_MEDIA + "; frame-src 'self' https://meet." + BASE + "; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  next();
});

app.get('/auth/login', async (req, res) => {
  try {
    const c = await oidc();
    const state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier();
    const base = await baseUrl(req);
    pending.set(state, { nonce, verifier, base, at: Date.now(), back: /^\/[a-z0-9/_-]*$/i.test(req.query.back || '') ? req.query.back : '/' });
    res.redirect(c.authorizationUrl({ scope: 'openid email profile', state, nonce, redirect_uri: `${base}/auth/callback`,
      code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256' }));
  } catch (e) { console.error('login', e.message); res.status(503).send('Sign-in is not available right now. Try again in a minute.'); }
});
// Booking page: a one-time sign-in that keeps an offline token, so the public page can read busy times and add bookings
app.get('/auth/booking', async (req, res) => {
  try {
    const c = await oidc();
    const state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier();
    pending.set(state, { nonce, verifier, base: APP_URL, at: Date.now(), back: '/settings', booking: { app: req.query.app === '1' } });
    res.redirect(c.authorizationUrl({ scope: 'openid email profile offline_access', state, nonce, redirect_uri: `${APP_URL}/auth/callback`,
      code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256' }));
  } catch (e) { console.error('booking auth', e.message); res.status(503).send('Sign-in is not available right now. Try again in a minute.'); }
});
// Set up 2-step sign-in, add a passkey or change the password on our own (branded) sign-in pages, not the account
// console: Keycloak's application-initiated actions (kc_action). The app passes return=<its sign-in redirect> and gets
// sent back there when done; the web comes back to Settings. If the sign-in has expired, the person signs in first.
const ACTIONS = { otp: 'CONFIGURE_TOTP', passkey: 'webauthn-register-passwordless', password: 'UPDATE_PASSWORD' };
app.get('/auth/action', async (req, res) => {
  const what = String(req.query.do || ''), ret = String(req.query.return || '');
  if (what === 'password') return res.redirect('/password');   // the portal changes it on sign-in and mail together
  if (!ACTIONS[what]) return res.status(400).send('Unknown action');
  if (ret && !Mobile.redirectAllowed(ret)) return res.status(400).send('This link is not valid. Open the app and try again.');
  try {
    const c = await oidc(), state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier(), base = ret ? APP_URL : await baseUrl(req);
    pending.set(state, { nonce, verifier, base, at: Date.now(), back: '/settings', action: { what, ret } });
    const hint = String(req.query.hint || '').slice(0, 254);
    res.redirect(c.authorizationUrl({ scope: 'openid', state, nonce, redirect_uri: `${base}/auth/callback`, kc_action: ACTIONS[what],
      ...(hint ? { login_hint: hint } : {}), code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256' }));
  } catch (e) { console.error('action', e.message); res.status(503).send('This is not available right now. Try again in a minute.'); }
});
const actionDone = (res, p, status) => {
  const { what, ret } = p.action;
  if (ret) { const u = new URL(ret); u.searchParams.set('done', what); u.searchParams.set('status', status); return res.redirect(u.toString()); }
  return res.redirect(`/settings?done=${what}&status=${status}`);
};
app.get('/auth/callback', async (req, res) => {
  try {
    const c = await oidc();
    const params = c.callbackParams(req);
    const p = pending.get(params.state); pending.delete(params.state);
    if (!p) return res.redirect('/auth/login');
    if (p.action) {   // 2-step / passkey / password set-up finished (or cancelled): no new sign-in, just go back
      const status = /^(success|cancelled|error)$/.test(String(req.query.kc_action_status || '')) ? String(req.query.kc_action_status) : params.error ? 'cancelled' : 'success';
      return actionDone(res, p, status);
    }
    const tokens = await c.callback(`${p.base}/auth/callback`, params, { state: params.state, nonce: p.nonce, code_verifier: p.verifier });
    const cl = tokens.claims();
    Brands.byEmail(String(cl.email || '').toLowerCase()).catch(() => null).then((b) =>   // new device: email the person (background)
      Signin.seen(String(cl.email || ''), req, { accountUrl: `${APP_URL}/auth/action?do=password`, base: APP_URL, company: b?.name || '' }));
    if (p.mobile) {                                   // mobile app: keep the sign-in for this device, hand the app a one-time code
      const user = { id: cl.preferred_username || cl.sub, name: cl.name || cl.preferred_username || '', first: cl.given_name || (cl.name || '').split(' ')[0] || '', email: String(cl.email || '').toLowerCase() };
      if (!user.email || !tokens.refresh_token) return res.status(400).send('This sign-in cannot be used in the app. Ask your company admin.');
      const code = await Mobile.begin(tokens, user, p.mobile);
      const u = new URL(p.mobile.redirect); u.searchParams.set('code', code); u.searchParams.set('state', p.mobile.state);
      return res.redirect(u.toString());
    }
    if (p.link) {                                     // AI link (Claude / ChatGPT connector): keep the sign-in, hand back a one-time code
      const user = { id: cl.preferred_username || cl.sub, name: cl.name || cl.preferred_username || '', email: String(cl.email || '').toLowerCase() };
      if (!user.email || !tokens.refresh_token) return res.status(400).send('This sign-in cannot be used for an AI connection. Ask GlobalHostia support.');
      await Link.saveLink(tokens, user);
      const b = await Brands.byEmail(user.email);
      const u = new URL(p.link.ret); u.searchParams.set('code', Link.makeCode({ ...user, company: b?.name || '', slug: b?.slug || '' })); u.searchParams.set('state', p.link.state);
      return res.redirect(u.toString());
    }
    if (p.booking) {                                  // booking page turned on: keep the offline token
      const user = { id: cl.preferred_username || cl.sub, name: cl.name || cl.preferred_username || '', email: String(cl.email || '').toLowerCase() };
      if (!user.email || !tokens.refresh_token) return res.status(400).send('This sign-in cannot be used for a booking page. Ask your company admin.');
      const b = await Brands.byEmail(user.email).catch(() => null);
      if (!Brands.can(b, 'booking') && !Brands.can(b, 'assistant')) return res.redirect(p.booking.app ? 'globalhostia-workspace://booking?error=plan' : '/settings?booking=plan#booking');
      await Booking.connect(tokens, user, b?.name || '');
      return res.redirect(p.booking.app ? 'globalhostia-workspace://booking?done=1' : '/settings?booking=on#booking');
    }
    if (p.mbx) {                                      // linking a mailbox to someone's AI assistant
      const user = { id: cl.preferred_username || cl.sub, name: cl.name || cl.preferred_username || '', email: String(cl.email || '').toLowerCase() };
      if (!tokens.refresh_token) return res.status(400).send('This sign-in cannot be linked. Ask GlobalHostia support.');
      try { const v = await Link.finishMailboxLink(p.mbx, tokens, user); return res.send(mbxPage('Mailbox linked', `${esc(v.email)} can now be used by ${esc(v.by)}'s AI assistant. You can close this page. To stop it, ask the assistant to unlink it.`)); }
      catch (e) { return res.status(e.status || 400).send(mbxPage('Not linked', esc(e.message))); }
    }
    const sid = randomBytes(24).toString('base64url');
    sessions.set(sid, { tokens, until: Date.now() + 12 * 3600_000,
      user: { id: cl.preferred_username || cl.sub, name: cl.name || cl.preferred_username || 'there', first: cl.given_name || (cl.name || '').split(' ')[0] || '', email: cl.email || '' } });
    setCookie(res, 'ghs', sign(sid), 12 * 3600);
    if (await Admin.mustChange(String(cl.email || '').toLowerCase())) return res.redirect('/password?first=1');
    res.redirect(p.back);
  } catch (e) { console.error('callback', e.message); res.redirect('/auth/login'); }
});
// ---------- public recording links (/r/<token>) ----------
// Object Storage: video and notes are played / downloaded through a link to the private bucket valid 15 minutes
// (never logged). Local disk: streamed from here as before.
const REC_MEDIA = W.Store.origin() ? ` ${W.Store.origin()}` : '';
async function streamRecording(req, res, file) {
    if (W.Store.s3on) {
      const url = await W.Store.link(file, { type: 'video/mp4', ...(req.query.download ? { download: file } : {}) });
      return res.set('Cache-Control', 'no-store').redirect(302, url);
    }
    const p = W.recordingPath(file), size = statSync(p).size, m = /bytes=(\d*)-(\d*)/.exec(req.get('range') || '');
    res.set({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' });
    if (req.query.download) res.set('Content-Disposition', `attachment; filename="${file.replace(/[^\w.-]/g, '_')}"`);
    if (!m) { res.set('Content-Length', String(size)); return createReadStream(p).pipe(res); }
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return res.status(416).set('Content-Range', `bytes */${size}`).end();
    res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) });
    createReadStream(p, { start, end }).pipe(res);
}
async function sharedRec(token) {
  const sh = await RecShare.byToken(token); if (!sh) return null;
  const h = await W.Store.head(sh.file).catch(() => null);
  if (!h) { await RecShare.remove(sh.file); return null; }
  return { sh, st: { mtimeMs: h.at, size: h.size } };
}
const PUBLIC_CSP = "default-src 'none'; img-src 'self'; media-src 'self'" + REC_MEDIA + "; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
app.get('/r/_/logo.svg', (_req, res) => res.sendFile('logo.svg', { root: 'public', maxAge: '1d' }));
app.get('/r/:token', async (req, res) => {
  const x = await sharedRec(req.params.token);
  res.set({ 'Content-Security-Policy': PUBLIC_CSP, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' });
  if (!x) return res.status(404).type('html').send(RecShare.gone());
  let title = 'Meeting'; try { const m = JSON.parse(await W.Store.readText(`${x.sh.file}.json`)); title = m.title || m.room || title; } catch {}
  res.type('html').send(RecShare.page({ token: req.params.token, title, at: x.st.mtimeMs, expires: x.st.mtimeMs + W.KEEP_DAYS * 864e5, size: x.st.size, brand: 'GlobalHostia' }).replace('src="/logo.svg"', 'src="/r/_/logo.svg"'));
});
app.get('/r/:token/video', async (req, res) => {
  const x = await sharedRec(req.params.token); if (!x) return res.status(404).send('Not found');
  try { await streamRecording(req, res, x.sh.file); } catch { res.status(404).send('Not found'); }
});
setInterval(() => RecShare.prune(async (f) => !!(await W.Store.head(f).catch(() => true))).catch(() => {}), 3600e3).unref();
// ---------- public legal pages (store listings link here) ----------
app.get('/legal/:page', (req, res, next) => {
  const html = Legal.page(req.params.page); if (!html) return next();
  res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'Cache-Control': 'public, max-age=3600' }).type('html').send(html);
});
// ---------- mobile app (iPhone, iPad, Android) ----------
app.get('/m/start', async (req, res) => {
  const q = req.query, redirect = String(q.redirect_uri || ''), st = String(q.state || ''), challenge = String(q.code_challenge || '');
  if (!Mobile.redirectAllowed(redirect) || !/^[\w.-]{8,200}$/.test(st) || !Mobile.challengeOk(challenge) || (q.code_challenge_method && q.code_challenge_method !== 'S256'))
    return res.status(400).send('This sign-in link is not valid. Open the GlobalHostia Workspace app and try again.');
  try {
    const c = await oidc();
    const state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier();
    pending.set(state, { nonce, verifier, base: APP_URL, at: Date.now(), back: '/', mobile: { redirect, state: st, challenge, device: String(q.device || 'Phone').slice(0, 60) } });
    const hint = String(q.login_hint || '').slice(0, 254);
    res.redirect(c.authorizationUrl({ scope: 'openid email profile offline_access', state, nonce, redirect_uri: `${APP_URL}/auth/callback`, prompt: 'login',
      ...(hint ? { login_hint: hint } : {}), code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256' }));
  } catch (e) { console.error('mobile start', e.message); res.status(503).send('Sign-in is not available right now. Try again in a minute.'); }
});
const mobileTries = new Map();
setInterval(() => mobileTries.clear(), 60_000).unref();
// the phone app reports its crashes here (message + stack only, no personal data), so they show in the portal logs
const appLogHits = new Map();
app.post('/api/app/log', express.json({ limit: '8kb' }), (req, res) => {
  const ip = req.ip || ''; const n = (appLogHits.get(ip) || 0) + 1; appLogHits.set(ip, n); if (appLogHits.size > 10000) appLogHits.clear();
  if (n <= 30) { const b = req.body || {}; console.warn('[app-error]', JSON.stringify({ v: String(b.v || '').slice(0, 40), os: String(b.os || '').slice(0, 20), where: String(b.where || '').slice(0, 80), fatal: !!b.fatal, msg: String(b.msg || '').slice(0, 500), stack: String(b.stack || '').slice(0, 2500) })); }
  res.status(204).end();
});
setInterval(() => appLogHits.clear(), 3600e3).unref();
app.post('/api/m/token', express.json({ limit: '4kb' }), (req, res) => {
  const ip = req.ip || ''; const n = (mobileTries.get(ip) || 0) + 1; mobileTries.set(ip, n);
  if (n > 20) return res.status(429).json({ error: 'Too many tries. Wait a minute.' });
  const r = Mobile.exchange(req.body?.code, req.body?.code_verifier);
  if (r) Signin.logOnly(r.user?.email, req);   // phone app sign-in: shown with its device on the admin's security page
  return r ? res.set('Cache-Control', 'no-store').json(r) : res.status(400).json({ error: 'invalid_code' });
});

// Universal links: app.globalhostia.com/meet/<code> opens the GH Workspace app on iPhone, iPad and Mac (it is how the
// meeting countdown's tap works from the Mac menu bar). Without the app installed, the same link opens the web meeting.
const AASA = JSON.stringify({ applinks: { details: [{ appIDs: [`${env.APPLE_TEAM_ID || env.APNS_TEAM_ID || 'R4GDTGFJ3B'}.${env.APNS_BUNDLE || 'com.globalhostia.workspace'}`],
  components: [{ '/': '/meet/*', comment: 'meeting links open the call in the app' }] }] } });
app.get(['/.well-known/apple-app-site-association', '/apple-app-site-association'], (_req, res) => res.set('Cache-Control', 'public, max-age=3600').type('application/json').send(AASA));

// iPad and Mac: the app shows the full web workspace. It trades its device sign-in for a one-time code (60 s), then opens /m/web?c=… in its web view,
// which becomes a normal web session (12 h, renewed from the same device sign-in; signing the device out ends it).
const webCodes = new Map();
setInterval(() => { const t = Date.now() - 60_000; for (const [k, v] of webCodes) if (v.at < t) webCodes.delete(k); }, 30_000).unref();
app.get('/m/web', async (req, res) => {
  const c = String(req.query.c || ''); const v = webCodes.get(c); webCodes.delete(c);
  res.set('Cache-Control', 'no-store');
  if (!v || Date.now() - v.at > 60_000) return res.redirect('/auth/login');
  const m = await Mobile.session(v.bearer, oidc).catch(() => null); if (!m) return res.redirect('/auth/login');
  Signin.logOnly(m.user?.email, req);   // iPad/Mac app opening the web workspace
  const sid = randomBytes(24).toString('base64url');
  sessions.set(sid, { tokens: { access_token: m.tokens.access_token, expires_at: Math.floor(Date.now() / 1000) + 240 }, mobileBearer: v.bearer, until: Date.now() + 12 * 3600_000,
    user: { ...m.user, first: m.user.first || String(m.user.name || '').split(' ')[0] || '' } });
  setCookie(res, 'ghs', sign(sid), 12 * 3600);
  const to = String(req.query.to || '/'); res.redirect(/^\/[a-z0-9/_?=&.-]*$/i.test(to) && !to.startsWith('//') ? to : '/');
});

// ---------- AI link (globalhostia.com connector) ----------
app.get('/link/start', async (req, res) => {
  const ret = String(req.query.return || ''), st = String(req.query.state || '');
  if (!Link.returnAllowed(ret) || !/^[\w.-]{16,600}$/.test(st)) return res.status(400).send('This connection link is not valid. Start again from your assistant.');
  try {
    const c = await oidc();
    const state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier();
    pending.set(state, { nonce, verifier, base: APP_URL, at: Date.now(), back: '/', link: { ret, state: st } });
    const hint = String(req.query.login_hint || '').slice(0, 254);
    res.redirect(c.authorizationUrl({ scope: 'openid email profile offline_access', state, nonce, redirect_uri: `${APP_URL}/auth/callback`, prompt: 'login',
      ...(hint ? { login_hint: hint } : {}), code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256' }));
  } catch (e) { console.error('link start', e.message); res.status(503).send('Sign-in is not available right now. Try again in a minute.'); }
});
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mbxPage = (h, p, btn = '') => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(h)}</title><link rel="stylesheet" href="/mbx.css"><main><h2>${esc(h)}</h2><p>${p}</p>${btn}</main>`;
app.get('/link/mailbox', (req, res) => {
  const k = String(req.query.k || ''), v = Link.peekMailboxLink(k);
  res.set('Cache-Control', 'no-store');
  if (!v) return res.status(410).send(Link.mailboxLinkUsed(k) ? mbxPage('Link already used', 'This link has already been used. Ask the assistant for a new one if needed.') : mbxPage('Link expired', 'Ask the assistant for a new link.'));
  res.send(mbxPage('Link a mailbox to an AI assistant', `<b>${esc(v.by)}</b> wants to use the mailbox <b>${esc(v.email)}</b> through their AI assistant (Claude, ChatGPT or similar): read, search, send and move mail to Trash. Sign in as ${esc(v.email)} to allow it. It can be unlinked at any time.`, `<a class="b" href="/link/mailbox/go?k=${encodeURIComponent(k)}">Sign in as ${esc(v.email)}</a>`));
});
app.get('/link/mailbox/go', async (req, res) => {
  const k = String(req.query.k || ''), v = Link.peekMailboxLink(k);
  if (!v) return res.status(410).send(Link.mailboxLinkUsed(k) ? mbxPage('Link already used', 'This link has already been used. Ask the assistant for a new one if needed.') : mbxPage('Link expired', 'Ask the assistant for a new link.'));
  try {
    const c = await oidc(), state = generators.state(), nonce = generators.nonce(), verifier = generators.codeVerifier();
    pending.set(state, { nonce, verifier, base: APP_URL, at: Date.now(), back: '/', mbx: k });
    res.redirect(c.authorizationUrl({ scope: 'openid email profile offline_access', state, nonce, redirect_uri: `${APP_URL}/auth/callback`, prompt: 'login', login_hint: v.email,
      code_challenge: generators.codeChallenge(verifier), code_challenge_method: 'S256' }));
  } catch (e) { console.error('mailbox link', e.message); res.status(503).send(mbxPage('Not available', 'Sign-in is not available right now. Try again in a minute.')); }
});
const linkApi = [express.json({ limit: '200kb' }), (req, res, next) => (Link.secretOk(req) ? next() : res.status(401).json({ error: 'unauthorized' }))];
app.post('/api/link/exchange', ...linkApi, (req, res) => {
  const u = Link.takeCode(req.body?.code);
  return u ? res.json(u) : res.status(400).json({ error: 'invalid_code' });
});
app.post('/api/link/call', ...linkApi, async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await Link.call(String(req.body?.email || ''), String(req.body?.tool || ''), req.body?.args || {}, { oidc, links: linksFor(await Brands.byEmail(String(req.body?.email || '')).catch(() => null)) })); }
  catch (e) { if (!e.status) console.error('link call', e); res.status(e.status || 500).json({ error: e.message || 'error', code: e.code || 'error' }); }
});
// 14-day trial started on globalhostia.com: create the company and its first admin
app.post('/api/link/provision', ...linkApi, async (req, res) => {
  try { res.json(await Admin.provisionTrial(req.body || {})); }
  catch (e) { if (!e.status) console.error('provision', e); res.status(e.status || 500).json({ error: e.status ? e.message : 'The workspace could not be created.', code: e.code || 'error' }); }
});
app.post('/api/link/claim', ...linkApi, async (req, res) => {
  try { res.json(await Admin.claimState(req.body?.domain, req.body?.contact)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message, code: e.code || 'error' }); }
});
app.post('/api/link/dns', ...linkApi, async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await Admin.linkDns(req.body?.domain)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message, code: e.code || 'error' }); }
});
app.post('/api/link/forget', ...linkApi, async (req, res) => { await Link.dropLink(String(req.body?.email || '')); res.json({ ok: true }); });

app.get('/auth/logout', async (req, res) => {
  const sid = unsign(cookies(req).ghs); const s = sid && sessions.get(sid);
  if (sid) sessions.delete(sid);
  setCookie(res, 'ghs', '', 0);
  try { const c = await oidc(); return res.redirect(c.endSessionUrl({ id_token_hint: s?.tokens.id_token, post_logout_redirect_uri: `${await baseUrl(req)}/` })); }
  catch { res.redirect('/'); }
});

// "This wasn't me" from a new-sign-in email (no session needed: the link is signed). GET shows a button, POST acts,
// so mail scanners that open links do not sign anyone out.
const notMePage = (title, body, form = '') => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#171a26"><h1 style="font-size:22px">${title}</h1><p>${body}</p>${form}</body>`;
app.get('/signin/not-me', (req, res) => {
  const { e, x, s } = req.query; const ok = Signin.notMeOk(String(e || ''), x, s);
  if (!ok) return res.status(400).send(notMePage('This link has expired', 'Change your password in Settings and tell your company admin.'));
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.send(notMePage('Secure your account', `Sign <b>${esc(e)}</b> out of every phone and computer now, and choose a new password at your next sign-in?`,
    `<form method="post"><input type="hidden" name="e" value="${esc(e)}"><input type="hidden" name="x" value="${esc(x)}"><input type="hidden" name="s" value="${esc(s)}"><button style="font:600 16px system-ui;padding:12px 18px;border:0;border-radius:10px;background:#5b34d0;color:#fff;cursor:pointer">Sign out everywhere</button></form>`));
});
app.post('/signin/not-me', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
  const { e, x, s } = req.body || {};
  if (!Signin.notMeOk(String(e || ''), x, s)) return res.status(400).send(notMePage('This link has expired', 'Change your password in Settings and tell your company admin.'));
  try { await Admin.notMe(String(e).toLowerCase()); await endPortalSessions(e); res.send(notMePage('Done: your account is signed out everywhere', 'Sign in again with your email. You will be asked to choose a new password. Then turn on 2-step sign-in or a passkey in Settings, and tell your company admin.')); }
  catch (err) { console.warn('not-me', err.message); res.status(502).send(notMePage('That did not work', 'Ask your company admin to sign you out of every device (Company admin → Security).')); }
});

app.get('/brand/:slug/logo', async (req, res) => {
  const f = await Brands.logoFile(await Brands.get(req.params.slug));
  if (!f) return res.status(404).end();
  res.set({ 'Cache-Control': 'public, max-age=86400', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" }).type(f.type).sendFile(f.path);
});
app.get('/brand/for', async (req, res) => {             // ?domain=acme.ae or ?host=workspace.acme.ae
  // the sign-in pages (id.<base>) show the company's logo and name: allow that origin to read this public answer
  if (req.get('origin') === `https://id.${BASE}`) res.set({ 'Access-Control-Allow-Origin': `https://id.${BASE}`, Vary: 'Origin' });
  const b = req.query.domain ? await Brands.byDomain(req.query.domain) : await Brands.byHost(req.query.host || req.hostname);
  // public: name, logo, colour and description only (the plan stays private)
  const { tier, ...pub } = Brands.publicView(b, APP_URL) || {};
  // the meetings app (shared MEET_SECRET) also gets the plan's features, to allow or refuse recording and AI notes
  const meet = env.MEET_SECRET && req.get('x-meet-secret') && safeEq(req.get('x-meet-secret'), env.MEET_SECRET);
  if (meet && b) return res.set('Cache-Control', 'no-store').json({ ...pub, tier, features: Brands.tierOf(b).features });
  res.set('Cache-Control', 'public, max-age=300').json(pub);
});

// Meet (shared MEET_SECRET) reports who attended a finished meeting: kept for Recordings and emailed to the host(s)
app.post('/internal/attendance', express.json({ limit: '256kb' }), async (req, res) => {
  if (!(env.MEET_SECRET && req.get('x-meet-secret') && safeEq(req.get('x-meet-secret'), env.MEET_SECRET))) return res.status(403).json({ error: 'forbidden' });
  try {
    const rec = await Attendance.save(req.body || {});
    for (const h of rec.hosts) {
      const brand = await Brands.byEmail(h).catch(() => null), pr = await Prefs.get(h).catch(() => ({}));
      const tz = W.validTz(pr.timezone) || W.validTz(brand?.timezone) || W.validTz(env.WORKSPACE_TIMEZONE) || 'Asia/Dubai';
      const m = Attendance.email(rec, { tz, company: brand?.name || '', link: `${await companyBase(h).catch(() => APP_URL)}/recordings` });
      await sendMail(h, m.subject, m.text, m.html, { fromName: brand?.name ? `${brand.name} Meet` : 'Workspace Meet' }).catch((e) => console.warn('attendance mail', e.message));
    }
    res.json({ ok: true, people: rec.people.length });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Meet asks for a host ticket with credentials: answer with CORS even when not signed in (401), so the browser stays quiet
app.use(['/api/w/meet/ticket', '/api/w/meet/home'], (req, res, next) => { const o = `https://meet.${BASE}`; if (req.get('origin') === o) res.set({ 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' }); next(); });
// ---- public booking page (no sign-in): /book/<slug> ----
const bookHits = new Map(); setInterval(() => bookHits.clear(), 3600e3).unref();
const bookLimit = (n) => (req, res, next) => { const k = `${req.ip}:${n}`; const c = (bookHits.get(k) || 0) + 1; bookHits.set(k, c); return c > n ? res.status(429).json({ error: 'Too many tries. Wait a while and try again.' }) : next(); };
const bookErr = (res, e) => { if (!e.status) console.warn('booking', e.message); res.status(e.status || 502).json({ error: e.status ? e.message : 'Something went wrong. Try again in a minute.' }); };
// the page itself; ?embed=1 may be framed by the owner's own website (no cookies are used on it)
app.get('/book/:slug', (req, res) => {
  if (req.query.embed === '1') { res.removeHeader('X-Frame-Options'); res.set('Content-Security-Policy', String(res.get('Content-Security-Policy') || '').replace("frame-ancestors 'none'", 'frame-ancestors *')); }
  else res.set('X-Frame-Options', 'SAMEORIGIN');
  Booking.cardInfo(req.params.slug).then(async (i) => {
    const b = await Brands.byEmail(i.email).catch(() => null), co = b?.name || i.company || '';
    const h = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const title = `Book a meeting with ${i.name}${co ? ` · ${co}` : ''}`, desc = `${i.title} · ${plural(i.durations)}. Pick a time that suits you; the video link comes with your confirmation.`;
    const base = await reqBase(req), img = `${base}/og/book/${encodeURIComponent(req.params.slug)}.png?v=${b?.updated || 0}`;
    const tags = `<meta property="og:type" content="website"><meta property="og:site_name" content="${h(co ? `${co} Workspace` : 'GlobalHostia Workspace')}"><meta property="og:title" content="${h(title)}"><meta property="og:description" content="${h(desc)}"><meta name="description" content="${h(desc)}"><meta property="og:url" content="${base}/book/${h(req.params.slug)}"><meta property="og:image" content="${h(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${h(img)}">`;
    res.set('Cache-Control', 'no-cache').type('html').send(pageHtml('book.html').replace(/<title>[^<]*<\/title>/, `<title>${h(title)}</title>`).replace('</head>', `${tags}\n</head>`));
  }).catch(() => sendPage(res, 'book.html'));
});
app.get('/book-api', (_req, res) => sendPage(res, 'book-api.html'));
// open API: other websites and chat bots may call it from the browser or a server
app.use('/api/book', (req, res, next) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' }); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
app.get('/api/book/:slug', bookLimit(300), async (req, res) => { try { res.set('Cache-Control', 'no-store').json(await Booking.info(req.params.slug)); } catch (e) { bookErr(res, e); } });
app.get('/api/book/:slug/slots', bookLimit(600), async (req, res) => { try { res.set('Cache-Control', 'no-store').json(await Booking.slots(req.params.slug, req.query.day, req.query.minutes)); } catch (e) { bookErr(res, e); } });
app.post('/api/book/:slug', express.json({ limit: '8kb' }), bookLimit(20), async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON (Content-Type: application/json)' });
  if (req.body?.website) return res.json({ ok: true });       // honeypot for bots
  try {
    // a reschedule link carries the old event: check it belongs to this guest before booking the new time
    let old = null;
    if (req.body?.reschedule) { try { const o = JSON.parse(Buffer.from(String(req.body.reschedule).slice(0, 2000), 'base64url').toString());
      if (o?.e === String(req.body.email || '').trim().toLowerCase() && o.s === rsvpSig(req.params.slug, o.h, o.e)) old = o; } catch { /* treat as a new booking */ } }
    const ob = await companyBase((await Booking.cardInfo(req.params.slug)).email).catch(() => APP_URL);
    const r = await Booking.book(req.params.slug, req.body || {}, ob === APP_URL ? LINKS.meet : `${ob}/meet`);
    if (old) await Booking.cancel(req.params.slug, old.h).catch((e) => console.warn('booking move', e.message));
    const tok = Buffer.from(JSON.stringify({ h: r.href, e: r.email, s: rsvpSig(r.slug, r.href, r.email) })).toString('base64url');
    const again = Buffer.from(JSON.stringify({ h: r.href, e: r.email, n: r.name, s: rsvpSig(r.slug, r.href, r.email) })).toString('base64url');
    const base = await companyBase(r.ownerEmail);
    const act = (a) => `${base}/book/${r.slug}/rsvp?a=${a}&t=${tok}`, moveUrl = `${base}/book/${r.slug}?r=${again}`;
    const when = (tz) => new Date(r.start).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: tz, timeZoneName: 'short' });
    const guestTz = /^[A-Za-z_]+\/[A-Za-z_+\-/0-9]+$/.test(req.body?.tz || '') ? req.body.tz : r.tz;
    // the guest's one email: the host company's name and logo, the join link and a calendar file (the calendar server's own invite is off)
    const b = await Brands.byEmail(r.ownerEmail).catch(() => null);
    const company = b?.name || '', logo = b && (await Brands.logoFile(b).catch(() => null)) ? `${APP_URL}/brand/${b.slug}/logo` : '';
    const color = /^#[0-9a-f]{6}$/i.test(b?.color || '') ? b.color : '#111111';
    const esc = (x) => String(x || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const invite = W.ics({ uid: `${randomUUID()}@globalhostia`, title: `${r.title} with ${r.owner}`, start: r.start, end: r.end, location: r.meet,
      description: `Join online: ${r.meet}`, organizer: { name: r.owner, email: r.ownerEmail }, attendees: [r.email], method: 'REQUEST', tz: guestTz, alarmMin: 10 });
    const btn = (href, label, solid) => `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:11px 18px;border-radius:10px;font-weight:700;font-size:14px;text-decoration:none;${solid ? `background:${color};color:#ffffff` : 'background:#ffffff;color:#111111;border:1px solid #d6d6dc'}">${label}</a>`;
    const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111111"><tr><td align="center" style="padding:20px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
        <tr><td style="padding:4px 0 18px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
          ${logo ? `<td style="padding-right:12px;vertical-align:middle"><img src="${esc(logo)}" alt="${esc(company)}" height="32" style="display:block;height:32px;width:auto;max-width:160px;border:0"></td>` : ''}
          <td style="vertical-align:middle;font-weight:700;font-size:16px">${esc(company || r.owner)}</td></tr></table></td></tr>
        <tr><td style="font-size:22px;font-weight:800;line-height:1.3;padding-bottom:14px">${old ? 'Your meeting is moved' : 'Your meeting is booked'}</td></tr>
        <tr><td style="border:1px solid #e6e6ea;border-radius:14px;padding:18px">
          <div style="font-weight:700;font-size:16px;margin-bottom:4px">${esc(r.title)} with ${esc(r.owner)}</div>
          <div style="color:#444444;margin-bottom:14px">${esc(when(guestTz))}</div>
          <a href="${esc(r.meet)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:700">Join meeting</a>
          <div style="color:#666666;font-size:13px;margin-top:10px">${esc(r.meet)}</div></td></tr>
        <tr><td style="padding:18px 0 6px;font-weight:700;font-size:14px">Going?</td></tr>
        <tr><td>${btn(act('yes'), 'Accept', true)}${btn(act('no'), 'Decline', false)}${btn(moveUrl, 'Reschedule', false)}</td></tr>
        <tr><td style="color:#666666;font-size:13px;padding-top:8px">The calendar file is attached: open it to add the meeting to your calendar. Reply to this email to reach ${esc(r.owner)}.</td></tr>
      </table></td></tr></table>`;
    sendMail(r.email, `${old ? 'Moved' : 'Confirmed'}: ${r.title} with ${r.owner}${company ? ` (${company})` : ''}`, `Hi ${r.name},\n\nYour meeting with ${r.owner}${company ? ` (${company})` : ''} is booked for ${when(guestTz)}.\n\nJoin online: ${r.meet}\n\nThe calendar file is attached.`, html,
      { fromName: company ? `${r.owner} · ${company}` : r.owner, replyTo: r.ownerEmail, attachments: [{ filename: 'invite.ics', content: invite, contentType: 'text/calendar; charset=utf-8; method=REQUEST' }] }).catch((e) => console.warn('booking mail', e.message));
    sendMail(r.ownerEmail, `${old ? 'Rescheduled' : 'New booking'}: ${r.name} — ${when(r.tz)}`, `${r.name} <${r.email}> ${old ? 'moved their meeting to' : 'booked'} "${r.title}" for ${when(r.tz)}.${r.note ? `\n\nNote: ${r.note}` : ''}\n\nJoin online: ${r.meet}\n\nIt is in your calendar.`, undefined,
      { fromName: company ? `${company} bookings` : 'Booking page', replyTo: r.email }).catch((e) => console.warn('booking mail', e.message));
    Booking.notify(r.ownerEmail, { event: 'booking.created', booking: { title: r.title, start: new Date(r.start).toISOString(), end: new Date(r.end).toISOString(), minutes: r.minutes, timezone: r.tz,
      meet: r.meet, guest: { name: r.name, email: r.email, note: r.note || '' }, owner: { name: r.owner, email: r.ownerEmail }, page: `${base}/book/${r.slug}`, source: String(req.body?.source || 'page').slice(0, 40) } }).catch(() => {});
    res.json({ ok: true, start: r.start, end: r.end, meet: r.meet, owner: r.owner, title: r.title });
  } catch (e) { bookErr(res, e); }
});

// a company's own web address (workspace.client.com) when it has one, else ours: links people share use it
const companyBase = async (email) => { const b = await Brands.byEmail(email).catch(() => null); const h = (b?.hosts || [])[0]; return h ? `https://${h}` : APP_URL; };
const reqBase = async (req) => (await Brands.byHost(req.hostname).catch(() => null) ? `https://${req.hostname}` : APP_URL);
const BOTS = /facebookexternalhit|facebot|whatsapp|twitterbot|linkedinbot|slackbot|telegrambot|discordbot|skypeuripreview|teams|googlebot|bingbot|applebot|pinterest|redditbot|embedly|iframely|vkshare|outbrain|quora link preview|w3c_validator/i;

// Share cards (1200×630) for link previews in WhatsApp, LinkedIn, X, Telegram, Slack: the company's chosen template,
// logo, name and colour. Public on purpose (those apps fetch without signing in); only public brand details are used.
const ogLogo = async (b) => { const f = await Brands.logoFile(b).catch(() => null); if (!f?.type) return null; try { return { buf: await readFile(f.path), type: f.type }; } catch { return null; } };
const sendCard = (res, buf) => res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' }).send(buf);
const plural = (d) => { const l = (d || []).map((m) => (m >= 60 ? `${m / 60} h` : `${m} min`)); return l.length > 1 ? `${l.slice(0, -1).join(', ')} or ${l.at(-1)}` : l[0] || ''; };
app.get('/og/book/:slug.png', bookLimit(240), async (req, res) => {
  try {
    const i = await Booking.cardInfo(req.params.slug), b = await Brands.byEmail(i.email).catch(() => null);
    const photo = await Avatar.own(i.email).catch(() => null);
    const key = `book|${req.params.slug}|${b?.slug}|${b?.updated}|${b?.shareTemplate}|${i.name}|${i.title}|${(i.durations || []).join()}|${photo?.at || 0}`;
    sendCard(res, OG.png({ template: b?.shareTemplate, color: b?.color, company: b?.name || i.company || 'GlobalHostia Workspace', logo: b ? await ogLogo(b) : null,
      kicker: 'Book a meeting', title: `Book a meeting with ${i.name}`, sub: `${i.title} · ${plural(i.durations)} · pick a free time`, person: i.name, photo: photo?.own === 'photo' || photo?.own === 'company' ? photo : null }, key));
  } catch (e) { res.status(e.status === 404 ? 404 : 500).end(); }
});
app.get('/og/meet.png', bookLimit(240), async (req, res) => {
  const b = /^[a-z0-9-]{1,64}$/.test(String(req.query.b || '')) ? await Brands.get(String(req.query.b)).catch(() => null) : null;
  const code = /^[a-z0-9-]{3,40}$/.test(String(req.query.code || '')) ? String(req.query.code) : '';
  const company = b?.name ? `${b.name} Workspace` : 'GlobalHostia Workspace';
  sendCard(res, OG.png({ template: b?.shareTemplate === 'personal' ? 'clean' : b?.shareTemplate, color: b?.color || '#5b34d0', company: b?.name || 'GlobalHostia Workspace', logo: b ? await ogLogo(b) : null,
    kicker: 'Video meeting', title: 'Join the meeting', sub: code ? `Code ${code} · join from your browser or the app` : `Video meetings by ${company}` }, `meet|${b?.slug}|${b?.updated}|${b?.shareTemplate}|${code}`));
});
// admin picker previews: one template with the company's own look (sample text)
app.get('/og/sample/:tpl.png', bookLimit(240), async (req, res) => {
  if (!OG.isTemplate(req.params.tpl)) return res.status(404).end();
  const b = /^[a-z0-9-]{1,64}$/.test(String(req.query.b || '')) ? await Brands.get(String(req.query.b)).catch(() => null) : null;
  sendCard(res, OG.png({ template: req.params.tpl, color: b?.color, company: b?.name || 'Your company', logo: b ? await ogLogo(b) : null,
    kicker: 'Book a meeting', title: 'Book a meeting with Sara Ahmed', sub: 'Intro call · 30 or 60 min · pick a free time', person: 'Sara Ahmed' }, `sample|${req.params.tpl}|${b?.slug}|${b?.updated}`));
});

app.get('/', async (req, res, next) => {
  if (!BOTS.test(req.get('user-agent') || '')) return next();
  const b = await Brands.byHost(req.hostname).catch(() => null); if (!b) return next();
  const h = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const title = `${b.name} Workspace`, desc = b.description || Brands.sampleDescription(b.name), img = `https://${req.hostname}/og/org/${b.slug}.png?v=${b.updated || 0}`;
  res.set('Cache-Control', 'public, max-age=600').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(title)}</title><meta name="description" content="${h(desc)}"><meta property="og:type" content="website"><meta property="og:site_name" content="${h(title)}"><meta property="og:title" content="${h(title)}"><meta property="og:description" content="${h(desc)}"><meta property="og:url" content="https://${h(req.hostname)}/"><meta property="og:image" content="${h(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${h(img)}"></head><body><a href="/">${h(title)}</a></body></html>`);
});
app.get('/og/org/:slug.png', bookLimit(240), async (req, res) => {
  const b = /^[a-z0-9-]{1,64}$/.test(req.params.slug) ? await Brands.get(req.params.slug).catch(() => null) : null; if (!b) return res.status(404).end();
  sendCard(res, OG.png({ template: b.shareTemplate === 'personal' ? 'split' : b.shareTemplate, color: b.color, company: b.name, logo: await ogLogo(b),
    kicker: 'Company workspace', title: `${b.name} Workspace`, sub: (b.description || 'Email, chat, meetings and files for the team').slice(0, 120) }, `org|${b.slug}|${b.updated}|${b.shareTemplate}`));
});

// Accept / Decline from the booking email. GET only shows a button (mail scanners open links), the POST records the answer.
const rsvpSig = (slug, h, e) => createHmac('sha256', SECRET).update(`rsvp|${slug}|${h}|${e}`).digest('base64url').slice(0, 32);
const rsvpPage = (res, title, body, form) => res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' }).type('html').send(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="margin:0;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:#f4f4f6;color:#111"><main style="max-width:420px;margin:12vh auto;background:#fff;border:1px solid #e6e6ea;border-radius:16px;padding:28px 24px;text-align:center"><h1 style="font-size:20px;margin:0 0 8px">${title}</h1><p style="color:#555;margin:0 0 18px">${body}</p>${form || ''}</main>`);
const rsvpRead = (req) => { try { const o = JSON.parse(Buffer.from(String(req.query.t || '').slice(0, 2000), 'base64url').toString()); return o?.s === rsvpSig(req.params.slug, o.h, o.e) ? o : null; } catch { return null; } };
app.get('/book/:slug/rsvp', (req, res) => {
  const o = rsvpRead(req), yes = req.query.a === 'yes'; if (!o) return rsvpPage(res.status(400), 'This link is not valid', 'Open the latest email about this meeting.');
  const h = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  rsvpPage(res, yes ? 'Accept this meeting?' : 'Decline this meeting?', yes ? 'The organiser will see that you are coming.' : 'The organiser will see that you can\u2019t make it.',
    `<form method="post"><button style="border:0;border-radius:10px;padding:12px 22px;font:700 15px system-ui;background:${yes ? '#111' : '#b3261e'};color:#fff;cursor:pointer">${yes ? 'Accept' : 'Decline'}</button></form><p style="margin:16px 0 0"><a style="color:#555" href="/book/${h(req.params.slug)}?r=${h(Buffer.from(JSON.stringify({ h: o.h, e: o.e, s: o.s })).toString('base64url'))}">Pick another time instead</a></p>`);
});
app.post('/book/:slug/rsvp', bookLimit(30), async (req, res) => {
  const o = rsvpRead(req), yes = req.query.a === 'yes'; if (!o) return rsvpPage(res.status(400), 'This link is not valid', 'Open the latest email about this meeting.');
  try {
    const r = await Booking.respond(req.params.slug, o.h, o.e, yes ? 'ACCEPTED' : 'DECLINED');
    sendMail(r.ownerEmail, `${yes ? 'Accepted' : 'Declined'}: ${r.title}`, `${o.e} ${yes ? 'accepted' : 'declined'} "${r.title}". Your calendar is updated.`).catch(() => {});
    rsvpPage(res, yes ? 'You\u2019re going' : 'Declined', yes ? `${r.owner} will see that you accepted.` : `${r.owner} will see that you declined.`);
  } catch (e) { rsvpPage(res.status(e.status || 500), 'Could not update the meeting', e.status === 400 || e.status === 404 ? 'It may have been moved or cancelled.' : 'Try again in a minute.'); }
});

// a meeting link on a company's own address (workspace.client.com/meet/<code>) for someone who isn't signed in there
// (an outside guest): straight to the meeting page, where guests ask to join
app.get('/meet/:code', async (req, res, next) => {
  const c = String(req.params.code || '').toLowerCase();
  if (c === 'new' || !/^[a-z0-9][a-z0-9-]{2,62}$/.test(c)) return next();
  if (String(req.get('authorization') || '').startsWith('Bearer ') || await session(req).catch(() => null)) return next();
  // link-preview apps: the company's meeting card, not the sign-in page
  const b = BOTS.test(req.get('user-agent') || '') ? await Brands.byHost(req.hostname).catch(() => null) : null;
  if (b) { const h = (x) => String(x).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); const t = `Join the meeting · ${b.name} Workspace`, d = `Join from your browser or the app. Meeting code ${c}.`;
    const img = `https://${req.hostname}/og/meet.png?b=${b.slug}&code=${c}&v=${b.updated || 0}`;
    return res.set('Cache-Control', 'public, max-age=600').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(t)}</title><meta name="description" content="${h(d)}"><meta property="og:type" content="website"><meta property="og:site_name" content="${h(`${b.name} Workspace`)}"><meta property="og:title" content="${h(t)}"><meta property="og:description" content="${h(d)}"><meta property="og:url" content="https://${h(req.hostname)}/meet/${c}"><meta property="og:image" content="${h(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${h(img)}"></head><body></body></html>`); }
  res.redirect(302, `${MEET_ORIGIN}/${c}`);
});

// WhatsApp webhook from Meta (public; each call is checked against the company's app secret)
app.get('/wa/hook/:slug', async (req, res) => { const c = await WA.verifyHook(req.params.slug, req.query).catch(() => null); return c ? res.type('text').send(c) : res.sendStatus(403); });
app.post('/wa/hook/:slug', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  try {
    const changed = await WA.receive(req.params.slug, req.body, req.get('x-hub-signature-256'));
    res.sendStatus(200);
    if (changed.length) { const b = await Brands.get(req.params.slug).catch(() => null);
      if (b) { const items = changed.filter((x) => !x.status).map((x) => ({ wa: x.wa, name: x.name, text: String(x.text || '').slice(0, 140), assigned: x.assigned }));
        Live.company(b.domains, { t: 'wa', items, changed: true }); Push.whatsapp(b.domains, items).catch(() => {}); } }
  } catch (e) { res.sendStatus(e.status === 401 ? 401 : 200); }
});
// everything below needs a session
app.use(async (req, res, next) => {
  if (req.path === '/healthz' || req.path.startsWith('/assets/') || /\.(css|js|svg|png|ico|webmanifest)$/.test(req.path)) return next();
  const bearer = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  let s;
  if (bearer.startsWith('ghm_')) {                     // mobile app device token
    try { s = await Mobile.session(bearer, oidc); }
    catch (e) { console.warn('mobile session', e.message); return res.status(503).json({ error: 'Sign-in is not available right now. Try again in a minute.' }); }
    if (!s) return res.status(401).json({ error: 'signin' });
  } else s = await session(req);
  if (!s) return req.path.startsWith('/api/') ? res.status(401).json({ error: 'signin' }) : res.redirect(`/auth/login?back=${encodeURIComponent(req.path)}`);
  req.s = s; next();
});
app.get('/healthz', (_req, res) => res.send('ok'));
// speed: log any request slower than 1.5 s (path without ids or queries) so the slow ones are easy to find in the log
app.use((req, res, next) => { const t0 = Date.now(); res.on('finish', () => { const ms = Date.now() - t0;
  if (ms > 1500 && req.path.startsWith('/api/')) console.warn('[slow]', req.method, req.path.replace(/\/\d+(?=\/|$)/g, '/:id').replace(/\/[a-z0-9]{8,}(?=\/|$)/gi, '/:x'), `${ms}ms`, res.statusCode); }); next(); });

const settle = async (p) => { try { return await p; } catch (e) { console.warn(e.message); return null; } };
app.get('/api/home', async (req, res) => {
  const { tokens, user } = req.s, t = tokens.access_token;
  const tz = /^[A-Za-z_]+\/[A-Za-z_]+$/.test(req.query.tz || '') ? req.query.tz : 'Asia/Dubai';
  const now = Date.now();
  const dayStart = startOfDay(now, tz), dayEnd = dayStart + 86_400_000;
  const [mail, events, files, storage] = await Promise.all([
    settle(NC.mail(t, 8)), settle(NC.agenda(t, user.id, dayStart, dayEnd)), settle(NC.recentFiles(t, user.id, 6)), settle(NC.storage(t, user.id))]);
  const brand = (await Brands.byEmail(user.email)) || (await Brands.byHost(req.hostname));
  const email = user.email.toLowerCase();
  const role = SUPERS.includes(email) ? 'super' : (brand?.admins || []).includes(email) ? 'admin' : 'user';
  res.set('Cache-Control', 'no-store').json({ user: { ...user, role }, brand: Brands.publicView(brand, ''), plan: Brands.tierOf(brand), links: linksFor(brand), billing: billingOf(brand), now, mail, events, files, storage, briefing: briefing({ mail, events, now }) });
});
function startOfDay(t, tz) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(t)).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return t - (((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000) - (t % 1000);
}
function briefing({ mail, events, now }) {
  const out = [];
  const next = (events || []).find((e) => e.start > now && !e.allDay);
  if (next) out.push(`Next: ${next.title} at ${new Date(next.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })}${next.meet ? ' (online)' : ''}.`);
  if (mail?.connected) {
    const unread = (mail.messages || []).filter((m) => m.unread);
    if (unread.length) out.push(`${mail.unread} unread email${mail.unread === 1 ? '' : 's'}; newest from ${unread[0].from}: "${unread[0].subject}".`);
    const flagged = (mail.messages || []).filter((m) => m.flagged);
    if (flagged.length) out.push(`${flagged.length} flagged email${flagged.length === 1 ? '' : 's'} waiting for you.`);
  } else if (mail && !mail.connected) out.push('Connect your mailbox in Mail once to see your inbox here.');
  if (!(events || []).length) out.push('No meetings left on your calendar today.');
  return out.slice(0, 3);
}

// ---------- who am I (shared by every page) ----------
// trial / overdue line for the top of every page. Days left counts to the start of trialEnds, so a 14-day trial
// started today shows 14 (counting to its last second showed 15) and the last day shows "ends today"
function billingOf(brand) {
  const bl = brand?.billing;
  if (bl?.state === 'trial' && bl.trialEnds) return { state: 'trial', trialEnds: bl.trialEnds, daysLeft: Math.max(0, Math.ceil((Date.parse(`${bl.trialEnds}T00:00:00Z`) - Date.now()) / 864e5)) };
  return bl?.overdue ? { state: 'overdue', due: bl.overdue.due } : null;
}
async function me(req) {
  const user = req.s.user, email = String(user.email || '').toLowerCase();
  const brand = (await Brands.byEmail(email)) || (await Brands.byHost(req.hostname));
  const role = SUPERS.includes(email) ? 'super' : (brand?.admins || []).includes(email) ? 'admin' : 'user';
  const plan = Brands.tierOf(brand);
  // time zone: the person's own choice, else the company's, else the server default (Asia/Dubai)
  const companyTz = W.validTz(brand?.timezone) || W.validTz(env.WORKSPACE_TIMEZONE) || 'Asia/Dubai';
  const pr = await Prefs.get(email), userTz = W.validTz(pr.timezone) || null;
  return { wa: brand ? await WA.configured(brand.slug).catch(() => false) : false, lang: pr.lang === 'ar' || pr.lang === 'en' ? pr.lang : '', user: { ...user, role }, brand: Brands.publicView(brand, ''), plan, links: linksFor(brand), billing: billingOf(brand), assistant: AI.enabled() && plan.features.includes('assistant'),
    tz: userTz || companyTz, companyTz, userTz, hour12: pr.hour12 === true };
}
app.get('/api/me', async (req, res) => res.set('Cache-Control', 'no-store').json(await me(req)));
// mobile: sign out, signed-in devices, account deletion request (App Store / Google Play requirement)
app.use('/api/m', (req, res, next) => (req.method !== 'GET' && req.get('x-gh') !== '1') ? res.status(403).json({ error: 'Bad request' }) : next());
app.post('/api/m/push', express.json({ limit: '4kb' }), async (req, res) => res.json({ ok: await Mobile.setPush(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), req.body || {}), countdown: req.body?.plat === 'ios' ? Countdown.apnsReady() : true }));
// iPhone Live Activity tokens (meeting countdown): push-to-start, and the running activity's own token
app.post('/api/m/activity', express.json({ limit: '2kb' }), async (req, res) => res.json({ ok: await Mobile.setActivity(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), req.body || {}) }));
app.post('/api/m/push/test', async (req, res) => {
  const rec = await Mobile.deviceOf(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  if (!rec) return res.status(401).json({ error: 'Sign in again' });
  res.json(await Push.test(rec));
});
app.post('/api/m/web', async (req, res) => {
  const bearer = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!bearer.startsWith('ghm_') || !req.s?.mobile) return res.status(400).json({ error: 'Only the app can open the web workspace this way.' });
  const code = randomBytes(24).toString('base64url'); webCodes.set(code, { bearer, at: Date.now() });
  res.set('Cache-Control', 'no-store').json({ url: `${APP_URL}/m/web?c=${code}` });
});
app.post('/api/m/signout', async (req, res) => { await Mobile.signOut(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), oidc); res.json({ ok: true }); });
app.get('/api/m/devices', async (req, res) => res.set('Cache-Control', 'no-store').json({ devices: (await Mobile.devicesOf(req.s.user.email)).map((d) => ({ ...d, current: d.id === req.s.mobile })) }));
app.post('/api/m/devices/:id/remove', async (req, res) => res.json({ ok: await Mobile.removeDevice(req.s.user.email, req.params.id, oidc) }));
app.post('/api/m/delete-request', express.json({ limit: '8kb' }), async (req, res) => {
  const email = String(req.s.user.email || '').toLowerCase(), b = await Brands.byEmail(email);
  const admins = (b?.admins || []).filter((a) => a !== email);
  const to = [...admins, env.PRIVACY_EMAIL || 'support@globalhostia.com'].join(',');
  const reason = String(req.body?.reason || '').slice(0, 1000);
  try {
    await W.send(req.s.tokens.access_token, { to, cc: '', bcc: '', subject: `Account deletion request: ${email}`,
      text: `${req.s.user.name || email} (${email}) asked to delete their GlobalHostia Workspace account and its data (mail, calendar, files, chat, recordings).\n\nCompany: ${b?.name || '-'}\nSent from the mobile app on ${new Date().toISOString()}.\n${reason ? `\nReason: ${reason}\n` : ''}\nCompany admins: remove the user in Workspace → Admin → Users. GlobalHostia completes deletion within 30 days and confirms by email.` });
    res.json({ ok: true, notified: admins.length ? 'admins' : 'globalhostia' });
  } catch (e) { console.warn('delete request', e.message); res.status(502).json({ error: 'The request could not be sent. Email support@globalhostia.com instead.' }); }
});

// ---------- mail, calendar, files, recordings ----------
app.use('/api/w', (req, res, next) => (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-gh') !== '1') ? res.status(403).json({ error: 'Bad request' }) : next());
// Fair use: at most 240 changes a minute per person (sending, moving, deleting…), so a stuck script or a stolen session can't flood the mail server.
const writeHits = new Map(); setInterval(() => writeHits.clear(), 60e3).unref();
app.use('/api/w', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const k = String(req.s?.user?.email || req.ip); const n = (writeHits.get(k) || 0) + 1; writeHits.set(k, n);
  return n > 240 ? res.status(429).set('Retry-After', '60').json({ error: 'Too many changes at once. Wait a minute and try again.' }) : next();
});
const W_ = (fn) => async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await fn(req.s.tokens.access_token, req)); }
  catch (e) { if (!e.status) console.warn('work', req.method, req.path, e.message);
    res.status(e.status || 502).json({ error: e.status ? e.message : 'The workspace did not answer. Try again in a moment.' }); }
};
const jsonBody = express.json({ limit: '1mb' });
// WhatsApp inbox (for everyone in a company that connected WhatsApp)
const waSlug = async (req) => { const b = await Brands.byEmail(req.s.user.email); if (!b || !(await WA.configured(b.slug))) { const e = new Error('WhatsApp is not connected for your company. Your company admin can connect it in Company admin → WhatsApp.'); e.status = 404; throw e; } return b; };
const WAh = (fn) => async (req, res) => { try { const b = await waSlug(req); res.set('Cache-Control', 'no-store').json(await fn(b, req)); } catch (e) { res.status(e.status || 502).json({ error: e.status ? e.message : 'WhatsApp did not answer. Try again.' }); } };
app.get('/api/w/wa', WAh((b, r) => WA.list(b.slug, { filter: String(r.query.filter || 'open'), me: r.s.user.email.toLowerCase() })));
app.get('/api/w/wa-templates', WAh((b) => WA.templates(b.slug)));
app.get('/api/w/wa-media/:id', async (req, res) => { try { const b = await waSlug(req); const m = await WA.media(b.slug, req.params.id); res.set({ 'Content-Type': m.type, 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': 'inline' }).send(m.body); } catch (e) { res.status(e.status || 502).send(e.message); } });
app.get('/api/w/wa/:wa', WAh((b, r) => WA.get(b.slug, r.params.wa)));
app.post('/api/w/wa/:wa', jsonBody, WAh(async (b, r) => { const x = await WA.update(b.slug, r.params.wa, r.body || {}, r.s.user.email.toLowerCase()); Live.company(b.domains, { t: 'wa', changed: true }); return x; }));
app.post('/api/w/wa/:wa/send', jsonBody, WAh(async (b, r) => { const x = await WA.send(b.slug, String(r.params.wa).replace(/\D/g, ''), r.body || {}, r.s.user.email.toLowerCase()); Live.company(b.domains, { t: 'wa', changed: true }); return x; }));
app.post('/api/w/lang', jsonBody, async (req, res) => { const l = req.body?.lang === 'ar' ? 'ar' : 'en'; await Prefs.set(req.s.user.email, { lang: l }); res.json({ lang: l }); });   // English / Arabic, all devices
// plan check: Mail / Business / Pro decide which apps a company has
const planOf = async (req) => (req._plan ??= Brands.tierOf(await Brands.byEmail(req.s.user.email)));
const needs = (f, msg) => async (req, res, next) => (await planOf(req)).features.includes(f) ? next() : res.status(403).json({ error: msg || 'This is not part of your plan. Ask your company admin to upgrade.' });
// ---------- meetings are for subscribers (4 Dec 2026) ----------
// A ticket proves to Meet (meet.BASE) that a signed-in user with Meet in their plan wants to host: HMAC with MEET_SECRET,
// valid 30 minutes, for one room or "*" (create a new one). Meet's page asks for it with the session cookie (same site);
// the phone app asks with its device token.
const MEET_SECRET = env.MEET_SECRET || '';
const MEET_INTERNAL = (env.MEET_INTERNAL || 'http://meet:3000').replace(/\/$/, '');
const MEET_ORIGIN = `https://meet.${BASE}`;
const meetTicket = (room) => { const body = Buffer.from(JSON.stringify({ r: room, x: Date.now() + 30 * 60_000 })).toString('base64url');
  return `${body}.${createHmac('sha256', MEET_SECRET).update(body).digest('base64url')}`; };
const meetCors = (req, res, next) => { if (req.get('origin') === MEET_ORIGIN) res.set({ 'Access-Control-Allow-Origin': MEET_ORIGIN, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' }); next(); };
app.get('/api/w/meet/ticket', meetCors, async (req, res) => {
  const room = String(req.query.room || '').toLowerCase();
  if (room !== '*' && !/^[a-z0-9][a-z0-9-]{2,62}$/.test(room)) return res.status(400).json({ error: 'Bad meeting code' });
  if (!MEET_SECRET) return res.status(503).json({ error: 'Meetings are not set up yet.' });
  if (!(await planOf(req)).features.includes('meet')) return res.status(403).json({ error: 'Meetings are part of the Business and Pro plans.' });
  res.set('Cache-Control', 'no-store').json({ ticket: meetTicket(room) });
});
// who is signed in, for the Meet website: their recording goes to their own Recordings even if they typed another email
// `acct` is signed with MEET_SECRET, so the meet server only adds an account address this portal vouched for
const acctTicket = (email) => { const body = Buffer.from(JSON.stringify({ a: String(email).toLowerCase(), x: Date.now() + 6 * 3600_000 })).toString('base64url');
  return `${body}.${createHmac('sha256', MEET_SECRET).update(body).digest('base64url')}`; };
app.get('/api/w/meet/me', meetCors, (req, res) => res.set('Cache-Control', 'no-store').json({ name: req.s.user.name || '', email: req.s.user.email, acct: MEET_SECRET ? acctTicket(req.s.user.email) : '' }));
// the Meet website's home for a signed-in person: their name, the week's online meetings and their own link
app.get('/api/w/meet/home', meetCors, async (req, res) => {
  try {
    const from = Number(req.query.from), to = Number(req.query.to);
    if (!(from > 0) || !(to > from) || to - from > 15 * 864e5) return res.status(400).json({ error: 'Bad range' });
    const ev = await NC.agenda(req.s.tokens.access_token, uid(req), from, to).catch(() => []);
    const mine = await newMeeting(req, true).catch(() => null);
    res.set('Cache-Control', 'no-store').json({ user: { name: req.s.user.name || '', email: req.s.user.email }, personal: mine && { url: mine.url, shareUrl: mine.shareUrl, room: mine.room },
      events: (ev || []).filter((e) => e.meet).map((e) => ({ title: e.title, start: e.start, end: e.end, meet: e.meet, who: (e.attendees || []).slice(0, 4).map((a) => String(a).split('@')[0]) })) });
  } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
});
async function newMeeting(req, personal = false) {
  const version = personal ? Number((await Prefs.get(req.s.user.email))?.meetVersion) || 0 : undefined;
  if (!MEET_SECRET) { const e = new Error('Meetings are not set up yet.'); e.status = 503; throw e; }
  if (!(await planOf(req)).features.includes('meet')) { const e = new Error('Meetings are part of the Business and Pro plans. Ask your company admin to upgrade.'); e.status = 403; throw e; }
  const r = await fetch(`${MEET_INTERNAL}/api/room`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-meet-secret': MEET_SECRET }, body: JSON.stringify({ email: req.s.user.email, personal, version }), signal: AbortSignal.timeout(5000) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.room) { const e = new Error(j.error || 'Could not start a meeting. Try again.'); e.status = 502; throw e; }
  const cb = await companyBase(req.s.user.email);   // url joins the meeting; shareUrl is the link people get (the company's own address when set)
  return { room: j.room, hostKey: j.hostKey, url: `${MEET_ORIGIN}/${j.room}`, shareUrl: cb === APP_URL ? `${MEET_ORIGIN}/${j.room}` : `${cb}/meet/${j.room}` };
}
// the person's own meeting link (always the same code; asking again also re-arms it as host after a meet restart)
// a new personal link (the old one, and its host key, stop working), e.g. after it was shared too widely
app.post('/api/w/meet/personal/reset', async (req, res) => {
  try {
    await MeetLink.retireCurrent(req.s.user.email).catch((e) => console.warn('meet:', e.message));   // the old code: nobody can host or join it again
    const p = await Prefs.get(req.s.user.email); await Prefs.set(req.s.user.email, { meetVersion: (Number(p?.meetVersion) || 0) + 1 });
    res.set('Cache-Control', 'no-store').json(await newMeeting(req, true));
  }
  catch (e) { res.status(e.status || 502).json({ error: e.message }); }
});
app.post('/api/w/meet/personal', async (req, res) => { try { res.set('Cache-Control', 'no-store').json(await newMeeting(req, true)); } catch (e) { res.status(e.status || 502).json({ error: e.message }); } });
app.post('/api/w/meet/new', async (req, res) => { try { res.set('Cache-Control', 'no-store').json(await newMeeting(req)); } catch (e) { res.status(e.status || 502).json({ error: e.message }); } });
app.get('/meet/new', async (req, res) => {           // "New meeting" on meet.BASE sends people here; signed-in subscribers go straight into their new meeting
  try { const m = await newMeeting(req); res.redirect(`${(await reqBase(req)) === APP_URL ? m.url : `/meet/${m.room}`}#host=${encodeURIComponent(m.hostKey)}`); }
  catch (e) { res.status(e.status || 502).type('text/plain').send(e.message); }
});
app.use('/api/w/files', needs('files')); app.use(['/api/w/chat', '/api/w/chat-new'], needs('chat')); app.use('/api/w/rec', async (req, res, next) => { const f = (await planOf(req)).features; if (f.includes('recordings') || f.includes('notes')) return next(); res.status(403).json({ error: 'AI meeting notes are part of the Business and Pro plans; call recording is part of Pro.' }); });
app.use('/api/w/rec-unused', needs('recordings', 'Recordings are part of the Pro plan.'));
const uid = (req) => req.s.user.id;
// mail
app.get('/api/w/mail/boxes', W_((t) => W.boxes(t)));
// small "anything new?" check for sounds and desktop notifications on every page (cached 20 s per person)
const pulseCache = new Map();
// any change to mail (read, unread, move, delete, send) makes the next check fresh instead of waiting out the cache
app.use('/api/w/mail', (req, _res, next) => { if (req.method !== 'GET' && req.s?.user?.email) pulseCache.delete(req.s.user.email); next(); });
// a change by any device: every other open page and app of this person refreshes now (after the server has it)
app.use(['/api/w/mail', '/api/w/chat'], (req, res, next) => {
  if (req.method !== 'GET' && req.s?.user?.email) res.on('finish', () => { if (res.statusCode < 400) Live.changed(req.s.user.email, req.baseUrl.includes('chat') ? 'chat' : 'mail', W); });
  next();
});
app.get('/api/w/mail/pulse', W_(async (t, r) => {
  const k = r.s.user.email, c = pulseCache.get(k); if (c && Date.now() - c.at < 8e3) return c.v;
  let b = await W.boxes(t); let inbox = b.connected && b.boxes.find((x) => x.role === 'inbox');
  let latest = [];
  if (inbox) { const m = await W.messages(t, inbox.id, { limit: 5 }); latest = (m.messages || []).map((x) => ({ id: x.id, from: x.from?.name || x.from?.email || '', subject: x.subject, unread: x.unread, date: x.date }));
    b = await W.boxes(t); inbox = (b.connected && b.boxes.find((x) => x.role === 'inbox')) || inbox; }   // counts after the list's sync
  const v = { unread: inbox ? inbox.unread : 0, latest }; pulseCache.set(k, { at: Date.now(), v }); if (pulseCache.size > 5000) pulseCache.clear();
  return v;
}));
app.get('/api/w/mail/messages', W_((t, r) => { const threads = r.query.threads === '1';
  return r.query.box === 'all' && !r.query.q ? W.allMessages(t, { cursor: r.query.cursor, threads }) : W.messages(t, r.query.box, { cursor: r.query.cursor, q: r.query.q, threads }); }));
app.get('/api/w/mail/thread/:id', W_((t, r) => W.thread(t, r.params.id, r.query.box, { full: r.query.full === '1' })));
app.get('/api/w/mail/message/:id', W_((t, r) => W.message(t, r.params.id)));
app.get('/api/w/mail/message/:id/view', async (req, res) => {           // the email itself, shown in a locked-down frame (no scripts, remote images only on request)
  try {
    const m = await W.message(req.s.tokens.access_token, req.params.id);
    const imgs = 'https: data: cid:';   // pictures always shown (local choice on this server)
    const dark = req.query.dark === '1', big = req.query.m === '1', app = req.query.app === '1';   // the phone app asks for its theme and a phone-size font; the Mac/iPad app for larger text
    const css = `<style>${app ? 'html{zoom:1.15}' : ''}html{font:${big ? 16 : 14}px/1.55 Inter,system-ui,sans-serif;color:${dark ? '#e7e7ea' : '#1d2030'};background:${dark ? '#121212' : '#fff'};word-wrap:break-word;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}body{margin:0;padding:4px 2px}img{max-width:100%;height:auto}table{max-width:100%!important}pre{white-space:pre-wrap}a{color:${dark ? '#b9a5ff' : '#5b34d0'}}blockquote{margin:0 0 0 6px;padding-left:10px;border-left:3px solid ${dark ? '#444' : '#ddd'};color:${dark ? '#aaa' : '#555'}}${dark ? 'body>*{color-scheme:dark}' : ''}</style>`;
    // the workspace Mail app replaces pictures with a 'blocked' placeholder and keeps the real address in data-original-src
    // (often wrapped in its own /apps/mail/proxy?...&src=URL); put the real picture back (local choice: always show pictures)
    const unblock = (h) => h.replace(/<img\b[^>]*>/gi, (tag) => {
      const o = /\bdata-original-src="([^"]+)"/i.exec(tag); if (!o) return tag;
      let real = o[1].replace(/&amp;/g, '&');
      try { const u = new URL(real); if (/\/apps\/mail\/proxy$/.test(u.pathname) && u.searchParams.get('src')) real = u.searchParams.get('src'); } catch { return tag; }
      if (!/^https:\/\//i.test(real)) return tag;
      return tag.replace(/\bsrc="[^"]*"/i, `src="${real.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).replace(/display:\s*none;?/i, '');
    });
    const html = m.html ? markLinks(unblock(m.html), { dark }).html : `<pre style="font:inherit;white-space:pre-wrap;word-break:break-word">${m.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\bhttps?:\/\/[^\s<>"']+/g, (u) => `<a href="${u.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${u}</a>`)}</pre>`;   // suspicious links marked
    res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src ${imgs}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'` })
      .type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">${css}${html}`);
  } catch (e) {   // e.g. the email was moved or deleted on the server since the list was loaded: say so instead of a blank frame
    const dark = req.query.dark === '1', big = req.query.m === '1';
    res.status(e.status === 400 ? 400 : 404).set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'" }).type('html')
      .send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html{font:${big ? 16 : 14}px/1.5 Inter,system-ui,sans-serif;color:${dark ? '#bbb' : '#555'};background:${dark ? '#121212' : '#fff'}}body{margin:0;padding:28px 16px;text-align:center}</style><p><b>This email could not be opened.</b></p><p>It may have been moved to another folder or deleted. Go back and refresh the list.</p>`);
  }
});
app.get('/api/w/mail/message/:id/attachment/:aid', async (req, res) => {
  try { const r = await W.attachment(req.s.tokens.access_token, req.params.id, req.params.aid);
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': r.headers.get('content-disposition') || 'attachment', 'X-Content-Type-Options': 'nosniff' });
    Readable.fromWeb(r.body).pipe(res);
  } catch (e) { res.status(e.status || 502).send('Could not download.'); }
});
app.get('/api/w/mail/message/:id/assist', W_(async (t, r) => {   // kept per person and message (assistcache.js)
  const rulesOnly = !(await planOf(r)).features.includes('assistant');
  const who = String(r.s.user?.email || '').toLowerCase(), k = who && `${who}|${r.params.id}|${rulesOnly ? 'r' : 'a'}`, hit = k && AssistCache.get(k);
  if (hit) return hit;
  return summaryOnce(k, t, r.params.id, rulesOnly);
}));
app.post('/api/w/mail/bulk', jsonBody, W_((t, r) => W.bulk(t, r.body || {})));
app.post('/api/w/mail/box/:id/read-all', W_((t, r) => W.readAll(t, r.params.id)));
app.post('/api/w/mail/message/:id/flags', jsonBody, W_((t, r) => W.flag(t, r.params.id, r.body || {})));
app.post('/api/w/mail/message/:id/move', jsonBody, W_((t, r) => W.move(t, r.params.id, r.body?.box)));
app.post('/api/w/mail/folders', jsonBody, W_((t, r) => W.createBox(t, r.body?.name, r.body?.parent)));
app.post('/api/w/mail/folders/:id/rename', jsonBody, W_((t, r) => W.renameBox(t, r.params.id, r.body?.name)));
app.delete('/api/w/mail/folders/:id', W_((t, r) => W.deleteBox(t, r.params.id)));
app.get('/api/w/mail/labels', W_((t) => W.labels(t)));
app.get('/api/w/mail/sort', W_((t) => W.sortGet(t)));
app.post('/api/w/mail/sort', jsonBody, W_((t, r) => W.sortSet(t, r.body || {})));
app.post('/api/w/mail/sort/learn', jsonBody, W_((t, r) => W.sortLearn(t, r.body || {})));
app.get('/api/w/mail/ooo', W_((t) => W.ooo(t)));
// bring old email from Gmail / Yahoo / Zoho / GoDaddy / iCloud / IMAP (importer service)
const importLimit = new Map();
// when an import finishes, refresh the folder list once so the imported folders show right away
const importSynced = new Map();
app.get('/api/w/import', async (req, res) => {
  const st = await Importer.status(req.s.user.email);
  const k = `${req.s.user.email}:${st.finished}`;
  if (st.state === 'done' && st.finished && !importSynced.has(k)) {
    importSynced.set(k, 1); if (importSynced.size > 5000) importSynced.clear();
    await W.boxes(req.s.tokens.access_token, { force: true }).catch((e) => console.warn('import sync', e.message));
  }
  res.set('Cache-Control', 'no-store').json({ ...st, providers: Importer.providers() });
});
app.post('/api/w/import', jsonBody, async (req, res) => {
  const k = req.s.user.email, now = Date.now(), hits = (importLimit.get(k) || []).filter((x) => now - x < 15 * 60e3);
  if (hits.length >= 8) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
  importLimit.set(k, [...hits, now]);
  try { res.json(await Importer.start(req.s.user, req.body || {})); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not start the import. Try again.' }); if (!e.status) console.error('import', e); }
});
app.post('/api/w/import/cancel', async (req, res) => res.json(await Importer.cancel(req.s.user.email)));
app.post('/api/w/import/clear', async (req, res) => res.json(await Importer.clear(req.s.user.email)));
app.post('/api/w/mail/ooo', jsonBody, W_((t, r) => W.setOoo(t, r.body || {})));
app.post('/api/w/mail/message/:id/snooze', jsonBody, W_((t, r) => r.body?.until ? W.snooze(t, r.params.id, r.body.until) : W.unsnooze(t, r.params.id)));
app.get('/api/w/mail/settings', async (req, res) => {
  const brand = await Brands.byEmail(req.s.user.email);
  const pr = await Prefs.get(req.s.user.email);
  res.set('Cache-Control', 'no-store').json({ ...Prefs.resolve(pr, brand, req.s.user), companyName: brand?.name || '', timezone: pr.timezone || '', hour12: pr.hour12 === true, companyTz: W.validTz(brand?.timezone) || W.validTz(env.WORKSPACE_TIMEZONE) || 'Asia/Dubai' });
});
app.post('/api/w/mail/settings', jsonBody, async (req, res) => {
  const patch = {};
  if (typeof req.body?.signature === 'string') patch.signature = Prefs.clean(req.body.signature);
  if (typeof req.body?.sigOn === 'boolean') patch.sigOn = req.body.sigOn;
  if (typeof req.body?.hour12 === 'boolean') patch.hour12 = req.body.hour12; // time format: 12-hour (AM/PM) or 24-hour
  // personal time zone: '' = follow the company's
  if (typeof req.body?.timezone === 'string') { const z = req.body.timezone ? W.validTz(req.body.timezone) : ''; if (z === null) return res.status(400).json({ error: 'Pick a time zone from the list' }); patch.timezone = z; }
  await Prefs.set(req.s.user.email, patch);
  const brand = await Brands.byEmail(req.s.user.email);
  const pr = await Prefs.get(req.s.user.email);
  res.json({ ...Prefs.resolve(pr, brand, req.s.user), timezone: pr.timezone || '', hour12: pr.hour12 === true, companyTz: W.validTz(brand?.timezone) || W.validTz(env.WORKSPACE_TIMEZONE) || 'Asia/Dubai' });
});
// which inbox tabs (besides Primary) also give new-mail alerts and background AI summaries: per person
const ALERT_TABS = ['transactions', 'updates', 'promotions', 'social'];
const tabList = (v) => [...new Set([].concat(v || []).map(String).filter((x) => ALERT_TABS.includes(x)))];
app.get('/api/w/mail/tabprefs', async (req, res) => { const p = await Prefs.get(req.s.user.email); res.set('Cache-Control', 'no-store').json({ alert: tabList(p.alertTabs), summary: tabList(p.summaryTabs) }); });
app.post('/api/w/mail/tabprefs', jsonBody, async (req, res) => {
  const patch = {}; if (req.body?.alert) patch.alertTabs = tabList(req.body.alert); if (req.body?.summary) patch.summaryTabs = tabList(req.body.summary);
  const p = await Prefs.set(req.s.user.email, patch); Live.prefsChanged(req.s.user.email);
  res.json({ alert: tabList(p.alertTabs), summary: tabList(p.summaryTabs) });
});
app.get('/api/w/security', async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json({ ...(await Admin.mySecurity(req.s.user.email)), account: LINKS.account, signingIn: `${LINKS.account}account-security/signing-in`, setupUrl: '/auth/action?do=otp', passwordUrl: '/password' }); }
  catch (e) { res.status(502).json({ error: 'Could not read your sign-in settings' }); }
});
app.post('/api/w/mail/labels', jsonBody, W_((t, r) => W.createLabel(t, r.body?.name, r.body?.color)));
app.post('/api/w/mail/message/:id/label', jsonBody, W_((t, r) => W.setLabel(t, r.params.id, r.body?.label, r.body?.on !== false)));
app.delete('/api/w/mail/message/:id', W_((t, r) => W.remove(t, r.params.id)));
app.post('/api/w/mail/send', jsonBody, W_(async (t, r) => {
  const out = await W.send(t, r.body || {}); W.sentChanged(t);   // the new reply counts in its conversation at once
  // "Remind me if no reply in N days" (optional): only after the email really went out
  if (r.body?.followUpDays) await Followup.add(r.s.user.email, { to: [].concat(r.body.to || []), subject: r.body.subject, days: r.body.followUpDays }).catch(() => {});
  return out;
}));
// saved replies (templates) and follow-up reminders, per person
app.get('/api/w/mail/templates', async (req, res) => res.json((await Prefs.get(req.s.user.email)).templates || []));
app.put('/api/w/mail/templates', jsonBody, async (req, res) => {
  const list = (Array.isArray(req.body?.templates) ? req.body.templates : []).slice(0, 40).map((x) => ({ id: String(x.id || Math.random().toString(36).slice(2, 10)).slice(0, 20),
    name: String(x.name || '').trim().slice(0, 80), subject: String(x.subject || '').replace(/[\r\n]/g, ' ').slice(0, 300), body: String(x.body || '').slice(0, 20000) })).filter((x) => x.name && x.body);
  await Prefs.set(req.s.user.email, { templates: list }); res.json(list);
});
app.get('/api/w/mail/followups', async (req, res) => res.json(await Followup.list(req.s.user.email)));
app.delete('/api/w/mail/followups/:id', async (req, res) => { await Followup.remove(req.s.user.email, String(req.params.id)); res.json({ ok: true }); });
app.post('/api/w/mail/attach', express.raw({ type: () => true, limit: '25mb' }), W_((t, r) => {
  if (!Buffer.isBuffer(r.body) || !r.body.length) throw Object.assign(new Error('Empty file'), { status: 400 });
  return W.attach(t, r.query.name, r.body, r.get('content-type'));
}));
app.post('/api/w/mail/draft', jsonBody, needs('assistant', 'The writing assistant is part of the Pro plan.'), W_(async (t, r) => {
  const b = r.body || {}; let original = '', from = '', subject = '';
  if (b.replyTo) { const m = await W.message(t, b.replyTo); original = m.text; from = m.from.name; subject = m.subject; }
  const text = await AI.draft({ instruction: b.instruction || 'A short, polite reply', original, from, subject, me: r.s.user.name });
  if (text == null) { const e = new Error('The writing assistant is not switched on for this workspace yet.'); e.status = 400; throw e; }
  return { text };
}));
// calendar
app.get('/api/w/cal/calendars', W_((t, r) => NC.calendars(t, uid(r))));
app.get('/api/w/cal/events', W_((t, r) => {
  const from = Number(r.query.from), to = Number(r.query.to);
  if (!(from > 0) || !(to > from) || to - from > 62 * 864e5) { const e = new Error('Bad range'); e.status = 400; throw e; }
  return NC.agenda(t, uid(r), from, to);
}));
app.post('/api/w/cal/events', jsonBody, W_((t, r) => W.createEvent(t, r.s.user, r.body || {})));
app.post('/api/w/cal/delete', jsonBody, W_((t, r) => W.deleteEvent(t, r.s.user, r.body?.href)));
// files
app.get('/api/w/files/list', W_((t, r) => W.list(t, uid(r), r.query.path)));
app.get('/api/w/files/search', W_((t, r) => W.search(t, uid(r), r.query.q)));
app.get('/api/w/files/storage', W_((t, r) => NC.storage(t, uid(r))));
app.get('/api/w/files/recent', W_((t, r) => NC.recentFiles(t, uid(r), 12)));
app.get('/api/w/files/download', async (req, res) => {
  try { const r = await W.download(req.s.tokens.access_token, uid(req), req.query.path);
    const name = String(req.query.path || 'file').split('/').pop().replace(/["\\\r\n]/g, '_');
    const inline = req.query.inline === '1' && /^(image\/(png|jpe?g|gif|webp)|application\/pdf|video\/mp4|audio\/(mpeg|mp4|ogg)|text\/plain)/.test(r.headers.get('content-type') || '');
    res.set({ 'Content-Type': inline ? r.headers.get('content-type') : 'application/octet-stream', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox", ...(r.headers.get('content-length') ? { 'Content-Length': r.headers.get('content-length') } : {}) });
    if (inline) res.set('X-Frame-Options', 'SAMEORIGIN');
    Readable.fromWeb(r.body).pipe(res);
  } catch (e) { res.status(e.status || 502).send('Could not download.'); }
});
app.put('/api/w/files/upload', async (req, res) => {
  if (req.get('x-gh') !== '1') return res.status(403).json({ error: 'Bad request' });
  const len = Number(req.get('content-length') || 0);
  if (len > 2 * 1024 ** 3) return res.status(413).json({ error: 'Files up to 2 GB' });
  try { await W.upload(req.s.tokens.access_token, uid(req), req.query.path, Readable.toWeb(req), len); res.json({ ok: true }); }
  catch (e) { res.status(/507/.test(e.message) ? 507 : 502).json({ error: /507/.test(e.message) ? 'Your storage is full' : 'Upload failed. Try again.' }); }
});
app.get('/api/w/notes', W_((t, r) => W.notes(t, uid(r))));
app.get('/api/w/notes/one', W_((t, r) => W.note(t, uid(r), r.query.path)));
app.post('/api/w/notes', jsonBody, W_((t, r) => W.saveNote(t, uid(r), r.body)));
app.post('/api/w/notes/delete', jsonBody, W_((t, r) => W.deleteNote(t, uid(r), r.body?.path)));
app.post('/api/w/files/mkdir', jsonBody, W_((t, r) => W.mkdir(t, uid(r), r.body?.path)));
app.post('/api/w/files/delete', jsonBody, W_((t, r) => W.del(t, uid(r), r.body?.path)));
app.post('/api/w/files/rename', jsonBody, W_((t, r) => W.rename(t, uid(r), r.body?.from, r.body?.to)));
app.get('/api/w/files/shares', W_((t) => W.shares(t)));
app.post('/api/w/files/share', jsonBody, W_((t, r) => W.share(t, r.body || {})));
app.post('/api/w/files/unshare', jsonBody, W_((t, r) => W.unshare(t, r.body?.id)));
// chat
app.get('/api/w/chat', W_((t) => W.rooms(t)));
app.get('/api/w/chat/:token/seen', W_((t, r) => W.seen(t, r.params.token)));
// QR code (PNG) for links people share in the app, e.g. "scan to get the Workspace app" when inviting a colleague
app.get('/api/w/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 500); if (!/^https:\/\//.test(text)) return res.status(400).json({ error: 'Bad link' });
  try { const { default: QR } = await import('qrcode'); res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' }).send(await QR.toBuffer(text, { width: 480, margin: 1, errorCorrectionLevel: 'M' })); }
  catch { res.status(500).end(); }
});
app.get('/api/w/search', W_((t, r) => W.everything(t, String(r.query.q || ''))));
// "Answer" card above search results (assistant plan only): reads the top three emails, then asks the assistant
// Daily briefing for the phone (and web): unread mail, chats with unread messages, today's meetings, and an AI read of them
// Next steps from meetings recorded with AI notes in the last 36 hours (the transcriber's notes.next_steps)
async function meetingSteps(email) {
  const cut = Date.now() - 36 * 3600e3;
  const recs = (await W.recordings(email)).filter((r) => r.at > cut && r.kind !== 'video').slice(0, 3);
  const out = [];
  for (const r of recs) {
    const x = await W.recording(email, r.file).catch(() => null);
    for (const n of x?.notes?.next_steps || []) out.push({ meeting: x.title, file: r.file, task: String(n.task || ''), owner: String(n.owner || ''), due: String(n.due || '') });
  }
  return out.filter((n) => n.task).slice(0, 8);
}
// Meeting prep (the "in 10 minutes" notification opens this): the event, recent email and chats with the people in it, and a short AI note
app.get('/api/w/prep', async (req, res) => {
  const { tokens, user } = req.s, t = tokens.access_token, now = Date.now();
  const uid = String(req.query.uid || ''), at = Number(req.query.start || 0);
  const events = await settle(NC.agenda(t, user.id, now - 3 * 3600e3, now + 2 * 86_400_000)) || [];
  const e = events.find((x) => x.uid === uid && (!at || Math.abs(x.start - at) < 60e3)) || events.find((x) => x.uid === uid);
  if (!e) return res.status(404).json({ error: 'This meeting is no longer on your calendar.' });
  const me = user.email.toLowerCase(), people = [...new Set([e.organizer, ...(e.attendees || [])].filter((x) => x && x !== me))];
  const locals = people.map((p) => p.split('@')[0]);
  const [mail, rooms] = await Promise.all([settle(NC.mail(t, 40)), settle(W.rooms(t))]);
  const related = (mail?.messages || []).filter((m) => people.includes(String(m.fromEmail || '').toLowerCase())).slice(0, 5);
  const chats = (rooms || []).filter((r) => r.type === 'person' && (people.includes(String(r.other).toLowerCase()) || locals.includes(String(r.other).toLowerCase()))).slice(0, 4);
  let note = null;
  if (AI.enabled() && Brands.can(await Brands.byEmail(user.email), 'assistant') && (related.length || chats.length || e.description)) {
    note = await AI.prepMeeting({ title: e.title, description: e.description, mail: related, chats }).catch((er) => (console.warn('prep', er.message), null));
  }
  res.set('Cache-Control', 'no-store').json({ event: { title: e.title, start: e.start, end: e.end, meet: e.meet || '', location: e.location || '', uid: e.uid }, people, mail: related, mailboxId: mail?.mailboxId, chats, note });
});
// Booking page settings (the owner)
app.get('/api/w/booking', W_(async (_t, r) => Booking.view(await Booking.mine(r.s.user.email), await companyBase(r.s.user.email)) || { connected: false, start: `${APP_URL}/auth/booking` }));
app.put('/api/w/booking', jsonBody, W_(async (_t, r) => Booking.view(await Booking.update(r.s.user.email, r.body || {}), await companyBase(r.s.user.email))));
app.delete('/api/w/booking', W_(async (_t, r) => { await Booking.disconnect(r.s.user.email); return { ok: true }; }));
const nowIn = (tz) => `${new Date().toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz })} (${tz})`;
const plainText = (x) => String(x || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*]\s+/gm, '• ').replace(/`([^`]+)`/g, '$1');
app.get('/api/w/briefing', async (req, res) => {
  const { tokens, user } = req.s, t = tokens.access_token, now = Date.now();
  const tz = /^[A-Za-z_]+\/[A-Za-z_]+$/.test(req.query.tz || '') ? req.query.tz : 'Asia/Dubai';
  const dayStart = startOfDay(now, tz);
  const evening = req.query.mode === 'evening';
  const [mail, events, rooms, steps] = await Promise.all([settle(NC.mail(t, 20)), settle(NC.agenda(t, user.id, dayStart, dayStart + 2 * 86_400_000)), settle(W.rooms(t)), settle(meetingSteps(user.email))]);
  const unread = (mail?.messages || []).filter((m) => m.unread).slice(0, 8);
  const chats = (rooms || []).filter((r) => r.unread).slice(0, 6);
  // the morning briefing shows what is left today; the evening wrap-up shows tomorrow
  const today = (events || []).filter((e) => !e.allDay && (evening ? e.start >= dayStart + 86_400_000 : e.end > now && e.start < dayStart + 86_400_000)).slice(0, 6);
  const time = (x) => new Date(x).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
  let ai = null;
  if (AI.enabled() && Brands.can(await Brands.byEmail(user.email), 'assistant')) {
    ai = await AI.dailyBriefing({ lang: (await Prefs.get(user.email).catch(() => ({}))).lang, evening, now: nowIn(tz), name: user.name || user.email, mail: unread, chats, steps: steps || [], events: today.map((e) => ({ ...e, time: time(e.start) })) }).catch((e) => (console.warn('briefing', e.message), null));
    if (ai) ai = { summary: plainText(ai.summary), actions: (ai.actions || []).map(plainText) };
  }
  res.set('Cache-Control', 'no-store').json({ now, mode: evening ? 'evening' : 'morning', mailboxId: mail?.mailboxId, name: (user.name || '').split(' ')[0] || '', ai, points: briefing({ mail, events, now }),
    unreadTotal: mail?.unread || 0, mail: unread, chats, steps: steps || [], events: today.map((e) => ({ ...e, time: time(e.start) })) });
});
// Follow-up questions in the briefing ("What needs my reply today?"): answered from today's unread mail (with text), chats and meetings
app.post('/api/w/briefing/ask', jsonBody, needs('assistant', 'The assistant is part of the Business and Pro plans.'), async (req, res) => {
  const q = String(req.body?.q || '').trim().slice(0, 400); if (q.length < 2) return res.status(400).json({ error: 'Ask a question' });
  if (!AI.enabled()) return res.json({ answer: 'The assistant is not switched on for this workspace yet.' });
  const { tokens, user } = req.s, t = tokens.access_token, now = Date.now();
  const tz = /^[A-Za-z_]+\/[A-Za-z_]+$/.test(req.body?.tz || '') ? req.body.tz : 'Asia/Dubai'; const dayStart = startOfDay(now, tz);
  const [mail, events, rooms, steps] = await Promise.all([settle(NC.mail(t, 20)), settle(NC.agenda(t, user.id, dayStart, dayStart + 7 * 86_400_000)), settle(W.rooms(t)), settle(meetingSteps(user.email))]);
  const unread = (mail?.messages || []).filter((m) => m.unread).slice(0, 6);
  const bodies = await Promise.all(unread.slice(0, 4).map((m) => W.message(t, m.id).then((x) => `Email from ${m.from} "${m.subject}":\n${String(x.text || '').slice(0, 2500)}`).catch(() => `Email from ${m.from} "${m.subject}": ${m.preview || ''}`)));
  const ctx = [...bodies, ...unread.slice(4).map((m) => `Email from ${m.from} "${m.subject}": ${m.preview || ''}`),
    ...(rooms || []).filter((r) => r.unread).slice(0, 6).map((r) => `Chat ${r.name} (${r.unread} unread)${r.last ? `: ${r.last.who}: ${r.last.text}` : ''}`),
    ...(steps || []).map((n) => `Next step agreed in the meeting "${n.meeting}": ${[n.owner, n.task, n.due && `by ${n.due}`].filter(Boolean).join(' — ')}`),
    ...(events || []).filter((e) => !e.allDay).slice(0, 12).map((e) => `Meeting "${e.title}" ${new Date(e.start).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz })}–${new Date(e.end).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz })}${e.meet ? ' (online)' : ''} — ${e.end <= now ? 'finished' : e.start <= now ? 'happening now' : 'upcoming'}`)].join('\n\n');
  const history = (Array.isArray(req.body?.history) ? req.body.history : []).slice(-6).map((h) => `${h.role === 'me' ? 'User' : 'Assistant'}: ${String(h.text || '').slice(0, 800)}`).join('\n');
  const answer = await AI.askDay({ lang: (await Prefs.get(user.email).catch(() => ({}))).lang, question: q, context: ctx, history, name: user.name || '', now: nowIn(tz) }).catch((e) => (console.warn('brief ask', e.message), null));
  res.set('Cache-Control', 'no-store').json({ answer: plainText(answer) || 'I could not answer that right now. Try again in a moment.' });
});
app.get('/api/w/search/answer', needs('assistant', 'Answers in search are part of the Pro plan.'), W_(async (t, r) => {
  const q = String(r.query.q || '').trim().slice(0, 300); if (q.length < 3 || !AI.enabled()) return { answer: null };
  const res = await W.everything(t, q);
  const mails = await Promise.all(res.mail.slice(0, 3).map((m) => W.message(t, m.id).then((x) => `Email "${x.subject}" from ${x.from?.name || ''} (${new Date(x.date || Date.now()).toDateString()}):\n${String(x.text || '').slice(0, 4000)}`).catch(() => `Email: ${m.title} — ${m.sub}`)));
  const rest = [...res.chat.map((c) => `Chat: ${c.title} — ${c.sub}`), ...res.files.map((f) => `File: ${f.title} (${f.path})`), ...res.people.map((p) => `Person: ${p.title} — ${p.sub}`)];
  const answer = await AI.answerSearch({ question: q, context: [...mails, ...rest].join('\n\n') }).catch(() => null);
  return { answer: answer || null };
}));
app.get('/api/w/chat/:token', W_((t, r) => W.chat(t, r.params.token, r.query.after)));
app.post('/api/w/chat/:token', jsonBody, W_((t, r) => W.post(t, r.params.token, r.body?.text, r.body?.replyTo)));
app.post('/api/w/chat/:token/file', jsonBody, W_((t, r) => W.chatFile(t, r.params.token, r.body?.path, r.body?.caption)));
// "Video call" in a chat: post the link and ring the others' phones. Only links to our own meeting server.
const rings = new Map(); setInterval(() => { const cut = Date.now() - 3600e3; for (const [k, v] of rings) { const x = v.filter((t) => t > cut); if (x.length) rings.set(k, x); else rings.delete(k); } }, 600e3).unref();
app.post('/api/w/chat/:token/call', jsonBody, W_(async (t, r) => {
  // no ringing storms: one ring per chat every 20 s, 20 an hour per person
  const who = String(r.s.user.email), hist = rings.get(who) || [], now = Date.now();
  if (hist.filter((x) => x > now - 3600e3).length >= 20 || (rings.get(`${who}:${r.params.token}`) || [0])[0] > now - 20e3) { const e = new Error('You just rang. Wait a few seconds.'); e.status = 429; throw e; }
  rings.set(who, [...hist, now]); rings.set(`${who}:${r.params.token}`, [now]);
  const link = String(r.body?.link || ''); const coLink = /^https:\/\/([a-z0-9.-]+)\/meet\/[a-z0-9-]{6,40}$/.exec(link);   // a company's own address, only if it is registered
  if (!new RegExp(`^${MEET_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[a-z0-9-]{6,40}$`).test(link) && !(coLink && await Brands.byHost(coLink[1]).catch(() => null))) { const e = new Error('Bad meeting link'); e.status = 400; throw e; }
  await W.post(t, r.params.token, `Join my video call: ${link}`);
  return Push.ring(t, r.params.token, link, r.s.user);
}));
app.post('/api/w/chat/:token/react', jsonBody, W_((t, r) => W.react(t, r.params.token, r.body?.id, r.body?.emoji, r.body?.on)));
app.post('/api/w/chat-new', jsonBody, W_((t, r) => W.openRoom(t, r.body || {})));
// people
// your own picture: upload a photo or selfie, pick a ready-made avatar, or remove it (everyone who gets your mail sees it)
app.get('/api/w/me/avatar', W_(async (t, r) => { const m = await Avatar.own(r.s.user.email); const b = await Brands.byEmail(r.s.user.email); return { kind: m?.own || 'none', preset: m?.preset ?? null, at: m?.at || 0, presets: Avatar.presets(), company: b?.logo ? { name: b.name } : null }; }));
app.post('/api/w/me/avatar', express.raw({ type: () => true, limit: '3mb' }), W_(async (t, r) => { await Avatar.setOwn(r.s.user.email, r.body); console.log('avatar: photo set by', r.s.user.email, 'from', r.get('user-agent')?.slice(0, 60)); return { ok: true }; }));
app.post('/api/w/me/avatar/preset', jsonBody, W_(async (t, r) => { if (r.body?.company) { if (!(await Brands.logoFile(await Brands.byEmail(r.s.user.email)))) throw Object.assign(new Error('Your company has no logo yet. A company admin adds it in Admin → Logo and colours.'), { status: 400 }); await Avatar.setCompany(r.s.user.email); } else await Avatar.setPreset(r.s.user.email, r.body?.n); console.log('avatar:', r.body?.company ? 'company logo' : `avatar ${r.body?.n}`, 'set by', r.s.user.email, 'from', r.get('user-agent')?.slice(0, 60)); return { ok: true }; }));
Avatar.useCompanyLogo(async (email) => { const f = await Brands.logoFile(await Brands.byEmail(email)); if (!f?.type) return null; const { readFile } = await import('node:fs/promises'); return { buf: await readFile(f.path), type: f.type }; });
app.delete('/api/w/me/avatar', W_(async (t, r) => { await Avatar.removeOwn(r.s.user.email); console.log('avatar: removed by', r.s.user.email, 'from', r.get('user-agent')?.slice(0, 60)); return { ok: true }; }));
// sender pictures (Gravatar photo, verified brand logo, company site icon); 404 = show the coloured letters
app.get('/api/w/avatar', async (req, res) => {
  if (!req.s?.user) return res.status(401).end();
  const img = await Avatar.avatar(req.query.e).catch(() => null);
  if (!img) return res.status(404).set('Cache-Control', 'private, max-age=60').end();   // short: a picture set later shows within a minute
  // your own picture can change at any time: the browser checks back every time (304 when unchanged), so a new picture shows at once everywhere
  const etag = img.own ? `"own-${img.own}-${img.preset ?? ''}-${img.at || 0}"` : null;
  if (etag && req.get('if-none-match') === etag) return res.status(304).set({ ETag: etag, 'Cache-Control': 'private, no-cache' }).end();
  if (etag) res.set('ETag', etag);
  res.set({ 'Content-Type': img.type, 'Cache-Control': img.own ? 'private, no-cache' : 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:", 'Content-Disposition': 'inline' }).send(img.buf);
});
app.get('/api/w/people', W_(async (t, r) => { const b = (await Brands.byEmail(r.s.user.email)); return W.people(t, uid(r), b?.domains || [String(r.s.user.email).split('@')[1]]); }));
app.post('/api/w/people', jsonBody, W_((t, r) => W.saveContact(t, uid(r), r.body || {})));
// bring your old calendar and contacts: an .ics / .vcf file exported from Google, Outlook or Apple (sent as text)
const fileText = express.text({ type: () => true, limit: '15mb' });
app.post('/api/w/import/calendar', fileText, W_((t, r) => W.importCalendar(t, { ...r.s.user, id: uid(r) }, r.body)));
app.post('/api/w/import/contacts', fileText, W_((t, r) => W.importContacts(t, uid(r), r.body)));
app.post('/api/w/people/delete', jsonBody, W_((t, r) => W.deleteContact(t, uid(r), r.body?.href)));
// recordings
const videoOk = async (r) => (await planOf(r)).features.includes('recordings');
// without call recording (Business) the list holds AI notes only: video-only recordings are left out
app.get('/api/w/rec', W_(async (_t, r) => { const list = await W.recordings(r.s.user.email); return (await videoOk(r)) ? list : list.filter((x) => x.kind !== 'video'); }));
app.get('/api/w/rec/:file', W_((_t, r) => W.recording(r.s.user.email, r.params.file)));
// who attended a meeting (shown with its recording): only for people who were in it or hosted it
app.get('/api/w/attendance', async (req, res) => res.set('Cache-Control', 'no-store').json(await Attendance.find(req.query.room, Number(req.query.at) || 0, req.s.user.email).catch(() => null)));
app.post('/api/w/rec/:file/ask', jsonBody, W_(async (_t, r) => { const x = await W.recording(r.s.user.email, r.params.file);
  return { answer: await AI.askMeeting({ title: x.title, transcript: x.transcript, question: String(r.body?.q || '').slice(0, 500) }) }; }));
// meeting notes as a Word document: download, or save a copy to the person's Files (Meeting notes folder)
const docName = (t) => `Meeting notes - ${String(t || 'Meeting').replace(/[^\w .,()-]+/g, '').trim().slice(0, 80) || 'Meeting'}.docx`;
app.get('/api/w/rec/:file/doc', async (req, res) => {
  try {
    const x = await W.recording(req.s.user.email, req.params.file); if (!x.doc) return res.status(404).send('Not ready yet');
    if (W.Store.s3on) return res.set('Cache-Control', 'no-store').redirect(302, await W.Store.link(W.notesDocName(req.params.file), { download: docName(x.title) }));
    res.set('Cache-Control', 'no-store').download(W.notesDocPath(req.params.file), docName(x.title));
  } catch (e) { res.status(e.status || 404).send('Not found'); }
});
app.post('/api/w/rec/:file/save', jsonBody, needs('files', 'Files are part of the Business and Pro plans.'), W_(async (t, r) => {
  const x = await W.recording(r.s.user.email, r.params.file); if (!x.doc) { const e = new Error('The notes document is not ready yet.'); e.status = 409; throw e; }
  const buf = await W.Store.read(W.notesDocName(r.params.file)); if (!buf) { const e = new Error('The notes document is not ready yet.'); e.status = 409; throw e; }
  await W.mkdir(t, uid(r), '/Meeting notes').catch(() => {});
  const path = `/Meeting notes/${docName(x.title).replace(/\.docx$/, '')} ${new Date(x.at).toISOString().slice(0, 10)}.docx`;
  await W.upload(t, uid(r), path, buf, buf.length);
  return { ok: true, path };
}));
app.get('/api/w/rec/:file/video', async (req, res, next) => (await videoOk(req)) ? next() : res.status(403).json({ error: 'Call recording is part of the Pro plan.' }));
app.get('/api/w/rec/:file/video', async (req, res) => {
  try {
    await W.recording(req.s.user.email, req.params.file);
    await streamRecording(req, res, req.params.file);
  } catch (e) { res.status(e.status || 404).send('Not found'); }
});
// delete a recording for everyone who received it (and its share link), right away
app.post('/api/w/rec/:file/delete', jsonBody, W_(async (_t, r) => { const out = await W.deleteRecording(r.s.user.email, r.params.file); await RecShare.remove(r.params.file); return out; }));
// public share link (anyone who received the recording can turn it on/off)
app.get('/api/w/rec/:file/share', W_(async (_t, r) => { await W.recording(r.s.user.email, r.params.file); const x = await RecShare.forFile(r.params.file);
  return { on: !!x, url: x ? `${await baseUrl(r)}/r/${x.token}` : null }; }));
app.post('/api/w/rec/:file/share', jsonBody, W_(async (_t, r) => { await W.recording(r.s.user.email, r.params.file);
  if (r.body?.on === false) { await RecShare.remove(r.params.file); return { on: false, url: null }; }
  const x = await RecShare.create(r.params.file, r.s.user.email); return { on: true, url: `${await baseUrl(r)}/r/${x.token}` }; }));

// ---------- company admin ----------
app.use('/api/admin', (req, res, next) => (req.method !== 'GET' && req.get('x-gh') !== '1') ? res.status(403).json({ error: 'Bad request' }) : next());
app.use('/api/admin', express.json({ limit: '32kb' }));
const A = (fn, needCompany = true) => async (req, res) => {
  try { const ctx = await Admin.context(req.s.user, req.query.company);
    if (needCompany && !ctx.b) return res.status(400).json({ error: 'Choose a company first' });
    res.set('Cache-Control', 'no-store').json(await fn(ctx, req)); }
  catch (e) { if (!e.status) console.error('admin', e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong. Try again.', code: e.code }); }
};
const em = (req) => String(req.params.email || '').toLowerCase();
app.get('/api/admin/overview', A((c) => Admin.overview(c)));
// moving the company from Google / Microsoft / another host: the admin starts each person's mail copy (importer service)
app.get('/api/admin/move', A(async (c) => ({ providers: Importer.providers(), people: await Promise.all((await Admin.users(c)).map(async (u) => ({ email: u.email, name: u.name, import: await Importer.status(u.email) }))) })));
app.post('/api/admin/move/start', A(async (c, r) => { const email = String(r.body?.for || '').toLowerCase(); if (!(await Admin.users(c)).some((u) => u.email === email)) throw Object.assign(new Error('That person is not in your company'), { status: 400 });
  return Importer.start({ email }, r.body || {}); }));
app.post('/api/admin/move/cancel', A(async (c, r) => { const email = String(r.body?.for || '').toLowerCase(); if (!(await Admin.users(c)).some((u) => u.email === email)) throw Object.assign(new Error('That person is not in your company'), { status: 400 }); return Importer.cancel(email); }));
app.post('/api/admin/move/help', A(async (c, r) => {
  const to = env.SUPPORT_EMAIL || 'support@globalhostia.com', from = String(r.body?.from || '').slice(0, 60), note = String(r.body?.note || '').slice(0, 2000);
  await W.send(r.s.tokens.access_token, { to, cc: '', bcc: '', subject: `Move to Workspace: ${c.b.name} (${c.b.domains.join(', ')})`,
    text: `${c.who} asked GlobalHostia to move their company to Workspace.\n\nCompany: ${c.b.name} (${c.b.slug})\nDomains: ${c.b.domains.join(', ')}\nMoving from: ${from || '-'}\nUsers: ${c.b.plan?.mailboxes || '-'}\n\n${note}\n\nReply to ${c.who}.` });
  return { ok: true };
}));
// plan, users and upgrades (billing at globalhostia.com); company admins only
app.get('/api/admin/billing', A(async (c, r) => Billing.status(c, (await Admin.overview(c)).mailboxes, r.query.fresh === '1')));
app.post('/api/admin/billing/seats', A((c, r) => Billing.buySeats(c, r.body?.add)));
app.post('/api/admin/billing/upgrade', A((c, r) => Billing.upgrade(c, r.body?.tier)));
app.get('/api/admin/users', A((c) => Admin.users(c)));
app.post('/api/admin/users', A((c, r) => Admin.createUser(c, r.body)));
app.post('/api/admin/users/:email/password', A((c, r) => Admin.resetPassword(c, em(r), { service: r.body?.service === true })));
app.post('/api/admin/users/:email/enabled', A((c, r) => Admin.setEnabled(c, em(r), !!r.body.enabled)));
app.post('/api/admin/users/:email/quota', A((c, r) => Admin.setQuota(c, em(r), r.body.gb)));
app.post('/api/admin/users/:email/aliases', A((c, r) => Admin.setAliases(c, em(r), r.body?.aliases)));
app.post('/api/admin/users/:email/admin', A((c, r) => Admin.setAdmin(c, em(r), !!r.body.on)));
app.delete('/api/admin/users/:email', A((c, r) => Admin.removeUser(c, em(r))));
app.get('/api/admin/backups', A((c) => Admin.backups(c)));
app.post('/api/admin/backups', A((c, r) => Admin.startBackup(c, r.body || {})));
app.post('/api/admin/backups/weekly', A((c, r) => Admin.setWeeklyBackup(c, !!r.body?.on)));
app.post('/api/admin/backups/:id/restore', A((c, r) => Admin.restoreBackup(c, r.params.id)));
app.get('/api/admin/backups/:id/download', async (req, res) => {   // the zip itself (streams; company admins only)
  try {
    const ctx = await Admin.context(req.s.user, req.query.company); if (!ctx.b) return res.status(400).send('Choose a company first');
    const f = await Admin.backupFile(ctx, req.params.id);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'no-store' });
    createReadStream(f.path).pipe(res);
  } catch (e) { res.status(e.status || 502).send(e.message || 'Download failed'); }
});
app.get('/api/admin/data', A((c) => Admin.dataRules(c)));
app.post('/api/admin/data/retention', A((c, r) => Admin.setRetention(c, r.body?.days)));
app.post('/api/admin/data/hold', A((c, r) => Admin.setHold(c, String(r.body?.email || '').toLowerCase(), !!r.body?.on)));
app.post('/api/admin/data/digest', A((c, r) => Admin.setDigest(c, !!r.body?.on)));
app.get('/api/admin/data/export', async (req, res, next) => {   // a whole mailbox as .mbox (streams; not JSON)
  try {
    const email = String(req.query.email || '').toLowerCase();
    const ctx = await Admin.context(req.s.user, req.query.company);   // throws 403 for anyone who is not this company's admin
    if (!ctx.b) return res.status(400).send('Choose a company first');
    await Admin.exportMailbox(ctx, email, res);
  } catch (e) { if (!res.headersSent) res.status(e.status || 502).send(e.message || 'Export failed'); else res.end(); }
});
app.get('/api/admin/quarantine', A((c) => Admin.quarantine(c)));
app.post('/api/admin/quarantine/release', A((c, r) => Admin.releaseJunk(c, String(r.body?.email || '').toLowerCase(), r.body?.uid, (email, sender) => W.sortLearnFor(email, sender, 'primary'))));
app.get('/api/admin/security', A((c) => Admin.security(c)));
// WhatsApp setup (company admin pastes the Meta keys; they are checked with Meta before saving and never sent back)
app.get('/api/admin/whatsapp', A((c) => WA.setupView(c.b.slug, APP_URL)));
app.post('/api/admin/whatsapp', jsonBody, A(async (c, r) => { const v = await WA.saveSetup(c.b.slug, r.body || {}); await Admin.note(c, 'connected WhatsApp Business'); return { ...v, ...(await WA.setupView(c.b.slug, APP_URL)) }; }));
app.post('/api/admin/whatsapp/remove', A(async (c) => { await WA.removeSetup(c.b.slug); await Admin.note(c, 'disconnected WhatsApp Business'); return WA.setupView(c.b.slug, APP_URL); }));
app.post('/api/admin/security/require2fa', A((c, r) => Admin.setRequire2fa(c, !!r.body?.on)));
app.post('/api/admin/security/reset2fa', A((c, r) => Admin.reset2fa(c, String(r.body?.email || '').toLowerCase())));
// ends what the portal itself holds for a person: web sign-ins, the AI connector link, signed-in phones (Keycloak's own
// sessions are ended by the caller); used by the admin's "Sign out everywhere" and by "This wasn't me"
async function endPortalSessions(email) {
  email = String(email || '').toLowerCase();
  for (const [sid, v] of sessions) if (String(v.user?.email || '').toLowerCase() === email) sessions.delete(sid);   // web
  await Link.dropLink(email).catch(() => {});                                                                        // AI connector
  for (const d of await Mobile.devicesOf(email).catch(() => [])) await Mobile.removeDevice(email, d.id, oidc).catch(() => {});   // phones
}
app.post('/api/admin/security/signout', A(async (c, r) => {
  const out = await Admin.signOutEverywhere(c, String(r.body?.email || '').toLowerCase());
  await endPortalSessions(out.email);
  return { ok: true };
}));
app.post('/api/w/password', express.json({ limit: '10kb' }), W_(async (_t, r) => Admin.changeOwnPassword(String(r.s.user.email || ''), r.body || {})));
app.get('/api/w/password', W_(async (_t, r) => ({ mustChange: await Admin.mustChange(String(r.s.user.email || '').toLowerCase()) })));
app.get('/api/admin/team', A((c) => Admin.team(c)));
app.post('/api/admin/team/inbox', A((c, r) => Admin.saveInbox(c, r.body)));
app.delete('/api/admin/team/inbox/:email', A((c, r) => Admin.removeInbox(c, em(r))));
app.post('/api/admin/team/calendar', A((c, r) => Admin.saveCalendar(c, r.body)));
app.delete('/api/admin/team/calendar/:id', A((c, r) => Admin.removeCalendar(c, String(r.params.id))));
app.get('/api/admin/lists', A((c) => Admin.lists(c)));
app.post('/api/admin/lists', A((c, r) => Admin.saveList(c, r.body)));
app.delete('/api/admin/lists/:email', A((c, r) => Admin.removeList(c, em(r))));
app.post('/api/admin/look', A((c, r) => Admin.saveLook(c, r.body)));
app.post('/api/admin/logo', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'], limit: '600kb' }), A((c, r) => Admin.saveLogo(c, r.get('content-type'), r.body)));
app.get('/api/admin/dns', A((c) => Admin.dns(c)));
app.post('/api/admin/dns/send', A((c, r) => Admin.sendDnsInstructions(c, r.s.tokens.access_token, r.body || {}, W.send)));
app.post('/api/admin/hosts', A((c, r) => Admin.addHost(c, r.body.host)));
app.delete('/api/admin/hosts/:host', A((c, r) => Admin.removeHost(c, String(r.params.host).toLowerCase())));
app.get('/api/admin/audit', A((c) => Admin.auditLog(c)));
app.get('/api/admin/audit.csv', async (req, res) => {   // the full activity log for audits (company admins only)
  try { const c = await Admin.context(req.s.user, req.query.company); if (!c?.b) return res.status(400).send('Choose a company first');   // context() allows company admins and GlobalHostia staff only
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? Date.parse(`${v}T00:00:00Z`) : 0);
    const from = day(req.query.from), to = req.query.to ? day(req.query.to) + 86_400_000 - 1 : Date.now();
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="activity-${c.b.slug}-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' })
      .send('\ufeff' + await Admin.auditCsv(c, from, to));
  } catch (e) { res.status(e.status || 500).send(e.message || 'Could not export'); } });
app.post('/api/admin/signature', A((c, r) => Admin.saveSignature(c, r.body)));
app.get('/api/admin/companies', A((c) => Admin.companies(c), false));
app.post('/api/admin/companies', A((c, r) => Admin.saveCompany(c, r.body), false));
app.post('/api/admin/companies/:slug/delete', A((c, r) => Admin.deleteCompany(c, r.params.slug, r.body?.confirm), false));
app.post('/api/admin/companies/:slug/logo', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'], limit: '600kb' }), A((c, r) => Admin.companyLogo(c, r.params.slug, r.get('content-type'), r.body), false));
app.get('/api/admin/me', A((c) => ({ super: c.isSuper, company: c.b ? { slug: c.b.slug, name: c.b.name, domains: c.b.domains, plan: c.b.plan, hosts: c.b.hosts || [], color: c.b.color, logo: Brands.publicView(c.b).logo, description: c.b.description || '', sampleDescription: Brands.sampleDescription(c.b.name), signature: c.b.signature || '', sigMode: c.b.sigMode || 'default', shareTemplate: c.b.shareTemplate || 'clean', updated: c.b.updated || 0, timezone: W.validTz(c.b.timezone) || W.validTz(env.WORKSPACE_TIMEZONE) || 'Asia/Dubai' } : null }), false));
app.get('/admin/reveal/:k', (req, res) => {             // temporary password from an AI admin action, shown once
  const r = Link.takeReveal(req.params.k, String(req.s.user.email || '').toLowerCase());
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Temporary password</title><link rel="stylesheet" href="/style.css"><script src="/theme.js"></script>
<body><main class="main" style="max-width:520px;margin:60px auto"><div class="panel" style="padding:22px">${r ? `<h1 style="font-size:19px;margin-bottom:8px">Temporary password for ${esc(r.email)}</h1><p class="dim">Give it to them privately. They choose their own password at first sign-in. This page works only once.</p><p style="font:700 22px ui-monospace,monospace;letter-spacing:.05em;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--field);user-select:all">${esc(r.password)}</p>`
    : '<h1 style="font-size:19px">This link has expired or was already used</h1><p class="dim">Reset the password again from Company admin.</p>'}<p><a class="btn" href="/admin">Company admin</a></p></div></main></body>`);
});
app.get('/password', (_req, res) => sendPage(res, 'password.html'));
app.get('/admin', (_req, res) => sendPage(res, 'admin.html'));

app.use(express.static('public', staticOptions));
for (const p of ['mail', 'calendar', 'files', 'recordings', 'people', 'settings', 'chat']) app.get(`/${p}`, (_req, res) => sendPage(res, `${p}.html`));
app.get(['/meet', '/meet/:code'], (req, res) => (!req.params.code || /^[a-z0-9-]{3,40}$/i.test(req.params.code) ? sendPage(res, 'meet.html') : res.redirect('/meet')));   // Meet inside the workspace
app.get(['/', '/home'], (_req, res) => sendPage(res, 'index.html'));
// weekly automatic company backups: Sunday 03:00 local time, for companies that turned them on
setInterval(async () => {
  const local = new Date(new Date().toLocaleString('en-US', { timeZone: env.TZ || 'Asia/Dubai' }));
  if (local.getDay() !== 0 || local.getHours() !== 3) return;
  const day = local.toISOString().slice(0, 10), stamp = `${env.DATA_DIR || '/data'}/backup-week`;
  try { if ((await readFile(stamp, 'utf8')).trim() === day) return; } catch {}
  await writeFile(stamp, day).catch(() => {});
  Admin.weeklyBackups().catch((e) => console.warn('weekly backups', e?.message || e));
}, 10 * 60_000).unref();
// security alerts for company admins: sign-ins from a new country, bursts of failed sign-ins (checked every 10 minutes)
setInterval(() => { Admin.loginWatch().catch((e) => console.warn('login watch', e?.message || e)); }, 10 * 60_000).unref();
// daily junk summary for company admins, around 07:00 local time (once a day; survives restarts through a stamp file)
setInterval(async () => {
  const now = new Date(), local = new Date(now.toLocaleString('en-US', { timeZone: env.TZ || 'Asia/Dubai' }));
  if (local.getHours() !== 7) return;
  const day = local.toISOString().slice(0, 10), stamp = `${env.DATA_DIR || '/data'}/digest-day`;
  try { if ((await readFile(stamp, 'utf8')).trim() === day) return; } catch {}
  await writeFile(stamp, day).catch(() => {});
  Admin.junkDigest(APP_URL).catch((e) => console.warn('junk digest', e?.message || e));
}, 10 * 60_000).unref();
// last resort: anything a route did not catch gets a clear answer (never a stack trace) and is logged
app.use((err, req, res, _next) => {
  console.error('[server-error]', req.method, req.path, err?.stack || err);
  if (res.headersSent) return;
  const status = err?.status || err?.statusCode || 500, msg = status === 413 ? 'That is too large to upload.' : status < 500 && err?.expose ? err.message : 'Something went wrong on our side. Try again in a moment.';
  if (req.path.startsWith('/api/')) res.status(status).json({ error: msg }); else res.status(status).type('text').send(msg);
});
const server = app.listen(Number(env.PORT || 3000), () => { console.log(`Workspace home on ${APP_URL}`); Billing.startLoop(); });
// live updates over one WebSocket per page/app: the web uses its session cookie (same site only), the phone its device token
// one AI request per email: opening an email while its background summary is still being written waits for that one
const summaryWork = new Map();
function summaryOnce(k, t, id, rulesOnly) {
  if (k && summaryWork.has(k)) return summaryWork.get(k);
  const p = (async () => { const v = await AI.summarizeMail(await W.message(t, id), rulesOnly); if (k && (v.ai || rulesOnly)) AssistCache.set(k, v); return v; })()
    .finally(() => { if (k) summaryWork.delete(k); });
  if (k) summaryWork.set(k, p);
  return p;
}
// new mail: prepare its summary in the background, so opening it shows the summary at once
const warmSummary = async (email, t, ids) => {
  const rulesOnly = !Brands.tierOf(await Brands.byEmail(email)).features.includes('assistant');
  for (const id of ids) { const k = `${email}|${id}|${rulesOnly ? 'r' : 'a'}`; if (AssistCache.get(k)) continue;
    await summaryOnce(k, t, id, rulesOnly).catch(() => null); }
};
Live.start({ server, W, newMail: warmSummary, prefs: (email) => Prefs.get(email).then((p) => ({ alert: tabList(p.alertTabs), summary: tabList(p.summaryTabs) })), auth: async (req) => {
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');   // header only: never a token in the address
  if (bearer.startsWith('ghm_')) {
    const s = await Mobile.session(bearer, oidc).catch(() => null); if (!s) return null;
    return { email: s.user.email, tok: async () => (await Mobile.session(bearer, oidc).catch(() => null))?.tokens.access_token || null };
  }
  const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) return null;   // a cookie only counts from this site's own pages
  const s = await session(req); if (!s) return null;
  return { email: s.user.email, tok: async () => (await session(req))?.tokens.access_token || null };
} });
server.requestTimeout = 300_000; server.headersTimeout = 65_000; server.keepAliveTimeout = 61_000;   // slow uploads still fit; idle sockets close after the proxy's
// a stray failed promise is logged, never takes everyone's session down
process.on('unhandledRejection', (e) => console.error('[unhandled]', e?.stack || e));
process.on('uncaughtException', (e) => { console.error('[uncaught]', e?.stack || e); setTimeout(() => process.exit(1), 200).unref(); }); // log, then exit: Docker (restart: unless-stopped) brings it back clean
// deploys: finish requests in flight (up to 10 s), then exit
const stop = () => { console.log('Shutting down'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000).unref(); };
process.once('SIGTERM', stop); process.once('SIGINT', stop);
Push.start(oidc);
Followup.start(oidc);
