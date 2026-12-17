/**
 * Company-admin mail operations done on the mail server directly (master login as the person):
 *  - export a person's whole mailbox as one .mbox file (every folder), e.g. when they leave
 *  - the company's Junk quarantine (last 7 days) and "release" back to the Inbox
 *  - the daily junk summary emailed to company admins
 *  - data rules: retention and legal hold written to /imports/policy.json for the sorter service
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const env = process.env;
const MASTER = { user: env.STALWART_MASTER_USER || 'mailmaster', pass: env.STALWART_MASTER_PASSWORD || '' };
const HOST = env.MAIL_INTERNAL_HOST || 'stalwart';
const IMPORTS = env.IMPORT_DIR || '/imports';

async function imap(email) {
  if (!MASTER.pass) throw Object.assign(new Error('Mail server access is not set up (STALWART_MASTER_PASSWORD)'), { status: 503 });
  const { ImapFlow } = await import('imapflow');
  const im = new ImapFlow({ host: HOST, port: 993, secure: true, tls: { rejectUnauthorized: false }, auth: { user: `${email}%${MASTER.user}`, pass: MASTER.pass }, logger: false });
  await im.connect(); return im;
}
const junkPath = (list) => (list.find((b) => b.specialUse === '\\Junk') || list.find((b) => /^junk( mail| e-?mail)?$|^spam$/i.test(b.path)))?.path || '';

/** Streams every folder as one mbox file. */
export async function exportMbox(email, res) {
  const im = await imap(email);
  try {
    res.set({ 'Content-Type': 'application/mbox', 'Content-Disposition': `attachment; filename="${email.replace(/[^a-z0-9@._-]/gi, '_')}-${new Date().toISOString().slice(0, 10)}.mbox"`, 'Cache-Control': 'no-store' });
    for (const box of await im.list()) {
      if ([...(box.flags || [])].some((f) => /^\\(noselect|nonexistent)$/i.test(f)) || box.namespace === 'shared' || /^shared folders(\/|$)/i.test(box.path)) continue;   // shared inboxes are not part of the person's own mailbox
      const lock = await im.getMailboxLock(box.path, { readOnly: true });
      try {
        for await (const m of im.fetch('1:*', { source: true, envelope: true, internalDate: true }, { uid: false })) {
          const from = (m.envelope?.from?.[0]?.address || 'unknown').replace(/\s/g, '');
          const body = m.source.toString('latin1').replace(/\r\n/g, '\n').replace(/^(>*From )/gm, '>$1');
          const ok = res.write(`From ${from} ${new Date(m.internalDate || Date.now()).toUTCString()}\nX-Folder: ${box.path}\n${body}\n\n`, 'latin1');
          if (!ok) await new Promise((r) => res.once('drain', r));
        }
      } catch (e) { if (!/empty|no messages|Invalid messageset/i.test(String(e?.message))) throw e; }
      finally { lock.release(); }
    }
    res.end();
  } finally { await im.logout().catch(() => {}); }
}

/** Junk from the last `days` days for each person. */
export async function junk(emails, days = 7) {
  const since = new Date(Date.now() - days * 86400e3), out = [];
  for (const email of emails) {
    let im; try { im = await imap(email); } catch { continue; }
    try {
      const path = junkPath(await im.list()); if (!path) continue;
      const lock = await im.getMailboxLock(path, { readOnly: true });
      try {
        const uids = await im.search({ since }, { uid: true });
        if (uids?.length) for await (const m of im.fetch(uids.slice(-200), { envelope: true, internalDate: true, uid: true }, { uid: true }))
          out.push({ email, uid: m.uid, from: m.envelope?.from?.[0]?.address || '', name: m.envelope?.from?.[0]?.name || '', subject: m.envelope?.subject || '(no subject)', date: +new Date(m.internalDate) });
      } finally { lock.release(); }
    } catch (e) { console.warn('junk list', e?.message || e); }
    finally { await im.logout().catch(() => {}); }
  }
  return out.sort((a, b) => b.date - a.date);
}

/** Moves one email from Junk to the Inbox. Returns the sender so the caller can remember "not spam". */
export async function release(email, uid) {
  const im = await imap(email);
  try {
    const path = junkPath(await im.list()); if (!path) throw Object.assign(new Error('No Junk folder'), { status: 404 });
    const lock = await im.getMailboxLock(path);
    try {
      const m = await im.fetchOne(String(uid), { envelope: true }, { uid: true });
      if (!m) throw Object.assign(new Error('That email is no longer in Junk'), { status: 404 });
      await im.messageFlagsRemove(String(uid), ['$Junk'], { uid: true }).catch(() => {});
      await im.messageMove(String(uid), 'INBOX', { uid: true });
      return { from: m.envelope?.from?.[0]?.address || '' };
    } finally { lock.release(); }
  } finally { await im.logout().catch(() => {}); }
}

// ---------- data rules ----------
const POLICY = `${IMPORTS}/policy.json`;
export async function policy() { try { return JSON.parse(await readFile(POLICY, 'utf8')); } catch { return { retention: {}, hold: [] }; } }
export async function setPolicy(fn) {
  const p = await policy(); fn(p); p.hold = [...new Set((p.hold || []).map((x) => String(x).toLowerCase()))];
  await mkdir(IMPORTS, { recursive: true }); await writeFile(`${POLICY}.tmp`, JSON.stringify(p)); await rename(`${POLICY}.tmp`, POLICY);
  return p;
}
export const holdDir = (email) => `${IMPORTS}/hold/${createHash('sha1').update(email).digest('hex')}`;

// ---------- daily junk summary ----------
export async function sendMail(to, subject, text, html, opts = {}) {
  if (!env.NOTIFY_SMTP_USER || !env.NOTIFY_SMTP_PASSWORD) return false;
  const { default: nodemailer } = await import('nodemailer');
  const tx = nodemailer.createTransport({ host: env.NOTIFY_SMTP_HOST || HOST, port: Number(env.NOTIFY_SMTP_PORT || 587), secure: false, requireTLS: true,
    auth: { user: env.NOTIFY_SMTP_USER, pass: env.NOTIFY_SMTP_PASSWORD }, tls: { rejectUnauthorized: false } });
  const name = String(opts.fromName || 'GlobalHostia Workspace').replace(/["<>\r\n]/g, '').slice(0, 80);
  await tx.sendMail({ from: `"${name}" <${env.NOTIFY_FROM || env.NOTIFY_SMTP_USER}>`, to, subject, text, html, replyTo: opts.replyTo, attachments: opts.attachments });
  return true;
}
