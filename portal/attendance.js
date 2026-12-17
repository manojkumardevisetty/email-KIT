// Meeting attendance reports: Meet sends who joined, when and for how long once a call is over; we keep it in
// /data/attendance/<room>-<start>.json, email the host(s) and show it with the meeting's recording.
import { mkdir, readdir, readFile, rename, writeFile, unlink } from 'node:fs/promises';

const DIR = `${process.env.DATA_DIR || '/data'}/attendance`;
const KEEP_DAYS = Number(process.env.ATTENDANCE_KEEP_DAYS || 90);
const ROOM = /^[a-z0-9][a-z0-9-]{2,62}$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v, n) => String(v ?? '').replace(/[\r\n<>]+/g, ' ').trim().slice(0, n);

/** People merged by email (or name for guests): one row each, first join, last seen, total minutes (pure). */
export function summarise(people) {
  const by = new Map();
  for (const p of people || []) {
    const email = EMAIL.test(String(p.email || '')) ? String(p.email).toLowerCase() : '';
    const k = email || `name:${clean(p.name, 60).toLowerCase()}`;
    const first = Number(p.first) || 0, last = Math.max(Number(p.last) || 0, first);
    const a = by.get(k) || { name: clean(p.name, 60) || email.split('@')[0] || 'Guest', email, host: false, first, last, ms: 0, joins: 0 };
    a.first = Math.min(a.first, first); a.last = Math.max(a.last, last); a.ms += last - first; a.joins += 1; a.host ||= !!p.host;
    by.set(k, a);
  }
  return [...by.values()].sort((x, y) => x.first - y.first).map((a) => ({ ...a, minutes: Math.max(1, Math.round(a.ms / 60e3)) }));
}

export async function save(body) {
  const room = String(body?.room || '').toLowerCase(); if (!ROOM.test(room)) throw new Error('bad room');
  const start = Number(body.start) || Date.now(), end = Math.max(Number(body.end) || start, start);
  const hosts = [...new Set((body.hosts || []).map((h) => String(h).toLowerCase()).filter((h) => EMAIL.test(h)))].slice(0, 20);
  const rec = { room, start, end, hosts, people: summarise(body.people).slice(0, 500) };
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  const f = `${DIR}/${room}-${start}.json`;
  await writeFile(`${f}.tmp`, JSON.stringify(rec), { mode: 0o600 }); await rename(`${f}.tmp`, f);
  prune().catch(() => {});
  return rec;
}
async function prune() {
  const cut = Date.now() - KEEP_DAYS * 864e5;
  for (const f of await readdir(DIR).catch(() => [])) { const at = Number(/-(\d{10,})\.json$/.exec(f)?.[1]); if (at && at < cut) await unlink(`${DIR}/${f}`).catch(() => {}); }
}

/** The report for a meeting around a time (a recording's start), for someone who was in it or hosted it. */
export async function find(room, at, email) {
  room = String(room || '').toLowerCase(); email = String(email || '').toLowerCase();
  if (!ROOM.test(room)) return null;
  let best = null;
  for (const f of await readdir(DIR).catch(() => [])) {
    if (!f.startsWith(`${room}-`) || !f.endsWith('.json')) continue;
    let r; try { r = JSON.parse(await readFile(`${DIR}/${f}`, 'utf8')); } catch { continue; }
    if (!(r.hosts.includes(email) || r.people.some((p) => p.email === email))) continue;
    if (at && (at < r.start - 15 * 60e3 || at > r.end + 5 * 60e3)) continue;
    if (!best || Math.abs(r.start - (at || r.start)) < Math.abs(best.start - (at || best.start))) best = r;
  }
  return best;
}

const fmtTime = (ms, tz) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The host's email: a table of people (pure, so it can be tested). */
export function email(rec, { tz = 'Asia/Dubai', company = '', link = '' } = {}) {
  const day = new Date(rec.start).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz });
  const mins = Math.max(1, Math.round((rec.end - rec.start) / 60e3));
  const subject = `Attendance: meeting ${rec.room} · ${day}`;
  const lines = rec.people.map((p) => `${p.name}${p.email ? ` <${p.email}>` : ' (guest)'}${p.host ? ' · host' : ''} — ${fmtTime(p.first, tz)} to ${fmtTime(p.last, tz)}, ${p.minutes} min${p.joins > 1 ? ` (joined ${p.joins} times)` : ''}`);
  const text = `${company ? `${company} · ` : ''}Meeting ${rec.room}\n${day}, ${fmtTime(rec.start, tz)} to ${fmtTime(rec.end, tz)} (${mins} min), ${rec.people.length} ${rec.people.length === 1 ? 'person' : 'people'}\n\n${lines.join('\n')}\n${link ? `\nRecordings: ${link}\n` : ''}`;
  const rows = rec.people.map((p) => `<tr><td style="padding:8px 10px;border-top:1px solid #eee"><b>${esc(p.name)}</b>${p.host ? ' <span style="color:#6b7280">· host</span>' : ''}<br><span style="color:#6b7280;font-size:12px">${esc(p.email || 'guest')}</span></td>`
    + `<td style="padding:8px 10px;border-top:1px solid #eee;white-space:nowrap">${fmtTime(p.first, tz)}–${fmtTime(p.last, tz)}</td><td style="padding:8px 10px;border-top:1px solid #eee;text-align:right;white-space:nowrap">${p.minutes} min${p.joins > 1 ? `<br><span style="color:#6b7280;font-size:12px">${p.joins} joins</span>` : ''}</td></tr>`).join('');
  const html = `<div style="font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#111;max-width:620px">
<p style="margin:0 0 4px;color:#6b7280">${esc(company || 'Workspace Meet')} · Attendance</p><h2 style="margin:0 0 4px;font-size:20px">Meeting ${esc(rec.room)}</h2>
<p style="margin:0 0 16px;color:#374151">${esc(day)}, ${fmtTime(rec.start, tz)} to ${fmtTime(rec.end, tz)} · ${mins} min · ${rec.people.length} ${rec.people.length === 1 ? 'person' : 'people'}</p>
<table style="border-collapse:collapse;width:100%"><tr style="text-align:left;color:#6b7280;font-size:12px"><th style="padding:6px 10px;font-weight:600">Person</th><th style="padding:6px 10px;font-weight:600">In the call</th><th style="padding:6px 10px;font-weight:600;text-align:right">Time</th></tr>${rows}</table>
${link ? `<p style="margin:18px 0 0"><a href="${esc(link)}" style="color:#5b34d0">Open Recordings</a></p>` : ''}</div>`;
  return { subject, text, html };
}
