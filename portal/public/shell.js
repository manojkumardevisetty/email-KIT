// the Mac/iPad app shows this web layout: mark the page so the app-only styles apply (larger mail list, work.css)
if (window.GH_APP) document.documentElement.classList.add('gh-app');
// Shared frame for Mail, Calendar, Files and Recordings: icons, top bar, app rail, company look, account menu, helpers.
// Pages put their content in <main id="page"> and use window.GH once GH.ready resolves. Built with DOM calls only.
(() => {
  const P = {
    copy: 'M9 9h10v12H9zM5 15V3h10',
    home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
    mail: 'M3 7l8.1 5.6a1.6 1.6 0 0 0 1.8 0L21 7M5.5 4.5h13a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3z',
    chat: 'M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5z',
    wa: 'M3.5 20.5l1.3-4.1A8.5 8.5 0 1 1 8 19.4zM9 8.5c.2 2.6 3.9 6.3 6.5 6.5l1-1.5-2-1-1 .8c-1-.5-2.3-1.8-2.8-2.8l.8-1-1-2z',
    meet: 'M2.5 8.5A2.5 2.5 0 0 1 5 6h8a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 13 18H5a2.5 2.5 0 0 1-2.5-2.5zM15.5 10.5l6-3v9l-6-3',
    cal: 'M6 4.5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-10a3 3 0 0 1 3-3zM3 9.5h18M8 2.5v4M16 2.5v4',
    files: 'M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2 2h7.4A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z',
    rec: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM12 21.5a9.5 9.5 0 1 0 0-19 9.5 9.5 0 0 0 0 19z',
    people: 'M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 19.5c.6-3 3-4.5 6-4.5s5.4 1.5 6 4.5M16 4.8a3.3 3.3 0 0 1 0 6.4M18 15.2c1.6.6 2.6 2 3 4.3',
    tasks: 'M9 11l3 3 8-8M20 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h9',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 20.9 10H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5',
    spark: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
    pen: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    moon: 'M21 14.5A8.5 8.5 0 0 1 9.5 3a.6.6 0 0 0-.8-.7A10 10 0 1 0 21.7 15.3a.6.6 0 0 0-.7-.8Z',
    out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6',
    plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6 6 18', check: 'M5 12.5l4.5 4.5L19 7',
    inbox: 'M3 13h5l1.5 3h5L16 13h5M5.5 4.5h13L21 13v5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18v-5z',
    send: 'M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z', star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8L3.5 9.7l5.9-.9z',
    draft: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
    archive: 'M3.5 4.5h17v4h-17zM5 8.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5M10 12.5h4',
    junk: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9.5 9.5l5 5M14.5 9.5l-5 5',
    clip: 'M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l8-8',
    reply: 'M9 14 4 9l5-5M4 9h10.5A5.5 5.5 0 0 1 20 14.5V20', replyall: 'M7 14 2 9l5-5M12 14 7 9l5-5M7 9h9a5 5 0 0 1 5 5v6',
    fwd: 'M15 14l5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5V20', back: 'M15 18l-6-6 6-6', camera: 'M3 8h4l2-3h6l2 3h4v11H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', bento: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', next: 'M9 18l6-6-6-6',
    dots: 'M5 12h.01M12 12h.01M19 12h.01', folder: 'M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2 2h7.4A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z',
    upload: 'M12 16V4M7 9l5-5 5 5M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16', download: 'M12 4v12M7 11l5 5 5-5M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16',
    link: 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1',
    play: 'M7 4.5v15l12-7.5z', clock: 'M12 21.5a9.5 9.5 0 1 0 0-19 9.5 9.5 0 0 0 0 19zM12 7v5l3 2', refresh: 'M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4',
    flag: 'M5 21V4M5 4h11l-2 4 2 4H5', image: 'M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM20.5 15l-5-5L5 20.5',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4', copy: 'M9 9h10v12H9zM5 15V3h10', pin: 'M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    receipt: 'M6 2.8h12a1 1 0 0 1 1 1v17l-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6-2.4-1.6L5 20.8v-17a1 1 0 0 1 1-1zM9 9.5h6M9 13h6', bell: 'M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20.5a2 2 0 0 0 4 0', share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
    lock: 'M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11', shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM12 8v5M12 16h.01', info: 'M12 21.5a9.5 9.5 0 1 0 0-19 9.5 9.5 0 0 0 0 19zM12 11v6M12 7.5h.01', menu: 'M4 7h16M4 12h16M4 17h16',
    ul: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01', ol: 'M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M3.5 15.5a1.5 1.5 0 1 1 2.4 1.2L3.5 19h3', quote: 'M5 17c2.5 0 4-1.6 4-4.5V7H4v6h3M15 17c2.5 0 4-1.6 4-4.5V7h-5v6h3', eraser: 'M7 20h13M5.5 15.5l9-9 4 4-9 9H7z', tag: 'M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1a1 1 0 0 1 .7.3l7.4 7.4a1 1 0 0 1 0 1.4l-8.1 8.1a1 1 0 0 1-1.4 0l-7.4-7.4a1 1 0 0 1-.3-.7zM8 8h.01'
  };
  const NS = 'http://www.w3.org/2000/svg';
  const ico = (name, cls) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', P[name] || P.dots); s.appendChild(p); return s; };
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls;
    for (const k of kids) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k)); return e; };
  const btn = (cls, icon, label, on, title) => { const b = el('button', cls); b.type = 'button'; if (icon) b.append(ico(icon)); if (label) b.append(label);
    if (title || (!label && icon)) { b.title = title || icon; b.setAttribute('aria-label', title || icon); } if (on) b.onclick = on; return b; };
  const COLORS = ['#3b6ff0', '#14a89c', '#e8475d', '#8a5cf0', '#f28a26', '#2492e6', '#c5386f', '#2fb35a'];
  const colorFor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const initials = (n) => String(n || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  // coloured letters, replaced by the sender's picture (photo or company logo) when the server finds one
  const avPic = (a, email) => { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''))) return; const i = el('img'); i.alt = ''; i.loading = 'lazy'; i.decoding = 'async';
    i.onload = () => a.classList.add('has-pic'); i.onerror = () => i.remove(); i.src = '/api/w/avatar?v=2&e=' + encodeURIComponent(String(email).toLowerCase()); a.append(i); };
  const av = (name, key, size) => { const a = el('span', 'av', initials(name)); a.style.background = colorFor(key || name); if (size) { a.style.width = a.style.height = size + 'px'; } avPic(a, key); return a; };
  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const when = (t) => { const d = new Date(t), now = new Date(); if (d.toDateString() === now.toDateString()) return hm(t);
    if (now - d < 6 * 864e5 && now >= d) return d.toLocaleDateString([], { weekday: 'short' }); return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }); };
  const size = (b) => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b > 0 ? `${Math.max(1, Math.round(b / 1e3))} KB` : '0 KB';
  function toast(m, ms = 3500, action) { let t = $('toast'); if (!t) { t = el('div', 'toast'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = m; if (action) { const b = el('button', 'toast__a', action.label); b.type = 'button'; b.onclick = () => { t.hidden = true; clearTimeout(toast.t); action.run(); }; t.append(b); }
    t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
  // every request: a clear message for no connection, a timeout and server trouble; the Offline bar while the server
  // can't be reached; one quiet retry for reads that hit a dropped connection or a busy server
  // ---- connection state: a small bar while the server can't be reached; it goes once a request works again ----
  let netBar = null, netOk = true;
  function netState(ok) {
    if (ok === netOk) return; netOk = ok;
    if (!ok) { netBar ||= el('div', 'netbar', 'No connection. Showing what was loaded; changes are sent when you are back online.'); netBar.setAttribute('role', 'status'); document.body.append(netBar); }
    else if (netBar) { netBar.textContent = 'Back online'; netBar.classList.add('ok'); const b = netBar; netBar = null; setTimeout(() => b.remove(), 1800); }
  }
  addEventListener('offline', () => netState(false)); addEventListener('online', () => { fetch('/healthz', { cache: 'no-store' }).then((r) => netState(r.ok)).catch(() => {}); });
  // a failed request that no screen handled still tells the person (instead of nothing happening)
  let lastErr = { m: '', at: 0 };
  addEventListener('unhandledrejection', (e) => { const m = e.reason?.message; if (!m || /AbortError|signing in/i.test(m) || !netOk) return;
    if (m === lastErr.m && Date.now() - lastErr.at < 4000) return; lastErr = { m, at: Date.now() }; try { toast(m); } catch { /* page not ready */ } });
  // pictures that can't be loaded (an expired link, a deleted file) show a small placeholder instead of a broken icon
  document.addEventListener('error', (e) => { const i = e.target; if (!(i instanceof HTMLImageElement) || i.onerror || i.dataset.fallback) return;
    i.dataset.fallback = '1'; i.alt = i.alt || 'Picture could not be loaded'; i.classList.add('imgfail');
    i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#9a9aa5" stroke-width="1.5"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 15l5-5 4 4 3-3 5 5"/><path d="M4 4l16 16"/></svg>'); }, true);
  async function api(path, { method = 'GET', body, raw, timeout = 30_000 } = {}, again = true) {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), raw ? Math.max(timeout, 300_000) : timeout);
    let r;
    try { r = await fetch(path, { method, signal: ctl.signal, credentials: 'same-origin', headers: { ...(method !== 'GET' ? { 'x-gh': '1' } : {}), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: raw ? body : body ? JSON.stringify(body) : undefined }); }
    catch (e) { clearTimeout(tm); netState(false);
      if (method === 'GET' && again) { await new Promise((ok) => setTimeout(ok, 800)); return api(path, { method, body, raw, timeout }, false); }
      throw new Error(e?.name === 'AbortError' ? 'This is taking too long. Check your connection and try again.' : 'No connection. Check your internet and try again.'); }
    clearTimeout(tm); netState(true);
    if ([502, 503, 504].includes(r.status) && method === 'GET' && again) { await new Promise((ok) => setTimeout(ok, 1200)); return api(path, { method, body, raw, timeout }, false); }
    if (r.status === 401) { location.href = `/auth/login?back=${encodeURIComponent(location.pathname + location.search)}`; throw new Error('Signing in again'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || (r.status === 413 ? 'That is too large to upload.' : r.status === 429 ? 'Too many requests. Wait a moment and try again.' : r.status >= 500 ? 'The server is busy. Try again in a moment.' : 'Something went wrong. Try again.'));
    if (method !== 'GET' && path.startsWith('/api/w/mail/')) setTimeout(() => mailChanged(), 0);   // read, moved, sent…: live everywhere
    return j;
  }
  // modal: GH.modal(title, bodyNode, [buttons]) -> close()
  function modal(title, body, buttons = [], wide) {
    const bg = el('div', 'modal'); const box = el('div', 'modal__box panel' + (wide ? ' modal__box--wide' : '')); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    const close = () => { bg.remove(); document.removeEventListener('keydown', esc); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    const head = el('div', 'modal__h', el('h2', null, title)); head.append(btn('iconbtn', 'x', null, close, 'Close'));
    const foot = el('div', 'modal__f', ...buttons);
    box.append(head, body, ...(buttons.length ? [foot] : [])); bg.append(box); bg.onclick = (e) => { if (e.target === bg) close(); };
    document.body.append(bg); document.addEventListener('keydown', esc);
    setTimeout(() => box.querySelector('input,textarea,select,button.btn--pri')?.focus(), 30);
    return close;
  }
  const field = (label, input, hint) => { const f = el('label', 'field', el('span', null, label), input); if (hint) f.append(el('small', 'dim', hint)); return f; };
  const input = (attrs = {}) => { const i = el(attrs.tag || 'input'); for (const [k, v] of Object.entries(attrs)) if (k !== 'tag') i[k] = v; return i; };

  // ----- frame -----
  const app = document.body.dataset.app;
  const RAIL = [['home', 'Home', '/'], ['mail', 'Mail', '/mail'], ['chat', 'Chat', '/chat'], ['wa', 'WhatsApp', '/whatsapp'], ['meet', 'Meet', '/meet'], ['cal', 'Calendar', '/calendar'], ['files', 'Files', '/files'], ['rec', 'Recordings', '/recordings'], ['people', 'People', '/people']];
  const page = $('page');
  const top = el('header', 'top');
  const mark = el('span', 'brand__mark'); const logo = el('img'); logo.src = '/logo.svg'; logo.alt = ''; logo.width = 18; logo.height = 18; mark.append(logo);
  const bname = el('span', null, 'GlobalHostia ', el('span', 'dim', 'Workspace'));
  const brand = el('a', 'brand', mark, bname); brand.href = '/';
  const search = el('form', 'search'); search.setAttribute('role', 'search');
  const q = el('input'); q.id = 'q'; q.placeholder = page.dataset.search || 'Search'; q.autocomplete = 'off'; q.setAttribute('aria-label', 'Search');
  search.append(ico('search'), q, el('kbd', null, '/'));
  const theme = btn('iconbtn', 'moon', null, () => { const r = document.documentElement, t = r.dataset.theme === 'dark' ? 'light' : 'dark'; r.dataset.theme = t; try { localStorage.setItem('gh-theme', t); } catch {} }, 'Light / dark');
  const meBtn = el('button', 'avatar'); meBtn.type = 'button'; meBtn.setAttribute('aria-label', 'Account'); meBtn.setAttribute('aria-haspopup', 'menu');
  const menu = el('div', 'menu'); menu.hidden = true; menu.setAttribute('role', 'menu');
  const meWrap = el('div', 'me', meBtn, menu);
  meBtn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener('click', () => { menu.hidden = true; });
  // 2.0: the page title sits in the top bar (the brand mark moves to the top of the rail on wide screens), with the date and time
  const TITLES = { home: ['Home', ''], mail: ['Mail', ''], chat: ['Chat', ''], cal: ['Calendar', ''], files: ['Files', ''], rec: ['Recordings', 'Kept for 7 days'], people: ['People', 'Company directory and contacts'], meet: ['Meet', 'Workspace Meet'], settings: ['Settings', ''], admin: ['Company admin', ''] };
  const [tt, ts] = TITLES[app || (location.pathname === '/' || /index\.html$/.test(location.pathname) ? 'home' : '')] || [document.title.split(/\s[·|–-]\s/)[0] || 'Workspace', ''];
  const ptitle = el('div', 'ptitle', el('b', null, tt), el('span', 'dim', ts || (tt === 'Home' ? new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }) : '')));
  const clock = el('span', 'clock');
  const tick = () => { const d = new Date(); clock.textContent = `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };
  tick(); setInterval(tick, 30_000);
  top.append(brand, ptitle, search, el('div', 'top__r', clock, theme, meWrap));
  const rail = el('nav', 'rail'); rail.setAttribute('aria-label', 'Apps');
  const railLinks = {};
  for (const [icon, label, href] of RAIL) {
    const a = el('a', icon === app ? 'on' : '', ico(icon), label); a.href = href.startsWith('/') ? href : '#'; a.dataset.key = href;
    if (icon === app) a.setAttribute('aria-current', 'page'); railLinks[icon] = a; rail.append(a);
  }
  const railMark = el('a', 'rail__brand'); railMark.href = '/'; railMark.setAttribute('aria-label', 'Home'); const railLogo = el('img'); railLogo.src = '/logo.svg'; railLogo.alt = ''; railMark.append(railLogo); rail.prepend(railMark);
  rail.append(el('span', 'grow'));
  const set = el('a', app === 'settings' ? 'on' : '', ico('gear'), 'Settings'); set.href = '/settings'; set.dataset.key = '/settings'; rail.append(set);
  const shell = el('div', 'shell', rail); page.before(top); page.before(shell); shell.append(page);
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]'); if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    let u; try { u = new URL(a.href); } catch { return; }
    if (/^meet\./.test(u.hostname) && u.hostname.slice(5) === location.hostname.replace(/^[^.]+\./, '') && app !== 'meet') { e.preventDefault(); location.href = `/meet${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`; }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) { e.preventDefault(); q.focus(); } });

  // The company's look and plan apps from the last visit, applied before /api/me answers: no flash of the GlobalHostia
  // name or of apps the plan does not include. A first visit hides the plan-dependent apps until the answer arrives.
  const PLAN_APPS = ['chat', 'meet', 'files', 'rec'];
  let cached = null; try { cached = JSON.parse(localStorage.getItem('gh-frame') || 'null'); } catch {}
  // signing out forgets it (the next person on this browser may be from another company)
  document.addEventListener('click', (e) => { if (e.target.closest?.('a[href="/auth/logout"]')) try { localStorage.removeItem('gh-frame'); } catch {} }, true);
  const look = (b) => {
    if (b?.name) { bname.replaceChildren(`${b.name} `, el('span', 'dim', 'Workspace')); document.title = document.title.replace(/GlobalHostia Workspace/, `${b.name} Workspace`); }
    if (b?.logo) { logo.src = b.logo; railLogo.src = b.logo; mark.classList.add('has-logo'); railMark.classList.add('has-logo'); }
    if (/^#[0-9a-f]{6}$/i.test(b?.color || '')) { const r = document.documentElement.style;
      r.setProperty('--violet', b.color); r.setProperty('--violet-2', mix(b.color, '#ffffff', .25)); r.setProperty('--soft-l', mix(b.color, '#ffffff', .9)); r.setProperty('--soft-ink-l', mix(b.color, '#000000', .15)); r.setProperty('--soft-d', '#232325'); r.setProperty('--soft-ink-d', mix(b.color, '#ffffff', .55)); }
  };
  const showApps = (allowed) => { for (const [k, a] of Object.entries(railLinks)) if (PLAN_APPS.includes(k) || k === 'home' || k === 'mail' || k === 'cal' || k === 'people') a.hidden = !!(allowed?.length && !allowed.includes(k)); };
  if (railLinks.wa) railLinks.wa.hidden = !cached?.wa && app !== 'wa';   // WhatsApp: only for companies that connected it
  if (cached) { look(cached.brand); showApps(cached.apps); }
  else { bname.style.visibility = 'hidden'; for (const k of PLAN_APPS) if (railLinks[k] && k !== app) railLinks[k].hidden = true; }
  function mix(hex, to, t) { const n = (h) => parseInt(h, 16); const c = [1, 3, 5].map((i) => n(hex.slice(i, i + 2))), d = [1, 3, 5].map((i) => n(to.slice(i, i + 2)));
    return '#' + c.map((v, i) => Math.round(v + (d[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
  const ready = api('/api/me').then((me) => {
    // the language saved on another device wins over this browser's guess (reload once into it)
    try { if (me.lang && me.lang !== window.GH_LANG && localStorage.getItem('gh-lang') !== me.lang) { localStorage.setItem('gh-lang', me.lang); location.reload(); } } catch { /* ignore */ }
    if (railLinks.wa) railLinks.wa.hidden = !me.wa;
    const b = me.brand;
    look(b); bname.style.visibility = '';
    rail.querySelectorAll('a[data-key]').forEach((a) => { const k = a.dataset.key; if (!k.startsWith('/') && me.links[k]) a.href = me.links[k]; });
    const allowed = me.plan?.apps || [];
    showApps(allowed);
    try { localStorage.setItem('gh-frame', JSON.stringify({ brand: b ? { name: b.name, logo: b.logo, color: b.color } : null, apps: allowed, wa: !!me.wa, first: me.user.first || String(me.user.name || '').split(' ')[0] })); } catch {}
    if (allowed.length && app && !allowed.includes(app) && app !== 'settings' && !(app === 'wa' && me.wa)) {   // WhatsApp: on when the company connected it
      page.replaceChildren(el('div', 'panel col', el('div', 'empty-big', el('div', null, ico('lock'), el('b', null, 'Not in your plan yet'),
        el('div', null, `Your company is on the ${me.plan.name} plan. Ask your company admin to upgrade to get ${({ chat: 'Chat', files: 'Files', rec: 'Recordings', meet: 'Meet' })[app] || 'this'}.`)))));
      throw new Error('plan');
    }
    // free trial / unpaid invoice: one line above the page; admins get the way to pay or upgrade
    if (me.billing) {
      const admin = me.user.role !== 'user', d = me.billing.daysLeft;
      const txt = me.billing.state === 'trial' ? (d > 0 ? `Free trial: ${d} day${d === 1 ? '' : 's'} left.` : 'Your free trial ends today.') : 'Your workspace invoice is overdue. Pay it to keep everyone signed in.';
      const bar = el('div', 'trialbar', el('span', null, txt, admin ? ' Your invoice is in your email; paying it keeps everything as it is.' : ' Your company admin can keep the workspace going.'));
      if (admin) { const a = el('a', null, 'Plan and billing'); a.href = '/admin#plan'; bar.append(a); }
      top.after(bar);
    }
    meBtn.textContent = initials(me.user.name); avPic(meBtn, me.user.email);   // your own picture on the account button
    const mi = (icon, label, href) => { const a = el('a', null, ico(icon), label); a.href = href; a.setAttribute('role', 'menuitem'); return a; };
    menu.append(el('div', 'menu__h', el('b', null, me.user.name), el('span', null, me.user.email)), mi('user', 'Password and security', `${me.links.settings || '/settings'}#security`), mi('gear', 'Settings', me.links.settings));
    // inside the iPad/Mac app: the app's other signed-in accounts, and Add another account (handled by the app)
    const ghApp = window.GH_APP, post = (m) => { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch { /* not in the app */ } };
    if (ghApp && window.ReactNativeWebView) {
      const others = (ghApp.accounts || []).filter((x) => x.email !== me.user.email);
      if (others.length) menu.append(el('div', 'menu__sec', 'Switch account'));
      for (const x of others) {
        const b = el('button', 'menu__acct', el('span', 'menu__av', initials(x.name || x.email)), el('span', 'menu__who', el('b', null, x.name || x.email), el('span', null, x.email)));
        b.type = 'button'; b.setAttribute('role', 'menuitem'); avPic(b.firstChild, x.email);
        if (x.unread) b.append(el('span', 'menu__n', String(x.unread > 99 ? '99+' : x.unread)));
        b.onclick = () => { menu.hidden = true; post({ type: 'gh-switch', email: x.email }); };
        menu.append(b);
      }
      const add = el('button', 'menu__acct menu__add', ico('plus'), 'Add another account'); add.type = 'button'; add.setAttribute('role', 'menuitem');
      add.onclick = () => { menu.hidden = true; post({ type: 'gh-add' }); };
      menu.append(add);
    }
    if (me.user.role !== 'user') menu.append(mi('people', 'Company admin', '/admin'));
    const classic = me.links[{ mail: 'classicMail', cal: 'classicCalendar', files: 'classicFiles', people: 'classicContacts', settings: 'classicSettings', chat: 'classicChat' }[app]];
    if (classic) menu.append(mi('next', 'Open the classic view', classic));
    menu.append(mi('out', 'Sign out', '/auth/logout'), el('div', 'menu__f', 'Powered by GlobalHostia'));
    return me;
  });
  // ---- time zones: wall-clock date and time in a zone <-> a moment (the company's or the person's zone, not the browser's)
  const zparts = (ms, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  /** "2026-12-08", "09:00" in zone tz -> epoch ms */
  const zoned = (date, time, tz) => {
    const [y, mo, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number), want = Date.UTC(y, mo - 1, d, h, mi);
    let ms = want; for (let i = 0; i < 3; i++) { const p = zparts(ms, tz); ms += want - Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute); }
    return ms;
  };
  /** epoch ms -> { date: "2026-12-08", time: "09:00" } in zone tz */
  const zlocal = (ms, tz) => { const p = zparts(ms, tz); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
  // the Mail badge on the rail: one place sets it, every page keeps it live (0 removes it)
  const setMailBadge = (n) => { n = Math.max(0, Number(n) || 0); const h = document.getElementById('railMail'); if (h) { h.hidden = !n; h.textContent = n > 99 ? '99+' : String(n); }
    const a = railLinks.mail; if (!a) return; let b = a.querySelector('.badge');
    if (!n) { b?.remove(); return; } if (!b) { b = el('span', 'badge'); a.append(b); } b.textContent = n > 99 ? '99+' : String(n); };
  // something changed mail here: tell this page and the other open tabs to look again now
  let mc = null; try { mc = new BroadcastChannel('gh-mail'); } catch { /* old browser */ }   // notify.js listens on every page
  const mailChanged = () => { dispatchEvent(new Event('gh:mailchanged')); try { mc?.postMessage(1); } catch { /* ignore */ } };
  window.GH = { setMailBadge, mailChanged, avPic, $, el, ico, btn, api, toast, modal, field, input, av, colorFor, initials, hm, when, size, ready, q, search, railLinks, zoned, zlocal };
})();
