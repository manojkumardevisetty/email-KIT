// People: your company directory (only your own company) and your own contacts. Email or meet anyone in one click.
(async () => {
  const { el, ico, btn, api, toast, av, modal, field } = GH;
  const page = GH.$('page');
  const wrap = el('div', 'app3 ppl'); const listC = el('section', 'panel col plist'); const view = el('section', 'panel col pview');
  wrap.append(listC, view); page.append(wrap);
  const S = { tab: 'company', data: { company: [], contacts: [] }, sel: null, q: '', me: null };
  const seg = el('div', 'seg');
  for (const [k, l] of [['company', 'Company'], ['contacts', 'My contacts']]) { const b = btn(k === S.tab ? 'on' : '', null, l, () => { S.tab = k; seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); render(); if (!S.sel) empty(); }); seg.append(b); }
  const list = el('div', 'scroll');
  listC.append(el('div', 'toolbar', seg, el('span', 'grow'), btn('btn btn--pri', 'plus', 'Add', () => add())), list);
  const emptyBig = () => el('div', 'empty-big', el('div', null, ico('people'), el('b', null, 'Pick someone'), el('div', 'small', 'Everyone in your company is listed automatically.')));
  // nothing picked: everyone as cards (photo or initials, name, title, Colleague / Contact)
  const empty = () => {
    const arr = S.data[S.tab].filter((p) => !S.q || `${p.name} ${p.emails.join(' ')} ${p.org} ${p.title}`.toLowerCase().includes(S.q));
    if (!arr.length) return view.replaceChildren(emptyBig());
    const grid = el('div', 'pgrid');
    for (const p of arr) { const c = el('button', 'pcard', av(p.name, p.emails[0]), el('b', 'ell', p.name), el('span', 'small dim ell', p.title || p.org || p.emails[0] || ''), el('span', 'ptag', S.tab === 'company' ? 'Colleague' : 'Contact'));
      c.type = 'button'; c.onclick = () => show(p); grid.append(c); }
    view.replaceChildren(el('div', 'toolbar', el('h2', null, S.tab === 'company' ? 'Company directory' : 'My contacts'), el('span', 'small dim', `${arr.length} ${arr.length === 1 ? 'person' : 'people'}`)), el('div', 'scroll', grid));
  };
  empty();

  async function load() {
    list.replaceChildren(el('div', 'skel'), el('div', 'skel'), el('div', 'skel'));
    try { S.data = await api('/api/w/people'); } catch (e) { list.replaceChildren(el('div', 'empty', e.message)); return; }
    if (!S.data.company.length && S.tab === 'company' && S.data.contacts.length) S.tab = 'contacts';
    render(); if (!S.sel) empty();
  }
  function render() {
    const arr = S.data[S.tab].filter((p) => !S.q || `${p.name} ${p.emails.join(' ')} ${p.org} ${p.title}`.toLowerCase().includes(S.q));
    if (!arr.length) { list.replaceChildren(el('div', 'empty', S.q ? 'No matches.' : S.tab === 'company' ? 'Your colleagues show here once they have signed in once.' : 'No contacts yet. Press Add.')); return; }
    let last = '';
    list.replaceChildren(...arr.flatMap((p) => { const L = (p.name[0] || '#').toUpperCase(); const out = [];
      if (L !== last) { out.push(el('div', 'daysep', L)); last = L; }
      const r = el('div', 'prow' + (S.sel === p ? ' on' : ''), av(p.name, p.emails[0]), el('div', 'ell', el('b', null, p.name), el('div', 'small dim ell', p.title || p.emails[0] || p.phones[0] || '')));
      r.onclick = () => show(p); r.tabIndex = 0; out.push(r); return out; }));
  }
  function show(p) {
    S.sel = p; render(); wrap.classList.add('reading');
    const a = (cls, icon, label, href) => { const x = el('a', cls, ico(icon), label); x.href = href; return x; };
    const actions = el('div', 'top__r');
    if (p.emails[0]) actions.append(a('btn btn--pri', 'mail', 'Email', `/mail?compose=1&to=${encodeURIComponent(p.emails[0])}`), a('btn', 'cal', 'Invite to meeting', `/calendar?new=1`));
    const rows = el('div', 'kv2');
    for (const e of p.emails) { const c = btn('iconbtn', 'copy', null, () => navigator.clipboard?.writeText(e).then(() => toast('Copied')), 'Copy'); rows.append(el('span', null, 'Email'), el('div', 'from', el('span', 'grow', e), c)); }
    for (const t of p.phones) { const l = el('a', null, t); l.href = `tel:${t.replace(/[^\d+]/g, '')}`; rows.append(el('span', null, 'Phone'), l); }
    if (p.org) rows.append(el('span', null, 'Company'), el('span', null, p.org));
    if (p.note) rows.append(el('span', null, 'Note'), el('span', null, p.note));
    const card = el('div', 'card', el('div', 'card__h', av(p.name, p.emails[0]), el('div', null, el('h1', null, p.name), el('div', 'dim', [p.title, p.org].filter(Boolean).join(' · ') || (p.book === 'company' ? 'Colleague' : 'Contact')))), actions, rows);
    if (p.book === 'mine') card.append(el('div', null, btn('btn', 'trash', 'Delete contact', async () => { try { await api('/api/w/people/delete', { method: 'POST', body: { href: p.href } }); toast('Deleted'); S.sel = null; empty(); load(); } catch (e) { toast(e.message); } })));
    view.replaceChildren(el('div', 'toolbar', btn('iconbtn back', 'back', null, () => { wrap.classList.remove('reading'); S.sel = null; render(); empty(); }, 'Back to everyone'), el('h2', null, p.book === 'company' ? 'Company directory' : 'My contact')), el('div', 'scroll', card));
  }
  function add() {
    const f = {}; for (const k of ['name', 'email', 'phone', 'org', 'title']) { f[k] = el('input'); }
    f.email.type = 'email'; f.phone.type = 'tel'; const note = el('textarea');
    let close;
    const save = btn('btn btn--pri', 'check', 'Save', async () => {
      try { await api('/api/w/people', { method: 'POST', body: { name: f.name.value, email: f.email.value, phone: f.phone.value, org: f.org.value, title: f.title.value, note: note.value } });
        close(); toast('Contact saved'); S.tab = 'contacts'; seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.textContent === 'My contacts')); load(); } catch (e) { toast(e.message); } });
    close = modal('New contact', el('div', 'form', field('Name', f.name), el('div', 'row2', field('Email', f.email), field('Phone', f.phone)), el('div', 'row2', field('Company', f.org), field('Job title', f.title)), field('Note', note)),
      [btn('btn', null, 'Cancel', () => close()), save]);
  }
  GH.search.onsubmit = (e) => e.preventDefault();
  GH.q.oninput = () => { S.q = GH.q.value.trim().toLowerCase(); render(); if (!S.sel) empty(); };
  try { S.me = await GH.ready; } catch { return; }
  load();
})();
