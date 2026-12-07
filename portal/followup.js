// Follow-up reminders: "remind me if there's no reply in 3 days". Stored with the person's mail settings.
// When one is due: if the person has the phone app we look in their inbox for a reply from any recipient since sending
// (found -> the reminder is dropped quietly); otherwise, or when no reply came, they get a push and an email.
import * as Prefs from './prefs.js';
import * as Mobile from './mobile.js';
import * as NC from './nextcloud.js';
import * as Ops from './mailops.js';
import { send as push } from './push.js';

const MAX = 100, DAY = 864e5;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function add(email, { to, subject, days }) {
  const d = Math.round(Number(days)); if (!(d >= 1 && d <= 30)) return null;
  const rec = (Array.isArray(to) ? to : [to]).map((x) => String(x || '').toLowerCase().match(/[^\s<>,;]+@[^\s<>,;]+/)?.[0]).filter(Boolean).slice(0, 20);
  if (!rec.length) return null;
  const p = await Prefs.get(email); const list = (p.followups || []).slice(-(MAX - 1));
  const f = { id: Math.random().toString(36).slice(2, 10), to: rec, subject: String(subject || '').slice(0, 300), sent: Date.now(), due: Date.now() + d * DAY };
  await Prefs.set(email, { followups: [...list, f] }); return f;
}
export async function list(email) { return ((await Prefs.get(email)).followups || []).sort((a, b) => a.due - b.due); }
export async function remove(email, id) { const p = await Prefs.get(email); await Prefs.set(email, { followups: (p.followups || []).filter((f) => f.id !== id) }); }

const norm = (s) => String(s || '').toLowerCase().replace(/^((re|aw|fw|fwd|tr)\s*:\s*)+/g, '').trim();
async function replied(oidc, email, f) {
  const dev = (await Mobile.pushDevices()).find((d) => String(d.user?.email || '').toLowerCase() === email);
  if (!dev) return null;   // can't look: remind anyway
  try {
    const t = await Mobile.accessFor(dev, oidc); if (!t) return null;
    const box = await NC.mail(t, 60);
    return (box.messages || []).some((m) => m.date >= f.sent && f.to.includes(String(m.fromEmail || '').toLowerCase()) && (!f.subject || norm(m.subject).includes(norm(f.subject)) || norm(f.subject).includes(norm(m.subject))));
  } catch { return null; }
}
async function due(oidc) {
  const now = Date.now();
  for (const p of await Prefs.all()) {
    const email = String(p.email || '').toLowerCase(); const ready = (p.followups || []).filter((f) => f.due <= now); if (!email || !ready.length) continue;
    const retry = [];
    for (const f of ready) {
      try {
        const r = await replied(oidc, email, f);
        if (r !== true) {
          const who = f.to.join(', '), subj = f.subject || '(no subject)';
          const devs = (await Mobile.pushDevices()).filter((d) => String(d.user?.email || '').toLowerCase() === email && d.push.mail !== false);
          const pushed = devs.length ? (await push(devs.map((d) => ({ to: d.push.token, title: 'No reply yet', body: `${subj} — to ${who}`, sound: 'default', channelId: 'mail',
            data: { account: email, url: `/compose?to=${encodeURIComponent(f.to[0])}&subject=${encodeURIComponent(/^re:/i.test(subj) ? subj : `Re: ${subj}`)}` } }))).catch(() => [])).length > 0 : false;
          const mailed = await Ops.sendMail(email, `Follow up: ${subj}`, `You asked to be reminded if ${who} had not replied to "${subj}".\n\nIf they already replied, you can ignore this.`,
            `<p>You asked to be reminded if <b>${esc(who)}</b> had not replied to “${esc(subj)}”.</p><p style="color:#666">If they already replied, you can ignore this.</p>`).catch((e) => { console.warn('followup mail', email, e.message); return false; });
          // nothing reached them: keep it and try again in an hour (3 tries), so a mail outage never loses a reminder
          if (!pushed && !mailed) {
            const tries = (f.tries || 0) + 1;
            console.warn('followup not delivered', email, tries < 3 ? `try ${tries}, again in 1 h` : `try ${tries}, giving up: reminder dropped`, mailed === false && !process.env.NOTIFY_SMTP_USER ? '(NOTIFY_SMTP not set)' : '');
            if (tries < 3) retry.push({ ...f, tries, due: now + 3600e3 });
          }
        }
      } catch (e) { console.warn('followup', e.message); }
    }
    const left = ((await Prefs.get(email)).followups || []).filter((f) => f.due > now);
    await Prefs.set(email, { followups: [...left, ...retry] });
  }
}
let running = false;
export function start(oidc) {
  setInterval(async () => { if (running) return; running = true; try { await due(oidc); } catch {} finally { running = false; } }, 5 * 60e3).unref();
}
