// Chat: one-to-one and group conversations with people in your company. Live updates, unread counts, start a meeting from a chat.
(async () => {
  const { el, ico, btn, api, toast, av, when, hm, modal, field } = GH;
  const page = GH.$('page');
  const wrap = el('div', 'app3 chat'); const listC = el('section', 'panel col clist'); const view = el('section', 'panel col cview');
  wrap.append(listC, view); page.append(wrap);
  const list = el('div', 'scroll');
  listC.append(el('div', 'toolbar', el('h2', null, 'Chat'), btn('btn btn--pri', 'plus', 'New chat', () => newChat())), list);
  const S = { rooms: [], cur: null, msgs: [], me: null, q: '', poll: 0 };
  const empty = () => view.replaceChildren(el('div', 'empty-big', el('div', null, ico('chat'), el('b', null, 'Pick a conversation'), el('div', 'small', 'Or start a new chat with anyone in your company.'))));
  empty();

  async function loadRooms() {
    try { S.rooms = await api('/api/w/chat'); } catch (e) { list.replaceChildren(el('div', 'empty', e.message)); return; }
    renderRooms();
    const unread = S.rooms.reduce((a, r) => a + r.unread, 0); GH.railLinks.chat?.querySelector('.badge')?.remove();
    if (unread) GH.railLinks.chat?.append(el('span', 'badge', unread > 99 ? '99+' : unread));
  }
  function renderRooms() {
    const arr = S.rooms.filter((r) => !S.q || r.name.toLowerCase().includes(S.q));
    if (!arr.length) { list.replaceChildren(el('div', 'empty', S.q ? 'No matches.' : 'No chats yet. Press New chat.')); return; }
    list.replaceChildren(...arr.map((r) => { const meta = el('span', 'meta', r.last ? when(r.last.at) : '');
      const row = el('div', 'mrow' + (r.unread ? ' unread' : '') + (S.cur?.token === r.token ? ' on' : ''), av(r.name, r.other || r.token), el('span', 'who', r.name), meta,
        el('span', 'pre', r.last ? `${r.type === 'group' && r.last.who ? r.last.who + ': ' : ''}${r.last.text}` : 'No messages yet'));
      if (r.unread) meta.prepend(el('span', 'pill', r.mention ? '@' : r.unread));
      row.onclick = () => openRoom(r); row.tabIndex = 0; return row; }));
  }
  const bubbles = el('div', 'scroll msgs');
  async function openRoom(r) {
    S.cur = r; S.msgs = []; r.unread = 0; renderRooms(); wrap.classList.add('reading');
    history.replaceState(null, '', `/chat?c=${r.token}`);
    const ta = el('textarea', 'inp'); ta.rows = 1; ta.placeholder = `Message ${r.name}`;
    const send = btn('btn btn--pri', 'send', null, async () => {
      const text = ta.value.trim(); if (!text) return; ta.value = ''; ta.style.height = '';
      try { const m = await api(`/api/w/chat/${r.token}`, { method: 'POST', body: { text } }); add([m]); } catch (e) { toast(e.message); ta.value = text; } }, 'Send');
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.click(); } };
    ta.oninput = () => { ta.style.height = ''; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; };
    // Video call: posts the link in the chat and rings the others' phones
    const meet = btn('btn', 'meet', 'Video call', async () => {
      const a = 'abcdefghijkmnopqrstuvwxyz23456789', c = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => a[x % a.length]).join('');
      const link = `${(S.me.links.meetShare || S.me.links.meet).replace(/\/$/, '')}/${c.slice(0, 3)}-${c.slice(3, 7)}-${c.slice(7, 10)}`;
      const w = null;   // opens below, inside the workspace (/meet/<code>)
      try { const x = await api(`/api/w/chat/${r.token}/call`, { method: 'POST', body: { link } }); if (x.rang) toast(`Ringing ${x.rang} ${x.rang === 1 ? 'phone' : 'phones'}`); }
      catch (e) { toast(e.message); } if (!w) location.href = `/meet${new URL(link).pathname}`; });
    view.replaceChildren(el('div', 'toolbar', btn('iconbtn back-m', 'back', null, () => { wrap.classList.remove('reading'); S.cur = null; renderRooms(); }, 'Back'),
      av(r.name, r.other || r.token, 28), el('h2', null, r.name), meet), bubbles, el('div', 'composer2', ta, send));
    bubbles.replaceChildren(el('div', 'skel'), el('div', 'skel'));
    try { const ms = await api(`/api/w/chat/${r.token}`); if (S.cur !== r) return; bubbles.replaceChildren(); add(ms); } catch (e) { bubbles.replaceChildren(el('div', 'empty', e.message)); }
    ta.focus(); poll(r);
  }
  const linkify = (text) => { const out = el('span'); let i = 0; for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) { out.append(text.slice(i, m.index)); const a = el('a', null, m[0]); a.href = m[0]; a.target = '_blank'; a.rel = 'noopener'; out.append(a); i = m.index + m[0].length; } out.append(text.slice(i)); return out; };
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast('Copied'); }
    catch { const t = el('textarea'); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy'); toast('Copied'); } catch { toast('Could not copy'); } t.remove(); }
  };
  function add(ms) {
    const mineId = S.me.user.id;
    for (const m of ms) {
      if (S.msgs.some((x) => x.id === m.id && m.id)) continue; S.msgs.push(m);
      const prev = S.msgs[S.msgs.length - 2];
      if (!prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString()) bubbles.append(el('div', 'daysep', new Date(m.at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })));
      if (m.system) { bubbles.append(el('div', 'sysmsg', m.text)); continue; }
      const mine = m.whoId === mineId, first = !prev || prev.whoId !== m.whoId || prev.system || m.at - prev.at > 5 * 60e3;
      const b = el('div', 'bub' + (mine ? ' mine' : ''), first && !mine ? el('b', null, m.who) : '', m.file ? el('span', null, ico('files'), ` ${m.file.name}`) : linkify(m.text), el('time', null, hm(m.at)));
      if (!m.file && m.text) { const cp = btn('iconbtn bcopy', 'copy', null, () => copy(m.text), 'Copy message'); b.append(cp); }
      bubbles.append(el('div', 'brow' + (mine ? ' mine' : '') + (first ? ' first' : ''), !mine ? (first ? av(m.who, m.whoId, 28) : el('span', 'avsp')) : '', b));
    }
    bubbles.scrollTop = bubbles.scrollHeight;
  }
  async function poll(r) {
    const id = ++S.poll;
    while (S.cur === r && id === S.poll) {
      if (document.hidden) { await new Promise((ok) => setTimeout(ok, 3000)); continue; }
      const last = S.msgs.filter((m) => m.id).at(-1)?.id || 0;
      try { const ms = await api(`/api/w/chat/${r.token}?after=${last}`); if (S.cur === r && id === S.poll && ms.length) add(ms); }
      catch { await new Promise((ok) => setTimeout(ok, 5000)); }
    }
  }
  async function newChat() {
    let ppl = []; try { ppl = (await api('/api/w/people')).company.filter((p) => p.uid && p.uid !== S.me.user.id); } catch {}
    const picked = new Set(); const name = el('input'); name.placeholder = 'Only for groups, e.g. Sales team';
    const find = el('input'); find.placeholder = 'Search people';
    const box = el('div', 'pick');
    const draw = () => box.replaceChildren(...ppl.filter((p) => { const q = find.value.trim().toLowerCase(); return !q || [p.name, p.title, ...(p.emails || [])].some((x) => String(x || '').toLowerCase().includes(q)); }).map((p) => {
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = picked.has(p.uid); cb.onchange = () => (cb.checked ? picked.add(p.uid) : picked.delete(p.uid));
      return el('label', 'prow', cb, el('span', 'from', av(p.name, p.emails[0], 28), el('span', null, el('b', null, p.name), el('div', 'small dim', p.title || p.emails[0] || '')))); }));
    find.oninput = draw; draw();
    // Enter picks the only match, so typing a colleague's email and pressing Enter starts the chat
    find.onkeydown = (e) => { if (e.key !== 'Enter') return; e.preventDefault(); const cbs = box.querySelectorAll('input[type=checkbox]'); if (cbs.length === 1 && !cbs[0].checked) { cbs[0].click(); } if (picked.size) go.click(); };
    if (!ppl.length) box.append(el('div', 'empty', 'Colleagues show here once they have signed in once.'));
    let close;
    const go = btn('btn btn--pri', 'chat', 'Start chat', async () => {
      try { const r = await api('/api/w/chat-new', { method: 'POST', body: { users: [...picked], name: picked.size > 1 ? name.value || 'Group chat' : '' } });
        close(); await loadRooms(); const room = S.rooms.find((x) => x.token === r.token); if (room) openRoom(room); } catch (e) { toast(e.message); } });
    close = modal('New chat', el('div', 'form', find, box, field('Group name', name)), [btn('btn', null, 'Cancel', () => close()), go]);
  }
  GH.search.onsubmit = (e) => e.preventDefault();
  GH.q.oninput = () => { S.q = GH.q.value.trim().toLowerCase(); renderRooms(); };
  try { S.me = await GH.ready; } catch { return; }
  await loadRooms();
  const want = new URLSearchParams(location.search).get('c'); const r0 = S.rooms.find((r) => r.token === want); if (r0) openRoom(r0);
  addEventListener('gh:chat', () => loadRooms()); addEventListener('gh:chatchanged', () => loadRooms());
  setInterval(() => { if (!document.hidden && !window.GHLive?.()) loadRooms(); }, 10000);
  void field;
})();
