// Push poller for the mobile app: every minute, for each device with push on, look for new inbox mail and new chat
// messages with the person's own token and send a notification through the Expo push service.
// Calendar reminders are scheduled on the phone itself (local notifications), so they work offline too.
import * as Mobile from './mobile.js';
import * as NC from './nextcloud.js';
import * as W from './work.js';
import * as Brands from './brands.js';
import * as Countdown from './countdown.js';
import * as Prefs from './prefs.js';

const EXPO = 'https://exp.host/--/api/v2/push/send';
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

export async function send(messages) {
  if (!messages.length) return [];
  const out = [];
  for (let i = 0; i < messages.length; i += 90) {
    const r = await fetch(EXPO, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(messages.slice(i, i + 90)), signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) console.warn('[push] Expo push service', r ? r.status : 'unreachable', JSON.stringify(j.errors || j).slice(0, 400));
    for (const x of j.data || []) if (x?.status === 'error') console.warn('[push] not delivered:', x.details?.error || '', String(x.message || '').slice(0, 300));
    const ok = (j.data || []).filter((x) => x?.status === 'ok');
    if (ok.length) console.log('[push] sent', ok.length, 'ticket', ok.map((x) => x.id).join(','));
    out.push(...(j.data || []));
  }
  return out;
}

/** What is new for one device since last time (pure: easy to test). */
export function diff(seen, { mail, rooms }, prefs) {
  const next = { mail: seen.mail || 0, chat: { ...(seen.chat || {}) }, call: { ...(seen.call || {}) } }, notes = [];
  const first = !seen.mail && !seen.chat;
  if (mail?.connected && prefs.mail) {
    const fresh = (mail.messages || []).filter((m) => m.unread && m.id > (seen.mail || 0));
    next.mail = Math.max(seen.mail || 0, ...(mail.messages || []).map((m) => m.id));
    if (!first) for (const m of fresh.slice(0, 3)) notes.push({ kind: 'mail', id: m.id, title: prefs.preview ? m.from : 'New email', body: prefs.preview ? clip(m.subject, 120) : 'Open Workspace to read it.', badge: mail.unread });
  }
  if (rooms && prefs.chat) {
    for (const r of rooms) {
      const at = r.last?.at || 0;
      if (!first && r.unread > 0 && at > (seen.chat?.[r.token] || 0)) notes.push({ kind: 'chat', token: r.token, title: prefs.preview ? r.name : 'New chat message', body: prefs.preview ? clip(`${r.type === 'group' && r.last?.who ? `${r.last.who}: ` : ''}${r.last?.text || ''}`, 140) : 'Open Workspace to read it.' });
      if (at) next.chat[r.token] = Math.max(at, seen.chat?.[r.token] || 0);
      // a call started in a chat the person is not already in: ring the phone (once per call)
      if (r.call && !r.inCall) { if (!first && r.call > (seen.call?.[r.token] || 0)) notes.push({ kind: 'call', token: r.token, title: prefs.preview ? `${r.name} is calling` : 'Incoming call', body: 'Tap to open the chat and join the call.' }); next.call[r.token] = r.call; }
    }
  }
  return { next, notes: notes.slice(0, 5) };
}

let running = false;
export async function tick(oidc) {
  if (running) return; running = true;
  try {
    // several phones at once (not one by one), so a big company still gets alerts within the minute
    const queue = await Mobile.pushDevices(), workers = Math.min(8, queue.length);
    await Promise.all(Array.from({ length: workers }, async () => { for (let d; (d = queue.shift());) await one(d, oidc); }));
  } finally { running = false; }
}
// the inbox, plus the newest mail of the tabs this person also wants alerts for (Settings → Mail → Inbox tabs)
async function mailFor(t, email) {
  const inbox = await NC.mail(t, 10, { sync: true }); if (inbox) inbox.inboxIds = (inbox.messages || []).map((m) => m.id);
  const tabs = ((await Prefs.get(email).catch(() => ({}))).alertTabs || []).filter((x) => /^(transactions|updates|promotions|social)$/.test(x));
  if (!tabs.length || !inbox?.connected) return inbox;
  const all = await W.allMessages(t).catch(() => null); if (!all) return inbox;
  const extra = all.messages.filter((m) => tabs.includes(m.tab)).map((m) => ({ id: m.id, from: m.from?.name || m.from?.email || '', subject: m.subject, unread: m.unread, date: m.date }));
  return { ...inbox, messages: [...inbox.messages, ...extra].sort((a, b) => b.id - a.id).slice(0, 20) };
}
async function one(d, oidc) {
      try {
        const t = await Mobile.accessFor(d, oidc); if (!t) return;
        const [mail, rooms] = await Promise.all([
          d.push.mail ? mailFor(t, d.user.email).catch(() => null) : null,
          d.push.chat ? W.rooms(t).catch(() => null) : null]);
        const { next, notes: all } = diff(d.push.seen || {}, { mail, rooms }, d.push);
        // new Inbox mail may be moved to a tab by the sorter a moment later: let it sort first, then notify only for
        // what stays in Primary (mail moved to a tab notifies as that tab, if the person switched it on)
        let notes = all;
        const inboxIds = new Set((mail?.inboxIds || []).map(Number)), held = notes.filter((n) => n.kind === 'mail' && inboxIds.has(Number(n.id)));
        if (held.length && await W.sortOn(d.user.email).catch(() => false)) {
          const askAt = Date.now(); await W.sortAsk(d.user.email).catch(() => {});
          for (let i = 0; i < 12 && (await W.sortRanAt(d.user.email).catch(() => 0)) < askAt; i++) await new Promise((ok) => setTimeout(ok, 1000));
          const now = await NC.mail(t, 10, { sync: true }).catch(() => null);
          if (now?.connected) { const still = new Set(now.messages.map((m) => Number(m.id))); notes = notes.filter((n) => !held.includes(n) || still.has(Number(n.id))); }
        }
        if (notes.length) {
          const res = await send(notes.map((n) => ({ to: d.push.token, title: n.title, body: n.body, sound: 'default', priority: 'high',
            channelId: n.kind === 'mail' ? 'mail' : n.kind === 'call' ? 'reminders' : 'chat', ...(n.kind === 'call' ? { interruptionLevel: 'time-sensitive' } : {}), ...(n.badge != null ? { badge: n.badge } : {}),
            subtitle: d.user.email, data: { account: d.user.email, ...(n.kind === 'mail' ? { url: `/message/${n.id}` } : { url: `/chat/${n.token}` }) } })));
          if (!res.length) return;   // push service unreachable: keep them as new and try again next minute
          if (res.some((x) => x?.details?.error === 'DeviceNotRegistered')) { await Mobile.setPushOff(d.id); return; }
        }
        // morning briefing: once a day after 08:00 local time, for plans with the assistant (Business/Pro)
        // morning briefing and evening wrap-up: once a day each, on Business/Pro
        // app 1.2.7+: the meeting countdown (Live Activity / pinned card) replaces the prep alert and the phone's own reminders
        if (d.push.cd) {
          if (d.push.meet !== false && d.user?.id) {
            const running = d.push.seen?.cd?.key && !d.push.seen.cd.ended;
            const { events, fresh } = await agendaOf(d, t, running ? 55e3 : 5 * 60e3);
            next.cd = await Countdown.step(d, events, await Brands.byEmail(d.user.email).catch(() => null), { send, agendaFresh: fresh }).catch((e) => (console.warn('countdown', e.message), d.push.seen?.cd || {}));
          }
        } else {
          const prepped = await prep(d, t).catch((e) => (console.warn('prep', e.message), null));
          next.prep = prepped || d.push.seen?.prep || {};
        }
        for (const k of ['brief', 'wrap']) {
          const was = d.push.seen?.[k], day = await daily(k, d, t, mail, rooms, was).catch((e) => (console.warn(k, e.message), null));
          if (day || was) next[k] = day || was;
        }
        await Mobile.saveSeen(d.id, next);
      } catch (e) { console.warn('push', e.message); }
}
/** Video call started from a chat in the app or web: ring everyone else in that chat on their phones (app closed too). */
const BRIEF_HOUR = Number(process.env.BRIEF_HOUR || 8), WRAP_HOUR = Number(process.env.WRAP_HOUR || 18);
async function daily(kind, d, t, mail, rooms, last) {
  if (d.push.brief === false) return null;
  const tz = d.push.tz || 'Asia/Dubai', from = kind === 'wrap' ? WRAP_HOUR : BRIEF_HOUR;
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).reduce((a, x) => ((a[x.type] = x.value), a), {});
  const today = `${p.year}-${p.month}-${p.day}`;
  if (last === today || +p.hour < from || +p.hour > from + 3) return null;      // a phone off for those hours skips that day
  if (!Brands.can(await Brands.byEmail(d.user.email), 'assistant')) return today;
  const m = mail || await NC.mail(t, 10).catch(() => null), r = rooms || await W.rooms(t).catch(() => null);
  const unread = m?.unread || 0, chats = (r || []).filter((x) => x.unread).length;
  const bits = [unread && `${unread} unread email${unread === 1 ? '' : 's'}`, chats && `${chats} chat${chats === 1 ? '' : 's'} waiting`].filter(Boolean);
  const msg = kind === 'wrap'
    ? { title: 'Your evening wrap-up 🌙', body: `${bits.length ? `Still open: ${bits.join(' · ')}. ` : 'All caught up today. '}Tap to see tomorrow.`, url: '/briefing?mode=evening' }
    : { title: 'Your daily briefing is ready ✨', body: `${bits.length ? `${bits.join(' · ')}. ` : ''}Tap to see your day at a glance.`, url: '/briefing' };
  const res = await send([{ to: d.push.token, title: msg.title, body: msg.body, sound: 'default', priority: 'high', channelId: 'mail',
    subtitle: d.user.email, data: { account: d.user.email, kind: 'brief', url: msg.url } }]);
  return res.length ? today : null;
}

// Meeting prep: about 10 minutes before a meeting (not all-day), one notification with who it is with and a Join button.
// The calendar is read at most every 5 minutes per device (it is not cheap); the 10-minute window is checked every minute.
const agendaCache = new Map();
/** The next hour of meetings for one device, re-read when older than maxAge. fresh = read successfully. */
async function agendaOf(d, t, maxAge) {
  const now = Date.now(); let c = agendaCache.get(d.id);
  if (!c || now - c.at > maxAge) {
    let fresh = true; const events = await NC.agenda(t, d.user.id, now - 15 * 60e3, now + 3600e3).catch(() => { fresh = false; return null; });
    c = { at: fresh ? now : (c?.at || 0), events: events || c?.events || [], fresh }; agendaCache.set(d.id, c);
  }
  return c;
}
const PREP_MIN = Number(process.env.PREP_MINUTES || 10);
async function prep(d, t) {
  if (d.push.prep === false || !d.user?.id) return null;
  const now = Date.now(); let c = agendaCache.get(d.id);
  if (!c || now - c.at > 5 * 60e3) { c = { at: now, events: await NC.agenda(t, d.user.id, now, now + 3600e3).catch(() => []) }; agendaCache.set(d.id, c); }
  const seen = { ...(d.push.seen?.prep || {}) };
  for (const k of Object.keys(seen)) if (seen[k] < now - 86_400_000) delete seen[k];       // forget old ones
  const due = c.events.filter((e) => !e.allDay && e.uid && e.start - now <= (PREP_MIN + 1) * 60e3 && e.start - now > (PREP_MIN - 4) * 60e3 && !seen[`${e.uid}@${e.start}`]);
  for (const e of due.slice(0, 2)) {
    const me = d.user.email.toLowerCase(), people = [e.organizer, ...(e.attendees || [])].filter((x) => x && x !== me);
    const names = people.slice(0, 3).map((x) => x.split('@')[0]).join(', ') + (people.length > 3 ? ` +${people.length - 3}` : '');
    const mins = Math.max(1, Math.round((e.start - now) / 60e3));
    const res = await send([{ to: d.push.token, title: `In ${mins} min: ${clip(e.title, 60)}`, body: `${names ? `With ${names}. ` : ''}Tap for your prep${e.meet ? ' or Join' : ''}.`, sound: 'default', priority: 'high',
      channelId: 'reminders', interruptionLevel: 'time-sensitive', subtitle: d.user.email, ...(e.meet ? { categoryId: 'meetprep' } : {}),
      data: { account: d.user.email, kind: 'prep', url: `/prep?uid=${encodeURIComponent(e.uid)}&start=${e.start}`, ...(e.meet ? { join: `/meet/room?url=${encodeURIComponent(e.meet)}` } : {}) } }]);
    if (res.length) seen[`${e.uid}@${e.start}`] = e.start;
  }
  return seen;
}

export async function ring(t, token, link, by) {
  const people = new Set(await W.participants(t, token)); const me = [by.id, by.email].map((x) => String(x || '').toLowerCase());
  const to = (await Mobile.pushDevices()).filter((d) => d.push.chat !== false && [d.user?.id, d.user?.email].some((x) => x && people.has(String(x).toLowerCase())) && ![d.user?.id, d.user?.email].some((x) => x && me.includes(String(x).toLowerCase())));
  if (!to.length) return { rang: 0 };
  await send(to.map((d) => ({ to: d.push.token, title: `${by.name || by.email} is calling`, body: 'Tap to join the video call.', sound: 'default', priority: 'high', channelId: 'reminders',
    interruptionLevel: 'time-sensitive', subtitle: d.user.email, data: { account: d.user.email, kind: 'meet', url: `/meet/room?url=${encodeURIComponent(link)}` } })));
  return { rang: to.length };
}
/** "Send a test notification" from the app: straight to this phone, with the push service's answer. */
export async function test(rec) {
  if (!rec?.push?.token) return { ok: false, error: 'Notifications are off for this phone. Turn them on in Settings, then try again.' };
  const [r] = await send([{ to: rec.push.token, title: 'Notifications work', body: 'You will get new email, chat messages and calls here.', sound: 'default', priority: 'high', channelId: 'mail', data: { url: '/' } }]);
  return r?.status === 'ok' ? { ok: true } : { ok: false, error: r?.message || 'The push service did not answer', code: r?.details?.error || '' };
}
export function start(oidc) {
  if (process.env.MOBILE_PUSH === '0') return;
  setInterval(() => tick(oidc).catch(() => {}), Number(process.env.MOBILE_PUSH_EVERY || 60) * 1000).unref();
}

/** WhatsApp: a client message pushes to the phones of the company (only the assigned person's, once assigned). */
export async function whatsapp(domains, items) {
  if (!items.length) return;
  const ds = domains.map((d) => `@${String(d).toLowerCase()}`);
  const devs = (await Mobile.pushDevices()).filter((d) => d.push?.chat !== false && ds.some((x) => String(d.user?.email || '').toLowerCase().endsWith(x)));
  const msgs = [];
  for (const it of items) for (const d of devs) {
    const me = String(d.user.email).toLowerCase(); if (it.assigned && it.assigned !== me) continue;
    msgs.push({ to: d.push.token, title: d.push.preview ? `WhatsApp · ${it.name || '+' + it.wa}` : 'New WhatsApp message', body: d.push.preview ? clip(it.text || 'New message', 140) : 'Open Workspace to read it.',
      sound: 'default', priority: 'high', channelId: 'chat', subtitle: d.user.email, data: { account: d.user.email, url: `/whatsapp/${it.wa}` } });
  }
  if (msgs.length) await send(msgs.slice(0, 200)).catch(() => {});
}

