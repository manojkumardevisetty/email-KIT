// Per-person mail settings kept by the portal: email signature (and later: undo-send delay, snoozes).
// One small JSON file per person in /data/prefs, named by a hash of the email address.
import { mkdir, readFile, writeFile, readdir, rename, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { sanitize, toText } from './richtext.js';

const DIR = process.env.PREFS_DIR || '/data/prefs';
const file = (email) => `${DIR}/${createHash('sha256').update(String(email).toLowerCase()).digest('hex').slice(0, 32)}.json`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function get(email) {
  try { return { sigOn: true, signature: '', ...JSON.parse(await readFile(file(email), 'utf8')) }; } catch { return { sigOn: true, signature: '' }; }
}
export async function set(email, patch) {
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  const cur = await get(email); const next = { ...cur, ...patch, email: String(email).toLowerCase(), updated: Date.now() };
  await writeFile(`${file(email)}.tmp`, JSON.stringify(next), { mode: 0o600 }); await rename(`${file(email)}.tmp`, file(email));
  return next;
}
/** Delete everything kept for a person (signature, templates, follow-ups) — when their account is deleted. */
export async function remove(email) { await unlink(file(email)).catch(() => {}); }
/** All people with saved prefs (for background jobs such as snooze). */
export async function all() {
  let names = []; try { names = await readdir(DIR); } catch { return []; }
  const out = []; for (const n of names.filter((x) => x.endsWith('.json'))) { try { out.push(JSON.parse(await readFile(`${DIR}/${n}`, 'utf8'))); } catch {} }
  return out;
}

/** Fill {name} {first} {email} {company} in a company signature template. */
export function fill(tpl, user, company) {
  const name = user?.name || '', first = user?.first || name.split(' ')[0] || '';
  return String(tpl || '').replace(/\{(name|first|email|company)\}/g, (_, k) => esc({ name, first, email: user?.email || '', company: company || '' }[k]));
}
/** What goes under a new email: personal signature, company signature, or both (company mode 'always'). */
export function resolve(p, brand, user) {
  const personal = p.sigOn !== false ? sanitize(p.signature || '') : '';
  const company = brand?.signature ? sanitize(fill(brand.signature, user, brand.name)) : '';
  const mode = brand?.sigMode === 'always' ? 'always' : 'default';
  const html = mode === 'always' ? [personal, company].filter(Boolean).join('<br>') : (personal || (p.sigOn !== false ? company : ''));
  return { html, text: toText(html), personal: p.signature || '', sigOn: p.sigOn !== false, company, companyMode: mode };
}
export function clean(html) { return sanitize(String(html || '').slice(0, 20000)); }
