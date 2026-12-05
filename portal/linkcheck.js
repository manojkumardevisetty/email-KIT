/**
 * Suspicious links in an email: a link whose visible text names one website but that actually goes to another,
 * links to a bare IP address, and look-alike (punycode) addresses. Each is marked right after the link
 * ("⚠ goes to example.net") and a short notice is put at the top of the email.
 */
const SLD = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'ltd', 'plc', 'sch', 'mil', 'nic']);
export function site(host) {
  const p = String(host || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (p.length <= 2) return p.join('.');
  return SLD.has(p[p.length - 2]) && p[p.length - 1].length === 2 ? p.slice(-3).join('.') : p.slice(-2).join('.');
}
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const DOMAIN_IN_TEXT = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?=[\/\s:?#)\]]|$)/i;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&#x2f;/gi, '/').replace(/&#47;/g, '/').replace(/&nbsp;/g, ' ');

/** Why this link is suspicious, or '' when it looks fine. */
export function verdict(href, text) {
  const h = hostOf(decode(href)); if (!h) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[')) return `goes to a bare IP address (${h})`;
  if (h.split('.').some((l) => l.startsWith('xn--'))) return `goes to a look-alike address (${h})`;
  const shown = DOMAIN_IN_TEXT.exec(decode(text).replace(/<[^>]*>/g, ' ').trim());
  if (!shown) return '';
  const a = site(shown[1]), b = site(h);
  if (!a || !b || a === b) return '';
  if (/\.(png|jpe?g|gif|pdf|docx?|xlsx?|zip)$/i.test(shown[1])) return '';   // a file name, not a website
  return `says ${a} but goes to ${b}`;
}

export function markLinks(html, { dark = false } = {}) {
  let n = 0;
  const out = String(html).replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (all, attrs, inner) => {
    const m = /\bhref\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs); if (!m) return all;
    const why = verdict(m[2] ?? m[3] ?? '', inner); if (!why) return all;
    n++;
    return `${all}<span style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:6px;font:600 12px/1.4 system-ui,sans-serif;background:${dark ? '#3d1717' : '#fdecec'};color:${dark ? '#ffb4b4' : '#9b1c1c'}" title="${esc(why)}">⚠ ${esc(why)}</span>`;
  });
  if (!n) return { html: out, count: 0 };
  const note = `<div style="margin:0 0 14px;padding:10px 12px;border-radius:10px;font:13px/1.45 system-ui,sans-serif;background:${dark ? '#3d1717' : '#fdecec'};color:${dark ? '#ffb4b4' : '#9b1c1c'};border:1px solid ${dark ? '#6b2626' : '#f5b5b5'}"><b>Careful:</b> ${n === 1 ? 'a link in this email goes' : `${n} links in this email go`} somewhere other than the website ${n === 1 ? 'it shows' : 'they show'}. Do not sign in or pay through ${n === 1 ? 'it' : 'them'}.</div>`;
  return { html: note + out, count: n };
}
