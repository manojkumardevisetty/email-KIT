// Fixed-IP relay: lets a service without a fixed outbound IP (e.g. a website on Vercel) call IP-restricted APIs
// (WHMCS, DirectAdmin) from this server's IP, so their keys can be locked to this one address.
//
//   <method> https://relay.<domain>/fwd/<host>/<port>/<path>?<query>    header  x-relay-key: <RELAY_KEY>
//
// Only hosts:ports listed in RELAY_TARGETS are reachable; always HTTPS with certificate checks; redirects are
// passed back, never followed. Bodies stream both ways. Logs method, target, status and time only, never paths,
// query strings, headers or bodies (they carry credentials). No dependencies.
import http from 'node:http';
import https from 'node:https';
import { timingSafeEqual, createHash } from 'node:crypto';

const KEY = process.env.RELAY_KEY || '';
const PORT = Number(process.env.PORT || 8080);
const TIMEOUT = Number(process.env.RELAY_TIMEOUT_MS || 60_000);
const TARGETS = new Set(String(process.env.RELAY_TARGETS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));

if (KEY.length < 32) { console.error('relay: RELAY_KEY must be at least 32 characters; refusing to start'); process.exit(1); }
if (!TARGETS.size) { console.error('relay: RELAY_TARGETS is empty (e.g. my.example.com:443,panel.example.com:2222); refusing to start'); process.exit(1); }

const digest = (s) => createHash('sha256').update(String(s)).digest();
const KEY_D = digest(KEY);
const keyOk = (v) => typeof v === 'string' && timingSafeEqual(digest(v), KEY_D);

// Request headers we pass on; everything else (cookies, x-forwarded-*, the relay key) is dropped.
const PASS_REQ = ['authorization', 'content-type', 'content-length', 'accept', 'accept-encoding', 'user-agent', 'referer', 'x-directadmin-session-id'];
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer']);

const agent = new https.Agent({ keepAlive: true, maxSockets: 32 });

function send(res, code, msg) {
  res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(msg + '\n');
}

const server = http.createServer((req, res) => {
  const t0 = Date.now();
  if (req.url === '/healthz') return send(res, 200, 'ok');
  if (!keyOk(req.headers['x-relay-key'])) return send(res, 401, 'unauthorized');

  // /fwd/<host>/<port>/<rest>
  const m = /^\/fwd\/([a-z0-9.-]+)\/(\d{2,5})(\/[^?#]*)?(\?[^#]*)?$/i.exec(req.url || '');
  if (!m) return send(res, 400, 'bad request');
  const host = m[1].toLowerCase(); const port = Number(m[2]);
  const target = `${host}:${port}`;
  if (!TARGETS.has(target)) { console.warn(`relay: refused ${req.method} ${target}`); return send(res, 403, 'target not allowed'); }

  const headers = {};
  for (const h of PASS_REQ) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
  headers.host = port === 443 ? host : target;

  const up = https.request({ host, port, method: req.method, path: (m[3] || '/') + (m[4] || ''), headers, agent, servername: host, timeout: TIMEOUT }, (r) => {
    const out = {};
    for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k)) out[k] = v;
    res.writeHead(r.statusCode || 502, out);
    r.pipe(res);
    r.on('end', () => console.log(`relay: ${req.method} ${target} ${r.statusCode} ${Date.now() - t0}ms`));
  });
  up.on('timeout', () => up.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
  up.on('error', (e) => {
    console.warn(`relay: ${req.method} ${target} failed ${e.code || e.message} ${Date.now() - t0}ms`);
    if (!res.headersSent) send(res, e.code === 'ETIMEDOUT' ? 504 : 502, 'upstream unavailable'); else res.destroy();
  });
  req.on('aborted', () => up.destroy());
  req.pipe(up);
});

server.requestTimeout = TIMEOUT + 5_000;
server.listen(PORT, () => console.log(`relay: listening on ${PORT}; ${TARGETS.size} target(s) allowed`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => server.close(() => process.exit(0)));
