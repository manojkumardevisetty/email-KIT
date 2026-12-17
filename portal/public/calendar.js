// Calendar: day / week / month / list views, new events with invitations and online meeting links, and "add to my calendar" links.
(async () => {
  const { el, ico, btn, api, toast, hm, modal, field, av } = GH;
  const page = GH.$('page');
  const DAY = 864e5, HH = 46;
  const S = { view: innerWidth < 760 ? 'day' : 'week', date: startDay(new Date()), events: [], cals: [], hidden: new Set(), me: null };
  let miniMonth = new Date(S.date.getFullYear(), S.date.getMonth(), 1);
  try { S.hidden = new Set(JSON.parse(localStorage.getItem('gh-cal-hidden') || '[]')); } catch {}
  function startDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const startWeek = (d) => { const x = startDay(d); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); };
  const same = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

  // ---------- layout ----------
  const wrap = el('div', 'app3 cal'); const side = el('aside', 'panel col side2'); const mainC = el('section', 'panel col');
  wrap.append(side, mainC); page.append(wrap);
  const title = el('h2');
  const seg = el('div', 'seg'); const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['list', 'List']];
  for (const [k, l] of VIEWS) { const b = btn(k === S.view ? 'on' : '', null, l, () => { S.view = k; seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); load(); }); seg.append(b); }
  const bar = el('div', 'toolbar', btn('btn', null, 'Today', () => { S.date = startDay(new Date()); load(); }), btn('iconbtn', 'back', null, () => step(-1), 'Previous'),
    btn('iconbtn', 'next', null, () => step(1), 'Next'), title, seg, btn('btn btn--pri', 'plus', 'New event', () => newEvent({})));
  const body = el('div', 'grid'); mainC.append(bar, body);
  function step(n) { S.date = S.view === 'month' ? new Date(S.date.getFullYear(), S.date.getMonth() + n, 1) : addDays(S.date, n * (S.view === 'day' ? 1 : 7)); load(); }

  function range() {
    if (S.view === 'day') return [S.date, addDays(S.date, 1)];
    if (S.view === 'week') { const s = startWeek(S.date); return [s, addDays(s, 7)]; }
    if (S.view === 'list') return [S.date, addDays(S.date, 30)];
    const first = new Date(S.date.getFullYear(), S.date.getMonth(), 1); const s = startWeek(first); return [s, addDays(s, 42)];
  }
  async function load() {
    const [a, b] = range();
    title.textContent = S.view === 'month' ? S.date.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : S.view === 'day' ? S.date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
      : `${a.toLocaleDateString([], { day: 'numeric', month: 'short' })} – ${addDays(b, -1).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`;
    renderSide();
    body.replaceChildren(el('div', 'skel'), el('div', 'skel'), el('div', 'skel'));
    try { S.events = await api(`/api/w/cal/events?from=${a.getTime()}&to=${b.getTime()}`); } catch (e) { body.replaceChildren(el('div', 'empty', e.message)); return; }
    render();
  }
  const visible = () => S.events.filter((e) => !S.hidden.has(e.calHref));

  // ---------- side: mini month + calendars ----------
  function renderSide() {
    const nb = btn('btn btn--pri', 'plus', 'New event', () => newEvent({}));
    const h = el('div', 'mini__h', el('span', null, miniMonth.toLocaleDateString([], { month: 'long', year: 'numeric' })),
      btn('iconbtn', 'back', null, () => { miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() - 1, 1); renderSide(); }, 'Previous month'),
      btn('iconbtn', 'next', null, () => { miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() + 1, 1); renderSide(); }, 'Next month'));
    const g = el('div', 'mini__g'); for (const d of ['M', 'T', 'W', 'T', 'F', 'S', 'S']) g.append(el('b', null, d));
    const s = startWeek(miniMonth);
    for (let i = 0; i < 42; i++) { const d = addDays(s, i);
      const b = btn((d.getMonth() !== miniMonth.getMonth() ? 'out ' : '') + (same(d, new Date()) ? 'today ' : '') + (same(d, S.date) ? 'sel' : ''), null, d.getDate(), () => { S.date = d; if (S.view === 'month') S.view = 'week'; load(); });
      b.setAttribute('aria-label', d.toDateString()); g.append(b); }
    const cl = el('div'); cl.append(el('div', 'sec', 'My calendars'));
    for (const c of S.cals) { const cb = el('input'); cb.type = 'checkbox'; cb.checked = !S.hidden.has(c.href);
      cb.onchange = () => { cb.checked ? S.hidden.delete(c.href) : S.hidden.add(c.href); try { localStorage.setItem('gh-cal-hidden', JSON.stringify([...S.hidden])); } catch {} render(); };
      const i = el('i'); i.style.background = c.color; cl.append(el('label', 'calname', cb, i, el('span', 'ell', c.name))); }
    const tip = el('div', 'small dim', 'Invitations go out by email automatically. Each event has links to add it to Google, Outlook or Apple calendars, so people get reminders on their phone.');
    tip.style.padding = '12px 10px';
    side.replaceChildren(nb, el('div', 'mini', h, g), cl, el('span', 'grow'), tip);
  }

  // ---------- views ----------
  function render() {
    if (S.view === 'month') return renderMonth();
    if (S.view === 'list') return renderList();
    const days = S.view === 'day' ? [S.date] : [...Array(7)].map((_, i) => addDays(startWeek(S.date), i));
    const g = el('div', 'grid'); g.style.setProperty('--days', days.length); g.style.setProperty('--hh', HH + 'px');
    const head = el('div', 'wkhead', el('div'));
    for (const d of days) head.append(el('div', same(d, new Date()) ? 'today' : '', d.toLocaleDateString([], { weekday: 'short' }), el('b', null, d.getDate())));
    const ev = visible();
    const allDay = el('div', 'allday', el('span', null, 'all day'));
    let anyAll = false;
    for (const d of days) { const c = el('div'); for (const e of ev.filter((e) => e.allDay && e.start < d.getTime() + DAY && e.end > d.getTime())) { anyAll = true; c.append(chip(e)); } allDay.append(c); }
    const sc = el('div', 'wkbody'); const cols = el('div', 'wkcols'); const hours = el('div', 'hours');
    for (let h = 0; h < 24; h++) hours.append(el('div', null, h ? `${String(h).padStart(2, '0')}:00` : ''));
    cols.append(hours);
    for (const d of days) {
      const col = el('div', 'day' + (same(d, new Date()) ? ' today' : ''));
      col.onclick = (e) => { if (e.target !== col) return; const y = e.offsetY, m = Math.floor((y / HH) * 2) * 30; const s = new Date(d.getTime() + m * 60000); newEvent({ start: s }); };
      const timed = ev.filter((e) => !e.allDay && e.start < d.getTime() + DAY && e.end > d.getTime()).sort((a, b) => a.start - b.start || b.end - a.end);
      // overlap columns
      const lanes = []; for (const e of timed) { let i = lanes.findIndex((end) => end <= e.start); if (i < 0) { i = lanes.length; lanes.push(0); } lanes[i] = e.end; e._lane = i; }
      for (const e of timed) {
        const s = Math.max(e.start, d.getTime()), en = Math.min(e.end, d.getTime() + DAY);
        const top = ((s - d.getTime()) / 3600000) * HH, h = Math.max(22, ((en - s) / 3600000) * HH - 2);
        const n = Math.max(1, timed.filter((x) => x.start < e.end && x.end > e.start).reduce((a, x) => Math.max(a, x._lane + 1), 0));
        const b = el('div', 'ev2' + (e.end < Date.now() ? ' past' : ''), el('b', null, e.title), el('small', null, `${hm(e.start)} – ${hm(e.end)}${e.location ? ' · ' + e.location : ''}`));
        b.style.cssText = `top:${top}px;height:${h}px;--c:${e.color};left:calc(${(e._lane / n) * 100}% + 3px);right:auto;width:calc(${100 / n}% - 6px)`;
        b.onclick = () => details(e); col.append(b);
      }
      if (same(d, new Date())) { const n = new Date(); const line = el('div', 'now'); line.style.top = `${((n - startDay(n)) / 3600000) * HH}px`; col.append(line); }
      cols.append(col);
    }
    sc.append(cols); g.append(head); if (anyAll) g.append(allDay); g.append(sc);
    body.replaceChildren(g);
    sc.scrollTop = Math.max(0, (same(S.date, new Date()) || S.view === 'week' ? new Date().getHours() - 1.5 : 7.5) * HH);
  }
  const chip = (e) => { const c = el('div', 'chipev', e.allDay ? e.title : `${hm(e.start)} ${e.title}`); c.style.setProperty('--c', e.color); c.onclick = (x) => { x.stopPropagation(); details(e); }; return c; };
  function renderMonth() {
    const g = el('div', 'month'); for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) g.append(el('b', null, d));
    const [a] = range(); const ev = visible();
    for (let i = 0; i < 42; i++) { const d = addDays(a, i), t = d.getTime();
      const c = el('div', 'mcell' + (d.getMonth() !== S.date.getMonth() ? ' out' : '') + (same(d, new Date()) ? ' today' : ''), el('span', 'd', d.getDate()));
      const es = ev.filter((e) => e.start < t + DAY && e.end > t).sort((x, y) => (y.allDay - x.allDay) || x.start - y.start);
      es.slice(0, 3).forEach((e) => c.append(chip(e))); if (es.length > 3) c.append(el('span', 'small dim', `+${es.length - 3} more`));
      c.onclick = (x) => { if (x.target.closest('.chipev')) return; S.date = d; S.view = 'day'; seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.textContent === 'Day')); load(); };
      g.append(c); }
    body.replaceChildren(g);
  }
  function renderList() {
    const ev = visible(); const box = el('div', 'scroll agenda2');
    if (!ev.length) { box.append(el('div', 'empty-big', el('div', null, ico('cal'), el('b', null, 'Nothing in the next 30 days'), el('div', 'small', 'Create an event to get started.')))); body.replaceChildren(box); return; }
    let last = '';
    for (const e of ev) { const lab = new Date(e.start).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
      if (lab !== last) { box.append(el('div', 'daysep', lab)); last = lab; }
      const b = el('span', 'bar'); b.style.setProperty('--c', e.color);
      const it = el('div', 'item', el('span', 'dim', e.allDay ? 'All day' : `${hm(e.start)} – ${hm(e.end)}`), b, el('span', 'ell', el('b', null, e.title), e.location ? el('span', 'dim', ` · ${e.location}`) : ''), e.meet ? el('span', 'pill', 'Online') : '');
      it.onclick = () => details(e); box.append(it); }
    body.replaceChildren(box);
  }

  // ---------- add to calendar links ----------
  const z = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ymd = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
  function addTo(e) {
    const desc = [e.description, e.meet ? `Join online: ${e.meet}` : ''].filter(Boolean).join('\n\n');
    const g = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: e.allDay ? `${ymd(e.start)}/${ymd(e.end)}` : `${z(e.start)}/${z(e.end)}`, details: desc, location: e.meet || e.location || '' });
    const o = new URLSearchParams({ path: '/calendar/action/compose', rru: 'addevent', subject: e.title, startdt: new Date(e.start).toISOString(), enddt: new Date(e.end).toISOString(), body: desc, location: e.meet || e.location || '', ...(e.allDay ? { allday: 'true' } : {}) });
    const a1 = el('a', 'chip', 'Google Calendar'); a1.href = `https://calendar.google.com/calendar/render?${g}`; a1.target = '_blank'; a1.rel = 'noopener';
    const a2 = el('a', 'chip', 'Outlook'); a2.href = `https://outlook.office.com/calendar/0/deeplink/compose?${o}`; a2.target = '_blank'; a2.rel = 'noopener';
    const a3 = btn('chip', 'download', 'Apple / other (.ics)', () => {
      const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
      const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GlobalHostia//Workspace//EN', 'BEGIN:VEVENT', `UID:${e.uid || Date.now() + '@globalhostia'}`, `DTSTAMP:${z(Date.now())}`,
        e.allDay ? `DTSTART;VALUE=DATE:${ymd(e.start)}` : `DTSTART:${z(e.start)}`, e.allDay ? `DTEND;VALUE=DATE:${ymd(e.end)}` : `DTEND:${z(e.end)}`, `SUMMARY:${esc(e.title)}`,
        `LOCATION:${esc(e.meet || e.location)}`, `DESCRIPTION:${esc(desc)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
      const a = el('a'); a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); a.download = `${e.title.replace(/[^\w -]/g, '').slice(0, 40) || 'event'}.ics`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    return el('div', 'addto', a1, a2, a3);
  }

  // ---------- details ----------
  function details(e) {
    const kv = (icon, ...v) => el('div', 'kv', ico(icon), el('div', null, ...v));
    const when = e.allDay ? new Date(e.start).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }) + ' · all day'
      : `${new Date(e.start).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · ${hm(e.start)} – ${hm(e.end)}`;
    const box = el('div', 'evd', kv('clock', when, e.recurring ? el('div', 'small dim', 'Repeats') : ''));
    if (e.meet) { const j = el('a', 'btn btn--pri', ico('meet'), 'Join meeting'); j.href = e.meet; j.target = '_blank'; j.rel = 'noopener'; box.append(kv('meet', j, el('div', 'small dim', e.meet))); }
    if (e.location && e.location !== e.meet) box.append(kv('pin', e.location));
    if (e.attendees?.length) box.append(kv('people', el('div', 'small dim', `${e.attendees.length} invited`), ...e.attendees.slice(0, 12).map((a) => el('div', 'from', av(a, a, 22), el('span', 'small', a + (a === e.organizer ? ' (organiser)' : ''))))));
    if (e.description) box.append(kv('draft', el('div', 'small', e.description)));
    box.append(kv('cal', el('span', null, e.calendar)), kv('bell', el('div', 'small dim', 'Add to your own calendar for phone reminders:'), addTo(e)));
    let close;
    const delB = btn('btn', 'trash', 'Delete', async () => {
      if (!delB.dataset.sure) { delB.dataset.sure = '1'; delB.lastChild.textContent = e.recurring ? 'Delete the whole series?' : 'Click again to delete'; return; }
      try { await api('/api/w/cal/delete', { method: 'POST', body: { href: e.href } }); close(); toast('Event deleted'); load(); } catch (x) { toast(x.message); } });
    close = modal(e.title, box, [delB, btn('btn btn--pri', null, 'Done', () => close())]);
  }

  // ---------- new event ----------
  function newEvent({ start }) {
    const s = start ? new Date(start) : (() => { const d = new Date(Math.max(S.date.getTime(), Date.now())); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); if (!same(d, S.date) && S.date > Date.now()) d.setTime(S.date.getTime() + 9 * 3600e3); return d; })();
    const pad = (n) => String(n).padStart(2, '0');
    const dIn = el('input'); dIn.type = 'date'; dIn.value = `${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`;
    const sIn = el('input'); sIn.type = 'time'; sIn.value = `${pad(s.getHours())}:${pad(s.getMinutes())}`; sIn.step = 300;
    const eIn = el('input'); eIn.type = 'time'; const e0 = new Date(s.getTime() + 3600e3); eIn.value = `${pad(e0.getHours())}:${pad(e0.getMinutes())}`; eIn.step = 300;
    sIn.onchange = () => { const [h, m] = sIn.value.split(':').map(Number); const t = h * 60 + m + 60; eIn.value = `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`; };
    const all = el('input'); all.type = 'checkbox'; all.onchange = () => { sIn.disabled = eIn.disabled = all.checked; };
    const t = el('input'); t.placeholder = 'e.g. Weekly sync with Acme'; t.required = true;
    const who = el('input'); who.placeholder = 'name@company.com, another@company.com';
    const loc = el('input'); loc.placeholder = 'Office, address or room';
    const online = el('input'); online.type = 'checkbox'; online.checked = true;
    const autoRec = el('input'); autoRec.type = 'checkbox'; autoRec.checked = false;
    const autoNotes = el('input'); autoNotes.type = 'checkbox'; autoNotes.checked = false;
    const recRow = el('div', 'checks', el('label', 'check', autoRec, ico('rec'), 'Record the meeting (video, deleted after 7 days)'), el('label', 'check', autoNotes, ico('spark'), 'AI notes (transcript and summary emailed after)'));
    online.onchange = () => { recRow.hidden = !online.checked; };
    const desc = el('textarea'); desc.placeholder = 'Agenda or notes';
    const alarm = el('select'); for (const [v, l] of [[10, '10 minutes before'], [5, '5 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before'], [-1, 'No reminder']]) { const o = el('option', null, l); o.value = v; alarm.append(o); }
    const cal = el('select'); for (const c of S.cals) { const o = el('option', null, c.name); o.value = c.href; cal.append(o); }
    const form = el('div', 'form', field('Title', t), el('div', 'row2', field('Date', dIn), el('div', 'row2', field('Starts', sIn), field('Ends', eIn))),
      el('label', 'check', all, 'All day'), field('Invite people', who, 'They get an email invitation with Accept / Decline, and it lands in their calendar.'),
      el('label', 'check', online, ico('meet'), 'Add an online meeting link'), recRow, field('Location', loc), field('Description', desc), el('div', 'row2', field('Reminder', alarm), S.cals.length > 1 ? field('Calendar', cal) : el('span')));
    let close;
    const save = btn('btn btn--pri', 'check', 'Save', async () => {
      if (!t.value.trim()) { t.focus(); return toast('Add a title'); }
      const day = new Date(`${dIn.value}T00:00`); const at = (v) => { const [h, m] = v.split(':').map(Number); return day.getTime() + (h * 60 + m) * 60000; };
      let st = all.checked ? day.getTime() : at(sIn.value), en = all.checked ? day.getTime() + DAY : at(eIn.value); if (en <= st) en += DAY;
      let meet = '';
      if (online.checked) { const r = crypto.getRandomValues(new Uint8Array(10)), a = 'abcdefghijkmnopqrstuvwxyz23456789', c = [...r].map((x) => a[x % a.length]).join('');
        meet = `${(S.me.links.meetShare || S.me.links.meet || '').replace(/\/$/, '')}/${c.slice(0, 3)}-${c.slice(3, 7)}-${c.slice(7, 10)}${autoRec.checked || autoNotes.checked ? '?' + [autoRec.checked ? 'rec=1' : '', autoNotes.checked ? 'notes=1' : ''].filter(Boolean).join('&') : ''}`; }
      save.disabled = true;
      try { const r = await api('/api/w/cal/events', { method: 'POST', body: { title: t.value, start: st, end: en, allDay: all.checked, attendees: who.value, tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          location: loc.value || meet, description: [desc.value, meet ? `Join online: ${meet}` : ''].filter(Boolean).join('\n\n'), alarm: Number(alarm.value), calendar: cal.value } });
        close(); toast(r.invited ? `Saved. Invitations sent to ${r.invited}.` : 'Saved'); S.date = startDay(day); load(); }
      catch (e) { toast(e.message); save.disabled = false; }
    });
    close = modal('New event', form, [btn('btn', null, 'Cancel', () => close()), save], true);
    t.focus();
  }
  GH.search.onsubmit = (e) => { e.preventDefault(); const s = GH.q.value.trim().toLowerCase(); if (!s) return;
    const hit = S.events.find((x) => `${x.title} ${x.location} ${x.description}`.toLowerCase().includes(s)); hit ? details(hit) : toast('Not found in this view'); };
  document.addEventListener('keydown', (e) => { if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.querySelector('.modal')) return;
    if (e.key === 'n' || e.key === 'c') { e.preventDefault(); newEvent({}); } else if (e.key === 't') { S.date = startDay(new Date()); load(); } else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); });
  // ---------- start (after everything above is defined) ----------
  await (async () => {
  try { S.me = await GH.ready; } catch { return; }
  try { S.cals = await api('/api/w/cal/calendars'); } catch { S.cals = []; }
  const params = new URLSearchParams(location.search);
  load();
  if (params.get('new')) newEvent({});

  })();
})();
