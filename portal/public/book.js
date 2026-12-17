// Public booking page: a week calendar of free times (the guest's own time zone). Pick a time, then name and email.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '');
  const API = `/api/book/${encodeURIComponent(slug)}`;
  const guestTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const phone = () => matchMedia('(max-width:760px)').matches;
  const S = { info: null, minutes: 30, week: null, day: null, slot: null, cache: new Map(), h12: /a|p/i.test(new Date(2020, 0, 1, 15).toLocaleTimeString([], { hour: 'numeric' })) };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: S.h12 });
  const longDay = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  const get = async (u) => { const r = await fetch(u); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; };
  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

  async function start() {
    try { S.info = await get(API); } catch (e) { $('who').setAttribute('aria-busy', 'false'); $('name').textContent = 'Not available'; $('title').textContent = e.message; $('cal').hidden = true; return; }
    const i = S.info; $('who').setAttribute('aria-busy', 'false');
    document.title = `Book ${i.title} with ${i.name}`;
    $('av').textContent = i.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    $('co').textContent = i.company; $('name').textContent = i.name; $('title').textContent = i.title;
    $('tz').textContent = guestTz.replace(/_/g, ' ');
    if (i.note) { $('note').textContent = i.note; $('note').hidden = false; }
    S.minutes = i.durations[0];
    const lens = $('lens'); lens.hidden = i.durations.length < 2;
    for (const m of i.durations) {
      const b = el('button', null, m >= 60 ? `${m / 60} h` : `${m} min`); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(m === S.minutes));
      b.onclick = () => { S.minutes = m; [...lens.children].forEach((x) => x.setAttribute('aria-checked', String(x === b))); setLen(); drawWeek(); };
      lens.appendChild(b);
    }
    setLen();
    // start on the week (and day) of the first open day
    let first = today0(); for (let k = 0; k < Math.min(i.ahead, 21); k++) { const d = addDays(today0(), k); if (i.days.includes(d.getDay())) { first = d; break; } }
    S.week = monday(first); S.day = ymd(first); drawWeek();
  }
  const setLen = () => { $('len').textContent = S.minutes >= 60 ? `${S.minutes / 60} hour${S.minutes > 60 ? 's' : ''}` : `${S.minutes} min`; };
  const lastDay = () => addDays(today0(), S.info.ahead);
  const open = (d) => d >= today0() && d <= lastDay() && S.info.days.includes(d.getDay());

  async function daySlots(key) {
    // the owner's days are in their zone: ask for the day and its neighbours, keep the guest's local day
    const [y, mo, d] = key.split('-').map(Number);
    const want = [ymd(new Date(y, mo - 1, d - 1)), key, ymd(new Date(y, mo - 1, d + 1))];
    const all = await Promise.all(want.map((k) => { const c = `${k}:${S.minutes}`; if (!S.cache.has(c)) S.cache.set(c, get(`${API}/slots?day=${k}&minutes=${S.minutes}`).then((r) => r.slots || []).catch(() => [])); return S.cache.get(c); }));
    return [...new Set(all.flat())].filter((t) => ymd(new Date(t)) === key && t > Date.now()).sort((a, b) => a - b);
  }

  function drawWeek() {
    const w = S.week, days = Array.from({ length: 7 }, (_, k) => addDays(w, k));
    const a = days[0], b = days[6];
    $('range').textContent = a.getMonth() === b.getMonth() ? `${a.toLocaleDateString([], { month: 'long' })} ${a.getDate()}–${b.getDate()}, ${b.getFullYear()}`
      : `${a.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${b.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${b.getFullYear()}`;
    $('prev').disabled = w <= monday(today0()); $('next').disabled = addDays(w, 7) > lastDay();
    if (phone() && !days.some((d) => ymd(d) === S.day)) { const f = days.find(open); S.day = f ? ymd(f) : ymd(days[0]); }
    const head = $('week'), body = $('slots'); head.replaceChildren(); body.replaceChildren();
    const t0 = today0().getTime();
    for (const d of days) {
      const key = ymd(d), ok = open(d);
      const h = el('button', `day${ok ? '' : ' off'}${d.getTime() === t0 ? ' today' : ''}${key === S.day ? ' on' : ''}`); h.type = 'button';
      h.append(el('span', 'dn', d.toLocaleDateString([], { weekday: 'short' })), el('span', 'dd', String(d.getDate())), el('span', 'cnt', ''));
      h.setAttribute('aria-label', d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }));
      h.onclick = () => { if (!phone()) return; S.day = key; [...head.children].forEach((x) => x.classList.toggle('on', x === h)); [...body.children].forEach((c) => c.classList.toggle('on', c.dataset.k === key)); };
      head.appendChild(h);
      const col = el('div', `col${ok ? '' : ' off'}${key === S.day ? ' on' : ''}`); col.dataset.k = key; body.appendChild(col);
      if (!ok) { col.appendChild(el('div', 'none', d < today0() ? '' : 'Unavailable')); h.querySelector('.cnt').textContent = ''; continue; }
      col.append(...Array.from({ length: 4 }, () => el('div', 'sk')));
      const myWeek = S.week, myLen = S.minutes;
      daySlots(key).then((list) => {
        if (S.week !== myWeek || S.minutes !== myLen) return;
        col.replaceChildren(); h.querySelector('.cnt').textContent = list.length ? `${list.length} free` : '';
        if (!list.length) { col.appendChild(el('div', 'none', 'Fully booked')); h.classList.add('full'); return; }
        list.forEach((t, k) => { const x = el('button', 't', time(t)); x.type = 'button'; x.style.animationDelay = `${Math.min(k, 10) * 20}ms`; x.onclick = () => pick(t, x); col.appendChild(x); });
      });
    }
  }
  $('prev').onclick = () => { S.week = addDays(S.week, -7); drawWeek(); };
  $('next').onclick = () => { S.week = addDays(S.week, 7); drawWeek(); };
  $('today').onclick = () => { S.week = monday(today0()); S.day = ymd(today0()); drawWeek(); };
  let wide = !phone(); addEventListener('resize', () => { if (wide !== !phone()) { wide = !phone(); drawWeek(); } });

  function pick(t, btn) {
    document.querySelectorAll('.t.sel').forEach((x) => x.classList.remove('sel')); btn.classList.add('sel');
    S.slot = t; $('when').textContent = `${longDay(t)}, ${time(t)} – ${time(t + S.minutes * 60e3)}`;
    $('with').textContent = `${S.info.title} with ${S.info.name} · ${guestTz.replace(/_/g, ' ')}`;
    $('formv').hidden = false; $('donev').hidden = true; $('err').textContent = '';
    $('scrim').hidden = false; $('sheet').hidden = false; setTimeout(() => document.querySelector('#f input[name=name]').focus(), 250);
  }
  const shut = () => { $('scrim').hidden = true; $('sheet').hidden = true; document.querySelectorAll('.t.sel').forEach((x) => x.classList.remove('sel')); };
  $('x').onclick = shut; $('scrim').onclick = shut; addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('sheet').hidden) shut(); });

  // opened from "Reschedule" in the email: same person, pick a new time; the old one is removed once the new one is booked
  const RES = new URLSearchParams(location.search).get('r') || '';
  let RESV = null; try { RESV = RES ? JSON.parse(atob(RES.replace(/-/g, '+').replace(/_/g, '/'))) : null; } catch { RESV = null; }
  if (RESV) {
    const f0 = $('f'); if (RESV.n) f0.querySelector('input[name=name]').value = RESV.n; if (RESV.e) f0.querySelector('input[name=email]').value = RESV.e;
    const tip = document.createElement('div'); tip.className = 'bk__move'; tip.textContent = 'Pick a new time. Your current booking is replaced once you book.';
    const main = document.querySelector('main') || document.body; main.prepend(tip); $('go').textContent = 'Move meeting';
  }
  $('f').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = new FormData(e.target), go = $('go');
    const name = String(f.get('name') || '').trim(), email = String(f.get('email') || '').trim();
    if (!name) return ($('err').textContent = 'Add your name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return ($('err').textContent = 'Check your email address');
    go.disabled = true; go.textContent = 'Booking…'; $('err').textContent = '';
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gh': '1' },
        body: JSON.stringify({ name, email, note: f.get('note'), start: S.slot, minutes: S.minutes, tz: guestTz, website: f.get('website'), reschedule: RESV ? RES : undefined, source: new URLSearchParams(location.search).get('embed') === '1' ? 'embed' : 'page' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { $('err').textContent = j.error || 'Could not book. Try again.'; if (r.status === 409) { S.cache.clear(); drawWeek(); } return; }
      $('formv').hidden = true; $('donev').hidden = false; $('x').onclick = () => { shut(); S.cache.clear(); drawWeek(); };
      $('donew').textContent = `${S.info.title} with ${S.info.name} — ${longDay(S.slot)} at ${time(S.slot)}.`;
      dispatchEvent(new CustomEvent('gh-booked', { detail: { start: new Date(S.slot).toISOString(), minutes: S.minutes, meet: j.meet || '' } }));
      if (j.meet) { $('meet').textContent = j.meet.replace(/^https?:\/\//, ''); $('join').href = j.meet;
        $('copy').onclick = async () => { try { await navigator.clipboard.writeText(j.meet); $('copy').textContent = 'Copied'; } catch { /* the link is on screen */ } }; }
      else { $('join').hidden = true; $('meet').parentElement.hidden = true; }
    } catch { $('err').textContent = 'No connection. Try again.'; }
    finally { go.disabled = false; go.textContent = RESV ? 'Move meeting' : 'Book meeting'; }
  });
  // embedded on another website (<script src=".../book-embed.js">): fit the frame's height and tell the page about bookings
  const EMBED = new URLSearchParams(location.search).get('embed') === '1';
  if (EMBED && window.parent !== window) {
    document.body.classList.add('embed'); if (new URLSearchParams(location.search).get('popup') === '1') document.body.classList.add('pop');
    const send = (m) => { try { window.parent.postMessage({ ghBook: 1, slug, ...m }, '*'); } catch { /* nothing */ } };
    new ResizeObserver(() => send({ type: 'height', height: Math.ceil(document.documentElement.scrollHeight) })).observe(document.body);
    addEventListener('gh-booked', (e) => send({ type: 'booked', ...e.detail }));
  }
  start();
})();
