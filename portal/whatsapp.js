// WhatsApp Business inside Workspace (Meta's WhatsApp Cloud API). A company admin pastes their Meta keys once
// (Company admin → WhatsApp); client messages then arrive here through Meta's webhook and the team answers them from
// Workspace: one shared WhatsApp inbox per company, with assign, done/open and notes on who replied.
// Keys stay on the server (file readable by the app only) and are never sent to a browser.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';

const GRAPH = 'https://graph.facebook.com/v21.0';
const DIR = `${process.env.DATA_DIR || '/data'}/wa`;
const WINDOW = 24 * 3600_000;   // WhatsApp lets a business reply freely within 24 h of the client's last message
const slugOk = (s) => /^[a-z0-9-]{2,60}$/.test(String(s || ''));
const waOk = (s) => /^\d{6,20}$/.test(String(s || ''));
const clean = (s, n = 4096) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
class Http extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function readJson(f, dflt) { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return dflt; } }
async function writeJson(f, v) { await mkdir(f.slice(0, f.lastIndexOf('/')), { recursive: true, mode: 0o700 }); await writeFile(`${f}.tmp`, JSON.stringify(v), { mode: 0o600 }); await rename(`${f}.tmp`, f); }
const cfgFile = (slug) => `${DIR}/${slug}/config.json`;
const convFile = (slug, wa) => `${DIR}/${slug}/c/${wa}.json`;

// ---------- setup (company admin) ----------
export async function config(slug) { return slugOk(slug) ? readJson(cfgFile(slug), null) : null; }
/** What the admin page shows: never the token or app secret, only whether they are set. */
export async function setupView(slug, base) {
  const c = await config(slug) || {};
  return { connected: !!(c.phoneId && c.token), phoneId: c.phoneId || '', wabaId: c.wabaId || '', display: c.display || '', name: c.name || '',
    hasToken: !!c.token, hasSecret: !!c.appSecret, webhook: `${base}/wa/hook/${slug}`, verify: c.verify || '' };
}
export async function saveSetup(slug, body) {
  if (!slugOk(slug)) throw new Http(400, 'Bad company');
  const c = await config(slug) || { verify: randomBytes(18).toString('base64url') };
  const phoneId = String(body.phoneId ?? c.phoneId ?? '').trim(), wabaId = String(body.wabaId ?? c.wabaId ?? '').trim();
  if (!waOk(phoneId)) throw new Http(400, 'Phone number ID is the long number from Meta (WhatsApp → API setup)');
  if (wabaId && !waOk(wabaId)) throw new Http(400, 'WhatsApp Business Account ID is a long number');
  const token = String(body.token || '').trim() || c.token, appSecret = String(body.appSecret || '').trim() || c.appSecret;
  if (!token) throw new Http(400, 'Paste the access token (a permanent System User token is best)');
  if (!appSecret || !/^[a-f0-9]{32}$/i.test(appSecret)) throw new Http(400, 'Paste the App secret (Meta app → Settings → Basic): 32 letters and numbers');
  // check the keys work before saving
  const r = await fetch(`${GRAPH}/${phoneId}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) throw new Http(400, `Meta did not accept these keys: ${j?.error?.message || 'no answer'}`);
  const next = { ...c, phoneId, wabaId, token, appSecret, display: j.display_phone_number || '', name: j.verified_name || '', at: Date.now() };
  await writeJson(cfgFile(slug), next);
  return setupView(slug, '');
}
export async function removeSetup(slug) { if (!slugOk(slug)) return; const c = await config(slug); if (c) await writeJson(cfgFile(slug), { verify: c.verify }); }

// ---------- webhook from Meta ----------
export async function verifyHook(slug, q) {
  const c = await config(slug);
  if (c?.verify && q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === c.verify) return String(q['hub.challenge'] || '');
  return null;
}
/** Meta signs each call with the app secret; anything else is ignored. Returns the people/conversations that changed. */
export async function receive(slug, raw, sig) {
  const c = await config(slug); if (!c?.appSecret) return [];
  const want = 'sha256=' + createHmac('sha256', c.appSecret).update(raw).digest('hex');
  const a = Buffer.from(String(sig || '')), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Http(401, 'bad signature');
  let body; try { body = JSON.parse(raw.toString('utf8')); } catch { return []; }
  const changed = [];
  for (const e of body.entry || []) for (const ch of e.changes || []) {
    const v = ch.value || {}; if (v.metadata?.phone_number_id && v.metadata.phone_number_id !== c.phoneId) continue;
    const names = Object.fromEntries((v.contacts || []).map((x) => [x.wa_id, x.profile?.name || '']));
    for (const m of v.messages || []) {
      const wa = String(m.from || ''); if (!waOk(wa)) continue;
      const conv = await load(slug, wa); if (names[wa]) conv.name = clean(names[wa], 80);
      if (conv.msgs.some((x) => x.id === m.id)) continue;   // Meta may send the same message twice
      const t = Math.min(Date.now(), Number(m.timestamp) * 1000 || Date.now());
      conv.msgs.push({ id: m.id, dir: 'in', t, ...content(m) });
      conv.lastIn = Math.max(conv.lastIn || 0, t);   // the 24-hour window runs from when the client sent it
      conv.unread = (conv.unread || 0) + 1; if (conv.status === 'done') conv.status = 'open';
      await save(slug, conv); changed.push({ wa, name: conv.name, text: lastText(conv), assigned: conv.assigned || '' });
    }
    for (const s of v.statuses || []) {   // sent / delivered / read / failed for what the team sent
      const wa = String(s.recipient_id || ''); if (!waOk(wa)) continue;
      const conv = await load(slug, wa); const x = conv.msgs.find((y) => y.id === s.id); if (!x) continue;
      x.status = s.status; if (s.status === 'failed') x.error = clean(s.errors?.[0]?.title || s.errors?.[0]?.message || 'Not delivered', 200);
      await save(slug, conv); changed.push({ wa, status: true });
    }
  }
  return changed;
}
function content(m) {
  const t = m.type;
  if (t === 'text') return { type: 'text', text: clean(m.text?.body) };
  if (['image', 'video', 'audio', 'document', 'sticker'].includes(t)) { const x = m[t] || {}; return { type: t, media: String(x.id || ''), mime: clean(x.mime_type, 80), name: clean(x.filename, 160), text: clean(x.caption) }; }
  if (t === 'location') return { type: 'location', text: `${m.location?.name || ''} ${m.location?.address || ''}`.trim(), lat: m.location?.latitude, lng: m.location?.longitude };
  if (t === 'button') return { type: 'text', text: clean(m.button?.text) };
  if (t === 'interactive') return { type: 'text', text: clean(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title) };
  if (t === 'contacts') return { type: 'text', text: (m.contacts || []).map((x) => `${x.name?.formatted_name || ''} ${(x.phones || []).map((p) => p.phone).join(', ')}`).join('; ') };
  return { type: 'text', text: '(A message type Workspace does not show yet)' };
}
const lastText = (c) => { const m = c.msgs[c.msgs.length - 1]; return m ? (m.text || (m.type === 'text' ? '' : `[${m.type}]`)) : ''; };

// ---------- conversations ----------
async function load(slug, wa) { return readJson(convFile(slug, wa), { wa, name: '', msgs: [], status: 'open', assigned: '', unread: 0, lastIn: 0, notes: [] }); }
async function save(slug, conv) { conv.msgs = conv.msgs.slice(-2000); conv.at = Date.now(); await writeJson(convFile(slug, conv.wa), conv); }
export async function list(slug, { filter = 'open', me = '' } = {}) {
  const files = await readdir(`${DIR}/${slug}/c`).catch(() => []);
  const all = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => readJson(`${DIR}/${slug}/c/${f}`, null)));
  return all.filter(Boolean).filter((c) => filter === 'all' || (filter === 'mine' ? c.assigned === me && c.status !== 'done' : filter === 'done' ? c.status === 'done' : c.status !== 'done'))
    .map((c) => ({ wa: c.wa, name: c.name, last: lastText(c), at: c.msgs[c.msgs.length - 1]?.t || 0, unread: c.unread || 0, status: c.status, assigned: c.assigned || '', open: Date.now() - (c.lastIn || 0) < WINDOW }))
    .sort((a, b) => b.at - a.at).slice(0, 300);
}
export async function get(slug, wa) {
  if (!waOk(wa)) throw new Http(400, 'Bad number');
  const c = await load(slug, wa); if (!c.msgs.length && !c.name) throw new Http(404, 'No conversation with this number');
  if (c.unread) { c.unread = 0; await save(slug, c); }
  return { ...c, open: Date.now() - (c.lastIn || 0) < WINDOW, windowEnds: (c.lastIn || 0) + WINDOW };
}
export async function update(slug, wa, body, who) {
  if (!waOk(wa)) throw new Http(400, 'Bad number');
  const c = await load(slug, wa);
  if (typeof body.status === 'string') c.status = body.status === 'done' ? 'done' : 'open';
  if (typeof body.assigned === 'string') c.assigned = body.assigned.toLowerCase().slice(0, 120);
  if (typeof body.note === 'string' && body.note.trim()) c.notes = [...(c.notes || []), { t: Date.now(), by: who, text: clean(body.note, 2000) }].slice(-200);
  await save(slug, c); return { ok: true };
}

// ---------- sending ----------
async function graph(c, path, init = {}) {
  const r = await fetch(`${GRAPH}/${path}`, { ...init, headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) throw new Http(502, `WhatsApp: ${j?.error?.error_user_msg || j?.error?.message || 'no answer from Meta'}`);
  return j;
}
/** Free text (inside the 24-hour window) or an approved template (to start or restart a conversation). */
export async function send(slug, wa, body, who) {
  const c = await config(slug); if (!c?.token) throw new Http(400, 'WhatsApp is not connected. Ask your company admin.');
  if (!waOk(wa)) throw new Http(400, 'Use the full number with country code, digits only (e.g. 971501234567)');
  const conv = await load(slug, wa);
  let payload, shown;
  if (body.template) {
    const name = String(body.template).replace(/[^a-z0-9_]/g, '').slice(0, 512), language = String(body.language || 'en').replace(/[^A-Za-z_]/g, '').slice(0, 10);
    payload = { type: 'template', template: { name, language: { code: language } } }; shown = `[Template: ${name}]`;
  } else {
    const text = clean(body.text).trim(); if (!text) throw new Http(400, 'Write a message');
    if (Date.now() - (conv.lastIn || 0) > WINDOW) throw new Http(400, 'More than 24 hours since their last message: WhatsApp only allows an approved template now. Pick one under Templates.');
    payload = { type: 'text', text: { body: text, preview_url: true } }; shown = text;
  }
  const r = await graph(c, `${c.phoneId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: wa, ...payload }) });
  conv.msgs.push({ id: r.messages?.[0]?.id || `local-${Date.now()}`, dir: 'out', t: Date.now(), type: 'text', text: shown, by: who, status: 'sent' });
  if (!conv.assigned) conv.assigned = who;
  await save(slug, conv); return { ok: true };
}
export async function templates(slug) {
  const c = await config(slug); if (!c?.token || !c.wabaId) return [];
  const j = await graph(c, `${c.wabaId}/message_templates?fields=name,language,status,category&limit=100`).catch(() => ({ data: [] }));
  return (j.data || []).filter((t) => t.status === 'APPROVED').map((t) => ({ name: t.name, language: t.language, category: t.category }));
}
/** A photo or file a client sent: fetched from Meta with the company's token (Meta's link needs it). */
export async function media(slug, id) {
  const c = await config(slug); if (!c?.token || !/^\d{6,30}$/.test(String(id))) throw new Http(404, 'Not found');
  const meta = await graph(c, id);
  const r = await fetch(meta.url, { headers: { Authorization: `Bearer ${c.token}` }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Http(502, 'Could not fetch the file from WhatsApp');
  return { type: meta.mime_type || 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) };
}
export const configured = async (slug) => !!(await config(slug))?.token;
