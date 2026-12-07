// Public share links for meeting recordings. Anyone who received a recording can create a link; whoever has the link
// can watch and download it without signing in. A link stops working when it is turned off or when the recording
// is deleted (30 days after the meeting). One link per recording, stored as /data/recshares/<token>.json.
import { mkdir, readFile, writeFile, unlink, readdir, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const DIR = process.env.RECSHARE_DIR || '/data/recshares';
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function all() {
  let names = []; try { names = await readdir(DIR); } catch { return []; }
  const out = [];
  for (const n of names.filter((x) => x.endsWith('.json'))) { try { out.push(JSON.parse(await readFile(`${DIR}/${n}`, 'utf8'))); } catch {} }
  return out;
}
export async function forFile(file) { return (await all()).find((s) => s.file === file) || null; }
export async function create(file, by) {
  const have = await forFile(file); if (have) return have;
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  const s = { token: randomBytes(24).toString('base64url'), file, by: String(by || '').toLowerCase(), created: Date.now() };
  await writeFile(`${DIR}/${s.token}.json.tmp`, JSON.stringify(s), { mode: 0o600 }); await rename(`${DIR}/${s.token}.json.tmp`, `${DIR}/${s.token}.json`);
  return s;
}
export async function remove(file) { const s = await forFile(file); if (s) await unlink(`${DIR}/${s.token}.json`).catch(() => {}); return { ok: true }; }
export async function byToken(token) {
  if (!TOKEN.test(String(token))) return null;
  try { return JSON.parse(await readFile(`${DIR}/${token}.json`, 'utf8')); } catch { return null; }
}
/** Drop links whose recording no longer exists. */
export async function prune(exists) { for (const s of await all()) if (!(await exists(s.file))) await unlink(`${DIR}/${s.token}.json`).catch(() => {}); }

export function page({ token, title, at, expires, size, brand = 'GlobalHostia' }) {
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dubai' });
  const mb = size >= 1e9 ? `${(size / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(size / 1e6))} MB`;
  const src = `/r/${token}/video`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(brand)} Meet recording</title><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<style>:root{color-scheme:light dark;--ink:#171a26;--dim:#5b5f70;--bg:#f6f5fa;--card:#fff;--line:#e7e5ef;--a:#5b34d0;--warnbg:#fdecea;--warn:#b42318}
@media(prefers-color-scheme:dark){:root{--ink:#f2f2f2;--dim:#a3a3a3;--bg:#0b0b0f;--card:#16161c;--line:#2a2a33;--a:#c4b5fd;--warnbg:#3a1d1d;--warn:#ff9b8f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:980px;margin:0 auto;padding:20px max(16px,env(safe-area-inset-left)) 40px}
header{display:flex;align-items:center;gap:10px;margin-bottom:16px;font-weight:700}header img{width:28px;height:28px}
h1{font-size:clamp(20px,3vw,26px);margin:0 0 4px;text-wrap:balance}.dim{color:var(--dim);font-size:13.5px}
video{width:100%;max-height:70vh;border-radius:14px;background:#000;margin:14px 0}
.note{display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:14px 16px;border-radius:12px;background:var(--warnbg);border:1px solid var(--line)}
.note div{flex:1;min-width:220px}.note b{color:var(--warn)}
a.btn{display:inline-flex;align-items:center;gap:8px;padding:11px 18px;border-radius:10px;background:var(--a);color:#fff;font-weight:700;text-decoration:none}
@media(prefers-color-scheme:dark){a.btn{color:#111}}
footer{margin-top:28px;color:var(--dim);font-size:12.5px}</style></head><body><main>
<header><img src="/logo.svg" alt="">${esc(brand)} Meet</header>
<h1>${esc(title)}</h1><div class="dim">Meeting recording · ${esc(day(at))} · ${esc(mb)}</div>
<video controls preload="metadata" playsinline src="${src}"></video>
<div class="note"><div><b>This recording will be deleted on ${esc(day(expires))}.</b><br>Recordings are kept for 30 days after the meeting and then deleted automatically. This cannot be undone. Download it to keep a copy.</div>
<a class="btn" href="${src}?download=1" download>Download video</a></div>
<footer>Shared with you by a ${esc(brand)} Workspace user. Anyone with this link can watch it. <a href="/legal/privacy" style="color:inherit">Privacy</a></footer>
</main></body></html>`;
}
export const gone = () => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recording not available</title>
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;font:15px/1.5 system-ui,sans-serif;background:#f6f5fa;color:#171a26;padding:16px;text-align:center}@media(prefers-color-scheme:dark){body{background:#0b0b0f;color:#f2f2f2}}</style></head>
<body><div><h1 style="font-size:22px">This recording is no longer available</h1><p>The link was turned off, or the recording was deleted (recordings are kept for 30 days).</p></div></body></html>`;
