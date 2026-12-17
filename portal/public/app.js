// Workspace home: loads /api/home and fills the page. No inline HTML from data: everything is built with textContent.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const COLORS = ['#3b6ff0', '#14a89c', '#e8475d', '#8a5cf0', '#f28a26', '#2492e6', '#c5386f', '#2fb35a'];
  const colorFor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const initials = (n) => String(n || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const when = (t) => { const d = new Date(t), now = new Date();
    if (d.toDateString() === now.toDateString()) return hm(t);
    if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };
  const size = (b) => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b > 0 ? `${Math.max(1, Math.round(b / 1e3))} KB` : "0 KB";
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); if (m < 60) return `${Math.max(1, m)} min`; if (m < 1440) return `${Math.round(m / 60)} h`; return when(t); };
  const EXT = { pdf: ['#fdeaf0', '#b4275c'], doc: ['#eaf1ff', '#2a5bd7'], docx: ['#eaf1ff', '#2a5bd7'], xls: ['#e6f6ec', '#1f7a3a'], xlsx: ['#e6f6ec', '#1f7a3a'], csv: ['#e6f6ec', '#1f7a3a'],
    ppt: ['#fff2e5', '#a25410'], pptx: ['#fff2e5', '#a25410'], png: ['#f1edfd', '#5b34d0'], jpg: ['#f1edfd', '#5b34d0'], jpeg: ['#f1edfd', '#5b34d0'], mp4: ['#e3f6f3', '#0b5f58'], zip: ['#f1f1f5', '#4b5060'] };
  let L = {};

  // theme + menu + shortcuts
  $('theme').onclick = () => { const r = document.documentElement, t = r.dataset.theme === 'dark' ? 'light' : 'dark'; r.dataset.theme = t; try { localStorage.setItem('gh-theme', t); } catch {} };
  $('meBtn').onclick = (e) => { e.stopPropagation(); const m = $('meMenu'); m.hidden = !m.hidden; $('meBtn').setAttribute('aria-expanded', String(!m.hidden)); };
  document.addEventListener('click', () => { $('meMenu').hidden = true; $('meBtn').setAttribute('aria-expanded', 'false'); });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('q').focus(); } if (e.key === 'Escape') $('meMenu').hidden = true; });

  // greeting
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  $('today').textContent = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

  // search filters what is on the page
  $('q').oninput = () => {
    const q = $('q').value.trim().toLowerCase();
    document.querySelectorAll('[data-find]').forEach((n) => { n.hidden = q && !n.dataset.find.includes(q); });
  };
  $('search').onsubmit = (e) => { e.preventDefault(); const first = document.querySelector('[data-find]:not([hidden])'); if (first?.href) location.href = first.href; };

  // company look: name, logo and accent colour from the company admin page
  function mix(hex, to, t) { const n = (h) => parseInt(h, 16); const c = [1, 3, 5].map((i) => n(hex.slice(i, i + 2))), d = [1, 3, 5].map((i) => n(to.slice(i, i + 2)));
    return '#' + c.map((v, i) => Math.round(v + (d[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
  function applyBrand(b) {
    if (!b || !b.name) return;
    $('brandName').replaceChildren(document.createTextNode(`${b.name} `), el('span', 'dim', 'Workspace'));
    document.title = `Home · ${b.name}`;
    if (b.logo) { $('brandLogo').src = b.logo; $('brandMark').classList.add('has-logo'); if ($('railLogo')) { $('railLogo').src = b.logo; $('railLogo').parentElement.classList.add('has-logo'); } }
    if (/^#[0-9a-f]{6}$/i.test(b.color || '')) {
      const r = document.documentElement.style;
      r.setProperty('--violet', b.color); r.setProperty('--violet-2', mix(b.color, '#ffffff', .25));
      r.setProperty('--soft-l', mix(b.color, '#ffffff', .9)); r.setProperty('--soft-ink-l', mix(b.color, '#000000', .15)); r.setProperty('--soft-d', '#232325'); r.setProperty('--soft-ink-d', mix(b.color, '#ffffff', .55));
    }
  }

  // the company's look, plan apps and first name from the last visit: shown at once, so nothing flashes and changes
  const KEY = { '/mail': 'mail', '/chat': 'chat', meet: 'meet', '/meet': 'meet', '/meet/new': 'meet', '/calendar': 'cal', '/files': 'files', '/recordings': 'rec', '/people': 'people' };
  const keyOf = (a) => KEY[a.getAttribute('href')] || (a.dataset.link === 'meet' ? 'meet' : a.dataset.link === 'files' ? 'files' : a.dataset.link === 'mail' ? 'mail' : a.dataset.link === 'calendar' ? 'cal' : null);
  const showApps = (apps) => document.querySelectorAll('.rail a, .hello a').forEach((a) => { const k = keyOf(a);
    if (k) a.hidden = apps ? !!(apps.length && !apps.includes(k)) : ['chat', 'meet', 'files', 'rec'].includes(k); });
  let cached = null; try { cached = JSON.parse(localStorage.getItem('gh-frame') || 'null'); } catch {}
  // signing out forgets it (the next person on this browser may be from another company)
  document.addEventListener('click', (e) => { if (e.target.closest?.('a[href="/auth/logout"]')) try { localStorage.removeItem('gh-frame'); } catch {} }, true);
  if (cached) { applyBrand(cached.brand); showApps(cached.apps || []); if (cached.first) $('greet').textContent = `${hello}, ${cached.first}`; }
  else { showApps(null); $('brandName').style.visibility = 'hidden'; $('greet').textContent = hello; }
  document.documentElement.classList.remove('gh-pending');   // index.html starts with the plan apps and name hidden (no paint before this script)

  // inside the iPad/Mac app: your other signed-in accounts, and Add another account (the app does the sign-in)
  function appAccounts(user) {
    const rn = window.ReactNativeWebView; if (!rn) return;
    const post = (m) => { try { rn.postMessage(JSON.stringify(m)); } catch { /* ignore */ } };
    const menu = $('meMenu'), before = $('lnkAdmin');
    menu.querySelectorAll('.menu__sec,.menu__acct').forEach((x) => x.remove());
    const mk = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter(Boolean)); return n; };
    const others = ((window.GH_APP && window.GH_APP.accounts) || []).filter((x) => x.email !== user.email);
    if (others.length) menu.insertBefore(mk('div', 'menu__sec', 'Switch account'), before);
    for (const x of others) {
      const pic = mk('span', 'menu__av', initials(x.name || x.email));
      const img = document.createElement('img'); img.alt = ''; img.onerror = () => img.remove(); img.src = '/api/w/avatar?v=2&e=' + encodeURIComponent(x.email.toLowerCase()); pic.append(img);
      const b = mk('button', 'menu__acct', pic, mk('span', 'menu__who', mk('b', null, x.name || x.email), mk('span', null, x.email)));
      b.type = 'button'; b.setAttribute('role', 'menuitem'); b.onclick = () => { menu.hidden = true; post({ type: 'gh-switch', email: x.email }); };
      menu.insertBefore(b, before);
    }
    const add = mk('button', 'menu__acct menu__add', '+ Add another account'); add.type = 'button'; add.setAttribute('role', 'menuitem');
    add.onclick = () => { menu.hidden = true; post({ type: 'gh-add' }); };
    menu.insertBefore(add, before);
  }

  // a meeting link (meet.<ours>/code or company.com/meet/code) opened inside this workspace: /meet/<code>
  const meetHref = (u) => { try { const x = new URL(u); const code = x.pathname.split('/').filter(Boolean).pop() || ''; return /^[a-z0-9][a-z0-9-]{2,62}$/i.test(code) ? `/meet/${code.toLowerCase()}${x.search}` : '/meet'; } catch { return '/meet'; } };
  function links(l) {
    L = l;
    document.querySelectorAll('[data-link]').forEach((a) => { if (l[a.dataset.link]) a.href = l[a.dataset.link]; });
    $('lnkAccount').href = l.account; $('lnkSettings').href = l.settings;
  }

  function renderMail(m) {
    const box = $('mailList'); box.replaceChildren();
    if (!m) { box.appendChild(el('div', 'empty', 'Mail could not be loaded right now.')); return; }
    if (!m.connected) {
      const e = el('div', 'empty', 'Add your mailbox once in Mail and your inbox will show here.');
      const b = el('a', 'btn btn--pri', 'Open Mail'); b.href = L.mail; e.appendChild(el('br')); e.appendChild(b); box.appendChild(e); return;
    }
    $('sMail').textContent = String(m.unread); if ($('mailBig')) $('mailBig').textContent = String(m.unread ?? 0); $('sMailN').textContent = m.email || '';
    $('railMail').hidden = !m.unread; $('mailTag').hidden = !m.unread;
    if (m.unread) { $('railMail').hidden = false; $('railMail').textContent = m.unread > 99 ? '99+' : String(m.unread); $('mailTag').hidden = false; $('mailTag').textContent = `${m.unread} unread`; }
    if (!m.messages.length) { box.appendChild(el('div', 'empty', 'Your inbox is empty.')); return; }
    for (const x of m.messages) {
      const a = el('a', 'row'); a.href = `/mail?box=${m.mailboxId}&m=${x.id}`;
      a.dataset.find = `${x.from} ${x.subject} ${x.preview}`.toLowerCase();
      const av = el('span', 'av', initials(x.from)); av.style.background = colorFor(x.fromEmail || x.from);
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.fromEmail || '')) { const i = el('img'); i.alt = ''; i.loading = 'lazy'; i.onload = () => av.classList.add('has-pic'); i.onerror = () => i.remove(); i.src = '/api/w/avatar?v=2&e=' + encodeURIComponent(x.fromEmail.toLowerCase()); av.appendChild(i); }
      const from = el('span', 'ell' + (x.unread ? ' b' : ''), x.from);
      const sub = el('span', 'ell sub'); sub.appendChild(el('span', x.unread ? 'b' : '', x.subject)); if (x.preview) sub.appendChild(el('span', 'dim', ` · ${x.preview}`));
      a.append(av, from, sub, el('span', 'time', when(x.date)));
      box.appendChild(a);
    }
  }

  function renderAgenda(events, now) {
    const box = $('agenda'); box.replaceChildren();
    if (!events) { box.appendChild(el('div', 'empty', 'Calendar could not be loaded right now.')); return; }
    const timed = events.filter((e) => !e.allDay), meetings = timed.filter((e) => e.meet);
    $('sMeet').textContent = String(timed.length); $('meetCount').textContent = `${timed.length} event${timed.length === 1 ? '' : 's'}`;
    const next = timed.find((e) => e.end > now);
    $('sMeetN').textContent = next ? `next at ${hm(next.start)}` : 'nothing left today';
    if (next) {
      const c = el('div', 'next');
      const mins = Math.round((next.start - now) / 60000);
      const k = el('div', 'next__k'); k.append(el('i'), mins > 0 ? `Next · in ${mins < 60 ? mins + ' min' : Math.round(mins / 60) + ' h'}` : 'Happening now');
      c.append(k, el('div', 'next__t', next.title), el('div', 'next__m', `${hm(next.start)} – ${hm(next.end)}${next.location && !next.meet ? ' · ' + next.location : ''}`));
      if (next.meet) { const j = el('a', null, 'Join'); j.href = meetHref(next.meet); c.appendChild(j); }
      box.appendChild(c);
    }
    const rest = events.filter((e) => e !== next);
    if (!events.length) box.appendChild(el('div', 'empty', 'No meetings today. Enjoy the focus time.'));
    for (const e of rest) {
      const over = !e.allDay && e.end < now;
      const a = el(e.meet && !over ? 'a' : 'div', 'ev'); if (e.meet && !over) a.href = meetHref(e.meet);
      a.dataset.find = `${e.title} ${e.location}`.toLowerCase();
      const bar = el('span', 'ev__bar'); bar.style.background = e.color || '#5b34d0';
      const t = el('span'); t.append(el('b', null, e.title), el('small', null, [e.calendar, e.location].filter(Boolean).join(' · ')));
      a.append(el('span', 'ev__t', e.allDay ? 'All day' : hm(e.start)), bar, t);
      if (over) { a.style.opacity = '.5'; t.append(el('small', null, 'Ended')); }
      box.appendChild(a);
    }
    void meetings;
  }

  function renderFiles(files) {
    const box = $('fileList'); box.replaceChildren();
    if (!files) { box.appendChild(el('div', 'empty', 'Files could not be loaded right now.')); return; }
    $('sFiles').textContent = String(files.length);
    if (!files.length) { box.appendChild(el('div', 'empty', 'No files yet. Upload or share one in Files.')); return; }
    for (const f of files) {
      const ext = (f.name.split('.').pop() || '').toLowerCase().slice(0, 4);
      const a = el('a', 'frow'); a.href = `/files?path=${encodeURIComponent(f.path.replace(/\/[^/]*$/, '') || '/')}`;
      a.dataset.find = f.name.toLowerCase();
      const x = el('span', 'ext', ext.toUpperCase() || 'FILE'); const c = EXT[ext] || ['#f1f1f5', '#4b5060']; x.style.background = c[0]; x.style.color = c[1];
      const n = el('span', 'ell b grow', f.name); n.style.fontWeight = '600';
      a.append(x, n, el('span', 'time', ago(f.modified)));
      box.appendChild(a);
    }
  }

  function renderStorage(s) {
    if (!s) return;
    $('sStore').textContent = size(s.used || 0);
    if ($('hStore')) { $('hStore').textContent = s.total ? `${size(s.used || 0)} of ${size(s.total)}` : `${size(s.used || 0)} used`; if (s.total) requestAnimationFrame(() => { $('hStoreBar').style.width = `${Math.min(100, ((s.personal ?? s.used) / s.total) * 100).toFixed(1)}%`; }); }
    $('sStoreN').textContent = s.company ? `used · ${size(s.personal || 0)} yours · ${size(s.company)} company` : s.total ? `of ${size(s.total)}` : 'used';
    $('sStoreN').title = s.total ? `Your own space: ${size(s.personal || 0)} of ${size(s.total)}` : '';
    if (s.total) requestAnimationFrame(() => { $('sStoreBar').style.width = `${Math.min(100, ((s.personal ?? s.used) / s.total) * 100).toFixed(1)}%`; });
  }

  async function load() {
    let d;
    try {
      const r = await fetch(`/api/home?tz=${encodeURIComponent(tz)}`, { credentials: 'same-origin' });
      if (r.status === 401) { location.href = '/auth/login'; return; }
      d = await r.json();
    } catch { return toast('Could not refresh. Check your connection.'); }
    links(d.links); applyBrand(d.brand); $('brandName').style.visibility = '';
    showApps(d.plan?.apps || []);
    // latest meeting recording (plans with recordings)
    if ((d.plan?.apps || []).includes('rec')) fetch('/api/w/rec', { credentials: 'same-origin', headers: { 'x-gh': '1' } }).then((r) => (r.ok ? r.json() : [])).then((list) => {
      const x = Array.isArray(list) && list[0]; if (!x) return;
      $('recTitle').textContent = x.title || 'Meeting'; $('recLink').href = `/recordings?f=${encodeURIComponent(x.file)}`;
      const left = x.expires ? Math.max(0, Math.ceil((x.expires - Date.now()) / 864e5)) : null;
      $('recSub').textContent = `${new Date(x.at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${x.people} ${x.people === 1 ? 'person' : 'people'}${left !== null ? ` · deleted in ${left} day${left === 1 ? '' : 's'}` : ''}`;
      $('recLen').textContent = x.size ? `${Math.round(x.size / 1e6)} MB` : ''; $('recTag').hidden = !x.ready; $('recCard').hidden = false;
    }).catch(() => {});
    try { localStorage.setItem('gh-frame', JSON.stringify({ brand: d.brand ? { name: d.brand.name, logo: d.brand.logo, color: d.brand.color } : null, apps: d.plan?.apps || [], first: d.user.first || d.user.name })); } catch {}
    $('lnkAdmin').hidden = !(d.user.role === 'admin' || d.user.role === 'super');
    trialBar(d.billing, d.user.role !== 'user');
    $('greet').textContent = `${hello}, ${d.user.first || d.user.name}`;
    $('meBtn').textContent = initials(d.user.name); $('meName').textContent = d.user.name; $('meEmail').textContent = d.user.email;
    // your own picture on the account button (falls back to the letters)
    { const i = document.createElement('img'); i.alt = ''; i.decoding = 'async'; i.onerror = () => i.remove();
      i.src = '/api/w/avatar?v=2&t=' + Math.floor(Date.now() / 60000) + '&e=' + encodeURIComponent(String(d.user.email).toLowerCase()); $('meBtn').append(i); }
    appAccounts(d.user);
    renderMail(d.mail); renderAgenda(d.events, d.now); renderFiles(d.files); renderStorage(d.storage);
    // keep the agenda current: re-draw each minute (a finished meeting leaves "Next" and loses its Join link)
    const skew = Date.now() - (d.now || Date.now()), evs = d.events;
    clearInterval(load.tick); load.tick = setInterval(() => renderAgenda(evs, Date.now() - skew), 60_000);
    if (!B.home) { B.home = d; briefing(d); }   // once per visit (the page refreshes every 2 minutes); "Start over" runs it again
  }

  // ---- briefing, assistant style: the summary streams in, then to-dos, the items it is based on, and a follow-up chat ----
  const B = { thread: [], busy: false, can: false };
  const stream = (node, text) => new Promise((done) => {
    const words = String(text).split(/(\s+)/); let n = 0; node.textContent = '';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { node.textContent = text; return done(); }
    const step = () => { n = Math.min(words.length, n + 2); node.textContent = words.slice(0, n).join(''); if (n < words.length) setTimeout(step, 28); else done(); }; step();
  });
  const scrollEnd = () => { const sc = $('baiScroll'); sc.scrollTop = sc.scrollHeight; };
  async function briefing(home) {
    B.can = !!home.plan?.features?.includes('assistant');
    const evening = new Date().getHours() >= 17;
    $('briefTitle').textContent = evening ? 'Evening wrap-up' : 'Your briefing';
    $('briefMark').classList.add('busy');
    let b = null;
    try { const r = await fetch(`/api/w/briefing?tz=${encodeURIComponent(tz)}${evening ? '&mode=evening' : ''}`, { credentials: 'same-origin' }); if (r.ok) b = await r.json(); } catch { /* fall back to the plain points */ }
    $('briefMark').classList.remove('busy');
    const text = b?.ai?.summary || (b?.points?.length ? b.points : home.briefing || []).join(' ') || 'You are all caught up.';
    await stream($('briefText'), text);
    const todo = $('brief'); todo.replaceChildren(...(b?.ai?.actions || []).map((x) => el('li', null, x))); todo.hidden = !todo.children.length;
    const src = $('briefSrc'); src.replaceChildren();
    const chip = (label, href) => { const a = el('a', null, label); a.href = href; a.title = label; src.appendChild(a); };
    for (const n of b?.steps || []) chip(`📝 ${n.meeting} · ${n.task}`, `/recordings?r=${encodeURIComponent(n.file)}`);
    for (const e of b?.events || []) chip(`📅 ${e.time} · ${e.title}`, e.meet ? meetHref(e.meet) : L.calendar || '/calendar');
    for (const m of (b?.mail || []).slice(0, 5)) chip(`${m.flagged ? '★' : '✉'} ${m.from} · ${m.subject}`, `/mail?box=${b.mailboxId}&m=${m.id}`);
    for (const c of b?.chats || []) chip(`💬 ${c.name} · ${c.unread} new`, `/chat?c=${encodeURIComponent(c.token)}`);
    src.hidden = !src.children.length;
    if (!src.hidden) src.before(Object.assign(el('div', 'bai__lbl', 'BASED ON'), { id: 'briefLbl' }));
    // read aloud (the browser's own voice)
    B.say = [text, ...(b?.ai?.actions?.length ? ['To do.', ...b.ai.actions.map((x, i) => `${i + 1}. ${x}.`)] : [])].join(' ');
    $('briefSpeak').hidden = !('speechSynthesis' in window);
    if (B.can) {
      $('briefAsk').hidden = false;
      const chips = $('briefChips'); chips.replaceChildren(...['What needs my reply today?', 'Summarise my unread email', evening ? 'What is on tomorrow?' : 'What meetings do I have this week?']
        .map((q) => { const x = el('button', null, q); x.type = 'button'; x.onclick = () => ask(q); return x; }));
      chips.hidden = !!B.thread.length;
    }
  }
  async function ask(q) {
    q = String(q).trim(); if (!q || B.busy) return; B.busy = true; $('briefQ').value = ''; $('briefChips').hidden = true;
    const th = $('briefThread'); th.appendChild(el('div', 'bai__me', q));
    const ans = el('div', 'bai__ai'); ans.appendChild(Object.assign(el('span', 'bai__dots'), { innerHTML: '<i></i><i></i><i></i>' })); th.appendChild(ans); scrollEnd();
    $('briefMark').classList.add('busy');
    let text = 'I could not answer that right now. Try again in a moment.';
    try {
      const r = await fetch('/api/w/briefing/ask', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-gh': '1' }, body: JSON.stringify({ q, tz, history: B.thread }) });
      const j = await r.json(); text = j.answer || j.error || text;
    } catch { /* keep the fallback */ }
    $('briefMark').classList.remove('busy');
    B.thread.push({ role: 'me', text: q }, { role: 'ai', text });
    await stream(ans, text); scrollEnd(); B.busy = false;
  }
  $('briefSpeak').addEventListener('click', () => {
    const sp = window.speechSynthesis, btn = $('briefSpeak');
    if (sp.speaking) { sp.cancel(); btn.classList.remove('on'); return; }
    const u = new SpeechSynthesisUtterance(B.say || $('briefText').textContent); u.rate = 1.02; u.lang = document.documentElement.lang || 'en';
    u.onend = u.onerror = () => btn.classList.remove('on'); btn.classList.add('on'); sp.speak(u);
  });
  $('briefAsk').addEventListener('submit', (e) => { e.preventDefault(); ask($('briefQ').value); });
  $('briefAgain').addEventListener('click', () => { B.thread = []; $('briefThread').replaceChildren(); $('briefLbl')?.remove(); $('briefText').replaceChildren(Object.assign(el('span', 'bai__dots'), { innerHTML: '<i></i><i></i><i></i>' })); if (B.home) briefing(B.home); });
  // free trial / unpaid invoice: the same line as on the other pages (shell.js), above the page
  function trialBar(b, admin) {
    document.querySelector('.trialbar')?.remove();
    if (!b) return;
    const d = b.daysLeft, txt = b.state === 'trial' ? (d > 0 ? `Free trial: ${d} day${d === 1 ? '' : 's'} left.` : 'Your free trial ends today.') : 'Your workspace invoice is overdue. Pay it to keep everyone signed in.';
    const bar = el('div', 'trialbar'); bar.append(el('span', null, txt + (admin ? ' Your invoice is in your email; paying it keeps everything as it is.' : ' Your company admin can keep the workspace going.')));
    if (admin) { const a = el('a', null, 'Plan and billing'); a.href = '/admin#plan'; bar.append(a); }
    document.querySelector('header.top')?.after(bar);
  }
  function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); }

  load();
  setInterval(() => { if (!document.hidden) load(); }, 120000);
  // new mail, or mail read/moved in another tab: refresh Home soon (at most every 8 s)
  let lastLoad = 0, soon = 0; const again = () => { clearTimeout(soon); soon = setTimeout(() => { lastLoad = Date.now(); load(); }, Math.max(300, 8000 - (Date.now() - lastLoad))); };
  addEventListener('gh:newmail', again); addEventListener('gh:mailchanged', again); addEventListener('gh:mailstate', again); addEventListener('gh:chat', again);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
// 2.0 top bar: today's date beside the title, and the clock
(() => { const c = document.getElementById('clock'), d = document.getElementById('ptDate'); if (!c) return;
  const tick = () => { const n = new Date(); c.textContent = `${n.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${n.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; if (d) d.textContent = n.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); };
  tick(); setInterval(tick, 30_000); })();
// meeting links open inside the workspace (/meet/<code>), not on the separate meet site
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]'); if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  let u; try { u = new URL(a.href); } catch { return; }
  if (/^meet\./.test(u.hostname) && u.hostname.slice(5) === location.hostname.replace(/^[^.]+\./, '')) { e.preventDefault(); location.href = `/meet${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`; }
}, true);
