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
import { randomBytes } from 'node:crypto';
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
async function saveJobs(slug, list) { await mkdir(dir(slug), { recursive: true }); await writeFile(`${dir(slug)}/jobs.tmp`, JSON.stringify(list)); await rename(`${dir(slug)}/jobs.tmp`, `${dir(slug)}/jobs.json`); }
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
async function addMail(zip, email, tmp) {
  const im = await imap(email); let n = 0;
  try {
    for (const box of await im.list()) {
      if (box.flags?.has('\\Noselect')) continue;
      const f = `${tmp}/${randomBytes(6).toString('hex')}.mbox`, out = createWriteStream(f); let count = 0;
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
      zip.file(f, { name: `mail/${email}/${box.path.split(box.delimiter || '/').map(safe).join('/')}.mbox` });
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
  const cals = (await db.query('SELECT id, uri, displayname FROM oc_calendars WHERE principaluri = $1', [p])).rows;
  for (const c of cals) {
    const objs = (await db.query('SELECT calendardata FROM oc_calendarobjects WHERE calendarid = $1 AND calendartype = 0', [c.id])).rows.map((r) => String(r.calendardata));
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
async function addFiles(zip, uid, email) {
  const base = `${NC_DATA}/${uid}/files`;
  try { await stat(base); } catch { return false; }
  zip.directory(base, `files/${email}`); return true;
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
    const tmp = `${dir(b.slug)}/${id}.tmp`; await mkdir(tmp, { recursive: true });
    const { default: archiver } = await import('archiver');
    const out = createWriteStream(`${dir(b.slug)}/${id}.part`), zip = archiver('zip', { zip64: true, zlib: { level: 6 } });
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
      for (const p of people) {
        try { job.mail += await addMail(zip, p.email, tmp); } catch (e) { job.notes.push(`${p.email}: mail not saved (${e.message})`); }
        const uid = await ncUid(p.email).catch(() => '');
        if (db && uid) { try { const r = await addCalContacts(zip, db, uid, p.email); job.events += r.cal; job.contacts += r.card; } catch (e) { job.notes.push(`${p.email}: calendars/contacts not saved (${e.message})`); } }
        if (files && uid && !(await addFiles(zip, uid, p.email))) job.notes.push(`${p.email}: Files not reachable from the admin service`);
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
      const flush = async (msg) => {
        if (!msg.trim()) return;
        const head = msg.slice(0, msg.indexOf('\n\n') + 1 || 4000);
        const mid = (/^message-id:\s*(<[^>]+>)/im.exec(head) || [])[1];
        if (mid && have.has(mid)) { result.skipped++; return; }
        const flags = ((/^X-GH-Flags: ([^\n]*)\n/m.exec(head) || [])[1] || '').split(' ').filter(Boolean).map((x) => `\\${x}`);
        const body = msg.replace(/^X-GH-Flags: [^\n]*\n/m, '').replace(/^>(>*From )/gm, '$1').replace(/\n/g, '\r\n');
        await im.append(folder, Buffer.from(body, 'latin1'), flags); result.added++; if (mid) have.add(mid);
      };
      for await (const chunk of await open(e)) {
        buf += chunk.toString('latin1');
        let i; while ((i = buf.indexOf('\n\nFrom ', 1)) !== -1) { const msg = buf.slice(0, i + 1); buf = buf.slice(i + 2); await flush(msg.replace(/^From [^\n]*\n/, '')); }
      }
      await flush(buf.replace(/^From [^\n]*\n/, ''));
    } finally { await im.logout().catch(() => {}); }
  }
  zf.close();
  return { added: result.added, skipped: result.skipped, people: result.people.size };
}

export { createReadStream };
