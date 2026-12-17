// Reads the signed-in user's calendar, files, storage and mail from the workspace app (Nextcloud),
// using the user's own sign-in token (Nextcloud user_oidc with bearer checking on). Every reader fails soft: null = not available.
const NC = (process.env.NEXTCLOUD_URL || 'http://nextcloud').replace(/\/$/, '');
// Note: Node's fetch cannot set the Host header; the workspace trusts the internal name "nextcloud" (scripts/portal.sh).

const jar = new Map();                          // person (token sub+sid) -> { cookie, exp }
const who = (token) => { try { const p = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()); return `${p.sub}|${p.sid || ''}`; } catch { return ''; } };
setInterval(() => { const n = Date.now(); for (const [k, v] of jar) if (v.exp < n) jar.delete(k); }, 300_000).unref();
function keep(key, r) {
  const set = r.headers.getSetCookie?.() || []; if (!key || !set.length) return;
  const cur = Object.fromEntries((jar.get(key)?.cookie || '').split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
  for (const c of set) { const pair = c.split(';')[0]; const [name, val] = [pair.split('=')[0], pair.slice(pair.indexOf('=') + 1)];
    if (!val || val === 'deleted' || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) delete cur[name]; else cur[name] = pair; }
  jar.set(key, { cookie: Object.values(cur).join('; '), exp: Date.now() + 20 * 60_000 });
}
export async function nc(token, path, { method = 'GET', body, headers = {}, timeout = 8000, duplex } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(NC + path, { method, body, signal: ctl.signal, redirect: 'manual', ...(duplex ? { duplex } : {}),
      headers: { Authorization: `Bearer ${token}`, 'OCS-APIRequest': 'true', Accept: 'application/json', 'X-Forwarded-Proto': 'https', ...(jar.get(who(token)) ? { Cookie: jar.get(who(token)).cookie } : {}), ...headers } });
    keep(who(token), r);
    if (r.status === 401 && jar.has(who(token))) jar.delete(who(token));
    if (!r.ok && r.status !== 207) throw new Error(`${method} ${path} -> ${r.status}`);
    return r;
  } finally { clearTimeout(t); }
}
export const enc = encodeURIComponent;
export const NC_URL = NC;
export const tag = (xml, name) => [...xml.matchAll(new RegExp(`<(?:[a-z0-9]+:)?${name}[^>]*>([\\s\\S]*?)</(?:[a-z0-9]+:)?${name}>`, 'gi'))].map((m) => m[1]);
export const unxml = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');

// ---------- storage ----------
export async function storage(token, uid) {
  // personal quota + shared company (team) folders, which Nextcloud does not count in the personal quota
  const r = await nc(token, `/remote.php/dav/files/${enc(uid)}/`, { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns"><d:prop><d:quota-used-bytes/><d:quota-available-bytes/><oc:size/><nc:mount-type/><d:displayname/></d:prop></d:propfind>' });
  const x = await r.text();
  const parts = x.split(/<d:response>/i).slice(1);
  const self = parts[0] || x;
  const personal = Number(tag(self, 'quota-used-bytes')[0] || 0), avail = Number(tag(self, 'quota-available-bytes')[0]);
  let company = 0; const folders = [];
  for (const p of parts.slice(1)) {
    if (!/group/i.test(tag(p, 'mount-type')[0] || '')) continue;
    const size = Number(tag(p, 'size')[0] || 0); company += size;
    folders.push({ name: unxml(tag(p, 'displayname')[0] || decodeURIComponent((tag(p, 'href')[0] || '').replace(/\/$/, '').split('/').pop() || '')), size });
  }
  return { used: personal + company, personal, company, folders, total: avail >= 0 ? personal + avail : null };
}

// ---------- recent files ----------
export async function recentFiles(token, uid, limit = 6) {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<d:searchrequest xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:basicsearch>
<d:select><d:prop><d:displayname/><d:getlastmodified/><d:getcontentlength/><d:getcontenttype/><oc:fileid/></d:prop></d:select>
<d:from><d:scope><d:href>/files/${enc(uid)}</d:href><d:depth>infinity</d:depth></d:scope></d:from>
<d:where><d:not><d:is-collection/></d:not></d:where>
<d:orderby><d:order><d:prop><d:getlastmodified/></d:prop><d:descending/></d:order></d:orderby>
<d:limit><d:nresults>${limit}</d:nresults></d:limit></d:basicsearch></d:searchrequest>`;
  const r = await nc(token, '/remote.php/dav/', { method: 'SEARCH', headers: { 'Content-Type': 'text/xml' }, body });
  const x = await r.text();
  return tag(x, 'response').map((resp) => {
    const href = unxml(tag(resp, 'href')[0] || '');
    const name = decodeURIComponent(href.split('/').filter(Boolean).pop() || '');
    const path = decodeURIComponent(href.replace(new RegExp(`^.*?/files/${uid}`), '')) || '/';
    return { name, path, modified: Date.parse(unxml(tag(resp, 'getlastmodified')[0])) || 0, size: Number(tag(resp, 'getcontentlength')[0] || 0),
      type: unxml(tag(resp, 'getcontenttype')[0] || ''), id: tag(resp, 'fileid')[0] || '' };
  }).filter((f) => f.name);
}

// ---------- calendar (today) ----------
function icsDate(v, params) {
  // 20261202T103000Z | 20261202T103000 (TZID=...) | 20261202 (all day)
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', z] = m;
  if (z) return { t: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s), allDay: false };
  const tz = /TZID=([^;:]+)/.exec(params || '')?.[1];
  // local wall time in the event's zone: compute the zone's offset at that moment
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  let off = 0;
  if (tz) { try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(guess)).reduce((a, x) => ((a[x.type] = x.value), a), {});
    off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - guess;
  } catch {} }
  return { t: guess - off, allDay: !m[4] };
}
function parseEvents(ics, calName, color, href = '', calHref = '') {
  const out = [];
  const text = ics.replace(/\r?\n[ \t]/g, '');
  for (const block of text.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0].replace(/BEGIN:VALARM[\s\S]*?END:VALARM\r?\n?/g, '');
    const get = (k) => { const m = new RegExp(`^${k}((?:;[^:\\n]*)?):(.*)$`, 'm').exec(body); return m ? { params: m[1], value: m[2].trim() } : null; };
    const s = get('DTSTART'), e = get('DTEND');
    if (!s) continue;
    if (/^STATUS:CANCELLED/mi.test(body)) continue;                 // cancelled meetings disappear from the calendar, home and Meet
    const start = icsDate(s.value, s.params), end = e ? icsDate(e.value, e.params) : null;
    if (!start) continue;
    const text2 = (k) => (get(k)?.value || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
    const blob = `${text2('LOCATION')} ${text2('DESCRIPTION')} ${text2('URL')}`;
    const meet = /https:\/\/(?:meet\.[^\s"<>]+|[a-z0-9.-]+\/meet\/[a-z0-9][a-z0-9-]{2,62}[^\s"<>]*)/i.exec(blob)?.[0] || '';
    const attendees = [...body.matchAll(/^ATTENDEE[^\n]*?mailto:([^\s\n]+)/gim)].map((m) => m[1].toLowerCase());
    out.push({ title: text2('SUMMARY') || '(no title)', start: start.t, end: end ? end.t : start.t + 3600_000, allDay: start.allDay,
      location: text2('LOCATION'), description: text2('DESCRIPTION').slice(0, 2000), meet, calendar: calName, calHref, color, href, uid: text2('UID'),
      organizer: (/^ORGANIZER[^\n]*?mailto:([^\s\n]+)/im.exec(body)?.[1] || '').toLowerCase(), attendees, recurring: /RRULE|RECURRENCE-ID/.test(body) });
  }
  return out;
}
const icsStamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
export async function calendars(token, uid) {
  const home = `/remote.php/dav/calendars/${enc(uid)}/`;
  const r = await nc(token, home, { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:x1="http://apple.com/ns/ical/"><d:prop><d:displayname/><d:resourcetype/><x1:calendar-color/></d:prop></d:propfind>' });
  const x = await r.text();
  const cals = tag(x, 'response').filter((resp) => /<(?:[a-z0-9]+:)?calendar\s*\/>/i.test(resp)).map((resp) => ({
    href: unxml(tag(resp, 'href')[0]).replace(/^https?:\/\/[^/]+/, ''), name: unxml(tag(resp, 'displayname')[0] || 'Calendar'), color: (tag(resp, 'calendar-color')[0] || '#5b34d0').slice(0, 7) }))
    .filter((c) => !/\/(inbox|outbox|trashbin)\/?$/.test(c.href));
  return cals;
}
export async function agenda(token, uid, from, to) {
  const cals = await calendars(token, uid);
  const query = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
<d:prop><c:calendar-data><c:expand start="${icsStamp(from)}" end="${icsStamp(to)}"/></c:calendar-data></d:prop>
<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${icsStamp(from)}" end="${icsStamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const lists = await Promise.all(cals.slice(0, 12).map(async (c) => {
    try {
      const rr = await nc(token, c.href, { method: 'REPORT', headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: query });
      return tag(await rr.text(), 'response').flatMap((resp) => parseEvents(unxml(tag(resp, 'calendar-data')[0] || ''), c.name, c.color, unxml(tag(resp, 'href')[0] || ''), c.href));
    } catch { return []; }
  }));
  return lists.flat().filter((e) => e.end > from && e.start < to).sort((a, b) => a.start - b.start);
}

// ---------- mail (through the workspace Mail app) ----------
/** Ask Mail to fetch new mail for a folder now (it otherwise waits for its background sync). Never throws. */
export async function syncBox(token, id) {
  const go = (init) => nc(token, `/apps/mail/api/mailboxes/${enc(id)}/sync`, { method: 'POST', body: JSON.stringify({ ids: [], init, sortOrder: 'newest' }), headers: { 'Content-Type': 'application/json' }, timeout: 15000 });
  try { await go(false); } catch (e) { if (/-> (409|428)$/.test(String(e?.message))) await go(true).catch(() => {}); }
}
export async function mail(token, limit = 8, { sync = false } = {}) {
  const accounts = await (await nc(token, '/apps/mail/api/accounts')).json();
  if (!Array.isArray(accounts) || !accounts.length) return { connected: false, unread: 0, messages: [] };
  const acc = accounts[0];
  const boxes = await (await nc(token, `/apps/mail/api/mailboxes?accountId=${enc(acc.accountId ?? acc.id)}`)).json();
  const list = boxes?.mailboxes || boxes || [];
  const inbox = list.find((b) => (b.specialRole === 'inbox') || /^inbox$/i.test(b.name || b.displayName || '')) || list[0];
  if (!inbox) return { connected: true, unread: 0, messages: [], email: acc.emailAddress };
  if (sync) await syncBox(token, inbox.databaseId ?? inbox.id);   // push poller: see mail that arrived since Mail's last sync
  const boxId = inbox.databaseId ?? inbox.id;
  const readList = async () => (await nc(token, `/apps/mail/api/messages?mailboxId=${enc(boxId)}&limit=${limit}`)).json();
  // a mailbox Mail has never synced answers 409: sync it once (first sync), then read again — Home works before Mail is ever opened
  let msgs; try { msgs = await readList(); } catch (e) { if (!/-> 409$/.test(String(e?.message))) throw e; await syncBox(token, boxId); msgs = await readList(); }
  const arr = Array.isArray(msgs) ? msgs : (msgs?.messages || []);
  return {
    connected: true, email: acc.emailAddress, unread: Number(inbox.unread || 0), mailboxId: inbox.databaseId ?? inbox.id,
    messages: arr.slice(0, limit).map((m) => ({
      id: m.databaseId ?? m.id, subject: m.subject || '(no subject)', from: m.from?.[0]?.label || m.from?.[0]?.email || 'Unknown',
      fromEmail: m.from?.[0]?.email || '', date: (m.dateInt || 0) * 1000, unread: !(m.flags?.seen), flagged: !!m.flags?.flagged,
      preview: (m.previewText || m.summary || '').slice(0, 160), attachments: !!m.flags?.hasAttachments }))
  };
}
