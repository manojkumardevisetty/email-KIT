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
