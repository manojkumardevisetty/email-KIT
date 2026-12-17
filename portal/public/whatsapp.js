// WhatsApp: the company's shared WhatsApp Business inbox. Client messages arrive live; anyone in the team can answer,
// assign a conversation to a colleague, add an internal note, and mark it done. Within 24 hours of the client's last
// message replies are free text; after that WhatsApp only allows the company's approved templates.
(async () => {
  const { el, ico, btn, api, toast, av, when, hm, modal } = GH;
  const page = GH.$('page');
  const wrap = el('div', 'app3 chat wa'); const listC = el('section', 'panel col clist'); const view = el('section', 'panel col cview');
  wrap.append(listC, view); page.append(wrap);
  const S = { list: [], filter: 'open', cur: null, conv: null, me: '', people: [], q: '' };
  const list = el('div', 'scroll');
  const seg = el('div', 'seg');
  for (const [k, l] of [['open', 'Open'], ['mine', 'Mine'], ['done', 'Done']]) { const b = btn(k === S.filter ? 'on' : '', null, l, () => { S.filter = k; seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); load(); }); seg.append(b); }
  listC.append(el('div', 'toolbar', el('h2', null, 'WhatsApp'), btn('btn btn--pri', 'plus', 'New', () => startNew())), el('div', 'wa__filters', seg), list);
  const empty = () => view.replaceChildren(el('div', 'empty-big', el('div', null, ico('chat'), el('b', null, 'Pick a conversation'), el('div', 'small', 'Client WhatsApp messages arrive here for your whole team.'))));
  empty();
  const nameOf = (c) => c.name || `+${c.wa}`;
  const who = (email) => (S.people.find((p) => p.email === email)?.name) || (email ? email.split('@')[0] : '');

  async function load() {
    try { S.list = await api(`/api/w/wa?filter=${S.filter}`); } catch (e) { list.replaceChildren(el('div', 'empty', e.message)); return; }
    render();
    const unread = S.list.reduce((a, c) => a + (c.unread ? 1 : 0), 0); const a = GH.railLinks.wa; if (a) { a.querySelector('.badge')?.remove(); if (unread) a.append(el('span', 'badge', String(unread))); }
  }
  function render() {
    const arr = S.list.filter((c) => !S.q || nameOf(c).toLowerCase().includes(S.q) || c.wa.includes(S.q));
    if (!arr.length) { list.replaceChildren(el('div', 'empty', S.filter === 'done' ? 'Nothing marked done yet.' : 'No WhatsApp conversations here yet.')); return; }
    list.replaceChildren(...arr.map((c) => { const meta = el('span', 'meta', c.at ? when(c.at) : ''); if (c.unread) meta.prepend(el('span', 'pill', String(c.unread)));
      const row = el('div', 'mrow' + (c.unread ? ' unread' : '') + (S.cur === c.wa ? ' on' : ''), av(nameOf(c), c.wa), el('span', 'who', nameOf(c)), meta,
        el('span', 'pre', [c.assigned ? `${who(c.assigned)} · ` : '', c.last || ''].join('')));
      row.onclick = () => open(c.wa); row.tabIndex = 0; return row; }));
  }
  const bubbles = el('div', 'scroll msgs');
  async function open(wa) {
    S.cur = wa; render(); wrap.classList.add('reading');
    let c; try { c = await api(`/api/w/wa/${wa}`); } catch (e) { view.replaceChildren(el('div', 'empty', e.message)); return; }
    S.conv = c; const it = S.list.find((x) => x.wa === wa); if (it) { it.unread = 0; render(); }
    // header: name, number, assign, done
    const sel = el('select', 'wa__assign'); sel.setAttribute('aria-label', 'Assigned to');
    sel.append(el('option', null, 'Not assigned')); sel.options[0].value = '';
    for (const p of S.people) { const o = el('option', null, p.name || p.email); o.value = p.email; if (p.email === c.assigned) o.selected = true; sel.append(o); }
    sel.onchange = async () => { try { await api(`/api/w/wa/${wa}`, { method: 'POST', body: { assigned: sel.value } }); toast(sel.value ? `Assigned to ${who(sel.value)}` : 'Not assigned'); load(); } catch (e) { toast(e.message); } };
    const done = btn('btn', 'check', c.status === 'done' ? 'Reopen' : 'Done', async () => { try { await api(`/api/w/wa/${wa}`, { method: 'POST', body: { status: c.status === 'done' ? 'open' : 'done' } }); toast(c.status === 'done' ? 'Reopened' : 'Marked done'); load(); open(wa); } catch (e) { toast(e.message); } });
    const tb = el('div', 'toolbar', btn('iconbtn back-m', 'back', null, () => { wrap.classList.remove('reading'); S.cur = null; render(); empty(); }, 'Back'),
      av(nameOf(c), c.wa), el('div', 'grow', el('b', null, nameOf(c)), el('div', 'small dim', `+${c.wa}`)), sel, done);
    // messages and notes, in time order
    const items = [...c.msgs.map((m) => ({ ...m, k: 'm' })), ...(c.notes || []).map((n) => ({ ...n, k: 'n' }))].sort((a, b) => a.t - b.t);
    bubbles.replaceChildren(...items.map((m) => {
      if (m.k === 'n') return el('div', 'wa__note', ico('edit'), el('span', null, el('b', null, `${who(m.by)}: `), m.text), el('time', null, hm(m.t)));
      const body = el('div', 'bub' + (m.dir === 'out' ? ' mine' : ''));
      if (m.media) { const u = `/api/w/wa-media/${m.media}`;
        if (m.type === 'image' || m.type === 'sticker') { const img = el('img', 'wa__img'); img.src = u; img.alt = m.text || 'Photo'; img.loading = 'lazy'; body.append(img); }
        else { const a = el('a', 'wa__file', ico(m.type === 'audio' ? 'play' : 'clip'), m.name || m.type); a.href = u; a.target = '_blank'; a.rel = 'noopener'; body.append(a); } }
      if (m.text) body.append(el('span', null, m.text));
      const st = m.dir === 'out' ? ({ sent: '✓', delivered: '✓✓', read: '✓✓ read', failed: '⚠ not delivered' })[m.status] || '' : '';
      body.append(el('time', null, `${hm(m.t)}${m.by ? ` · ${who(m.by)}` : ''}${st ? ` · ${st}` : ''}`));
      if (m.error) body.append(el('div', 'small', m.error));
      return el('div', 'brow' + (m.dir === 'out' ? ' me' : ''), body);
    }));
    // composer: free text in the 24-hour window, otherwise templates
    const ta = el('textarea'); ta.placeholder = c.open ? 'Write a WhatsApp reply' : 'More than 24 hours: send a template to restart'; ta.disabled = !c.open; ta.rows = 1;
    const sendB = btn('send', 'send', null, () => send(), 'Send'); sendB.disabled = !c.open;
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
    async function send() { const text = ta.value.trim(); if (!text) return; sendB.disabled = true;
      try { await api(`/api/w/wa/${wa}/send`, { method: 'POST', body: { text } }); ta.value = ''; open(wa); } catch (e) { toast(e.message); } sendB.disabled = false; }
    const tpl = btn('btn', 'receipt', 'Templates', () => pickTemplate(wa)), note = btn('btn', 'edit', 'Note', () => addNote(wa));
    const window = el('div', 'small dim wa__win', c.open ? `Free replies until ${new Date(c.windowEnds).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Outside the 24-hour window: only approved templates can be sent.');
    view.replaceChildren(tb, bubbles, el('div', 'wa__bar', window, tpl, note), el('div', 'composer2', ta, sendB));
    requestAnimationFrame(() => { bubbles.scrollTop = bubbles.scrollHeight; });
  }
  async function pickTemplate(wa, done) {
    let ts = []; try { ts = await api('/api/w/wa-templates'); } catch (e) { return toast(e.message); }
    if (!ts.length) return toast('No approved templates yet. Create them in Meta (WhatsApp Manager → Message templates).');
    const box = el('div', 'form'); let close;
    for (const t of ts) box.append(btn('nav-i', 'receipt', `${t.name} · ${t.language}`, async () => { close();
      try { await api(`/api/w/wa/${wa}/send`, { method: 'POST', body: { template: t.name, language: t.language } }); toast('Template sent'); if (done) done(); else open(wa); } catch (e) { toast(e.message); } }));
    close = modal('Send a template', box);
  }
  function addNote(wa) {
    const ta = el('textarea'); ta.rows = 3; ta.placeholder = 'Only your team sees notes';
    const save = btn('btn btn--pri', null, 'Add note', async () => { if (!ta.value.trim()) return; try { await api(`/api/w/wa/${wa}`, { method: 'POST', body: { note: ta.value } }); close(); open(wa); } catch (e) { toast(e.message); } });
    const close = modal('Internal note', ta, [save]); ta.focus();
  }
  function startNew() {
    const num = el('input'); num.placeholder = '971501234567'; num.inputMode = 'tel';
    const go = btn('btn btn--pri', null, 'Pick a template', () => { const wa = num.value.replace(/\D/g, ''); if (wa.length < 8) return toast('Use the full number with country code'); close(); pickTemplate(wa, () => { S.filter = 'open'; load(); open(wa); }); });
    const close = modal('New WhatsApp conversation', el('div', 'form', el('label', 'field', el('span', null, 'Client number (with country code)'), num),
      el('div', 'small dim', 'WhatsApp only lets a business start a conversation with an approved template. Once the client replies you can write freely for 24 hours.')), [go]);
    num.focus();
  }
  // live: new messages and changes from colleagues
  addEventListener('gh:wa', () => { load(); if (S.cur) open(S.cur); });
  GH.search.onsubmit = (e) => e.preventDefault(); GH.q.oninput = () => { S.q = GH.q.value.trim().toLowerCase(); render(); };
  try { const me = await GH.ready; S.me = me.user.email.toLowerCase(); } catch { return; }
  api('/api/w/people').then((p) => { S.people = (p.company || []).map((x) => ({ email: String(x.email || '').toLowerCase(), name: x.name })).filter((x) => x.email); if (S.cur) open(S.cur); }).catch(() => {});
  load();
  const q = new URLSearchParams(location.search).get('c'); if (q) open(q.replace(/\D/g, ''));
})();
