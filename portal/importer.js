// "Bring your old email": copy a person's mail from Gmail, Yahoo, Zoho, GoDaddy, iCloud or any IMAP mailbox into
// their Workspace mailbox. The portal checks the old login, then leaves a job for the importer service (imapsync).
// The old password is encrypted in the job file, only the importer can read it, and the file is wiped when the job ends.
import { mkdir, readFile, writeFile, readdir, unlink, rename } from 'node:fs/promises';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import tls from 'node:tls';
import { lookup } from 'node:dns/promises';

const DIR = process.env.IMPORT_DIR || '/imports';
const KEY = () => createHash('sha256').update(`import:${process.env.IMPORT_SECRET || process.env.PORTAL_SESSION_SECRET || ''}`).digest();
const idOf = (email) => createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 24);
const bad = (m) => Object.assign(new Error(m), { status: 400 });

export const PROVIDERS = {
  gmail: { name: 'Gmail / Google Workspace', host: 'imap.gmail.com', port: 993, help: 'Turn on 2-Step Verification, then create an app password at myaccount.google.com/apppasswords and paste it here (not your normal password).', exclude: ['[Gmail]/All Mail', '[Gmail]/Important', '[Gmail]/Starred', '[Google Mail]/All Mail', '[Google Mail]/Important', '[Google Mail]/Starred'] },
  yahoo: { name: 'Yahoo Mail', host: 'imap.mail.yahoo.com', port: 993, help: 'Create an app password in Yahoo Account security → Generate app password.' },
  zoho: { name: 'Zoho Mail', host: 'imap.zoho.com', port: 993, help: 'Turn on IMAP access in Zoho Mail settings. With two-factor sign-in, use an app-specific password. Paid Zoho accounts may use imappro.zoho.com.' },
  godaddy: { name: 'GoDaddy (Professional Email / Workspace Email)', host: 'imap.secureserver.net', port: 993, help: 'Use your GoDaddy email address and its normal password.' },
  icloud: { name: 'iCloud Mail', host: 'imap.mail.me.com', port: 993, help: 'Create an app-specific password at appleid.apple.com → Sign-In and Security.' },
  outlook: { name: 'Outlook.com / Microsoft 365', host: 'outlook.office365.com', port: 993, help: 'Microsoft only allows this with a special sign-in. Ask GlobalHostia support and we move your mail for you.', blocked: true },
  other: { name: 'Another provider (IMAP)', host: '', port: 993, help: 'Ask your old provider for the IMAP server name. Most use port 993.' },
};

const enc = (s) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', KEY(), iv); const d = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); };
const HOST = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const PRIVATE = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/i;

/** Log in to the old IMAP server (TLS), then log out. Throws a friendly message if it fails. */
export function testLogin({ host, port, user, pass }) {
  return new Promise((resolve, reject) => {
    const q = (s) => `"${String(s).replace(/(["\\])/g, '\\$1')}"`;
    let buf = '', step = 0, done = false;
    const end = (err) => { if (done) return; done = true; try { sock.end(); } catch {} clearTimeout(timer); err ? reject(err) : resolve(true); };
    const sock = tls.connect({ host, port, servername: host, timeout: 15000 }, () => {});
    const timer = setTimeout(() => end(bad(`Could not reach ${host}. Check the server name.`)), 20000);
    sock.setEncoding('utf8');
    sock.on('error', (e) => end(bad(/ENOTFOUND|EAI_AGAIN/.test(e.code) ? `${host} was not found. Check the server name.` : `Could not connect securely to ${host}:${port}.`)));
    sock.on('data', (d) => {
      buf += d;
      if (step === 0 && /^\* (OK|PREAUTH)/m.test(buf)) { step = 1; buf = ''; sock.write(`a1 LOGIN ${q(user)} ${q(pass)}\r\n`); return; }
      if (step === 1 && /^a1 (OK|NO|BAD)/m.test(buf)) {
        if (/^a1 OK/m.test(buf)) { step = 2; sock.write('a2 LOGOUT\r\n'); end(); return; }
        const why = (/^a1 (?:NO|BAD) (.*)$/m.exec(buf)?.[1] || '').replace(/\[[^\]]*\]\s*/, '').slice(0, 160);
        end(bad(`The old mailbox did not accept that email and password${why ? ` (${why})` : ''}. ${/gmail|google/i.test(host) ? 'Gmail needs an app password and IMAP turned on.' : 'Some providers need an app password.'}`));
      }
    });
  });
}

async function readJob(email) { try { return JSON.parse(await readFile(`${DIR}/${idOf(email)}.json`, 'utf8')); } catch { return null; } }
async function readStatus(email) { try { return JSON.parse(await readFile(`${DIR}/${idOf(email)}.status.json`, 'utf8')); } catch { return null; } }

export async function status(email) {
  const job = await readJob(email); const st = await readStatus(email);
  if (!job && !st) return { state: 'none' };
  return { state: st?.state || 'queued', source: job?.source || st?.source || '', provider: job?.provider || st?.provider || '', started: st?.started || job?.created || null, finished: st?.finished || null,
    done: st?.done || 0, total: st?.total || 0, folder: st?.folder || '', error: st?.error || '', created: job?.created || st?.created || null };
}

export async function start(user, body) {
  const p = PROVIDERS[body?.provider] || null; if (!p) throw bad('Pick where your old email is');
  if (p.blocked) throw bad(p.help);
  const source = String(body?.email || '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(source)) throw bad('Enter your old email address');
  const pass = String(body?.password || ''); if (!pass || pass.length > 300) throw bad('Enter the password (or app password) for your old email');
  const host = (p.host || String(body?.host || '')).trim().toLowerCase(); const port = Number(p.host ? p.port : body?.port || 993);
  if (!HOST.test(host) || PRIVATE.test(host)) throw bad('Enter the IMAP server name, e.g. imap.example.com');
  if (port !== 993) throw bad('Only secure IMAP on port 993 is supported');
  if (source === String(user.email).toLowerCase() && /globalhostia|^mx\./.test(host)) throw bad('That is already your Workspace mailbox');
  const cur = await status(user.email); if (['queued', 'running'].includes(cur.state)) throw bad('An import is already running. Wait for it to finish or stop it first.');
  // the server name must point to the public internet (never to our own network)
  const addrs = await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw bad(`${host} was not found. Check the server name.`);
  if (addrs.some((a) => PRIVATE.test(a.address) || /^(::1|fc|fd|fe80)/i.test(a.address))) throw bad('That server name is not allowed');
  await testLogin({ host, port, user: source, pass });
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  const job = { id: idOf(user.email), owner: String(user.email).toLowerCase(), provider: body.provider, source, host, port, pass: enc(pass), exclude: p.exclude || [], created: Date.now() };
  await unlink(`${DIR}/${job.id}.status.json`).catch(() => {}); await unlink(`${DIR}/${job.id}.cancel`).catch(() => {});
  await writeFile(`${DIR}/${job.id}.json.tmp`, JSON.stringify(job), { mode: 0o600 }); await rename(`${DIR}/${job.id}.json.tmp`, `${DIR}/${job.id}.json`);
  return status(user.email);
}
export async function cancel(email) {
  const id = idOf(email); await writeFile(`${DIR}/${id}.cancel`, '1', { mode: 0o600 }).catch(() => {});
  const job = await readJob(email); if (job && !(await readStatus(email))) await unlink(`${DIR}/${id}.json`).catch(() => {});
  return status(email);
}
export async function clear(email) { const id = idOf(email); for (const f of [`${id}.status.json`, `${id}.cancel`]) await unlink(`${DIR}/${f}`).catch(() => {}); return { state: 'none' }; }
export const providers = () => Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, help: p.help, needsHost: !p.host, blocked: !!p.blocked }));
export async function _jobs() { try { return (await readdir(DIR)).filter((f) => /^[0-9a-f]{24}\.json$/.test(f)); } catch { return []; } }
