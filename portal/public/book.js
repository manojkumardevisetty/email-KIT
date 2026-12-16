// Public booking page: pick a length, a day and a time, then name and email. Times show in the guest's own zone.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '');
  const API = `/api/book/${encodeURIComponent(slug)}`;
  const guestTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const S = { info: null, minutes: 30, month: null, day: null, slot: null, cache: new Map(), h12: /a|p/i.test(new Date(2020, 0, 1, 15).toLocaleTimeString([], { hour: 'numeric' })) };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: S.h12 });
  const longDay = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  const get = async (u) => { const r = await fetch(u); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; };

  async function start() {
    try { S.info = await get(API); } catch (e) { $('bk').setAttribute('aria-busy', 'false'); $('name').textContent = 'Not available'; $('title').textContent = e.message; $('pick').hidden = true; return; }
    const i = S.info; $('bk').setAttribute('aria-busy', 'false');
    document.title = `Book ${i.title} with ${i.name}`;
    $('av').textContent = i.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    $('co').textContent = i.company; $('name').textContent = i.name; $('title').textContent = i.title;
    $('tzl').textContent = `Times in your zone: ${guestTz.replace(/_/g, ' ')}`;
    if (i.note) { $('note').textContent = i.note; $('note').hidden = false; }
    S.minutes = i.durations[0];
    const lens = $('lens');
    if (i.durations.length > 1) for (const m of i.durations) {
      const b = el('button', null, m >= 60 ? `${m / 60} h` : `${m} min`); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(m === S.minutes));
      b.onclick = () => { S.minutes = m; [...lens.children].forEach((x) => x.setAttribute('aria-checked', String(x === b))); setLen(); S.cache.clear(); if (S.day) pickDay(S.day); };
      lens.appendChild(b);
    }
    setLen();
    const now = new Date(); S.month = new Date(now.getFullYear(), now.getMonth(), 1);
    drawMonth();
    // jump to the first open day so the guest sees times at once
    for (let k = 0; k < Math.min(i.ahead, 21); k++) { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k); if (i.days.includes(d.getDay())) { pickDay(ymd(d)); break; } }
  }
  const setLen = () => { $('len').textContent = S.minutes >= 60 ? `${S.minutes / 60} hour${S.minutes > 60 ? 's' : ''}` : `${S.minutes} minutes`; };

  function drawMonth() {
    const i = S.info, m = S.month, today = new Date(); today.setHours(0, 0, 0, 0);
    const last = new Date(today.getTime() + i.ahead * 864e5);
    $('month').textContent = m.toLocaleDateString([], { month: 'long', year: 'numeric' });
    $('prev').disabled = m <= new Date(today.getFullYear(), today.getMonth(), 1);
    $('next').disabled = new Date(m.getFullYear(), m.getMonth() + 1, 1) > last;
    const box = $('days'); box.replaceChildren();
    const lead = (m.getDay() + 6) % 7; for (let k = 0; k < lead; k++) box.appendChild(el('span'));
    const n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (let d = 1; d <= n; d++) {
      const day = new Date(m.getFullYear(), m.getMonth(), d), key = ymd(day);
      const ok = day >= today && day <= last && i.days.includes(day.getDay());
      const b = el('button', `${ok ? 'ok' : ''}${day.getTime() === today.getTime() ? ' today' : ''}${S.day === key ? ' on' : ''}`, String(d));
      b.type = 'button'; b.disabled = !ok; b.setAttribute('aria-label', day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }) + (ok ? '' : ', not available'));
      if (ok) b.onclick = () => pickDay(key);
      box.appendChild(b);
    }
  }
  $('prev').onclick = () => { S.month = new Date(S.month.getFullYear(), S.month.getMonth() - 1, 1); drawMonth(); };
  $('next').onclick = () => { S.month = new Date(S.month.getFullYear(), S.month.getMonth() + 1, 1); drawMonth(); };

  async function pickDay(key) {
    S.day = key; S.slot = null; drawMonth();
    const [y, mo, d] = key.split('-').map(Number);
    $('dayl').textContent = new Date(y, mo - 1, d).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    const box = $('slots'); box.replaceChildren(...Array.from({ length: 5 }, () => el('div', 'sk')));
    // the page owner's days are in their zone: ask for the day itself and the next one, and keep the guest's local day
    try {
      const want = [key, ymd(new Date(y, mo - 1, d + 1)), ymd(new Date(y, mo - 1, d - 1))];
      const all = (await Promise.all(want.map((k) => S.cache.get(`${k}:${S.minutes}`) || get(`${API}/slots?day=${k}&minutes=${S.minutes}`).then((r) => (S.cache.set(`${k}:${S.minutes}`, r), r)).catch(() => ({ slots: [] })))))
        .flatMap((r) => r.slots || []);
      if (S.day !== key) return;
      const mine = [...new Set(all)].filter((t) => ymd(new Date(t)) === key).sort((a, b) => a - b);
      box.replaceChildren();
      if (!mine.length) { box.appendChild(el('p', 'dim', 'No free times on this day. Try another one.')); return; }
      mine.forEach((t, k) => {
        const b = el('button', null, time(t)); b.type = 'button'; b.style.animationDelay = `${Math.min(k, 12) * 25}ms`;
        b.onclick = () => { if (b.classList.contains('sel')) return toForm(t); [...box.children].forEach((x) => { x.classList.remove('sel'); x.textContent = x.dataset.t; }); b.classList.add('sel'); b.textContent = 'Next →'; };
        b.dataset.t = time(t); box.appendChild(b);
      });
    } catch (e) { box.replaceChildren(el('p', 'dim', e.message)); }
  }

  function toForm(t) {
    S.slot = t; $('pick').hidden = true; $('form').hidden = false;
    $('when').textContent = `${longDay(t)} · ${time(t)} – ${time(t + S.minutes * 60e3)}`;
    $('err').textContent = ''; document.querySelector('#f input[name=name]').focus();
  }
  $('back').onclick = () => { $('form').hidden = true; $('pick').hidden = false; };
  $('f').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = new FormData(e.target), go = $('go');
    const name = String(f.get('name') || '').trim(), email = String(f.get('email') || '').trim();
    if (!name) return ($('err').textContent = 'Add your name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return ($('err').textContent = 'Check your email address');
    go.disabled = true; go.textContent = 'Booking…'; $('err').textContent = '';
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gh': '1' },
        body: JSON.stringify({ name, email, note: f.get('note'), start: S.slot, minutes: S.minutes, tz: guestTz, website: f.get('website') }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { $('err').textContent = j.error || 'Could not book. Try again.'; if (r.status === 409) { S.cache.clear(); } return; }
      $('form').hidden = true; $('done').hidden = false;
      $('donew').textContent = `${S.info.title} with ${S.info.name}, ${longDay(S.slot)} at ${time(S.slot)}.`;
      if (j.meet) { $('join').href = j.meet; $('copy').onclick = async () => { try { await navigator.clipboard.writeText(j.meet); $('copy').textContent = 'Copied'; } catch { prompt('Meeting link', j.meet); } }; }
      else { $('join').hidden = true; $('copy').hidden = true; }
    } catch { $('err').textContent = 'No connection. Try again.'; }
    finally { go.disabled = false; go.textContent = 'Confirm booking'; }
  });
  start();
})();
