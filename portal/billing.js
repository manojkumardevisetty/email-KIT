// Company plan, users and upgrades, for the admin console. GlobalHostia's billing (WHMCS, behind globalhostia.com) is the
// source of truth: we ask globalhostia.com/api/workspace/billing (server-to-server, WORKSPACE_LINK_SECRET) for the company's
// paid users, plan and renewal date, keep the company's limits in step with it, and start "more users" / "upgrade" invoices
// (charged for the rest of the year, same renewal date). Paying the invoice raises the limits on the next look.
import * as Brands from './brands.js';
import * as Admin from './admin.js';

const env = process.env;
const SITE = String(env.GH_SITE_URL || 'https://globalhostia.com').replace(/\/$/, '');
class Http extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }
const cache = new Map();   // slug → { at, v }

async function call(b, body) {
  if (String(env.WORKSPACE_LINK_SECRET || '').length < 32) throw new Http(503, 'Online billing is not set up yet. Contact GlobalHostia to change your plan.', 'unavailable');
  const r = await fetch(`${SITE}/api/workspace/billing`, { method: 'POST', signal: AbortSignal.timeout(55_000),
    headers: { authorization: `Bearer ${env.WORKSPACE_LINK_SECRET}`, 'content-type': 'application/json' },
    body: JSON.stringify({ emails: b.admins || [], domains: b.domains || [], ...body }) }).catch(() => null);
  if (!r) throw new Http(503, 'Billing did not answer. Try again in a minute.', 'unavailable');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Http(r.status >= 500 ? 503 : r.status, j.error || 'Billing did not answer. Try again in a minute.', j.code);
  return j;
}

/** Trial / paid / unpaid: pause sign-in when an invoice is left unpaid past its grace, restore when paid. */
async function syncState(b, s) {
  if (!s.found) return;
  const before = JSON.stringify(b.billing || {});
  b.billing = { ...(b.billing || {}), state: s.state, trialEnds: s.trialEnds || null, renews: s.renews, overdue: s.overdue || null };
  if (s.state === 'paused' && !b.billing.paused) await Admin.pauseCompany(b, s.trialEnds ? 'trial ended without payment' : 'invoice unpaid');
  else if (s.state !== 'paused' && b.billing.paused) await Admin.resumeCompany(b);
  else if (JSON.stringify(b.billing) !== before) await Brands.save(b);
}
/** Every 30 minutes: every company billed through globalhostia.com (trial, renewal, payment). */
export function startLoop() {
  const run = async () => {
    for (const b of await Brands.list().catch(() => [])) {
      if (!b.billing) continue;
      try { const s = await call(b, { action: 'status' }); await sync(b, s, 0); await syncState(b, s); cache.delete(b.slug); }
      catch (e) { if (e.status !== 404) console.warn('billing loop', b.slug, e.message); }
    }
  };
  setTimeout(run, 60_000); setInterval(run, 30 * 60_000);
}

/** Keep the company's limits in step with what it pays for. Never lowers below the mailboxes already in use. */
async function sync(b, s, inUse) {
  if (!s.found) return;
  const t = Brands.TIERS[s.tier] ? s.tier : b.plan?.tier;
  const per = Brands.TIERS[t]?.perUserGb || b.plan?.perUserGb || 10;
  const seats = Math.max(Number(s.seats) || 0, inUse || 0, 1);
  const want = { tier: t, mailboxes: seats, perUserGb: per, storageGb: seats * per };
  const p = b.plan || {};
  if (p.tier !== want.tier || p.mailboxes !== want.mailboxes || p.perUserGb !== want.perUserGb || p.storageGb !== want.storageGb) {
    b.plan = { ...p, ...want }; await Brands.save(b);
  }
}

export async function status(ctx, inUse, fresh = false) {
  const b = ctx.b, c = cache.get(b.slug);
  if (!fresh && c && Date.now() - c.at < 60_000) return c.v;
  const s = await call(b, { action: 'status' });
  await sync(b, s, inUse); await syncState(b, s);
  const v = s.found ? { ...s, plan: b.plan } : { found: false, plan: b.plan };
  cache.set(b.slug, { at: Date.now(), v });
  return v;
}
export async function buySeats(ctx, add) {
  const r = await call(ctx.b, { action: 'seats', add: Math.floor(Number(add) || 0) });
  cache.delete(ctx.b.slug); return r;
}
export async function upgrade(ctx, tier) {
  const r = await call(ctx.b, { action: 'upgrade', tier: String(tier || '') });
  cache.delete(ctx.b.slug); return r;
}
