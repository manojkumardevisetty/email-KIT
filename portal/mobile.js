// Mobile app sign-in (GlobalHostia Workspace for iPhone and Android).
// 1. The app opens /m/start in a secure browser sheet with its own PKCE challenge. The person signs in with the normal
//    workspace sign-in (offline_access); we keep the refresh token, encrypted, in /data/mobile (one file per device).
// 2. We send the browser back to the app (globalhostia-workspace://auth) with a one-time code. The app swaps the code and
//    its PKCE verifier for a device token (POST /api/m/token). Only a hash of that token is stored here.
// 3. The app calls the same /api/me and /api/w/* routes as the web app with "Authorization: Bearer ghm_…".
//    Sign-out (or "remove device") deletes the record and revokes the refresh token at the sign-in service.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink, readdir, rename } from 'node:fs/promises';
// write next to the file, then rename: a crash mid-write never leaves a half-written (unreadable) device record
const saveFile = async (f, data, opt) => { const tmp = `${f}.${process.pid}.${Date.now()}.tmp`; await writeFile(tmp, data, opt); await rename(tmp, f); };

const env = process.env;
const DIR = env.MOBILE_DIR || '/data/mobile';
const KEY = createHash('sha256').update(`mobile:${env.PORTAL_SESSION_SECRET || ''}`).digest();
const REDIRECTS = String(env.MOBILE_REDIRECTS || 'globalhostia-workspace://auth').split(/[\s,]+/).filter(Boolean);
const sha = (s) => createHash('sha256').update(String(s)).digest();
const seal = (s) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY, iv); const b = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return [iv, c.getAuthTag(), b].map((x) => x.toString('base64url')).join('.'); };
const open = (s) => { const [iv, tag, b] = String(s).split('.').map((x) => Buffer.from(x, 'base64url')); const d = createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(b), d.final()]).toString('utf8'); };
const fileOf = (id) => `${DIR}/${id}.json`;
const ID = /^[A-Za-z0-9_-]{16,40}$/;

export const redirectAllowed = (u) => REDIRECTS.includes(String(u || ''));
export const challengeOk = (c) => /^[A-Za-z0-9_-]{43,128}$/.test(String(c || ''));

// one-time codes (2 minutes), bound to the app's PKCE challenge
const codes = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of codes) if (n - v.at > 120_000) codes.delete(k); }, 60_000).unref();

/** After the workspace sign-in: store the device and give the app a one-time code. */
export async function begin(tokens, user, { challenge, device }) {
  if (!tokens.refresh_token) throw new Error('no refresh token');
  const id = randomBytes(15).toString('base64url'), secret = randomBytes(32).toString('base64url');
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  await saveFile(fileOf(id), JSON.stringify({ id, user, hash: sha(secret).toString('base64url'), refresh: seal(tokens.refresh_token), device: String(device || 'Phone').slice(0, 60), created: Date.now(), seen: Date.now() }), { mode: 0o600 });
  const code = randomBytes(24).toString('base64url');
  codes.set(code, { token: `ghm_${id}.${secret}`, user, challenge, at: Date.now() });
  return code;
}

/** The app swaps the code + PKCE verifier for its device token. */
export function exchange(code, verifier) {
  const c = codes.get(String(code || '')); codes.delete(String(code || ''));
  if (!c || Date.now() - c.at > 120_000) return null;
  const want = Buffer.from(c.challenge), got = Buffer.from(sha(String(verifier || '')).toString('base64url'));
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return { token: c.token, user: c.user };
}

async function load(id) { try { return JSON.parse(await readFile(fileOf(id), 'utf8')); } catch { return null; } }
const parse = (bearer) => { const m = /^ghm_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{20,})$/.exec(String(bearer || '')); return m && ID.test(m[1]) ? { id: m[1], secret: m[2] } : null; };

// access tokens per device, refreshed from the stored refresh token
const cache = new Map();
/** Bearer device token → { tokens: { access_token }, user } or null (unknown, revoked or ended sign-in). */
export async function session(bearer, oidc) {
  const p = parse(bearer); if (!p) return null;
  const c = cache.get(p.id);
  const rec = c?.rec || await load(p.id);
  if (!rec) return null;
  const a = Buffer.from(rec.hash), b = Buffer.from(sha(p.secret).toString('base64url'));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (c && c.exp - Date.now() > 30_000) return { tokens: { access_token: c.access }, user: rec.user, mobile: rec.id };
  let t;
  try { t = await (await oidc()).refresh(open(rec.refresh)); }
  catch (e) {
    if (/invalid_grant|expired|revoked|not active|disabled/i.test(e.message || '')) { await drop(p.id); return null; }
    throw e; // sign-in service unreachable: try again later, keep the device
  }
  const next = { ...rec, refresh: t.refresh_token ? seal(t.refresh_token) : rec.refresh, seen: Date.now() };
  await saveFile(fileOf(rec.id), JSON.stringify(next), { mode: 0o600 }).catch(() => {});
  cache.set(rec.id, { rec: next, access: t.access_token, exp: (t.expires_at || 0) * 1000 });
  return { tokens: { access_token: t.access_token }, user: rec.user, mobile: rec.id };
}

/** Sign out this device: forget it here and end its sign-in at the sign-in service. */
export async function signOut(bearer, oidc) {
  const p = parse(bearer); if (!p) return false;
  const rec = await load(p.id); if (!rec) return false;
  const a = Buffer.from(rec.hash), b = Buffer.from(sha(p.secret).toString('base64url'));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try { await (await oidc()).revoke(open(rec.refresh), 'refresh_token'); } catch { /* ended already */ }
  await drop(p.id); return true;
}
async function drop(id) { cache.delete(id); await unlink(fileOf(id)).catch(() => {}); }

/** Devices of one person (Settings → signed-in devices) and removing them all (password change, lost phone). */
export async function devicesOf(email) {
  const out = [];
  for (const f of await readdir(DIR).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    const r = await load(f.slice(0, -5));
    if (r && r.user.email === String(email).toLowerCase()) out.push({ id: r.id, device: r.device, created: r.created, seen: r.seen });
  }
  return out.sort((a, b) => b.seen - a.seen);
}
export async function removeDevice(email, id, oidc) {
  if (!ID.test(String(id))) return false;
  const r = await load(id); if (!r || r.user.email !== String(email).toLowerCase()) return false;
  try { await (await oidc()).revoke(open(r.refresh), 'refresh_token'); } catch { /* ignore */ }
  await drop(id); return true;
}

// ---------- push notifications (Expo push service: APNs on iPhone/iPad, FCM on Android) ----------
/** Save this device's push token and what it wants to hear about. */
/** The device record for an app token (checked), or null. */
export async function deviceOf(bearer) {
  const p = parse(bearer); if (!p) return null;
  const rec = await load(p.id); if (!rec) return null;
  const a = Buffer.from(rec.hash), b = Buffer.from(sha(p.secret).toString('base64url'));
  return a.length === b.length && timingSafeEqual(a, b) ? rec : null;
}
export async function setPush(bearer, prefs) {
  const rec = await deviceOf(bearer); if (!rec) return false;
  const token = String(prefs.token || '');
  const push = token && /^(Expo|Exponent)PushToken\[[\w-]{10,80}\]$/.test(token)
    ? { token, mail: prefs.mail !== false, chat: prefs.chat !== false, preview: prefs.preview !== false, brief: prefs.brief !== false, prep: prefs.prep !== false, tz: /^[A-Za-z_]+\/[A-Za-z_]+(\/[A-Za-z_]+)?$/.test(prefs.tz || '') ? prefs.tz : (rec.push?.tz || 'Asia/Dubai'), seen: rec.push?.seen || {},
        // meeting countdown (app 1.2.7+): the server starts / updates / ends it; older apps keep doing it themselves
        cd: prefs.cd === 1, plat: prefs.plat === 'ios' ? 'ios' : prefs.plat === 'android' ? 'android' : '', meet: prefs.meet !== false,
        remind: Math.min(60, Math.max(1, Number(prefs.remind) || 10)), lat: hex(prefs.lat) || rec.push?.lat || '', act: rec.push?.act || null } : null;
  const next = { ...rec, push };
  await saveFile(fileOf(rec.id), JSON.stringify(next), { mode: 0o600 });
  const c = cache.get(rec.id); if (c) c.rec = next;
  return true;
}
const hex = (t) => (/^[0-9a-f]{32,400}$/i.test(String(t || '')) ? String(t) : '');
/** Live Activity tokens from the iPhone: push-to-start (lat) and the running activity's own token (tok). */
export async function setActivity(bearer, body) {
  const rec = await deviceOf(bearer); if (!rec?.push) return false;
  const push = { ...rec.push };
  if (hex(body.lat)) push.lat = hex(body.lat);
  if (hex(body.tok)) push.act = { tok: hex(body.tok), at: Date.now() };
  const next = { ...rec, push };
  await saveFile(fileOf(rec.id), JSON.stringify(next), { mode: 0o600 });
  const c = cache.get(rec.id); if (c) c.rec = next;
  return true;
}
/** Every device that has push on, with a way to get its access token (used by the push poller). */
export async function pushDevices() {
  const out = [];
  for (const f of await readdir(DIR).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    const r = await load(f.slice(0, -5)); if (r?.push?.token) out.push(r);
  }
  return out;
}
export async function accessFor(rec, oidc) {
  const c = cache.get(rec.id);
  if (c && c.exp - Date.now() > 30_000) return c.access;
  let t;
  try { t = await (await oidc()).refresh(open(rec.refresh)); }
  catch (e) { if (/invalid_grant|expired|revoked|not active|disabled/i.test(e.message || '')) await drop(rec.id); return null; }
  const fresh = (await load(rec.id)) || rec;
  const next = { ...fresh, refresh: t.refresh_token ? seal(t.refresh_token) : fresh.refresh };
  await saveFile(fileOf(rec.id), JSON.stringify(next), { mode: 0o600 }).catch(() => {});
  cache.set(rec.id, { rec: next, access: t.access_token, exp: (t.expires_at || 0) * 1000 });
  return t.access_token;
}
export async function saveSeen(id, seen) {
  const r = await load(id); if (!r?.push) return;
  r.push.seen = seen;
  await saveFile(fileOf(id), JSON.stringify(r), { mode: 0o600 }).catch(() => {});
  const c = cache.get(id); if (c) c.rec = r;
}
export async function setPushOff(id) {
  const r = await load(id); if (!r) return;
  r.push = null; await saveFile(fileOf(id), JSON.stringify(r), { mode: 0o600 }).catch(() => {});
  const c = cache.get(id); if (c) c.rec = r;
}
