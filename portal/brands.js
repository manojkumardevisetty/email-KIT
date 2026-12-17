// Company brands: name, colour, logo, email domains, own web address (custom host), admins and plan limits.
// Stored as small JSON files on the portal's data volume: /data/brands/<slug>.json and /data/logos/<slug>.<ext>.
import { mkdir, readFile, writeFile, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const DIR = process.env.BRAND_DIR || '/data';
const B = join(DIR, 'brands'), LOGO = join(DIR, 'logos');
await mkdir(B, { recursive: true }); await mkdir(LOGO, { recursive: true });

export const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const HEX = /^#[0-9a-f]{6}$/i;
const LOGO_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

let cache = null;
async function load() {
  if (cache) return cache;
  const m = new Map();
  for (const f of await readdir(B).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    try { const b = JSON.parse(await readFile(join(B, f), 'utf8')); if (SLUG.test(b.slug)) m.set(b.slug, b); } catch {}
  }
  return (cache = m);
}
// Plans GlobalHostia sells per mailbox: what each company gets
export const TIERS = {
  mail: { name: 'Mail', perUserGb: 10, apps: ['home', 'mail', 'cal', 'people', 'settings'], features: [] },
  business: { name: 'Business', perUserGb: 30, apps: ['home', 'mail', 'chat', 'meet', 'cal', 'files', 'rec', 'people', 'settings'], features: ['meet', 'files', 'chat', 'notes', 'assistant'] },
  pro: { name: 'Pro', perUserGb: 100, apps: ['home', 'mail', 'chat', 'meet', 'cal', 'files', 'rec', 'people', 'settings'], features: ['meet', 'files', 'chat', 'notes', 'recordings', 'assistant', 'brand', 'host'] }   // recordings = call video (Pro only); notes = AI meeting notes
};
export const tierOf = (b) => { const k = b ? (TIERS[b.plan?.tier] ? b.plan.tier : 'pro') : 'pro'; return { tier: k, ...TIERS[k] }; };   // older companies and staff: everything
export const can = (b, feature) => tierOf(b).features.includes(feature);
export const defaults = (slug, name, domain) => ({
  slug, name, color: '#5b34d0', domains: domain ? [domain] : [], hosts: [], admins: [], logo: null,
  plan: { tier: 'business', mailboxes: 10, storageGb: 300, perUserGb: 30 }, created: Date.now(), updated: Date.now()
});
export async function list() { return [...(await load()).values()].sort((a, b) => a.name.localeCompare(b.name)); }
export async function get(slug) { return (await load()).get(slug) || null; }
export async function byDomain(domain) {
  domain = String(domain || '').toLowerCase();
  for (const b of (await load()).values()) if (b.domains.includes(domain)) return b;
  return null;
}
export async function byEmail(email) { return byDomain(String(email || '').split('@')[1]); }
export async function byHost(host) {
  host = String(host || '').toLowerCase().split(':')[0];
  for (const b of (await load()).values()) if ((b.hosts || []).includes(host)) return b;
  return null;
}
export async function save(b) {
  if (!SLUG.test(b.slug)) throw new Error('bad slug');
  b.updated = Date.now();
  const tmp = join(B, `.${b.slug}.json.tmp`);
  await writeFile(tmp, JSON.stringify(b, null, 2), 'utf8'); await rename(tmp, join(B, `${b.slug}.json`));
  (await load()).set(b.slug, b);
  return b;
}
export async function saveLogo(b, type, buf) {
  const ext = LOGO_TYPES[type];
  if (!ext) throw new Error('Logo must be PNG, JPG, WebP or SVG');
  if (buf.length > 512 * 1024) throw new Error('Logo must be under 512 KB');
  if (ext === 'svg' && /<script|on\w+\s*=|javascript:|<foreignObject/i.test(buf.toString('utf8'))) throw new Error('This SVG contains scripts');
  if (b.logo) await unlink(join(LOGO, b.logo)).catch(() => {});
  b.logo = `${b.slug}-${Date.now().toString(36)}.${ext}`;
  await writeFile(join(LOGO, b.logo), buf);
  return save(b);
}
export async function logoFile(b) {
  if (!b?.logo) return null;
  const ext = b.logo.split('.').pop();
  return { path: join(LOGO, b.logo), type: Object.keys(LOGO_TYPES).find((k) => LOGO_TYPES[k] === ext) };
}
// what browsers and the Meet app may see (no admins, no plan)
// sample company description (shown until the company writes its own; used on meeting link previews and invitations)
export const sampleDescription = (name) => `${name} uses GlobalHostia Workspace for business email, video meetings, team chat and file sharing.`;
// the company's logo and colour show on every plan; renaming the workspace is the Pro part (admin.saveLook)
export const publicView = (b, base = '') => b ? { slug: b.slug, name: b.name, tier: tierOf(b).tier, description: b.description || sampleDescription(b.name),
  logo: b.logo ? `${base}/brand/${b.slug}/logo?v=${b.updated}` : null, color: b.color || null, shareTemplate: b.shareTemplate || 'clean', updated: b.updated || 0 } : null;

/** Forget a company: its settings file and logo (mail, users and the domain are removed by admin.deleteCompany first). */
export async function remove(slug) {
  const b = await get(slug); if (!b) return;
  if (b.logo) await unlink(join(LOGO, b.logo)).catch(() => {});
  await unlink(join(B, `${slug}.json`)).catch(() => {});
  (await load()).delete(slug);
}
