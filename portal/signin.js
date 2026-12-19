/**
 * "New sign-in to your account" emails. Each person's known devices (browser + system + network) are kept in
 * /data/signins/<sha1(email)>.json; a sign-in from a device not seen before sends an email to the person with the time,
 * device and IP, and what to do if it was not them. The very first sign-in only records the device.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';

const env = process.env;
const DIR = `${env.DATA_DIR || '/data'}/signins`;
const file = (email) => `${DIR}/${createHash('sha1').update(email).digest('hex')}.json`;

export function device(ua = '') {
  const u = String(ua);
  const app = /GHWorkspace|okhttp|Expo/i.test(u) ? 'GH Workspace app' : /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Chrome\//.test(u) ? 'Chrome'
    : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'a browser';
  const os = /iPhone|iPad/.test(u) ? 'iPhone / iPad' : /Android/.test(u) ? 'Android' : /Mac OS X/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : 'a device';
  return `${app} on ${os}`;
}
/** Full detail for the admin's security page: kind of device, system and version, browser or app and version. */
export function deviceInfo(ua = '') {
  const u = String(ua), v = (re) => (re.exec(u)?.[1] || '').replace(/_/g, '.');
  const ipad = /iPad/.test(u) || (/Macintosh/.test(u) && /Mobile\//.test(u));
  const type = /GHWorkspace|okhttp|Expo/i.test(u) ? (ipad || /Tablet/i.test(u) ? 'Tablet app' : /iPhone|Android.*Mobile|okhttp/i.test(u) ? 'Phone app' : 'App')
    : ipad || (/Android/.test(u) && !/Mobile/.test(u)) ? 'Tablet' : /iPhone|Android.*Mobile|Mobile/.test(u) ? 'Phone' : 'Computer';
  const os = /iPhone/.test(u) ? `iOS ${v(/OS (\d+[_.]\d+)/)}`.trim() : ipad ? `iPadOS ${v(/OS (\d+[_.]\d+)/)}`.trim()
    : /Android/.test(u) ? `Android ${v(/Android (\d+(?:\.\d+)?)/)}`.trim() : /CrOS/.test(u) ? 'ChromeOS'
    : /Mac OS X/.test(u) ? 'macOS' : /Windows NT 10/.test(u) ? 'Windows 10 or 11' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : 'Unknown system';
  const browser = /GHWorkspace|Expo/i.test(u) ? `GH Workspace app${v(/GHWorkspace\/([\d.]+)/) ? ' ' + v(/GHWorkspace\/([\d.]+)/) : ''}` : /okhttp/i.test(u) ? 'GH Workspace app'
    : /Edg\//.test(u) ? `Edge ${v(/Edg\/(\d+)/)}` : /OPR\//.test(u) ? `Opera ${v(/OPR\/(\d+)/)}` : /SamsungBrowser\//.test(u) ? `Samsung Internet ${v(/SamsungBrowser\/(\d+)/)}`
    : /CriOS\//.test(u) ? `Chrome ${v(/CriOS\/(\d+)/)}` : /FxiOS\//.test(u) ? `Firefox ${v(/FxiOS\/(\d+)/)}` : /Chrome\//.test(u) ? `Chrome ${v(/Chrome\/(\d+)/)}`
    : /Firefox\//.test(u) ? `Firefox ${v(/Firefox\/(\d+)/)}` : /Safari\//.test(u) ? `Safari ${v(/Version\/(\d+(?:\.\d+)?)/)}`.trim() : /curl|python|wget|Go-http|node-fetch|axios|bot|spider/i.test(u) ? 'Script or bot' : 'Unknown browser';
  if (/CFNetwork|Darwin\//.test(u) && !/Mozilla/.test(u)) return { type: 'Phone app', os: 'iOS', browser: 'GH Workspace app', web: false };
  if (browser === 'Script or bot') return { type: 'Script or bot', os, browser, web: false };
  return { type, os, browser, web: !/GHWorkspace|okhttp|Expo/i.test(u) };
}
const net = (ip = '') => { const v = String(ip).replace(/^::ffff:/, ''); return v.includes(':') ? v.split(':').slice(0, 4).join(':') : v.split('.').slice(0, 2).join('.'); };

async function send(to, subject, text) {
  if (!env.NOTIFY_SMTP_USER || !env.NOTIFY_SMTP_PASSWORD) return;
  const { default: nodemailer } = await import('nodemailer');
  const tx = nodemailer.createTransport({ host: env.NOTIFY_SMTP_HOST || 'stalwart', port: Number(env.NOTIFY_SMTP_PORT || 587), secure: false, requireTLS: true,
    auth: { user: env.NOTIFY_SMTP_USER, pass: env.NOTIFY_SMTP_PASSWORD }, tls: { rejectUnauthorized: false } });
  await tx.sendMail({ from: `GlobalHostia Workspace <${env.NOTIFY_FROM || env.NOTIFY_SMTP_USER}>`, to, subject, text });
}

// "This wasn't me" link: signed with the portal secret, valid 7 days, only for that address
const SECRET = env.PORTAL_SESSION_SECRET || '';
const sig = (email, exp) => createHmac('sha256', SECRET).update(`not-me|${email}|${exp}`).digest('base64url');
export function notMeLink(base, email) { const exp = Date.now() + 7 * 86_400_000; return `${base}/signin/not-me?e=${encodeURIComponent(email)}&x=${exp}&s=${sig(email, exp)}`; }
export function notMeOk(email, exp, s) {
  if (!SECRET || !email || !(Number(exp) > Date.now())) return false;
  const a = Buffer.from(sig(String(email).toLowerCase(), Number(exp))), b = Buffer.from(String(s || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Call after every successful sign-in. Never throws. */
export async function seen(email, req, { accountUrl = '', base = '', company = '' } = {}) {
  try {
    email = String(email || '').toLowerCase(); if (!email) return;
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    const dev = device(req.headers['user-agent']), key = `${dev}|${net(ip)}`;
    let rec; try { rec = JSON.parse(await readFile(file(email), 'utf8')); } catch { rec = { known: [] }; }
    // every sign-in, with full device detail, for the company admin's security page (last 100)
    rec.log = [{ t: Date.now(), ip, ...deviceInfo(req.headers['user-agent']) }, ...(rec.log || [])].slice(0, 100);
    const hit = rec.known.find((k) => k.key === key);
    if (hit) hit.last = Date.now();
    else {
      const first = !rec.known.length;
      rec.known.push({ key, dev, ip, first: Date.now(), last: Date.now() });
      rec.known = rec.known.sort((a, b) => b.last - a.last).slice(0, 30);
      if (!first) {
        const when = new Date().toLocaleString('en-GB', { timeZone: env.TZ || 'Asia/Dubai', dateStyle: 'medium', timeStyle: 'short' });
        await send(email, `New sign-in to your ${company || 'GlobalHostia'} Workspace`, [
          `Your account ${email} was just used to sign in from a new device.`, '',
          `When: ${when}`, `Device: ${dev}`, `IP address: ${ip || 'unknown'}`, '',
          'If this was you, there is nothing to do.', '',
          ...(base ? ['If it was NOT you, open this link: it signs your account out of every device straight away and asks for a new password at your next sign-in:', notMeLink(base, email), ''] : []),
          'Then:',
          `1. Choose a new password${accountUrl ? `: ${accountUrl}` : ' (Settings → Account)'}`,
          '2. Turn on 2-step sign-in or a passkey in Settings.',
          '3. Tell your company admin.', '', `${company ? `${company} ` : 'GlobalHostia '}Workspace`,
        ].join('\n')).catch((e) => console.warn('signin alert', e?.message || e));
      }
    }
    await mkdir(DIR, { recursive: true }); const f = file(email); await writeFile(`${f}.tmp`, JSON.stringify(rec)); await rename(`${f}.tmp`, f);
  } catch (e) { console.warn('signin seen', e?.message || e); }
}

/** Recent sign-ins with device detail for a list of people (newest first). */
export async function recent(emails, limit = 60) {
  const all = [];
  for (const e of emails) { try { const r = JSON.parse(await readFile(file(String(e).toLowerCase()), 'utf8')); for (const x of r.log || []) all.push({ email: e, ...x }); } catch { /* none yet */ } }
  return all.sort((a, b) => b.t - a.t).slice(0, limit);
}

/** Record a sign-in in the device log only (phone app, iPad/Mac app): no "new device" email from here. */
export async function logOnly(email, req) {
  try {
    email = String(email || '').toLowerCase(); if (!email) return;
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    let rec; try { rec = JSON.parse(await readFile(file(email), 'utf8')); } catch { rec = { known: [] }; }
    rec.log = [{ t: Date.now(), ip, ...deviceInfo(req.headers['user-agent']) }, ...(rec.log || [])].slice(0, 100);
    await mkdir(DIR, { recursive: true }); const f = file(email); await writeFile(`${f}.tmp`, JSON.stringify(rec)); await rename(`${f}.tmp`, f);
  } catch (e) { console.warn('signin log', e?.message || e); }
}
