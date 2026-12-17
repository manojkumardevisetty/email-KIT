// Settings: profile, look, password and security, phone and desktop setup (mail, calendar, contacts), notifications.
(async () => {
  const { el, ico, btn, api, toast } = GH;
  const page = GH.$('page');
  let me; try { me = await GH.ready; } catch { return; }
  // Settings 2.1: six groups on the left; a group shows only its own cards, side by side
  const GROUPS = [
    { k: 'profile', label: 'Profile', icon: 'user', sub: 'How you appear to others, and how Workspace looks for you.', cards: ['Profile', 'Profile photo', 'Appearance'] },
    { k: 'security', label: 'Security', icon: 'lock', sub: 'Your password, 2-step sign-in and passkeys.', cards: ['Sign-in and security'] },
    { k: 'mail', label: 'Mail', icon: 'mail', sub: 'Signature, inbox tabs, auto-reply and moving your old email.', cards: ['Email signature', 'Inbox tabs', 'Out-of-office auto-reply', 'Bring your old email'] },
    { k: 'calendar', label: 'Calendar & meetings', icon: 'cal', sub: 'Time zone, your booking page, reminders and importing calendars.', cards: ['Your booking page', 'Availability', 'Booking rules', 'Add to your website', 'Time zone and time format', 'Reminders and invitations', 'Bring your calendar and contacts'] },
    { k: 'devices', label: 'Phone & apps', icon: 'download', sub: 'Use your work mail and calendar in other apps.', cards: ['Mail on your phone or Outlook', 'Calendar and contacts on your phone'] },
    { k: 'company', label: 'Company', icon: 'people', sub: 'People, mailboxes, logo and web address (admins).', cards: ['Company'] },
  ];
  const WIDE = new Set(['Sign-in and security', 'Your booking page', 'Bring your old email', 'Mail on your phone or Outlook', 'Calendar and contacts on your phone', 'Profile photo', 'Email signature']);
  const groupOf = (title) => (GROUPS.find((g) => g.cards.includes(title)) || GROUPS[2]).k;
  const box = el('div', 'set'); const nav = el('nav', 'panel setnav'); nav.setAttribute('aria-label', 'Settings sections');
  const head = el('div', 'sethead');
  page.append(el('div', 'setlay', nav, el('div', 'setmain', head, box)));
  let group = (() => { const h = location.hash.slice(1); return GROUPS.some((g) => g.k === h) ? h : 'profile'; })();
  const show = () => {
    const g = GROUPS.find((x) => x.k === group) || GROUPS[0];
    head.replaceChildren(el('h1', null, g.label), el('div', 'small dim', g.sub));
    for (const c of box.querySelectorAll('.setc')) { const t = c.querySelector('h2')?.textContent || ''; c.dataset.g = groupOf(t); c.classList.toggle('wide', WIDE.has(t)); c.classList.toggle('lead', t === 'Your booking page' || t === 'Sign-in and security'); c.hidden = c.dataset.g !== group; }
    nav.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.k === group));
    // masonry: a 2px-row grid where each card spans its own height (JS below); WebKit can't paint CSS columns well: the lead card first, then the short cards, then full-width ones
    const g2 = box.firstChild; if (g2) {
      // within a group: the order its card list gives (booking cards stay together, right after "Your booking page"), wide ones last
      const rank = (x) => { const t = x.querySelector('h2')?.textContent || ''; const g = GROUPS.find((q) => q.cards.includes(t)); const i = g ? g.cards.indexOf(t) : 99; return (x.classList.contains('lead') ? 0 : x.classList.contains('wide') ? 2000 : 1000) + i; };
      const all = [...g2.children], want = [...all].sort((p, q) => rank(p) - rank(q));
      if (want.some((x, i) => x !== all[i])) want.forEach((x) => g2.append(x));
      pack();
    }
  };
  // give each card a row span equal to its height (+14px gap) so short cards stack under each other
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => pack()) : null; const seen = new WeakSet();
  let packing = 0;
  function pack() { cancelAnimationFrame(packing); packing = requestAnimationFrame(() => {
    const g2 = box.firstChild; if (!g2) return;
    for (const c of g2.children) { if (ro && !seen.has(c)) { seen.add(c); ro.observe(c); }
      if (c.hidden) continue; c.style.gridRowEnd = 'auto'; const h = c.getBoundingClientRect().height; c.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h + 14) / 2))}`; } }); }
  addEventListener('resize', pack);
  const main = () => page.querySelector('.setmain') || box;
  const buildNav = () => {
    const present = new Set([...box.querySelectorAll('.setc h2')].map((h) => groupOf(h.textContent || '')));
    nav.replaceChildren(el('h2', null, 'Settings'), ...GROUPS.filter((g) => present.has(g.k) || g.k === group).map((g) => {
      const a = el('a', '', ico(g.icon), g.label); a.href = `#${g.k}`; a.dataset.k = g.k;
      a.onclick = (e) => { e.preventDefault(); group = g.k; history.replaceState(null, '', `#${g.k}`); show(); main().scrollTop = 0; };
      return a; }));
    show();
    // first render starts at the top (cards arrive one by one and the page kept an old scroll position)
    if (!firstTop) { firstTop = true; requestAnimationFrame(() => { main().scrollTop = 0; }); setTimeout(() => { main().scrollTop = 0; }, 700); }
  };
  let firstTop = false;
  // /settings#security etc. also works while already on Settings (account menu, links in other pages)
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (GROUPS.some((g) => g.k === h) && h !== group) { group = h; show(); main().scrollTop = 0; } });
  let navT;
  new MutationObserver(() => { clearTimeout(navT); navT = setTimeout(buildNav, 40); }).observe(box, { childList: true, subtree: true });
  const card = (icon, title, ...kids) => el('section', 'panel setc', el('h2', null, ico(icon), title), ...kids);
  const copyRow = (v) => el('div', 'code2', el('span', null, v), btn('iconbtn', 'copy', null, () => navigator.clipboard?.writeText(v).then(() => toast('Copied'), () => toast('Select and copy')), 'Copy'));
  // look
  // language: English or العربية, saved for this person on every device (the page reloads in the new direction)
  function langSeg() {
    const now = window.GH_LANG === 'ar' ? 'ar' : 'en'; const box = el('div', 'seg'); box.setAttribute('data-notr', '');
    for (const [k, l] of [['en', 'English'], ['ar', 'العربية']]) { const b = el('button', k === now ? 'on' : '', l); b.type = 'button';
      b.onclick = async () => { if (k === now) return; try { await api('/api/w/lang', { method: 'POST', body: { lang: k } }); } catch { /* still switch here */ }
        try { localStorage.setItem('gh-lang', k); } catch { /* ignore */ } location.reload(); }; box.append(b); }
    return el('div', null, el('div', 'small', el('b', null, 'Language')), box);
  }
  const seg = el('div', 'seg'); const cur = (() => { try { return localStorage.getItem('gh-theme') || 'system'; } catch { return 'system'; } })();
  for (const [k, l] of [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match device']]) {
    const b = btn(k === cur ? 'on' : '', null, l, () => { seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      try { k === 'system' ? localStorage.removeItem('gh-theme') : localStorage.setItem('gh-theme', k); } catch {}
      document.documentElement.dataset.theme = k === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : k; });
    seg.append(b); }
  const base = new URL(me.links.meet || location.origin).hostname.replace(/^meet\./, '');
  const dav = `https://workspace.${base}/remote.php/dav`;
  // password, 2-step sign-in and passkeys are set up on our own sign-in pages, then you come back here
  const hint = encodeURIComponent(me.user.email || '');
  const acc = el('a', 'btn', ico('lock'), 'Change password'); acc.href = `/auth/action?do=password&hint=${hint}`;
  const pk = el('a', 'btn', ico('user'), 'Add a passkey'); pk.href = `/auth/action?do=passkey&hint=${hint}`;
  api('/api/w/security').then((x) => {
    pk.replaceChildren(ico('user'), x.passkey ? 'Passkey is on · add another' : 'Add a passkey (Face ID / fingerprint)'); }).catch(() => {});
  const done = new URLSearchParams(location.search).get('done');
  if (done) { const ok = new URLSearchParams(location.search).get('status') !== 'cancelled'; setTimeout(() => toast(ok ? ({ otp: '2-step sign-in is set up', passkey: 'Passkey added', password: 'Password changed' })[done] || 'Saved' : 'Nothing was changed'), 300); history.replaceState(null, '', '/settings'); }
  const app = el('a', 'btn', ico('lock'), 'Create an app password'); app.href = `${String(me.links.classicSettings || '').replace(/\/user$/, '')}/user/security`; app.target = '_blank'; app.rel = 'noopener';
  // profile photo: upload a picture, take a selfie (phone browsers open the camera), or pick a ready-made avatar.
  // Everyone who gets your email in Workspace sees it next to your name.
  function photoCard() {
    const pic = el('div', 'pphoto'); const grid = el('div', 'ppresets'); const note = el('div', 'small dim', 'Shown next to your name in mail, chat and meetings.');
    const show = () => { const a = GH.av(me.user.name, me.user.email, 72); const i = a.querySelector('img'); if (i) i.src += '&t=' + Date.now(); pic.replaceChildren(a); refreshMine(); };
    // after a change, every picture of you on this page (account button, Profile card) loads again, skipping the browser's copy
    const refreshMine = () => { const key = encodeURIComponent(String(me.user.email).toLowerCase()); const t = Date.now();
      for (const host of document.querySelectorAll('.avatar, .from .av')) { const old = host.querySelector('img'); if (old) old.remove(); host.classList.remove('has-pic');
        const im = document.createElement('img'); im.alt = ''; im.onload = () => host.classList.add('has-pic'); im.onerror = () => im.remove(); im.src = `/api/w/avatar?v=2&e=${key}&t=${t}`; host.append(im); } };
    const fileIn = (capture) => { const f = el('input'); f.type = 'file'; f.accept = 'image/*'; if (capture) f.setAttribute('capture', 'user'); f.onchange = () => f.files[0] && upload(f.files[0]); return f; };
    async function shrink(file) {   // square-crop to 512 px JPEG in the browser: small uploads, phone photos turned the right way
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null); if (!bmp) throw new Error('That file is not a photo this browser can read. Try a JPG or PNG.');
      const s = Math.min(bmp.width, bmp.height), c = document.createElement('canvas'); c.width = c.height = 512;
      c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 512, 512);
      return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
    }
    async function upload(file) {
      try { note.textContent = 'Uploading…'; const body = await shrink(file);
        const r = await fetch('/api/w/me/avatar', { method: 'POST', credentials: 'same-origin', headers: { 'x-gh': '1', 'Content-Type': 'image/jpeg' }, body });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not save the photo.');
        toast('Profile photo saved'); show(); load();
      } catch (e) { toast(e.message); } finally { note.textContent = 'Shown next to your name in mail, chat and meetings.'; }
    }
    const up = el('label', 'btn btn--pri', ico('upload'), 'Upload a photo or file', fileIn(false));
    const cam = el('label', 'btn', ico('camera'), 'Take a photo', fileIn(true));
    const rm = btn('btn', 'trash', 'Remove', async () => { try { await api('/api/w/me/avatar', { method: 'DELETE' }); toast('Photo removed'); show(); load(); } catch (e) { toast(e.message); } });
    async function load() {
      const d = await api('/api/w/me/avatar').catch(() => null); if (!d) return; rm.hidden = d.kind === 'none';
      const co = d.company ? (() => { const b = el('button', 'ppreset ppco' + (d.kind === 'company' ? ' on' : '')); b.type = 'button'; b.title = `Use the ${d.company.name} logo`;
        const im = el('img'); im.alt = ''; im.src = me.brand?.logo || ''; im.onerror = () => { im.remove(); b.textContent = (d.company.name || '?')[0]; }; b.append(im);
        b.onclick = async () => { try { await api('/api/w/me/avatar/preset', { method: 'POST', body: { company: true } }); toast('Company logo set as your picture'); show(); load(); } catch (e) { toast(e.message); } }; return b; })() : null;
      grid.replaceChildren(...(co ? [co] : []), ...d.presets.map((p) => { const b = el('button', 'ppreset' + (d.kind === 'preset' && d.preset === p.n ? ' on' : '')); b.type = 'button'; b.title = p.name || 'Use this avatar';
        const im = el('img'); im.alt = ''; im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.svg); b.append(im);
        b.onclick = async () => { try { await api('/api/w/me/avatar/preset', { method: 'POST', body: { n: p.n } }); toast('Avatar saved'); show(); load(); } catch (e) { toast(e.message); } }; return b; }));
    }
    show(); load();
    return card('user', 'Profile photo', el('div', 'pphead', pic, el('div', 'top__r', up, cam, rm)), note, el('div', 'small', el('b', null, 'Or pick one: your company logo or an avatar')), grid);
  }
  const secState = el('div', 'secstate'); let secCard;
  box.append(el('div', 'setg',
    card('user', 'Profile', el('div', 'from', GH.av(me.user.name, me.user.email, 48), el('div', null, el('b', null, me.user.name), el('div', 'small dim', me.user.email), el('div', 'small dim', me.brand?.name ? `${me.brand.name} · ${me.user.role === 'user' ? 'Member' : me.user.role === 'admin' ? 'Company admin' : 'GlobalHostia staff'}` : '')))),
    photoCard(),
    card('moon', 'Appearance', seg, el('div', 'small dim', 'Dark mode is true black. Your company sets the logo and colour.'), langSeg()),
    secCard = card('lock', 'Sign-in and security', el('div', 'small dim', 'One password for mail, meetings, calendar and files.'), secState, el('div', 'top__r', acc, pk)),
    card('mail', 'Mail on your phone or Outlook', el('div', 'small dim', 'Use these settings in iPhone Mail, Android, Outlook or Thunderbird. Sign in with your work email and password.'),
      el('div', 'small', el('b', null, 'Incoming (IMAP)')), copyRow(`mx.${base} · port 993 · SSL`), el('div', 'small', el('b', null, 'Outgoing (SMTP)')), copyRow(`mx.${base} · port 587 · STARTTLS (or 465 · SSL)`), copyRow(me.user.email)),
    card('cal', 'Calendar and contacts on your phone', el('div', 'small dim', 'Add a CalDAV / CardDAV account (iPhone: Settings → Calendar → Accounts; Android: DAVx⁵). Use an app password, not your normal password.'),
      copyRow(dav), copyRow(me.user.id), app),
    card('bell', 'Reminders and invitations', el('div', 'small dim', 'Meeting invitations and reminders are sent to your email. To get them as phone alerts too, open any event and choose "Add to Google / Outlook / Apple".'),
      (() => { const a = el('a', 'btn', ico('cal'), 'Open Calendar'); a.href = '/calendar'; return a; })())
  ));
  // email signature
  (async () => {
    let st; try { st = await api('/api/w/mail/settings'); } catch { return; }
    const ed = GHSig(st.personal, { label: 'Your email signature' });
    const on = el('input'); on.type = 'checkbox'; on.className = 'switch'; on.checked = st.sigOn;
    const save = btn('btn btn--pri', 'check', 'Save signature', async () => { save.disabled = true;
      try { st = await api('/api/w/mail/settings', { method: 'POST', body: { signature: ed.html(), sigOn: on.checked } }); toast('Signature saved'); note(); } catch (e) { toast(e.message); } save.disabled = false; });
    const info = el('div', 'small dim');
    const note = () => { info.textContent = st.companyMode === 'always' && st.company ? 'Your company adds its own signature below yours on every email.' : st.company ? 'If you leave yours empty, your company signature is used.' : 'Added to new emails, replies and forwards. You can still edit it in each email.'; };
    note();
    box.firstChild.append(card('pen', 'Email signature', el('label', 'sharerow', el('div', null, el('b', null, 'Add my signature to emails')), on), ed.el, info, save));
  })();
  // time zone: the company's by default, or the person's own
  (async () => {
    let st; try { st = await api('/api/w/mail/settings'); } catch { return; }
    let zones = []; try { zones = Intl.supportedValuesOf('timeZone'); } catch {}
    const sel = el('select');
    sel.append(new Option(`Company time zone (${(st.companyTz || '').replace(/_/g, ' ')})`, ''), ...zones.map((z) => new Option(z.replace(/_/g, ' '), z)));
    sel.value = st.timezone || '';
    const fmt = el('select'); fmt.append(new Option('24-hour (14:30)', '24'), new Option('12-hour (2:30 PM)', '12')); fmt.value = st.hour12 ? '12' : '24';
    const save = btn('btn btn--pri', 'check', 'Save', async () => { save.disabled = true;
      try { await api('/api/w/mail/settings', { method: 'POST', body: { timezone: sel.value, hour12: fmt.value === '12' } }); toast('Saved'); } catch (e) { toast(e.message); } save.disabled = false; });
    box.firstChild.append(card('clock', 'Time zone and time format', el('div', 'small dim', 'Used for scheduled emails, your calendar and reminders. Leave it on your company time zone unless you work somewhere else.'), sel,
      el('div', 'small', el('b', null, 'Show times as')), fmt, save));
  })();
  // booking page ("Book a meeting with me"): clients pick a free time from your calendar; the Meet link is made for you
  (async () => {
    if (!(me.plan?.features || []).includes('assistant')) return;
    let st; try { st = await api('/api/w/booking'); } catch { return; }
    // four cards in Calendar & meetings: your page (wide), availability, rules, website & alerts. Each saves its own part.
    const c = card('cal', 'Your booking page'), cAv = card('clock', 'Availability'), cRu = card('lock', 'Booking rules'), cWeb = card('download', 'Add to your website');
    c.id = 'booking';
    const row = (label, ...k) => el('div', 'bkrow', el('div', 'small', el('b', null, label)), el('div', 'bkrow__v', ...k));
    const saver = (label, body, done) => { const b = btn('btn btn--pri', 'check', label, async () => { b.disabled = true;
      try { st = await api('/api/w/booking', { method: 'PUT', body: body() }); toast(done); draw(); } catch (e) { toast(e.message); } b.disabled = false; }); return b; };
    const head = (x) => x.replaceChildren(x.firstChild);
    const draw = () => {
      for (const x of [c, cAv, cRu, cWeb]) head(x);
      const live = st.connected;
      for (const x of [cAv, cRu, cWeb]) { if (live && !x.isConnected) box.firstChild.append(x); if (!live) x.remove(); }
      if (!live) {
        c.append(el('div', 'small dim', 'Share one link. Clients see only when you are free (never what is in your calendar), pick a time, and the meeting with its video link lands in your calendar.'),
          el('div', 'top__r', btn('btn btn--pri', 'cal', 'Turn on my booking page', () => { location.href = st.start || '/auth/booking'; })),
          el('div', 'small dim', 'You will confirm with your workspace sign-in once.'));
        return;
      }
      // your booking page: on/off, the link, link name, meeting name
      const on = el('input'); on.type = 'checkbox'; on.className = 'switch'; on.checked = st.enabled;
      on.onchange = async () => { try { st = await api('/api/w/booking', { method: 'PUT', body: { enabled: on.checked } }); toast(st.enabled ? 'Booking page is on' : 'Booking page is paused'); draw(); } catch (e) { toast(e.message); on.checked = !on.checked; } };
      const link = el('input'); link.readOnly = true; link.value = st.url;
      const copy = btn('btn', 'copy', 'Copy', async () => { try { await navigator.clipboard.writeText(st.url); toast('Link copied'); } catch { link.select(); } });
      const open = el('a', 'btn', 'Preview'); open.href = st.url; open.target = '_blank'; open.rel = 'noopener';
      const slug = el('input'); slug.value = st.slug; slug.maxLength = 40; slug.setAttribute('aria-label', 'Your link name');
      const title = el('input'); title.value = st.title; title.maxLength = 80;
      const off = el('button', 'linkbtn', 'Turn off and disconnect'); off.type = 'button';
      off.onclick = async () => { if (!confirm('Turn off your booking page? The link stops working.')) return; try { await api('/api/w/booking', { method: 'DELETE' }); st = await api('/api/w/booking'); toast('Booking page turned off'); draw(); } catch (e) { toast(e.message); } };
      const prefix = String(st.url || '').replace(/[^/]+$/, '');   // same address as the link above (the company's own when it has one)
      c.append(el('label', 'sharerow', el('div', null, el('b', null, st.enabled ? 'Booking page is on' : 'Booking page is paused'), el('div', 'small dim', st.enabled ? 'Clients can book a time with you.' : 'The link shows that booking is paused.')), on),
        el('div', 'bklink', link, copy, open),
        row('Link name', el('span', 'small dim bkpre', prefix), slug), row('Meeting name', title),
        el('div', 'top__r bkfoot', saver('Save', () => ({ slug: slug.value.trim().toLowerCase(), title: title.value }), 'Saved'), off));
      // availability
      const lens = [15, 20, 30, 45, 60, 90], picked = new Set(st.durations);
      const lensBox = el('div', 'chips'); for (const m of lens) { const b = el('button', `chip${picked.has(m) ? ' on' : ''}`, m >= 60 ? `${m / 60} h` : `${m} min`); b.type = 'button'; b.onclick = () => { picked.has(m) ? picked.size > 1 && picked.delete(m) : picked.add(m); b.classList.toggle('on', picked.has(m)); }; lensBox.append(b); }
      const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], days = new Set(st.days);
      const dayBox = el('div', 'chips'); for (const d of [1, 2, 3, 4, 5, 6, 0]) { const b = el('button', `chip${days.has(d) ? ' on' : ''}`, DN[d]); b.type = 'button'; b.onclick = () => { days.has(d) ? days.delete(d) : days.add(d); b.classList.toggle('on', days.has(d)); }; dayBox.append(b); }
      const from = el('input'); from.type = 'time'; from.value = st.from; const to = el('input'); to.type = 'time'; to.value = st.to;
      let zones = []; try { zones = Intl.supportedValuesOf('timeZone'); } catch {}
      const tz = el('select'); tz.append(...(zones.includes(st.tz) ? zones : [st.tz, ...zones]).map((z) => new Option(z.replace(/_/g, ' '), z))); tz.value = st.tz;
      cAv.append(el('div', 'small dim', 'When people can book you.'), row('Lengths', lensBox), row('Days', dayBox), row('Hours', from, el('span', 'dim', '–'), to), row('Time zone', tz),
        el('div', 'top__r', saver('Save availability', () => ({ durations: [...picked], days: [...days], from: from.value, to: to.value, tz: tz.value }), 'Availability saved')));
      // booking rules
      const notice = el('select'); [[0, 'Any time'], [1, '1 hour'], [4, '4 hours'], [12, '12 hours'], [24, '1 day'], [48, '2 days']].forEach(([v, l]) => notice.append(new Option(l, String(v)))); notice.value = String(st.notice);
      const ahead = el('select'); [[7, '1 week'], [14, '2 weeks'], [30, '30 days'], [60, '60 days'], [90, '90 days']].forEach(([v, l]) => ahead.append(new Option(l, String(v)))); ahead.value = String(st.ahead);
      const buffer = el('select'); [[0, 'None'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min']].forEach(([v, l]) => buffer.append(new Option(l, String(v)))); buffer.value = String(st.buffer);
      const note = el('textarea'); note.rows = 3; note.maxLength = 500; note.value = st.note || ''; note.placeholder = 'A short note for people booking (optional)';
      cRu.append(el('div', 'small dim', 'Notice, how far ahead, and breaks between meetings.'), row('Earliest booking', notice), row('Book up to', ahead), row('Gap between meetings', buffer), row('Note on the page', note),
        el('div', 'top__r', saver('Save rules', () => ({ notice: Number(notice.value), ahead: Number(ahead.value), buffer: Number(buffer.value), note: note.value }), 'Rules saved')));
      // website, app or chat + booking alerts
      cWeb.append(...embedBox(), ...hookBox());
    };
    // link to the developer guide, and the booking-alerts web address
    function embedBox() {
      const a = el('a', 'btn', 'Open the developer guide'); a.href = `/book-api?u=${encodeURIComponent(st.slug)}`; a.target = '_blank'; a.rel = 'noopener';
      return [el('div', 'small dim', 'Embed codes, the API and chat-assistant setup are in the developer guide, ready with your link.'), el('div', 'top__r', a)];
    }
    function hookBox() {
      const url = el('input'); url.type = 'url'; url.placeholder = 'https://your-crm.example.com/hooks/booking'; url.value = st.webhook || '';
      const saveHook = btn('btn', 'check', 'Save', async () => { try { st = await api('/api/w/booking', { method: 'PUT', body: { webhook: url.value.trim() } }); toast(url.value.trim() ? 'Booking alerts are on' : 'Booking alerts are off'); draw(); } catch (e) { toast(e.message); } });
      const kids = [el('h3', 'bkh3', 'Booking alerts to your systems'), el('div', 'small dim', 'Each new booking is sent to this web address, so your CRM, Zapier or Make can record it.'), el('div', 'bklink', url, saveHook)];
      if (st.webhook) {
        const sec = el('input'); sec.readOnly = true; sec.type = 'password'; sec.value = st.webhookSecret;
        const show = btn('btn', 'eye', 'Show', () => { sec.type = sec.type === 'password' ? 'text' : 'password'; });
        const roll = btn('btn', 'refresh', 'New secret', async () => { if (!confirm('Make a new signing secret? Alerts signed with the old one will stop being accepted by your system.')) return; try { st = await api('/api/w/booking', { method: 'PUT', body: { newSecret: true } }); toast('New secret made'); draw(); } catch (e) { toast(e.message); } });
        const last = st.webhookLast ? `Last alert ${new Date(st.webhookLast.at).toLocaleString()}: ${st.webhookLast.status >= 200 && st.webhookLast.status < 300 ? 'delivered' : st.webhookLast.status > 0 ? `your system answered ${st.webhookLast.status}` : 'could not be delivered'}` : 'No alerts sent yet.';
        kids.push(el('div', 'small', el('b', null, 'Signing secret')), el('div', 'bklink', sec, show, roll), el('div', 'small dim', last));
      }
      return [el('div', 'bksep'), ...kids];
    }
    box.firstChild.append(c); draw();
    const q = new URLSearchParams(location.search).get('booking');
    if (q === 'on') { toast('Your booking page is on'); if (location.hash !== '#calendar') { location.hash = 'calendar'; } }
    if (q === 'plan') toast('The booking page is part of the Business and Pro plans.');
  })();
  // out-of-office auto-reply
  (async () => {
    let st; try { st = await api('/api/w/mail/ooo'); } catch { return; }
    if (!st.connected) return;
    const on = el('input'); on.type = 'checkbox'; on.className = 'switch'; on.checked = st.enabled;
    const d = (v) => (v ? String(v).slice(0, 10) : '');
    const from = el('input'); from.type = 'date'; from.value = d(st.start) || new Date().toISOString().slice(0, 10);
    const until = el('input'); until.type = 'date'; until.value = d(st.end);
    const subj = el('input'); subj.value = st.subject; subj.maxLength = 200;
    const msg = el('textarea'); msg.rows = 5; msg.value = st.message || `Hello,\n\nThank you for your email. I am out of the office until {date} with limited access to email. For urgent matters, please contact …\n\nBest regards,\n${me.user.name}`;
    const save = btn('btn btn--pri', 'check', 'Save', async () => { save.disabled = true;
      try { st = await api('/api/w/mail/ooo', { method: 'POST', body: { enabled: on.checked, start: from.value, end: until.value || null, subject: subj.value, message: msg.value.replace(/\{date\}/g, until.value ? new Date(until.value).toLocaleDateString([], { day: 'numeric', month: 'long' }) : 'I return') } }); msg.value = st.message; toast(st.enabled ? 'Auto-reply is on' : 'Auto-reply is off'); } catch (e) { toast(e.message); } save.disabled = false; });
    GH.ooo = st;
    box.firstChild.append(card('clock', 'Out-of-office auto-reply',
      el('label', 'sharerow', el('div', null, el('b', null, 'Reply automatically while I\'m away'), el('div', 'small dim', 'Each sender gets the reply once every few days, not on every email.')), on),
      el('div', 'grid2x', GH.field('From', from), GH.field('Until (optional)', until)), GH.field('Subject', subj, '${subject} is replaced with the subject of their email.'), GH.field('Message', msg), save));
  })();
  // bring old email (Gmail, Yahoo, Zoho, GoDaddy, iCloud, IMAP)
  (async () => {
    let st; try { st = await api('/api/w/import'); } catch { return; }
    const body = el('div', 'form');
    const c = card('download', 'Bring your old email', el('div', 'small dim', 'Copy your old emails and folders from Gmail, Yahoo, Zoho, GoDaddy, iCloud or any other provider into Workspace. Your old mailbox is not changed.'), body);
    box.firstChild.append(c);
    let timer = null;
    const fmt = (n) => Number(n || 0).toLocaleString();
    const draw = () => {
      clearTimeout(timer); body.replaceChildren();
      if (st.state === 'queued' || st.state === 'running') {
        const pct = st.total ? Math.min(100, Math.round((st.done / st.total) * 100)) : 0;
        const barI = el('div', 'impbar__i'); barI.style.width = `${st.total ? pct : 8}%`;
        body.append(el('div', null, el('b', null, st.state === 'queued' ? 'Starting…' : `Copying from ${st.source}`)),
          el('div', 'impbar' + (st.total ? '' : ' impbar--busy'), barI),
          el('div', 'small dim', st.total ? `${fmt(st.done)} of ${fmt(st.total)} emails${st.folder ? ` · ${st.folder}` : ''}` : `${fmt(st.done)} emails so far`),
          el('div', 'small dim', 'You can close this page. It keeps going and new emails keep arriving here as usual.'),
          btn('btn', 'x', 'Stop', async () => { st = await api('/api/w/import/cancel', { method: 'POST' }); draw(); }));
        timer = setTimeout(async () => { try { st = { ...st, ...(await api('/api/w/import')) }; } catch {} draw(); }, 4000);
        return;
      }
      if (['done', 'failed', 'cancelled'].includes(st.state)) {
        const msg = st.state === 'done' ? `Done. ${fmt(st.done)} emails copied from ${st.source}. Your old folders are in Mail.` : st.state === 'cancelled' ? `Stopped. ${fmt(st.done)} emails were copied.` : `${st.error || 'The copy stopped.'} ${fmt(st.done)} emails were copied.`;
        body.append(el('div', 'impres impres--' + st.state, ico(st.state === 'done' ? 'check' : 'x'), el('span', null, msg)),
          btn('btn', 'refresh', 'Copy again (only new emails)', () => { st = { state: 'none', providers: st.providers }; draw(); }));
        return;
      }
      const sel = el('select'); for (const p of st.providers) sel.append(new Option(p.name, p.id));
      const help = el('div', 'small dim imphelp');
      const email = el('input'); email.type = 'email'; email.autocomplete = 'off'; email.placeholder = 'you@gmail.com';
      const pass = el('input'); pass.type = 'password'; pass.autocomplete = 'off'; pass.placeholder = 'App password';
      const host = el('input'); host.placeholder = 'imap.your-old-provider.com'; const hostF = GH.field('IMAP server', host, 'Port 993 (SSL) is used.');
      const sync = () => { const p = st.providers.find((x) => x.id === sel.value); help.textContent = p.help; hostF.hidden = !p.needsHost; go.disabled = p.blocked; pass.placeholder = sel.value === 'godaddy' ? 'Password' : 'App password'; };
      const go = btn('btn btn--pri', 'download', 'Check and start', async () => {
        go.disabled = true; go.textContent = 'Checking your old mailbox…';
        try { st = { ...(await api('/api/w/import', { method: 'POST', body: { provider: sel.value, email: email.value, password: pass.value, host: host.value } })), providers: st.providers }; pass.value = ''; toast('Import started'); draw(); }
        catch (e) { toast(e.message, 7000); go.disabled = false; go.replaceChildren(ico('download'), 'Check and start'); }
      });
      sel.onchange = sync;
      body.append(GH.field('Where is your old email?', sel), help, GH.field('Old email address', email), GH.field('Password', pass, 'Only used for this copy. It is deleted when the copy ends.'), hostF, go,
        el('div', 'small dim', 'Calendar and contacts: use "Bring your calendar and contacts" below.'));
      sync();
    };
    draw();
  })();
  // bring old calendar and contacts: .ics / .vcf files exported from Google, Outlook or Apple
  (() => {
    const pick = (kind, accept, label, help) => {
      const inp = el('input'); inp.type = 'file'; inp.accept = accept; inp.hidden = true;
      const out = el('div', 'small dim');
      const b = btn('btn', 'download', label, () => inp.click());
      inp.onchange = async () => {
        const f = inp.files[0]; inp.value = ''; if (!f) return;
        if (f.size > 15 * 1024 * 1024) return toast('That file is over 15 MB. Split it, or ask GlobalHostia support.');
        b.disabled = true; out.textContent = `Importing ${f.name}…`;
        try { const r = await api(`/api/w/import/${kind}`, { method: 'POST', raw: true, body: await f.text() });
          out.textContent = `Done: ${r.added.toLocaleString()} added${r.skipped ? `, ${r.skipped.toLocaleString()} already there or skipped` : ''}.`; toast('Imported'); }
        catch (e) { out.textContent = e.message; } finally { b.disabled = false; }
      };
      return el('div', 'form', el('div', 'small dim', help), b, inp, out);
    };
    box.firstChild.append(card('cal', 'Bring your calendar and contacts',
      el('div', 'small dim', 'Export them from your old service, then upload the file here. Nothing is removed from your old account.'),
      pick('calendar', '.ics,text/calendar', 'Upload calendar (.ics)', 'Google: calendar.google.com → Settings → Import & export → Export (unzip it). Outlook: File → Save Calendar, or Outlook on the web → Calendar → Share/Publish → ICS link, then download it.'),
      pick('contacts', '.vcf,text/vcard', 'Upload contacts (.vcf)', 'Google: contacts.google.com → Export → vCard. Outlook: People → Manage → Export contacts, then save as vCard. iPhone/Mac: Contacts → File → Export vCard.')));
  })();
  (async () => { // 2-step sign-in: status and button inside the sign-in and security card
    let st; try { st = await api('/api/w/security'); } catch { return; }
    const go = el('a', 'btn' + (st.otp ? '' : ' btn--pri'), ico('lock'), st.otp ? 'Manage 2-step sign-in' : 'Turn on 2-step sign-in'); go.href = `/auth/action?do=otp&hint=${hint}`;
    secState.replaceChildren(el('div', 'secrow', el('span', 'pill ' + (st.otp ? 'pill--on' : 'pill--off'), st.otp ? '2-step on' : '2-step off'),
      el('span', 'small dim', st.otp ? 'Each sign-in is confirmed with a code from your authenticator app.' : st.required ? 'Your company requires it: you set it up at your next sign-in.' : 'Add a code from an authenticator app so a stolen password alone cannot open your account.')),
      el('div', 'secrow', el('span', 'pill ' + (st.passkey ? 'pill--on' : 'pill--off'), st.passkey ? 'Passkey on' : 'No passkey'), el('span', 'small dim', 'Sign in with Face ID or a fingerprint instead of a password.')));
    secCard?.querySelector('.top__r')?.prepend(go);
  })();
  (async () => { // Inbox tabs: Primary / Promotions / Social / Updates
    let st; try { st = await api('/api/w/mail/sort'); } catch { return; }
    const cb = el('input'); cb.type = 'checkbox'; cb.className = 'switch'; cb.checked = st.on;
    cb.onchange = async () => { try { st = await api('/api/w/mail/sort', { method: 'POST', body: { on: cb.checked } }); toast(st.on ? 'Inbox tabs are on' : 'Inbox tabs are off: new mail stays in the Inbox'); } catch (e) { cb.checked = !cb.checked; toast(e.message); } };
    box.firstChild.append(card('inbox', 'Inbox tabs',
      el('label', 'sharerow', el('div', null, el('b', null, 'Sort new mail into tabs'), el('div', 'small dim', 'Primary, Promotions, Social and Updates')), cb),
      el('div', 'small dim', `Works in every mail app, phone included. Move an email to another tab and future emails from that sender follow.${st.rules ? ` You have taught it ${st.rules} sender${st.rules === 1 ? '' : 's'}.` : ''}`),
      await tabPrefsBox()));
  })();
  // per tab: does new mail there also ring / notify, and get an AI summary written ahead? Primary always does both.
  async function tabPrefsBox() {
    let tp; try { tp = await api('/api/w/mail/tabprefs'); } catch { return el('span'); }
    const TABN = [['transactions', 'Transactions'], ['updates', 'Updates'], ['promotions', 'Promotions'], ['social', 'Social']];
    const save = async (kind, k, on) => { const cur = new Set(tp[kind]); if (on) cur.add(k); else cur.delete(k);
      try { tp = await api('/api/w/mail/tabprefs', { method: 'POST', body: { [kind]: [...cur] } }); toast('Saved'); } catch (e) { toast(e.message); } };
    const sw = (kind, k) => { const c = el('input'); c.type = 'checkbox'; c.className = 'switch'; c.checked = tp[kind].includes(k); c.setAttribute('aria-label', `${kind === 'alert' ? 'Alerts' : 'Summaries'} for ${k}`); c.onchange = () => save(kind, k, c.checked); return c; };
    const head = el('div', 'tabpref tabpref--h', el('span', null, 'Tab'), el('span', null, 'New-mail alert'), el('span', null, 'AI summary ahead'));
    const prim = el('div', 'tabpref', el('b', null, 'Primary'), el('span', 'small dim', 'Always'), el('span', 'small dim', 'Always'));
    return el('div', 'tabprefs', el('div', 'small', el('b', null, 'Alerts and summaries by tab')), head, prim,
      ...TABN.map(([k, l]) => el('div', 'tabpref', el('b', null, l), sw('alert', k), sw('summary', k))),
      el('div', 'small dim', 'Alerts: a sound and notification on web, Mac, iPad and your phone. Summaries are written when the email arrives (uses AI on plans with the assistant).'));
  }
  if (me.user.role !== 'user') { const a = el('a', 'btn btn--pri', ico('people'), 'Open company admin'); a.href = '/admin';
    box.firstChild.append(card('people', 'Company', el('div', 'small dim', 'Add people and mailboxes, shared addresses, logo, DNS and your own web address.'), a)); }
})();
