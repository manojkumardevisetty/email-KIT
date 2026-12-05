/**
 * Whole-company backups for company admins, in open formats any provider can import:
 *   README.txt           what is inside and how to import it elsewhere
 *   company.json         name, domains, plan, admins, shared addresses, shared inboxes, team calendars
 *   users.csv            every person: name, email, aliases, admin (CSV: Google and Microsoft bulk-import ready)
 *   mail/<email>/<folder>.mbox         every folder (mbox: Thunderbird, Apple Mail, Gmail/Google Workspace import, Outlook tools)
 *   calendars/<email>/<calendar>.ics   every calendar (iCalendar)
 *   contacts/<email>/<book>.vcf        every address book (vCard)
 *   files/<email>/...                  their Files (optional; can be large)
 * Backups are made in the background, kept on the server (last 3 per company, 14 days), downloadable by the company's
 * admins, and can run automatically every week. A backup's mail can be put back into the same mailboxes (restore).
 */
import { createWriteStream, createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import { randomBytes, createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { once } from 'node:events';

const env = process.env;
const ROOT = `${env.DATA_DIR || '/data'}/backups`;
const NC_DATA = env.NEXTCLOUD_DATA_DIR || '/nc/data';
const MASTER = { user: env.STALWART_MASTER_USER || 'mailmaster', pass: env.STALWART_MASTER_PASSWORD || '' };
const HOST = env.MAIL_INTERNAL_HOST || 'stalwart';
const KEEP = 3, MAX_AGE = 14 * 86400e3;
const running = new Map();   // slug -> job (one at a time per company)

const dir = (slug) => `${ROOT}/${slug}`;
const safe = (s) => String(s || '').replace(/[^\w.@ -]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'item';
async function jobs(slug) { try { return JSON.parse(await readFile(`${dir(slug)}/jobs.json`, 'utf8')); } catch { return []; } }
async function saveJobs(slug, list) { await mkdir(dir(slug), { recursive: true, mode: 0o700 }); await writeFile(`${dir(slug)}/jobs.tmp`, JSON.stringify(list)); await rename(`${dir(slug)}/jobs.tmp`, `${dir(slug)}/jobs.json`); }
async function update(slug, id, patch) { const l = await jobs(slug); const j = l.find((x) => x.id === id); if (j) Object.assign(j, patch); await saveJobs(slug, l); return j; }

export async function list(slug) {
  const l = await jobs(slug), now = Date.now(), keep = [];
  for (const j of l) {   // tidy: older than 14 days, or beyond the newest 3 finished ones
    const done = l.filter((x) => x.state === 'done').sort((a, b) => b.started - a.started);
    if ((j.state === 'done' && (now - j.started > MAX_AGE || done.indexOf(j) >= KEEP)) || (j.state === 'failed' && now - j.started > MAX_AGE)) { await rm(`${dir(slug)}/${j.id}.zip`, { force: true }); continue; }
    if (j.state === 'running' && !running.has(slug)) { j.state = 'failed'; j.error = 'Stopped when the server restarted. Start it again.'; }
    keep.push(j);
  }
  if (keep.length !== l.length || keep.some((j, i) => j !== l[i])) await saveJobs(slug, keep);
  return keep.sort((a, b) => b.started - a.started);
}
export async function file(slug, id) { const j = (await jobs(slug)).find((x) => x.id === id && x.state === 'done'); if (!j) return null; return { path: `${dir(slug)}/${id}.zip`, name: j.name }; }

// ---------- pieces ----------
async function imap(email) {
  const { ImapFlow } = await import('imapflow');
  const im = new ImapFlow({ host: HOST, port: 993, secure: true, tls: { rejectUnauthorized: false }, auth: { user: `${email}%${MASTER.user}`, pass: MASTER.pass }, logger: false });
  await im.connect(); return im;
}
/** Writes each folder of the mailbox to tmp/<folder>.mbox and adds it to the zip; returns the message count. */
const NOSELECT = (box) => [...(box.flags || [])].some((f) => /^\\(noselect|nonexistent)$/i.test(f));
async function addMail(zip, email, tmp, shared = new Set()) {
  const im = await imap(email); let n = 0;
  try {
    for (const box of await im.list()) {
      if (NOSELECT(box)) continue;
      // a shared inbox shows under "Shared Folders/<address>/..." for each member: save it once, as mail/<address>/
      const parts = box.path.split(box.delimiter || '/'); let owner = email, rel = parts;
      if (box.namespace === 'shared' || /^shared folders$/i.test(parts[0])) {
        owner = String(parts[1] || '').toLowerCase(); rel = parts.slice(2);
        if (!owner.includes('@') || !rel.length || shared.has(`${owner}/${rel.join('/')}`)) continue;
        shared.add(`${owner}/${rel.join('/')}`);
      }
      const f = `${tmp}/${randomBytes(6).toString('hex')}.mbox`, out = createWriteStream(f, { mode: 0o600 }); let count = 0;
      const lock = await im.getMailboxLock(box.path, { readOnly: true });
      try {
        if ((im.mailbox?.exists || 0) > 0) for await (const m of im.fetch('1:*', { source: true, envelope: true, internalDate: true, flags: true })) {
          const from = (m.envelope?.from?.[0]?.address || 'unknown').replace(/\s/g, '');
          const flags = [...(m.flags || [])].filter((x) => /^\\(Seen|Flagged|Answered)$/.test(x)).map((x) => x.slice(1)).join(' ');
          const body = m.source.toString('latin1').replace(/\r\n/g, '\n').replace(/^(>*From )/gm, '>$1');
          if (!out.write(`From ${from} ${new Date(m.internalDate || Date.now()).toUTCString()}\n${flags ? `X-GH-Flags: ${flags}\n` : ''}${body}\n\n`, 'latin1')) await once(out, 'drain');
          count++;
        }
      } finally { lock.release(); }
      out.end(); await once(out, 'finish');
      zip.file(f, { name: `mail/${owner}/${rel.map(safe).join('/')}.mbox` });
      n += count;
    }
  } finally { await im.logout().catch(() => {}); }
  return n;
}
async function pg() {
  if (!env.NEXTCLOUD_DB_PASSWORD) return null;
  const { default: P } = await import('pg');
  const c = new P.Client({ host: env.NEXTCLOUD_DB_HOST || 'postgres', database: env.NEXTCLOUD_DB_NAME || 'nextcloud', user: env.NEXTCLOUD_DB_USER || 'nextcloud', password: env.NEXTCLOUD_DB_PASSWORD });
  await c.connect(); return c;
}
/** Calendars and address books straight from the workspace database (each object is stored as raw iCalendar / vCard). */
async function addCalContacts(zip, db, uid, email) {
  let cal = 0, card = 0; const p = `principals/users/${uid}`;
  const cals = (await db.query('SELECT id, uri, displayname FROM oc_calendars WHERE principaluri = $1 AND deleted_at IS NULL', [p])).rows;
  for (const c of cals) {
    const objs = (await db.query('SELECT calendardata FROM oc_calendarobjects WHERE calendarid = $1 AND calendartype = 0 AND deleted_at IS NULL', [c.id])).rows.map((r) => String(r.calendardata));
    if (!objs.length) continue;
    const tz = new Map(), items = [];
    for (const o of objs) {
      for (const t of o.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE\r?\n?/g) || []) tz.set((/TZID:([^\r\n]+)/.exec(t) || [])[1] || t, t);
      items.push(...(o.match(/BEGIN:(VEVENT|VTODO|VJOURNAL)[\s\S]*?END:\1\r?\n?/g) || []));
    }
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//GlobalHostia//Workspace backup//EN\r\nX-WR-CALNAME:${c.displayname || c.uri}\r\n${[...tz.values()].join('')}${items.join('')}END:VCALENDAR\r\n`.replace(/\r?\n/g, '\r\n');
    zip.append(ics, { name: `calendars/${email}/${safe(c.displayname || c.uri)}.ics` }); cal += items.length;
  }
  const books = (await db.query('SELECT id, uri, displayname FROM oc_addressbooks WHERE principaluri = $1', [p])).rows;
  for (const b of books) {
    const cards = (await db.query('SELECT carddata FROM oc_cards WHERE addressbookid = $1', [b.id])).rows.map((r) => String(r.carddata).trim());
    if (!cards.length) continue;
    zip.append(cards.join('\r\n') + '\r\n', { name: `contacts/${email}/${safe(b.displayname || b.uri)}.vcf` }); card += cards.length;
  }
  return { cal, card };
}
// Files: on disk (Nextcloud data folder) or, when Nextcloud keeps them in S3 object storage, read from the bucket
// (each file is the object urn:oid:<fileid>; the names come from Nextcloud's file table)
const S3 = { host: env.S3_ENDPOINT || '', bucket: env.S3_BUCKET_FILES || '', region: env.S3_REGION || 'us-east-1', key: env.S3_ACCESS_KEY || '', secret: env.S3_SECRET_KEY || '' };
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
async function s3get(name) {   // signed GET (AWS Signature V4, path style), returns the body as a stream
  const now = new Date(), amz = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8);
  const host = S3.host.replace(/^https?:\/\//, '').replace(/\/$/, ''), path = `/${S3.bucket}/${enc(name)}`;
  const hdrs = `host:${host}\nx-amz-content-sha256:UNSIGNED-PAYLOAD\nx-amz-date:${amz}\n`, signed = 'host;x-amz-content-sha256;x-amz-date';
  const scope = `${day}/${S3.region}/s3/aws4_request`;
  const req = ['GET', path, '', hdrs, signed, 'UNSIGNED-PAYLOAD'].join('\n');
  const sts = ['AWS4-HMAC-SHA256', amz, scope, createHash('sha256').update(req).digest('hex')].join('\n');
  let k = `AWS4${S3.secret}`; for (const part of [day, S3.region, 's3', 'aws4_request']) k = createHmac('sha256', k).update(part).digest();
  const sig = createHmac('sha256', k).update(sts).digest('hex');
  const r = await fetch(`https://${host}${path}`, { headers: { 'x-amz-date': amz, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
    Authorization: `AWS4-HMAC-SHA256 Credential=${S3.key}/${scope}, SignedHeaders=${signed}, Signature=${sig}` }, signal: AbortSignal.timeout(300000) });
  if (!r.ok) throw new Error(`file store ${r.status}`);
  return Readable.fromWeb(r.body);
}
const added = (zip, name) => new Promise((ok, no) => { const on = (e) => { if (e.name === name) { zip.off('entry', on); zip.off('error', er); ok(); } }; const er = (e) => { zip.off('entry', on); no(e); }; zip.on('entry', on); zip.once('error', er); });
async function addFiles(zip, uid, email, db) {
  const base = `${NC_DATA}/${uid}/files`;
  try { await stat(base); zip.directory(base, `files/${email}`); return true; } catch {}
  if (!db || !S3.bucket || !S3.key) return false;
  const st = (await db.query('SELECT numeric_id FROM oc_storages WHERE id = $1', [`object::user:${uid}`])).rows[0]; if (!st) return true;   // no Files yet
  const rows = (await db.query(`SELECT f.fileid, f.path FROM oc_filecache f JOIN oc_mimetypes m ON m.id = f.mimetype
    WHERE f.storage = $1 AND f.path LIKE 'files/%' AND m.mimetype <> 'httpd/unix-directory' ORDER BY f.path`, [st.numeric_id])).rows;
  for (const r of rows) {   // one at a time, so only one download is open
    const name = `files/${email}/${String(r.path).slice(6).split('/').map(safe).join('/')}`;
    const body = await s3get(`urn:oid:${r.fileid}`), wait = added(zip, name); zip.append(body, { name }); await wait;
  }
  return true;
}

const README = (b, when, withFiles) => `GlobalHostia Workspace backup of ${b.name} (${b.domains.join(', ')})
Made ${when}. Everything is in open, standard formats, so you can keep it, restore it, or move to any provider.

users.csv        Every person: first name, last name, email, aliases, admin. Use it to create the same users elsewhere
                 (Google Workspace and Microsoft 365 both have a CSV bulk upload).
company.json     Company details, admins, shared addresses, shared inboxes and team calendars.
mail/            One folder per person, one .mbox file per mail folder (Inbox, Sent, Archive, ...).
                 Import into: Thunderbird (ImportExportTools NG), Apple Mail (File > Import Mailboxes),
                 Google Workspace (Data migration or upload with a mail client), Outlook (via Thunderbird or an mbox converter),
                 or any IMAP mailbox with a mail client. GlobalHostia Workspace can put it back with "Restore mail".
calendars/       One .ics file per calendar. Import into Google Calendar, Outlook, Apple Calendar or Workspace
                 (Settings > Bring your calendar and contacts).
contacts/        One .vcf file per address book. Import into Google Contacts, Outlook, Apple Contacts or Workspace.
${withFiles ? 'files/           Each person\'s Files, as they are.\n' : ''}
Keep this file safe: it contains all of your company's email.
`;

// ---------- the job ----------
export async function start(ctx, { files = false } = {}, { users, companyInfo, ncUid, notify }) {
  const { b } = ctx;
  if (!MASTER.pass) throw Object.assign(new Error('Backups are not set up on this server (STALWART_MASTER_PASSWORD).'), { status: 503 });
  if (running.has(b.slug)) throw Object.assign(new Error('A backup is already running for this company.'), { status: 409 });
  const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString('hex')}`;
  const job = { id, name: `${safe(b.slug)}-backup-${id.slice(0, 10)}.zip`, state: 'running', started: Date.now(), by: ctx.who, files: !!files, done: 0, total: 0, mail: 0, events: 0, contacts: 0, size: 0, notes: [] };
  await saveJobs(b.slug, [job, ...(await jobs(b.slug))]);
  running.set(b.slug, job);
  (async () => {
    const tmp = `${dir(b.slug)}/${id}.tmp`; await mkdir(tmp, { recursive: true, mode: 0o700 });
    const { default: archiver } = await import('archiver');
    const out = createWriteStream(`${dir(b.slug)}/${id}.part`, { mode: 0o600 }),   // the whole company's mail: owner only
      zip = archiver('zip', { zip64: true, zlib: { level: 6 } });
    zip.pipe(out);
    let db = null;
    try {
      const people = await users();
      job.total = people.length; await update(b.slug, id, { total: people.length });
      zip.append(README(b, new Date().toUTCString(), files), { name: 'README.txt' });
      zip.append(JSON.stringify(await companyInfo(), null, 2), { name: 'company.json' });
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      zip.append(['First name,Last name,Email,Aliases,Admin', ...people.map((p) => { const [f, ...l] = String(p.name || '').split(' ');
        return [q(f), q(l.join(' ')), q(p.email), q((p.aliases || []).join(' ')), p.admin ? 'yes' : 'no'].join(','); })].join('\r\n') + '\r\n', { name: 'users.csv' });
      try { db = await pg(); } catch (e) { job.notes.push(`Calendars and contacts left out: ${e.message}`); }
      if (!db) job.notes.push('Calendars and contacts left out (workspace database not reachable from the admin service).');
      const sharedSaved = new Set();
      for (const p of people) {
        try { job.mail += await addMail(zip, p.email, tmp, sharedSaved); } catch (e) { job.notes.push(`${p.email}: mail not saved (${e.message})`); }
        const uid = await ncUid(p.email).catch(() => '');
        if (db && uid) { try { const r = await addCalContacts(zip, db, uid, p.email); job.events += r.cal; job.contacts += r.card; } catch (e) { job.notes.push(`${p.email}: calendars/contacts not saved (${e.message})`); } }
        if (files && uid && !(await addFiles(zip, uid, p.email, db).catch((e) => { job.notes.push(`${p.email}: Files not saved (${e.message})`); return true; }))) job.notes.push(`${p.email}: Files not reachable from the admin service`);
        job.done++; await update(b.slug, id, { done: job.done, mail: job.mail, events: job.events, contacts: job.contacts, notes: job.notes });
      }
      await zip.finalize(); await once(out, 'close');
      await rename(`${dir(b.slug)}/${id}.part`, `${dir(b.slug)}/${id}.zip`);
      const size = (await stat(`${dir(b.slug)}/${id}.zip`)).size;
      await update(b.slug, id, { state: 'done', finished: Date.now(), size, notes: job.notes });
      notify?.(`Backup ready for ${b.name}`, `The company backup started by ${ctx.who} is ready: ${people.length} people, ${job.mail.toLocaleString()} emails, ${job.events.toLocaleString()} calendar items, ${job.contacts.toLocaleString()} contacts (${(size / 1048576).toFixed(1)} MB).\n\nDownload it within 14 days in Company admin → Backups.${job.notes.length ? `\n\nNotes:\n- ${job.notes.join('\n- ')}` : ''}\n\nGlobalHostia Workspace`);
    } catch (e) {
      console.error('backup', b.slug, e);
      zip.abort(); await rm(`${dir(b.slug)}/${id}.part`, { force: true });
      await update(b.slug, id, { state: 'failed', finished: Date.now(), error: String(e.message || e).slice(0, 300) });
    } finally {
      await db?.end().catch(() => {}); await rm(tmp, { recursive: true, force: true }); running.delete(b.slug);
    }
  })();
  return job;
}

// ---------- restore: put a backup's mail back into the same mailboxes (adds; never deletes; skips what is there) ----------
export async function restoreMail(ctx, id, { users }) {
  const { b } = ctx, f = await file(b.slug, id); if (!f) throw Object.assign(new Error('Backup not found'), { status: 404 });
  const { default: yauzl } = await import('yauzl');
  const emails = new Set((await users()).map((p) => p.email));
  const zf = await new Promise((ok, no) => yauzl.open(f.path, { lazyEntries: true, autoClose: false }, (e, z) => (e ? no(e) : ok(z))));
  const result = { added: 0, skipped: 0, people: new Set() };
  const entries = [];
  await new Promise((ok, no) => { zf.on('entry', (e) => { entries.push(e); zf.readEntry(); }); zf.on('end', ok); zf.on('error', no); zf.readEntry(); });
  const open = (e) => new Promise((ok, no) => zf.openReadStream(e, (er, s) => (er ? no(er) : ok(s))));
  for (const e of entries) {
    const m = /^mail\/([^/]+)\/(.+)\.mbox$/.exec(e.fileName); if (!m || !emails.has(m[1])) continue;
    const email = m[1], folder = m[2]; result.people.add(email);
    const im = await imap(email);
    try {
      const exists = new Set((await im.list()).map((x) => x.path));
      if (!exists.has(folder)) await im.mailboxCreate(folder).catch(() => {});
      // message ids already in the folder, so a second restore does not duplicate
      const have = new Set(); const lock = await im.getMailboxLock(folder);
      try { if ((im.mailbox?.exists || 0) > 0) for await (const x of im.fetch('1:*', { envelope: true })) if (x.envelope?.messageId) have.add(x.envelope.messageId); } finally { lock.release(); }
      let buf = '';
      const flush = async (raw) => {   // raw = one mbox entry: the "From <sender> <date>" line, then the message
        const date = new Date((/^From \S+ ([^\n]+)\n/.exec(raw) || [])[1] || ''), msg = raw.replace(/^From [^\n]*\n/, '');
        if (!msg.trim()) return;
        const head = msg.slice(0, msg.indexOf('\n\n') + 1 || 4000);
        const mid = (/^message-id:\s*(<[^>]+>)/im.exec(head) || [])[1];
        if (mid && have.has(mid)) { result.skipped++; return; }
        const flags = ((/^X-GH-Flags: ([^\n]*)\n/m.exec(head) || [])[1] || '').split(' ').filter(Boolean).map((x) => `\\${x}`);
        const body = msg.replace(/^X-GH-Flags: [^\n]*\n/m, '').replace(/^>(>*From )/gm, '$1').replace(/\n/g, '\r\n');
        await im.append(folder, Buffer.from(body, 'latin1'), flags, isNaN(date) ? undefined : date);   // keeps the original received date
        result.added++; if (mid) have.add(mid);
      };
      for await (const chunk of await open(e)) {
        buf += chunk.toString('latin1');
        let i; while ((i = buf.indexOf('\n\nFrom ', 1)) !== -1) { const msg = buf.slice(0, i + 1); buf = buf.slice(i + 2); await flush(msg); }
      }
      await flush(buf);
    } finally { await im.logout().catch(() => {}); }
  }
  zf.close();
  return { added: result.added, skipped: result.skipped, people: result.people.size };
}

export { createReadStream };
