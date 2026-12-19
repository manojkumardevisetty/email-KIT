// Mail: folders, message list, reading pane with assistant summary, and a composer with an optional writing assistant.
(async () => {
  const { el, ico, btn, api, toast, av, when, size, q, modal, field } = GH;
  const page = GH.$('page');
  const ROLE_ICON = { inbox: 'inbox', sent: 'send', drafts: 'draft', archive: 'archive', junk: 'junk', trash: 'trash', flagged: 'star', snoozed: 'clock' };
  const ROLE_NAME = { inbox: 'Inbox', sent: 'Sent', drafts: 'Drafts', archive: 'Archive', junk: 'Junk', trash: 'Deleted' };
  let open = null;
  const S = { me: null, acc: null, box: null, msgs: [], next: null, sel: null, cur: null, filter: 'all', q: '', loading: false, labels: [], label: null, picked: new Set() };

  // ---------- layout ----------
  const wrap = el('div', 'app3 mail');
  const side = el('aside', 'panel col side2');
  const listCol = el('section', 'panel col mlist');
  const read = el('section', 'panel col read');
  wrap.append(side, listCol, read); page.append(wrap);
  // view: Rows (full-width rows, Gmail/Outlook style; opens the email full width) or List (list + reading pane). Remembered per browser.
  let VIEW = 'rows'; try { VIEW = localStorage.getItem('gh-mail-view') || 'rows'; } catch {}
  const setView = (v) => { VIEW = v; try { localStorage.setItem('gh-mail-view', v); } catch {} wrap.classList.toggle('rows', v !== 'list'); wrap.classList.toggle('bento', v === 'bento'); if (S.box) renderList(); wrap.classList.remove('reading'); viewSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.v === v)); };
  const viewSeg = el('div', 'seg viewseg');
  for (const [v, l, i] of [['rows', 'Rows', 'menu'], ['list', 'List', 'list'], ['bento', 'Bento', 'bento']]) { const b = btn(v === VIEW ? 'on' : '', i, l, () => setView(v)); b.dataset.v = v; viewSeg.append(b); }
  wrap.classList.toggle('rows', VIEW !== 'list'); wrap.classList.toggle('bento', VIEW === 'bento');
  const openFull = (id) => openMsg(id);
  const listHead = el('div', 'toolbar'); const listTitle = el('h2', null, 'Inbox');
  const chips = el('div', 'seg'); const FIL = [['all', 'All'], ['unread', 'Unread'], ['flagged', 'Starred'], ['att', 'Files']];
  for (const [k, l] of FIL) { const b = btn(k === 'all' ? 'on' : '', null, l, () => { S.filter = k; chips.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); renderList(); }); chips.append(b); }
  // Gmail-style: a box to tick every email shown, with a menu for All / None / Read / Unread / Starred
  const allBox = el('button', 'selall'); allBox.type = 'button'; allBox.setAttribute('role', 'checkbox'); allBox.title = 'Select';
  allBox.onclick = () => { const ids = visible().map((m) => m.id); const every = ids.length && ids.every((id) => S.picked.has(id)); if (every || S.picked.size) S.picked.clear(); else ids.forEach((id) => S.picked.add(id)); renderList(); };
  // the options drop down under the box, like Gmail
  const selDrop = el('div', 'menu seldrop'); selDrop.hidden = true; selDrop.setAttribute('role', 'menu');
  for (const [l, f] of [['All', () => true], ['None', () => false], ['Read', (m) => !m.unread], ['Unread', (m) => m.unread], ['Starred', (m) => m.flagged], ['Not starred', (m) => !m.flagged]]) {
    const it = el('button', 'seldrop__i', l); it.type = 'button'; it.setAttribute('role', 'menuitem');
    it.onclick = (e) => { e.stopPropagation(); S.picked.clear(); visible().filter(f).forEach((m) => S.picked.add(m.id)); selDrop.hidden = true; renderList(); };
    selDrop.append(it); }
  const allMenu = btn('iconbtn selmenu', 'dots', null, (e) => { e.stopPropagation(); selDrop.hidden = !selDrop.hidden; }, 'Select options');
  allMenu.setAttribute('aria-haspopup', 'menu');
  document.addEventListener('click', () => { selDrop.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') selDrop.hidden = true; });
  listHead.append(el('span', 'selwrap', allBox, allMenu, selDrop), listTitle, viewSeg, chips, btn('iconbtn', 'check', null, () => readAll(), 'Mark all as read'), btn('iconbtn', 'refresh', null, () => loadList(), 'Refresh'));
  // conversations: a row stands for every email of its thread in this folder (actions act on all of them)
  const rowIds = (id) => { const r = S.msgs.find((x) => x.id === id); return r?.ids?.length ? r.ids : [id]; };
  const tcount = (m) => (m.count > 1 ? el('span', 'tcount' + (m.unreadCount ? ' new' : ''), String(m.count)) : null);
  const whoOf = (m) => (m.people?.length > 1 ? (m.people.length > 3 ? [m.people[0], '…', ...m.people.slice(-2)] : m.people).join(', ') : m.from.name);
  // several emails at once: tick the avatar (or Ctrl/Cmd-click a row), then act on all of them
  const bulkBar = el('div', 'toolbar bulkbar'); bulkBar.hidden = true;
  function renderBulk() {
    const n = S.picked.size; bulkBar.hidden = !n; if (!n) { allBox.classList.remove('on', 'some'); allBox.setAttribute('aria-checked', 'false'); return; }
    const shownIds = visible().map((m) => m.id), all = shownIds.length && shownIds.every((id) => S.picked.has(id));
    const arch = S.acc.boxes.find((b) => b.role === 'archive');
    bulkBar.replaceChildren(btn('iconbtn', 'x', null, () => { S.picked.clear(); renderList(); }, 'Stop selecting'), el('b', null, `${n} selected`),
      btn('btn', null, all ? 'Clear' : 'Select all', () => { if (all) S.picked.clear(); else shownIds.forEach((id) => S.picked.add(id)); renderList(); }), el('span', 'grow'),
      ...(() => { const pk = S.msgs.filter((m) => S.picked.has(m.id)); const anyUnread = pk.some((m) => m.unread), allStar = pk.length && pk.every((m) => m.flagged);
        const junk = S.acc.boxes.find((b) => b.role === 'junk'), inJunk = S.box.role === 'junk', inbox = S.acc.boxes.find((b) => b.role === 'inbox');
        return [anyUnread ? btn('btn', 'mail', 'Read', () => bulk('read')) : btn('btn', 'mail', 'Unread', () => bulk('unread')),
          btn('btn', 'star', allStar ? 'Unstar' : 'Star', () => bulk(allStar ? 'unstar' : 'star')),
          ...(arch && S.box.role !== 'archive' ? [btn('btn', 'archive', 'Archive', () => bulk('move', arch.id))] : []),
          btn('btn', 'folder', 'Move', () => bulkMove()),
          ...(inJunk && inbox ? [btn('btn', 'inbox', 'Not spam', () => bulk('notspam', inbox.id))] : junk ? [btn('btn', 'shield', 'Spam', () => bulk('spam', junk.id))] : []),
          btn('btn btn--danger', 'trash', 'Delete', () => bulk('delete'))]; })());
    allBox.classList.toggle('on', all); allBox.classList.toggle('some', !all && n > 0); allBox.setAttribute('aria-checked', all ? 'true' : n ? 'mixed' : 'false');
  }
  async function bulk(action, dest, destName) {
    const ids = [...S.picked].flatMap(rowIds); if (!ids.length) return; const gone = ['delete', 'move', 'spam', 'notspam'].includes(action);
    const before = S.msgs.map((m) => ({ ...m })), senders = [...new Set(S.msgs.filter((m) => S.picked.has(m.id)).map((m) => m.from?.email).filter(Boolean))].slice(0, 20);
    if (gone) S.msgs = S.msgs.filter((m) => !S.picked.has(m.id));
    else S.msgs.forEach((m) => { if (!S.picked.has(m.id)) return; if (action === 'read' || action === 'unread') { m.unread = action === 'unread'; m.unreadCount = m.unread ? (m.count || 1) : 0; } else m.flagged = action === 'star'; });
    S.picked.clear(); renderList(); if (gone && S.sel && ids.includes(S.sel)) { S.sel = null; emptyRead(); }
    try {
      const r = await api('/api/w/mail/bulk', { method: 'POST', body: { ids, action: action === 'spam' || action === 'notspam' ? 'move' : action, box: S.box.id, dest } });
      // spam / not spam: the sorter learns the senders too
      if (action === 'spam' || action === 'notspam') for (const sender of senders) api('/api/w/mail/sort/learn', { method: 'POST', body: { sender, tab: action === 'spam' ? 'junk' : 'primary' } }).catch(() => {});
      const verb = ({ read: 'marked as read', unread: 'marked as unread', star: 'starred', unstar: 'unstarred', delete: 'moved to Deleted', spam: 'moved to Spam', notspam: 'moved to Inbox', move: destName ? `moved to ${destName}` : 'archived' })[action];
      toast(`${r.done} ${r.done === 1 ? 'email' : 'emails'} ${verb}${r.failed.length ? `, ${r.failed.length} could not be changed` : ''}`);
    } catch (e) { S.msgs = before; renderList(); toast(e.message); }
    sync();
  }
  function bulkMove() {
    const listEl = el('div', 'form'); let close;
    for (const b of S.acc.boxes.filter((x) => x.id !== S.box.id)) listEl.append(btn('nav-i', ROLE_ICON[b.role] || 'folder', ROLE_NAME[b.role] || b.name, () => { close(); bulk('move', b.id, ROLE_NAME[b.role] || b.name); }));
    close = modal(`Move ${S.picked.size} ${S.picked.size === 1 ? 'email' : 'emails'} to`, listEl);
  }
  // shift-click: select every email between the last one ticked and this one
  let lastPick = null;
  function pickRange(id) { const ids = visible().map((m) => m.id); const a = ids.indexOf(lastPick), b = ids.indexOf(id);
    if (a < 0 || b < 0) return false; for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) S.picked.add(x); return true; }
  async function readAll() {
    if (!S.box?.unread && !S.msgs.some((m) => m.unread)) return toast('Everything here is already read');
    S.msgs.forEach((m) => { m.unread = false; }); renderList();
    try { await api(`/api/w/mail/box/${S.box.id}/read-all`, { method: 'POST' }); toast(`All of ${listTitle.textContent} marked as read`); } catch (e) { toast(e.message); }
    sync();
  }
  // Gmail-style tabs over the Inbox: the sorter service files new mail into these folders on the mail server
  const TABS = [['primary', 'Primary', 'inbox'], ['transactions', 'Transactions', 'receipt'], ['updates', 'Updates', 'bell'], ['promotions', 'Promotions', 'tag'], ['social', 'Social', 'people']];
  const TAB_RE = /^(transactions|promotions|social|updates)$/i;
  const tabOf = (b) => (b?.role === 'inbox' ? 'primary' : !b?.role && b?.depth === 0 && TAB_RE.test(b.path) ? b.path.toLowerCase() : '');
  const tabBox = (k) => (k === 'primary' ? S.acc.boxes.find((b) => b.role === 'inbox') : S.acc.boxes.find((b) => !b.role && b.depth === 0 && b.path.toLowerCase() === k));
  const tabsEl = el('div', 'mtabs');
  function renderTabs() {
    const cur = tabOf(S.box), on = cur && !S.label && TABS.slice(1).some(([k]) => tabBox(k));
    tabsEl.hidden = !on; if (!on) return;
    tabsEl.replaceChildren(...TABS.map(([k, label, ic]) => { const b = tabBox(k); if (!b) return null;
      const t = btn('mtab mtab--' + k + (cur === k ? ' on' : ''), ic, label, () => openBox(b));
      if (b.unread && k !== 'primary') t.append(el('span', 'mtab__n', b.unread > 99 ? '99+' : String(b.unread)));
      t.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-gh-mail') && cur !== k) { e.preventDefault(); t.classList.add('drop'); } });
      t.addEventListener('dragleave', () => t.classList.remove('drop'));
      t.addEventListener('drop', (e) => { e.preventDefault(); t.classList.remove('drop'); const m = S.msgs.find((x) => x.id === Number(e.dataTransfer.getData('text/x-gh-mail'))); if (m) moveTo(m, b); });
      return t; }).filter(Boolean));
  }
  const list = el('div', 'scroll'); listCol.append(listHead, bulkBar, tabsEl, list);
  list.onscroll = () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 200) loadMore(); };
  emptyRead();

  function emptyRead() { read.replaceChildren(el('div', 'empty-big', el('div', null, ico('mail'), el('b', null, 'Pick an email to read'), el('div', 'small', 'Press C to write a new one.')))); wrap.classList.remove('reading'); }

  const userFolders = () => S.acc.boxes.filter((b) => !b.role && !(b.depth === 0 && /^(transactions|promotions|social|updates)$/i.test(b.path)));
  async function reloadBoxes(keepId) { S.acc = await api('/api/w/mail/boxes'); S.box = S.acc.boxes.find((b) => b.id === (keepId ?? S.box?.id)) || S.acc.boxes.find((b) => b.role === 'inbox'); renderSide(); }
  function folderDialog(parent, after) {
    const name = el('input'); name.placeholder = 'e.g. Clients, Quotations, Invoices';
    const sel = el('select'); sel.append(new Option('Top level', '')); for (const b of userFolders()) sel.append(new Option(`${'  '.repeat(b.depth)}${b.name}`, b.id)); if (parent) sel.value = parent.id;
    let cl; cl = modal('New folder', el('div', 'form', field('Name', name), field('Inside', sel)), [btn('btn', null, 'Cancel', () => cl()), btn('btn btn--pri', 'plus', 'Create', async () => {
      if (!name.value.trim()) return name.focus();
      try { const r = await api('/api/w/mail/folders', { method: 'POST', body: { name: name.value, parent: sel.value || null } }); cl(); toast(`Folder "${name.value.trim()}" created`); await reloadBoxes(); after?.(S.acc.boxes.find((b) => b.id === r.id || b.path === r.path)); } catch (e) { toast(e.message); } })]);
  }
  function folderMenu(b) {
    let cl; const nm = el('input'); nm.value = b.name;
    cl = modal(b.name, el('div', 'form', field('Rename', nm)), [
      btn('btn btn--danger', 'trash', 'Delete folder', async () => { if (!confirmTwice(cl, `Delete "${b.name}" and the emails in it?`)) return;
        try { await api(`/api/w/mail/folders/${b.id}`, { method: 'DELETE' }); cl(); toast('Folder deleted'); await reloadBoxes(S.box?.id === b.id ? null : undefined); if (S.box && !S.acc.boxes.includes(S.box)) openBox(S.box); else if (!S.acc.boxes.some((x) => x.id === S.box?.id)) openBox(S.acc.boxes[0]); } catch (e) { toast(e.message); } }),
      btn('btn', 'plus', 'Folder inside', () => { cl(); folderDialog(b); }),
      btn('btn btn--pri', 'check', 'Save', async () => { if (!nm.value.trim() || nm.value.trim() === b.name) return cl();
        try { await api(`/api/w/mail/folders/${b.id}/rename`, { method: 'POST', body: { name: nm.value } }); cl(); toast('Folder renamed'); await reloadBoxes(); if (S.box?.id === b.id) listTitle.textContent = S.box.name; } catch (e) { toast(e.message); } })]);
  }
  let sure = null;
  function confirmTwice(_cl, msg) { if (sure === msg) { sure = null; return true; } sure = msg; toast(`${msg} Press again to confirm.`); setTimeout(() => { if (sure === msg) sure = null; }, 5000); return false; }
  const dropOn = (a, b) => {
    a.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-gh-mail') && b.id !== S.box?.id) { e.preventDefault(); a.classList.add('drop'); } });
    a.addEventListener('dragleave', () => a.classList.remove('drop'));
    a.addEventListener('drop', (e) => { e.preventDefault(); a.classList.remove('drop'); const id = Number(e.dataTransfer.getData('text/x-gh-mail')); const m = S.msgs.find((x) => x.id === id); if (m) moveTo(m, b); });
  };
  function renderSide() {
    const nb = btn('btn btn--pri', 'pen', 'New email', () => compose({}));
    side.replaceChildren(nb);
    if (S.ooo?.enabled) { const bar = el('div', 'ooobar', ico('clock'), el('span', null, 'Auto-reply is on'));
      bar.append(btn('', null, 'Turn off', async () => { try { S.ooo = await api('/api/w/mail/ooo', { method: 'POST', body: { ...S.ooo, enabled: false } }); toast('Auto-reply is off'); renderSide(); } catch (e) { toast(e.message); } })); side.append(bar); }
    const isSnz = (b) => !b.role && /^snoozed$/i.test(b.path);
    const main = [...S.acc.boxes.filter((b) => b.role), ...S.acc.boxes.filter(isSnz)], other = userFolders().filter((b) => !isSnz(b));
    const item = (b) => { const a = el('button', 'nav-i' + ((S.box?.id === b.id || (b.role === 'inbox' && tabOf(S.box))) && !S.label ? ' on' : ''), ico(ROLE_ICON[b.role] || (isSnz(b) ? 'clock' : 'folder')), el('span', 'ell', ROLE_NAME[b.role] || b.name));
      if (!b.role && b.depth) a.style.paddingLeft = `${10 + Math.min(4, b.depth) * 14}px`;
      if (b.unread && b.role !== 'sent' && b.role !== 'trash') a.append(el('span', 'n', b.unread > 999 ? '999+' : b.unread));
      a.onclick = () => { S.label = null; openBox(b); }; dropOn(a, b);
      if (!b.role && !isSnz(b)) { const more = btn('iconbtn more', 'dots', null, (e) => { e.stopPropagation(); folderMenu(b); }, `Folder options: ${b.name}`); a.append(more); a.oncontextmenu = (e) => { e.preventDefault(); folderMenu(b); }; }
      return a; };
    side.append(...main.map(item));
    side.append(el('div', 'sec sec--act', el('span', null, 'Folders'), btn('iconbtn', 'plus', null, () => folderDialog(null), 'New folder')));
    if (other.length) side.append(...other.map(item)); else side.append(el('button', 'nav-i dim', ico('plus'), el('span', 'ell', 'Create a folder')))
    side.lastChild.onclick ||= () => folderDialog(null);
    side.append(el('div', 'sec sec--act', el('span', null, 'Labels'), btn('iconbtn', 'plus', null, () => labelDialog(), 'New label')));
    for (const l of S.labels) { const a = el('button', 'nav-i' + (S.label === l.label ? ' on' : ''), el('span', 'dot', ''), el('span', 'ell', l.name)); a.querySelector('.dot').style.background = l.color || '#64748b';
      a.onclick = () => { S.label = S.label === l.label ? null : l.label; listTitle.textContent = S.label ? l.name : (ROLE_NAME[S.box.role] || S.box.name); renderSide(); renderList(); }; side.append(a); }
    side.append(el('span', 'grow'), el('div', 'small dim', S.acc.email || ''));
    renderTabs();
    const inbox = S.acc.boxes.find((b) => b.role === 'inbox');
    GH.setMailBadge?.(inbox?.unread || 0);
  }
  // ---------- star + labels ----------
  async function star(m, on = !m.flagged) {
    const li = S.msgs.find((x) => x.id === m.id); m.flagged = on; if (li) li.flagged = on; renderList(); if (S.cur?.id === m.id) syncReadStar();
    try { await api(`/api/w/mail/message/${m.id}/flags`, { method: 'POST', body: { flagged: on } }); toast(on ? 'Starred' : 'Star removed'); }
    catch (e) { m.flagged = !on; if (li) li.flagged = !on; renderList(); toast(e.message); }
  }
  function labelDialog(forMsg) {
    const name = el('input'); name.placeholder = 'e.g. Quotation, Invoice, Follow up';
    const COLORS = ['#e8475d', '#f28a26', '#e0b100', '#2fb35a', '#14a89c', '#3b6ff0', '#8a5cf0', '#c5386f', '#64748b']; let color = COLORS[5];
    const sw = el('div', 'swatches'); for (const c of COLORS) { const b = btn('swatch' + (c === color ? ' on' : ''), null, null, () => { color = c; sw.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('on', x === b)); }, `Colour ${c}`); b.style.background = c; sw.append(b); }
    let cl; cl = modal('New label', el('div', 'form', field('Name', name), field('Colour', sw)), [btn('btn', null, 'Cancel', () => cl()), btn('btn btn--pri', 'plus', 'Create', async () => {
      if (!name.value.trim()) return name.focus();
      try { const l = await api('/api/w/mail/labels', { method: 'POST', body: { name: name.value, color } }); if (!S.labels.some((x) => x.label === l.label)) S.labels.push(l); cl(); renderSide(); toast(`Label "${l.name}" created`); if (forMsg) setLabel(forMsg, l, true); } catch (e) { toast(e.message); } })]);
  }
  async function setLabel(m, l, on) {
    const upd = (x) => { if (!x) return; x.tags = (x.tags || []).filter((t) => t.label !== l.label); if (on) x.tags.push({ label: l.label, name: l.name, color: l.color }); };
    upd(m); upd(S.msgs.find((x) => x.id === m.id)); renderList(); if (S.cur?.id === m.id) drawReadTags();
    try { await api(`/api/w/mail/message/${m.id}/label`, { method: 'POST', body: { label: l.label, on } }); } catch (e) { toast(e.message); }
  }
  function labelMenu(m) {
    const box = el('div', 'form labelpick');
    for (const l of S.labels) { const cb = el('input'); cb.type = 'checkbox'; cb.checked = (m.tags || []).some((t) => t.label === l.label);
      const row = el('label', 'lrow', cb, el('span', 'dot'), el('span', null, l.name)); row.querySelector('.dot').style.background = l.color || '#64748b';
      cb.onchange = () => setLabel(m, l, cb.checked); box.append(row); }
    let cl; cl = modal('Labels', box, [btn('btn', 'plus', 'New label', () => { cl(); labelDialog(m); }), btn('btn btn--pri', null, 'Done', () => cl())]);
  }
  const tagChips = (tags) => { const w = el('span', 'tags'); for (const t of tags || []) { const c = el('span', 'tag', t.name); const col = t.color || S.labels.find((x) => x.label === t.label)?.color || '#64748b'; c.style.setProperty('--c', col); w.append(c); } return w; };
  async function openBox(b) {
    S.box = b; S.label = null; S.picked.clear(); listTitle.textContent = tabOf(b) ? 'Inbox' : ROLE_NAME[b.role] || b.name; renderSide(); renderTabs();
    history.replaceState(null, '', `/mail?box=${b.id}`); await loadList();
  }
  async function loadList() {
    list.replaceChildren(...[1, 2, 3, 4, 5, 6].map(() => el('div', 'skel')));
    try { const d = await api(`/api/w/mail/messages?threads=1&box=${S.box.id}${S.q ? '&q=' + encodeURIComponent(S.q) : ''}`); S.msgs = d.messages; S.next = d.messages.length >= 40 ? d.next : null; }
    catch (e) { list.replaceChildren(el('div', 'empty', e.message)); return; }
    renderList();
  }
  async function loadMore() {
    if (!S.next || S.loading) return; S.loading = true;
    try { const d = await api(`/api/w/mail/messages?threads=1&box=${S.box.id}&cursor=${S.next}${S.q ? '&q=' + encodeURIComponent(S.q) : ''}`);
      S.msgs.push(...d.messages.filter((m) => !S.msgs.some((x) => x.id === m.id || (m.thread && x.thread === m.thread)))); S.next = d.messages.length >= 40 ? d.next : null; renderList(); } catch {}
    S.loading = false;
  }
  const dayLabel = (t) => { const d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5);
    if (d.toDateString() === n.toDateString()) return 'Today'; if (d.toDateString() === y.toDateString()) return 'Yesterday';
    if (n - d < 7 * 864e5) return 'This week'; return d.toLocaleDateString([], { month: 'long', year: n.getFullYear() === d.getFullYear() ? undefined : 'numeric' }); };
  const visible = () => S.msgs.filter((m) => (S.filter === 'all' || (S.filter === 'unread' ? m.unread : S.filter === 'att' ? m.attachments : m.flagged)) && (!S.label || (m.tags || []).some((t) => t.label === S.label)));
  // Bento: the same emails grouped into cards — needs you, assistant overview, attachments, starred, everything else
  function bentoView(ms) {
    const item = (m, big) => { const on = S.picked.has(m.id);
      const pk = el('span', 'pick' + (on ? ' on' : ''), on ? ico('check') : av(m.from.name, m.from.email)); pk.setAttribute('role', 'checkbox'); pk.setAttribute('aria-checked', String(on)); pk.title = on ? 'Unselect' : 'Select';
      pk.onclick = (e) => { e.stopPropagation(); if (on) S.picked.delete(m.id); else S.picked.add(m.id); renderList(); };
      const r = el('div', 'bitem' + (m.unread ? ' unread' : '') + (big ? ' big' : '') + (on ? ' picked' : ''), pk,
        el('div', 'bt', el('div', 'bh', el('b', null, whoOf(m), tcount(m)), when(m.date)), el('div', 'bs', m.subject), big ? el('div', 'bp', m.preview || '') : null));
      r.tabIndex = 0; r.onclick = (e) => { if (e.ctrlKey || e.metaKey || S.picked.size) { pk.onclick(e); return; } openMsg(m.id); }; r.onkeydown = (e) => { if (e.key === 'Enter') openMsg(m.id); }; return r; };
    const card = (cls, icon, title, n, body) => el('section', 'bcard ' + cls, el('div', 'bch', ico(icon), el('b', null, title), n != null ? el('span', 'bn', String(n)) : null), body);
    const unread = ms.filter((m) => m.unread), att = ms.filter((m) => m.attachments), starred = ms.filter((m) => m.flagged);
    const rest = ms.filter((m) => !m.unread && !m.flagged).slice(0, 8);
    const needs = unread.length ? unread.slice(0, 5) : ms.slice(0, 4);
    const sum = el('section', 'bcard bsum', el('div', 'bch', ico('spark'), el('b', null, 'Overview')),
      el('div', 'bbig', unread.length ? `${unread.length} ${unread.length === 1 ? 'email needs' : 'emails need'} you` : 'You are all caught up'),
      el('div', 'small', needs[0] && unread.length ? `${needs[0].from.name} is the newest: “${needs[0].subject}”` : 'Nothing unread in this folder.'),
      unread.length ? btn('btn', 'check', 'Mark all as read', () => readAll()) : null);
    const grid = el('div', 'bento-grid',
      card('bneeds', 'inbox', unread.length ? 'Needs you' : 'Latest', needs.length, el('div', 'blist', ...needs.map((m) => item(m, true)))),
      sum,
      card('batt', 'clip', 'Attachments', att.length, att.length ? el('div', 'blist', ...att.slice(0, 4).map((m) => item(m))) : el('div', 'small dim', 'No attachments here.')),
      card('bstar', 'star', 'Starred', starred.length, starred.length ? el('div', 'blist', ...starred.slice(0, 4).map((m) => item(m))) : el('div', 'small dim', 'Star an email to keep it here.')),
      card('brest', 'mail', 'Everything else', rest.length, rest.length ? el('div', 'blist', ...rest.map((m) => item(m))) : el('div', 'small dim', 'Nothing else.')));
    return grid;
  }
  function renderList() {
    const ms = visible(); renderBulk();
    if (!ms.length) { list.replaceChildren(el('div', 'empty-big', el('div', null, ico(S.q ? 'search' : 'inbox'), el('b', null, S.q ? 'No matches' : 'Nothing here'), el('div', 'small', S.q ? 'Try other words.' : 'You are all caught up.')))); return; }
    if (VIEW === 'bento') { list.replaceChildren(bentoView(ms)); return; }
    const out = []; let last = '';
    const sent = S.box.role === 'sent' || S.box.role === 'drafts';
    for (const m of ms) {
      const lab = dayLabel(m.date); if (lab !== last) { out.push(el('div', 'daysep', lab)); last = lab; }
      const who = sent ? (m.to[0] ? `To: ${m.to.map((t) => t.name).join(', ')}` : '(no recipient)') : whoOf(m);
      const st = btn('starbtn' + (m.flagged ? ' on' : ''), 'star', null, (e) => { e.stopPropagation(); star(m); }, m.flagged ? 'Remove star' : 'Star');
      const meta = el('span', 'meta'); if (m.attachments) meta.append(ico('clip')); meta.append(when(m.date), st);
      const sub = el('span', 'sub'); if (m.tags?.length) sub.append(tagChips(m.tags)); sub.append(m.subject);
      const picked = S.picked.has(m.id);
      const pick = el('span', 'pick' + (picked ? ' on' : ''), picked ? ico('check') : av(m.from.name, m.from.email));
      pick.title = picked ? 'Unselect' : 'Select'; pick.setAttribute('role', 'checkbox'); pick.setAttribute('aria-checked', String(picked));
      pick.onclick = (e) => { e.stopPropagation(); if (e.shiftKey && lastPick && pickRange(m.id)) { lastPick = m.id; renderList(); return; } if (picked) S.picked.delete(m.id); else S.picked.add(m.id); lastPick = m.id; renderList(); };
      const r = el('div', 'mrow' + (m.unread ? ' unread' : '') + (S.sel === m.id ? ' on' : '') + (picked ? ' picked' : '') + (m.flagged ? ' starred' : ''), pick, el('span', 'who', who, tcount(m)), meta, sub, el('span', 'pre', m.preview));
      r.tabIndex = 0; r.onclick = (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || S.picked.size) { pick.onclick(e); return; } openFull(m.id); }; r.onkeydown = (e) => { if (e.key === 'Enter') openFull(m.id); if (e.key === 's') star(m); }; r.dataset.id = m.id;
      r.draggable = true; r.ondragstart = (e) => { e.dataTransfer.setData('text/x-gh-mail', String(m.id)); e.dataTransfer.effectAllowed = 'move'; r.classList.add('dragging'); }; r.ondragend = () => r.classList.remove('dragging');
      out.push(r);
    }
    if (S.next) out.push(el('div', 'skel'));
    list.replaceChildren(...out);
  }

  // ---------- reading ----------
  // ---------- safety: spam, blocked senders, outside and look-alike senders ----------
  const myDomain = () => String(S.acc.email || '').split('@')[1]?.toLowerCase() || '';
  let people = null; // company directory + own contacts, loaded once
  async function loadPeople() { if (people) return people; try { const p = await api('/api/w/people'); people = { company: p.company || [], contacts: p.contacts || [] }; } catch { people = { company: [], contacts: [] }; } return people; }
  loadPeople();
  const norm = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  function senderWarning(m) {
    const email = String(m.from?.email || '').toLowerCase(), dom = email.split('@')[1] || '', mine = myDomain();
    if (!dom || !mine || dom === mine || S.box.role === 'sent' || S.box.role === 'drafts') return null;
    const ppl = people || { company: [], contacts: [] };
    const known = ppl.contacts.some((c) => (c.emails || []).map((x) => x.toLowerCase()).includes(email));
    const name = norm(m.from?.name);
    const twin = name.length > 3 && ppl.company.find((c) => norm(c.name) === name);
    const lookalike = (() => { const a = dom.split('.')[0], b = mine.split('.')[0]; if (a === b) return true; if (b.length < 5 || Math.abs(a.length - b.length) > 2) return false;
      let d = 0; for (let i = 0, j = 0; i < a.length || j < b.length; i++, j++) { if (a[i] !== b[j]) { d++; if (a[i + 1] === b[j]) j--; else if (a[i] === b[j + 1]) i--; } } return d > 0 && d <= 2; })();
    const box = (cls, title, text) => el('div', 'sbanner ' + cls, ico('shield'), el('div', null, el('b', null, title), ' ', text));
    if (twin) return box('sbanner--bad', 'Careful: this is not your colleague.', `It uses the name ${m.from.name} but comes from ${email}, outside your company. Do not pay, share codes or open files until you confirm with ${twin.name} another way.`);
    if (lookalike) return box('sbanner--bad', 'Careful: look-alike address.', `${dom} looks like your company domain ${mine} but is a different one. This is a common scam.`);
    if (known) return null;
    return box('', 'Outside your company.', `First time from ${email}? Be careful with links, attachments and payment requests.`);
  }
  async function reportSpam(m, block) {
    const junk = S.acc.boxes.find((b) => b.role === 'junk');
    try {
      if (junk) await api(`/api/w/mail/message/${m.id}/move`, { method: 'POST', body: { box: junk.id } });
      if (block && m.from?.email) await api('/api/w/mail/sort/learn', { method: 'POST', body: { sender: m.from.email, tab: 'junk' } });
      afterRemove(m); toast(block ? `Blocked ${m.from.email}: future emails go to Junk` : 'Reported as spam and moved to Junk');
    } catch (e) { toast(e.message); }
  }
  async function notSpam(m) {
    const inbox = S.acc.boxes.find((b) => b.role === 'inbox');
    try {
      await api(`/api/w/mail/message/${m.id}/move`, { method: 'POST', body: { box: inbox.id } });
      if (m.from?.email) await api('/api/w/mail/sort/learn', { method: 'POST', body: { sender: m.from.email, tab: 'primary' } });
      afterRemove(m); toast('Moved to Inbox. Emails from this sender will not go to Junk.');
    } catch (e) { toast(e.message); }
  }
  async function openMsg(id) {
    S.sel = id; renderList(); wrap.classList.add('reading');
    history.replaceState(null, '', `/mail?box=${S.box.id}&m=${id}`);
    read.replaceChildren(el('div', 'toolbar', el('span', 'grow')), el('div', 'read__b', el('div', 'skel'), el('div', 'skel'), el('div', 'skel')));
    let m; try { m = await api(`/api/w/mail/message/${id}`); }
    catch (e) { read.replaceChildren(el('div', 'empty', 'This email just moved. Refreshing…')); sync(); setTimeout(() => { if (S.sel === id) read.replaceChildren(el('div', 'empty', e.message)); }, 2500); return; }
    // the inbox sorter moved it to a tab a moment ago: the server opened the new copy, so use its id from here on
    if (m.movedFrom) { const old = S.msgs.find((x) => x.id === id); if (old) { old.id = m.id; old.tab = undefined; } id = m.id; S.sel = id; history.replaceState(null, '', `/mail?box=${S.box.id}&m=${id}`); }
    S.cur = m;
    const li = S.msgs.find((x) => x.id === id);
    if (li?.unread) { const n = li.unreadCount || 1; li.unread = false; li.unreadCount = 0; renderList(); if (S.box.unread) { S.box.unread = Math.max(0, S.box.unread - n); renderSide(); }
      // marked read on the server (the whole conversation); if that fails it shows as unread again (and says so)
      const undo = (e) => { li.unread = true; li.unreadCount = n; S.box.unread += n; renderList(); renderSide(); toast(`Could not mark it as read: ${e.message}`); };
      (li.ids?.length > 1 ? api('/api/w/mail/bulk', { method: 'POST', body: { ids: li.ids, action: 'read', box: S.box.id } }) : api(`/api/w/mail/message/${id}/flags`, { method: 'POST', body: { seen: true } })).catch(undo); }
    const box = (role) => S.acc.boxes.find((b) => b.role === role);
    const tb = el('div', 'toolbar');
    tb.append(btn('iconbtn back-m', 'back', null, () => { wrap.classList.remove('reading'); S.sel = null; renderList(); }, 'Back'),
      btn('btn', 'reply', 'Reply', () => reply(m, false)), btn('btn', 'replyall', 'Reply all', () => reply(m, true)), btn('iconbtn', 'fwd', null, () => forward(m), 'Forward'), el('span', 'grow'));
    if (box('archive') && S.box.role !== 'archive') tb.append(btn('iconbtn', 'archive', null, () => moveTo(m, box('archive')), 'Archive (E)'));
    m.flagged = !!(li?.flagged ?? m.flagged); m.tags = li?.tags || m.tags || [];
    const starB = btn('iconbtn starbtn' + (m.flagged ? ' on' : ''), 'star', null, () => star(m), m.flagged ? 'Remove star (S)' : 'Star (S)'); readStar = starB;
    tb.append(starB, btn('iconbtn', 'tag', null, () => labelMenu(m), 'Labels (L)'),
      inSnoozed() ? btn('btn', 'inbox', 'Unsnooze', () => unsnooze(m)) : btn('iconbtn', 'clock', null, () => snoozeDialog(m), 'Snooze (B)'),
      btn('iconbtn', 'mail', null, async () => { if (li && !li.unread) { li.unread = true; S.box.unread++; renderSide(); } await api(`/api/w/mail/message/${id}/flags`, { method: 'POST', body: { seen: false } }).catch((e) => { if (li) { li.unread = false; S.box.unread = Math.max(0, S.box.unread - 1); renderSide(); } toast(`Could not mark it as unread: ${e.message}`); }); renderList(); toast('Marked unread'); }, 'Mark unread'),
      btn('iconbtn', 'folder', null, () => moveDialog(m), 'Move to folder'),
      ...(S.box.role === 'junk'
        ? [btn('btn', 'inbox', 'Not spam', () => notSpam(m))]
        : [btn('iconbtn', 'junk', null, () => reportSpam(m, false), 'Report spam'), btn('iconbtn', 'lock', null, () => reportSpam(m, true), 'Block sender')]),
      btn('iconbtn', 'trash', null, () => del(m), 'Delete (#)'));
    readTags = el('div', 'readtags');
    const head = el('div', 'read__h', readTags, el('h1', null, m.subject)); drawReadTags();
    const to = [...m.to, ...m.cc].map((t) => t.name).join(', ');
    head.append(el('div', 'from', av(m.from.name, m.from.email), el('div', 'grow', el('b', null, m.from.name, ' ', el('small', null, `<${m.from.email}>`)), el('small', null, to ? `To ${to}` : '')),
      el('small', 'dim', new Date(m.date).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))));
    const warn = senderWarning(m); if (warn) head.append(warn);
    const before = el('div', 'conv'), after = el('div', 'conv');
    const fold = (x) => { const r = el('button', 'cmsg', av(x.from.name, x.from.email), el('b', null, x.from.email === S.acc.email ? 'me' : x.from.name), el('span', 'ell grow dim', x.preview || x.subject), el('small', 'dim', when(x.date)));
      r.type = 'button'; r.title = 'Show this email';
      r.onclick = () => { const f = el('iframe'); f.title = 'Email'; f.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox'); f.referrerPolicy = 'no-referrer'; f.src = `/api/w/mail/message/${x.id}/view${window.GH_APP ? '?app=1' : ''}`;
        const open = el('div', 'cmsg open', el('div', 'from', av(x.from.name, x.from.email), el('div', 'grow', el('b', null, x.from.name, ' ', el('small', null, `<${x.from.email}>`))), el('small', 'dim', new Date(x.date).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))), f);
        r.replaceWith(open); };
      return r; };
    const loadConv = (full) => api(`/api/w/mail/thread/${id}?box=${S.box.id}${full ? '&full=1' : ''}`).then((d) => {
      if (S.cur !== m) return; before.replaceChildren(); after.replaceChildren(); head.querySelector('h1 .tcount')?.remove();
      // the mail server links more, older emails to this conversation: offer them on request (long conversations)
      if (d.olderAvailable) { const o = el('button', 'cmore', `Show ${d.olderAvailable} older ${d.olderAvailable === 1 ? 'email' : 'emails'}`); o.type = 'button'; o.onclick = () => { o.disabled = true; o.textContent = 'Loading…'; loadConv(true); }; before.append(o); }
      const all = (d.messages || []).filter((x) => x.id !== id); if (!all.length) return;
      const older = all.filter((x) => x.date <= m.date), newer = all.filter((x) => x.date > m.date);
      head.querySelector('h1')?.append(el('span', 'tcount', `${all.length + 1} emails`));
      // more than three older ones: first and last shown, the middle behind "Show N more emails"
      if (older.length > 3) { const mid = older.slice(1, -1); const more = el('button', 'cmore', `Show ${mid.length} more ${mid.length === 1 ? 'email' : 'emails'}`); more.type = 'button';
        more.onclick = () => more.replaceWith(...mid.map(fold)); before.append(fold(older[0]), more, fold(older[older.length - 1])); }
      else before.append(...older.map(fold));
      after.append(...newer.map(fold));
    }).catch(() => {});
    loadConv(false);
    head.insertBefore(before, head.querySelector('.from'));
    const body = el('div', 'read__b');
    const ai = el('div', 'ai', el('div', 'ai__h', ico('spark'), 'Assistant'), el('div', 'skel'));
    body.append(ai);
    if (m.attachments.length) {
      const atts = el('div', 'atts');
      for (const a of m.attachments) { const x = el('a', 'att', el('span', 'ext', (a.name.split('.').pop() || 'file').slice(0, 4).toUpperCase()), el('span', 'grow ell', el('b', null, a.name), el('br'), el('small', null, size(a.size))));
        x.href = `/api/w/mail/message/${id}/attachment/${encodeURIComponent(a.id)}`; x.title = `Download ${a.name}`; atts.append(x); }
      body.append(atts);
    }
    const frame = el('iframe'); frame.title = 'Email'; frame.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox'); frame.referrerPolicy = 'no-referrer';
    frame.src = `/api/w/mail/message/${id}/view${window.GH_APP ? '?app=1' : ''}`;
    body.append(frame);
    const quick = el('div', 'quick');
    read.replaceChildren(tb, head, body, after, quick);
    try {
      const s = await api(`/api/w/mail/message/${id}/assist`);
      if (S.cur !== m) return;
      const parts = [el('div', 'ai__h', ico('spark'), s.ai ? 'Assistant summary' : 'Quick read')];
      if (s.points?.length) parts.push(el('ul', null, ...s.points.map((p) => el('li', null, p))));
      if (s.asks?.length) parts.push(el('div', 'small', el('b', null, 'They are asking: '), s.asks.join(' ')));
      if (!s.points?.length && !s.asks?.length) parts.push(el('div', 'small dim', 'Short email, nothing to summarise.'));
      ai.replaceChildren(...parts);
      quick.replaceChildren(...(s.replies || []).map((r) => btn('chip', 'reply', r, () => reply(m, false, r))));
    } catch { ai.remove(); }
  }
  let readStar = null, readTags = null;
  const inSnoozed = () => !S.box?.role && /^snoozed$/i.test(S.box?.path || '');
  function snoozeTimes() {
    const n = new Date(), at = (d, h) => { const x = new Date(d); x.setHours(h, 0, 0, 0); return x; };
    const out = [];
    if (n.getHours() < 17) out.push(['Later today', at(n, 18)]); else { const x = new Date(Date.now() + 3 * 36e5); x.setMinutes(0, 0, 0); out.push(['In 3 hours', x]); }
    const tm = new Date(n); tm.setDate(n.getDate() + 1); out.push(['Tomorrow', at(tm, 9)]);
    const sat = new Date(n); sat.setDate(n.getDate() + ((6 - n.getDay() + 7) % 7 || 7)); out.push(['This weekend', at(sat, 9)]);
    const mon = new Date(n); mon.setDate(n.getDate() + ((1 - n.getDay() + 7) % 7 || 7)); out.push(['Next week', at(mon, 9)]);
    return out;
  }
  function snoozeDialog(m) {
    const fmt = (d) => d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const list = el('div', 'form snz');
    let cl;
    const go = async (when) => { cl(); try { await api(`/api/w/mail/message/${m.id}/snooze`, { method: 'POST', body: { until: when.getTime() } }); toast(`Snoozed until ${fmt(when)}`); afterRemove(m); await reloadBoxes(); } catch (e) { toast(e.message); } };
    for (const [l, d] of snoozeTimes()) list.append(btn('nav-i snz__i', 'clock', null, () => go(d)), ), list.lastChild.append(el('span', 'grow', l), el('span', 'small dim', fmt(d)));
    const pick = el('input'); pick.type = 'datetime-local'; const t = new Date(Date.now() + 864e5); const pad = (x) => String(x).padStart(2, '0');
    pick.value = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T09:00`; pick.min = `${new Date().toISOString().slice(0, 16)}`;
    list.append(field('Pick a date and time', pick));
    cl = modal('Snooze until…', list, [btn('btn', null, 'Cancel', () => cl()), btn('btn btn--pri', 'clock', 'Snooze', () => { const d = new Date(pick.value); if (!(d > new Date())) return toast('Pick a time in the future'); go(d); })]);
  }
  async function unsnooze(m) { try { await api(`/api/w/mail/message/${m.id}/snooze`, { method: 'POST', body: {} }); toast('Back in your Inbox'); afterRemove(m); await reloadBoxes(); } catch (e) { toast(e.message); } }
  function syncReadStar() { if (!readStar || !S.cur) return; readStar.classList.toggle('on', !!S.cur.flagged); readStar.title = S.cur.flagged ? 'Remove star (S)' : 'Star (S)'; readStar.setAttribute('aria-label', readStar.title); }
  function drawReadTags() { if (!readTags || !S.cur) return; readTags.replaceChildren(); const tags = S.cur.tags || [];
    for (const t of tags) { const c = tagChips([t]).firstChild; c.append(btn('tagx', 'x', null, () => setLabel(S.cur, S.labels.find((x) => x.label === t.label) || t, false), `Remove label ${t.name}`)); readTags.append(c); }
    readTags.hidden = !tags.length; }
  const quote = (m) => `\n\n\nOn ${new Date(m.date).toLocaleString()}, ${m.from.name} <${m.from.email}> wrote:\n` + m.text.split('\n').slice(0, 400).map((l) => `> ${l}`).join('\n');
  const fmt = (a) => a.map((x) => x.name && x.name !== x.email ? `${x.name} <${x.email}>` : x.email).join(', ');
  function reply(m, all, text = '') {
    const mine = (S.acc.email || '').toLowerCase();
    const mineAll = [mine, ...(S.acc.sendAs || [])];
    const to = (m.replyTo.length ? m.replyTo : [m.from]).filter((x) => !mineAll.includes(x.email.toLowerCase()));
    const cc = all ? [...m.to, ...m.cc].filter((x) => !mineAll.includes(x.email.toLowerCase()) && !to.some((t) => t.email === x.email)) : [];
    // replying in a shared inbox: from that inbox's address
    const from = S.box?.shared ? (String(S.box.path).split(S.acc.delimiter || '/')[1] || '').toLowerCase() : '';
    compose({ to: fmt(to.length ? to : [m.from]), cc: fmt(cc), subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, text: (text ? text + '\n' : '') + quote(m), inReplyTo: m.messageId, replyId: m.id, from });
  }
  function forward(m) { compose({ subject: /^fwd?:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`, text: `\n\n---------- Forwarded message ----------\nFrom: ${m.from.name} <${m.from.email}>\nDate: ${new Date(m.date).toLocaleString()}\nSubject: ${m.subject}\nTo: ${fmt(m.to)}\n\n${m.text}` }); }
  function afterRemove(m) { const i = S.msgs.findIndex((x) => x.id === m.id); S.msgs = S.msgs.filter((x) => x.id !== m.id); const nx = S.msgs[i] || S.msgs[i - 1];
    renderList(); if (nx && innerWidth > 900) openMsg(nx.id); else { S.sel = null; emptyRead(); } }
  async function moveTo(m, b) {
    const from = tabOf(S.box), to = tabOf(b);
    const ids = rowIds(m.id);
    try { if (ids.length > 1) await api('/api/w/mail/bulk', { method: 'POST', body: { ids, action: 'move', box: S.box.id, dest: b.id } });
      else await api(`/api/w/mail/message/${m.id}/move`, { method: 'POST', body: { box: b.id } }); afterRemove(m);
      if (from && to && m.from?.email) { // moved between Primary and a tab: new mail from this sender goes there too
        api('/api/w/mail/sort/learn', { method: 'POST', body: { sender: m.from.email, tab: to } }).catch(() => {});
        toast(`Moved to ${TABS.find((x) => x[0] === to)[1]}. Future emails from ${m.from.email} go there too.`);
      } else toast(`Moved to ${ROLE_NAME[b.role] || b.name}`);
    } catch (e) { toast(e.message); } }
  async function del(m) { const ids = rowIds(m.id);
    try { if (ids.length > 1) { const r = await api('/api/w/mail/bulk', { method: 'POST', body: { ids, action: 'delete', box: S.box.id } }); toast(`Conversation deleted (${r.done} emails)`); }
      else { await api(`/api/w/mail/message/${m.id}`, { method: 'DELETE' }); toast('Deleted'); }
      afterRemove(m); } catch (e) { toast(e.message); } }
  function moveDialog(m) {
    const listEl = el('div', 'form');
    let close;
    for (const b of S.acc.boxes.filter((x) => x.id !== S.box.id)) listEl.append(btn('nav-i', ROLE_ICON[b.role] || 'folder', ROLE_NAME[b.role] || b.name, () => { close(); moveTo(m, b); }));
    listEl.append(btn('nav-i', 'plus', 'New folder…', () => { close(); folderDialog(null, (b) => b && moveTo(m, b)); }));
    close = modal('Move to folder', listEl);
  }

  // ---------- compose ----------
  function compose(d) {
    if (open) open.remove();
    const c = el('div', 'composer'); open = c; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'New email');
    const inp = (v, ph) => { const i = el('input'); i.value = v || ''; i.placeholder = ph || ''; return i; };
    const to = inp(d.to, 'name@company.com'), cc = inp(d.cc), bcc = inp(''), subj = inp(d.subject, 'Subject');
    // From: own address, or a shared inbox the person belongs to
    let fromSel = null;
    if (S.acc.sendAs?.length) { fromSel = el('select'); for (const a of [String(S.acc.email || '').toLowerCase(), ...S.acc.sendAs]) { const o = el('option', null, a); o.value = a; fromSel.append(o); } if (d.from && S.acc.sendAs.includes(d.from)) fromSel.value = d.from; }
    const ccLine = el('div', 'cline', el('label', null, 'Cc'), cc), bccLine = el('div', 'cline', el('label', null, 'Bcc'), bcc);
    if (!d.cc) ccLine.hidden = true; bccLine.hidden = true;
    const showCc = btn('chip', null, 'Cc Bcc', () => { ccLine.hidden = bccLine.hidden = false; showCc.remove(); });
    // rich editor (bold, italic, lists, links, quotes) + attachments, like Gmail
    const ta = el('div', 'editor'); ta.contentEditable = 'true'; ta.setAttribute('role', 'textbox'); ta.setAttribute('aria-multiline', 'true'); ta.setAttribute('aria-label', 'Message');
    ta.dataset.ph = 'Write your message';
    const setText = (t) => { ta.textContent = ''; for (const [i, line] of String(t || '').split('\n').entries()) { if (i) ta.append(el('br')); if (line) ta.append(line); } };
    Object.defineProperty(ta, 'value', { get: () => ta.innerText.replace(/\u00a0/g, ' ').replace(/\n$/, ''), set: setText });
    ta.value = d.text || '';
    if (S.sig?.html) { // signature: under a new message, or above the quoted text in replies and forwards
      const sig = el('div', 'gh-sig'); sig.dataset.sig = '1'; sig.innerHTML = `-- <br>${S.sig.html}`;
      if (/^\s*$/.test(d.text || '')) { ta.textContent = ''; ta.append(el('br'), el('br'), sig); }
      else if (/^\n/.test(d.text || '')) { ta.prepend(el('br'), sig); }
      else ta.append(el('br'), el('br'), sig);
    }
    const cmd = (c, v) => { ta.focus(); document.execCommand(c, false, v); sync(); };
    const tb = (label, title, on, icon) => { const b = btn('tbtn', icon || null, icon ? null : label, on, title); b.onmousedown = (e) => e.preventDefault(); if (!icon) b.dataset.k = label; return b; };
    const linkIt = () => {
      const sel = window.getSelection(); const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      const u = el('input'); u.placeholder = 'https://'; u.value = 'https://';
      const txt = el('input'); txt.placeholder = 'Text to show (optional)'; txt.value = range ? String(range) : '';
      let cl; cl = modal('Add a link', el('div', 'form', field('Link', u), field('Text', txt)), [btn('btn', null, 'Cancel', () => cl()), btn('btn btn--pri', 'link', 'Add link', () => {
        let href = u.value.trim(); if (!href || href === 'https://') return u.focus();
        if (!/^(https?:|mailto:)/i.test(href)) href = (/@/.test(href) && !/\//.test(href) ? 'mailto:' : 'https://') + href;
        cl(); ta.focus(); if (range) { sel.removeAllRanges(); sel.addRange(range); }
        const a = el('a', null, txt.value.trim() || href.replace(/^mailto:/, '')); a.href = href;
        if (range && !range.collapsed) { range.deleteContents(); range.insertNode(a); } else if (range) range.insertNode(a); else ta.append(a);
        sync(); })]);
    };
    const files = []; const chips = el('div', 'attachrow'); chips.hidden = true;
    const MAX = 25 * 1024 * 1024; const total = () => files.reduce((n, f) => n + f.size, 0);
    const drawChips = () => { chips.textContent = ''; chips.hidden = !files.length;
      for (const f of files) { const c2 = el('span', 'attach' + (f.id ? '' : ' attach--up'), ico('clip'), el('span', 'attach__n', f.name), el('small', 'dim', f.id ? size(f.size) : 'Uploading…'));
        c2.append(btn('iconbtn', 'x', null, () => { files.splice(files.indexOf(f), 1); drawChips(); }, `Remove ${f.name}`)); chips.append(c2); } };
    const addFiles = async (list) => {
      for (const file of list) {
        if (total() + file.size > MAX) { toast('Attachments can be up to 25 MB in total. For bigger files, share a link from Files.'); break; }
        const f = { name: file.name, size: file.size, id: null }; files.push(f); drawChips();
        try { const r = await api(`/api/w/mail/attach?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, raw: true }); f.id = r.id; }
        catch (e) { files.splice(files.indexOf(f), 1); toast(`${file.name}: ${e.message}`); }
        drawChips();
      }
    };
    const pick = el('input'); pick.type = 'file'; pick.multiple = true; pick.hidden = true; pick.onchange = () => { addFiles([...pick.files]); pick.value = ''; };
    const bar = el('div', 'toolbar', tb('B', 'Bold (Ctrl+B)', () => cmd('bold')), tb('I', 'Italic (Ctrl+I)', () => cmd('italic')), tb('U', 'Underline (Ctrl+U)', () => cmd('underline')), tb('S', 'Strikethrough', () => cmd('strikeThrough')),
      el('span', 'tsep'), tb('', 'Bulleted list', () => cmd('insertUnorderedList'), 'ul'), tb('', 'Numbered list', () => cmd('insertOrderedList'), 'ol'), tb('', 'Quote', () => cmd('formatBlock', 'blockquote'), 'quote'),
      el('span', 'tsep'), tb('', 'Add a link (Ctrl+K)', linkIt, 'link'), tb('', 'Attach files', () => pick.click(), 'clip'), tb('', 'Clear formatting', () => { cmd('removeFormat'); cmd('unlink'); }, 'eraser'), pick);
    const sync = () => { for (const b of bar.querySelectorAll('[data-k]')) { const k = { B: 'bold', I: 'italic', U: 'underline', S: 'strikeThrough' }[b.dataset.k]; try { b.classList.toggle('on', document.queryCommandState(k)); } catch {} } ta.classList.toggle('empty', !ta.innerText.trim()); };
    ta.addEventListener('keyup', sync); ta.addEventListener('mouseup', sync); ta.addEventListener('input', sync);
    ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); linkIt(); } });
    ta.addEventListener('paste', (e) => { if (e.clipboardData?.files?.length) { e.preventDefault(); addFiles([...e.clipboardData.files]); } });
    c.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); c.classList.add('drop'); } });
    c.addEventListener('dragleave', (e) => { if (e.target === c) c.classList.remove('drop'); });
    c.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); c.classList.remove('drop'); addFiles([...e.dataTransfer.files]); } });
    const close = () => { c.remove(); if (open === c) open = null; };
    const head = el('div', 'composer__h', el('span', null, d.replyId ? 'Reply' : 'New email'), btn('iconbtn', 'image', null, () => c.classList.toggle('max'), 'Bigger'), btn('iconbtn', 'x', null, () => {
      if (((ta.value.trim() && ta.value !== (d.text || '')) || files.length) && !c.dataset.sure) { c.dataset.sure = '1'; toast('Press close again to discard this draft'); return; } close(); }, 'Close'));
    const UNDO_MS = 10_000;
    const send = async (sendAt) => {
      if (files.some((f) => !f.id)) { toast('Wait for the attachments to finish uploading'); return; }
      if (!to.value.trim() && !cc.value.trim() && !bcc.value.trim()) { toast('Add a recipient'); to.focus(); return; }
      sb.disabled = true;
      const payload = { to: to.value, cc: cc.value, bcc: bcc.value, subject: subj.value, text: ta.value, html: ta.innerHTML, attachments: files.map((f) => ({ id: f.id, name: f.name })), inReplyTo: d.inReplyTo, sendAt, from: fromSel ? fromSel.value : '' };
      const go = async () => {
        window.removeEventListener('pagehide', flush); pending = null;
        try { const r = await api('/api/w/mail/send', { method: 'POST', body: payload }); close(); toast(r.scheduled ? 'Scheduled' : 'Sent'); if (!r.scheduled) window.GHSound?.('sent'); }
        catch (e) {
          // no connection: it waits in this tab and goes as soon as the connection is back (the composer stays closed)
          if (/No connection|too long/.test(e.message) && !go.waited) { go.waited = true; toast('No connection. Your email sends as soon as you are back online. Keep this tab open.', 8000); addEventListener('online', () => setTimeout(go, 1500), { once: true }); return; }
          c.hidden = false; open = c; sb.disabled = false; toast(`Not sent: ${e.message}`, 6000); }
      };
      // undo window: the email waits 10 seconds before it goes (Gmail-style); closing the tab sends it right away
      const flush = () => { if (pending) { clearTimeout(pending); pending = null; fetch('/api/w/mail/send', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-gh': '1' }, body: JSON.stringify(payload) }); } };
      let pending = setTimeout(go, UNDO_MS);
      window.addEventListener('pagehide', flush);
      c.hidden = true; open = null;
      toast(sendAt ? 'Scheduling…' : 'Sending…', UNDO_MS, { label: 'Undo', run: () => { clearTimeout(pending); pending = null; window.removeEventListener('pagehide', flush); c.hidden = false; open = c; sb.disabled = false; toast('Sending cancelled. Your email is back.'); } });
    };
    const sb = btn('btn btn--pri', 'send', 'Send', () => send());
    const later = btn('btn', 'clock', 'Send later', () => {
      // times are in the person's time zone (their own, else the company's), not the browser's
      const tz = S.me.tz || 'Asia/Dubai', now = Date.now(), today = GH.zlocal(now, tz);
      const hm = (h, m) => (S.me.hour12 ? `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
      const dayAt = (addDays, hhmm) => { const d = GH.zlocal(now + addDays * 86400000, tz); return GH.zoned(d.date, hhmm, tz); };
      const dow = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(new Date(now));
      const toMon = (({ Mon: 7, Tue: 6, Wed: 5, Thu: 4, Fri: 3, Sat: 2, Sun: 1 })[dow]) || 7;
      const presets = [
        ['In 1 hour', now + 3600000],
        ...(+today.time.slice(0, 2) < 17 ? [[`This evening, ${hm(18, 0)}`, GH.zoned(today.date, '18:00', tz)]] : []),
        [`Tomorrow, ${hm(8, 0)}`, dayAt(1, '08:00')], [`Tomorrow, ${hm(13, 0)}`, dayAt(1, '13:00')], [`Monday, ${hm(8, 0)}`, dayAt(toMon, '08:00')],
      ];
      const start = GH.zlocal(dayAt(1, '08:00'), tz);
      const date = el('input'); date.type = 'date'; date.value = start.date; date.min = today.date;
      const time = el('input'); time.type = 'time'; time.value = start.time; time.step = 300;
      const fmt = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: S.me.hour12 ? 'numeric' : '2-digit', minute: '2-digit', hour12: !!S.me.hour12 }).replace(/\b(am|pm)\b/, (x) => x.toUpperCase());
      const pick = (ms) => { const l = GH.zlocal(ms, tz); date.value = l.date; time.value = l.time; show(); };
      const info = el('div', 'small dim');
      const show = () => { const ms = GH.zoned(date.value, time.value, tz); info.textContent = ms > Date.now() + 60000 ? `Sends ${fmt(ms)} (${tz.replace(/_/g, ' ')} time)` : 'Pick a time in the future.'; };
      date.oninput = show; time.oninput = show; show();
      const chips = el('div', null, ...presets.map(([l, ms]) => btn('chip', null, l, () => pick(ms))));
      chips.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px'; const dt = el('div', null, field('Date', date), field('Time', time)); dt.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:10px';
      let cl; cl = modal('Send later', el('div', 'form', chips, dt, info,
        el('div', 'small dim', 'Change your time zone in Settings.')),
        [btn('btn', null, 'Cancel', () => cl()), btn('btn btn--pri', 'clock', 'Schedule', () => { const ms = GH.zoned(date.value, time.value, tz); if (!(ms > Date.now() + 60000)) return toast('Pick a time in the future'); cl(); send(ms); })]);
    });
    const foot = el('div', 'composer__f', sb, later, el('span', 'grow'), showCc);
    const parts = [head, ...(fromSel ? [el('div', 'cline', el('label', null, 'From'), fromSel)] : []), el('div', 'cline', el('label', null, 'To'), to), ccLine, bccLine, el('div', 'cline', el('label', null, 'Subject'), subj), bar, ta, chips];
    if (S.me.assistant) {
      const ask = el('input', 'inp'); ask.placeholder = d.replyId ? 'Tell the assistant what to reply, e.g. "agree, ask for Thursday 3pm"' : 'Tell the assistant what to write';
      const go = btn('btn', 'spark', 'Write', async () => {
        if (!ask.value.trim()) return ask.focus(); go.disabled = true;
        try { const r = await api('/api/w/mail/draft', { method: 'POST', body: { instruction: ask.value, replyTo: d.replyId } });
          ta.value = r.text + (d.replyId ? quote(S.cur) : ''); ask.value = ''; } catch (e) { toast(e.message); }
        go.disabled = false; });
      ask.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } };
      parts.push(el('div', 'composer__ai', ask, go));
    }
    parts.push(foot);
    c.append(...parts);
    c.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') send(); if (e.key === 'Escape') head.querySelector('[aria-label=Close]').click(); };
    document.body.append(c); (d.to ? (d.replyId ? ta : subj) : to).focus();
    if (d.replyId) { const r0 = document.createRange(); r0.setStart(ta, 0); r0.collapse(true); const s0 = window.getSelection(); s0.removeAllRanges(); s0.addRange(r0); }
    sync();
  }

  // ---------- search + keys ----------
  GH.search.onsubmit = (e) => { e.preventDefault(); S.q = q.value.trim(); listTitle.textContent = S.q ? `Results for "${S.q}"` : (ROLE_NAME[S.box.role] || S.box.name); loadList(); };
  q.oninput = () => { if (!q.value && S.q) { S.q = ''; GH.search.onsubmit(new Event('submit')); } };
  document.addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.activeElement.isContentEditable || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal')) return;
    const ms = S.msgs, i = ms.findIndex((m) => m.id === S.sel);
    if (e.key === 'c') { e.preventDefault(); compose({}); }
    else if (e.key === 'j' && ms[i + 1]) openMsg(ms[i + 1].id);
    else if (e.key === 'k' && i > 0) openMsg(ms[i - 1].id);
    else if (S.cur && e.key === 'r') { e.preventDefault(); reply(S.cur, false); }
    else if (S.cur && e.key === 'a') { e.preventDefault(); reply(S.cur, true); }
    else if (S.cur && e.key === 'e') { const b = S.acc.boxes.find((x) => x.role === 'archive'); if (b) moveTo(S.cur, b); }
    else if (S.cur && e.key === '#') del(S.cur);
    else if (S.cur && e.key === 's') star(S.cur);
    else if (S.cur && e.key === 'l') { e.preventDefault(); labelMenu(S.cur); }
    else if (S.cur && e.key === 'v') moveDialog(S.cur);
    else if (S.cur && e.key === 'b' && !inSnoozed()) snoozeDialog(S.cur);
  });
  // keep the list and the folder counts in step with the server (new mail, and mail read, unread or starred on the phone)
  async function sync() {
    if (S.q || !S.box) return;
    try {
      const [d, a] = await Promise.all([api(`/api/w/mail/messages?threads=1&box=${S.box.id}`), api('/api/w/mail/boxes')]);
      let changed = false;
      const fresh = d.messages.filter((m) => !S.msgs.some((x) => x.id === m.id)); if (fresh.length) { S.msgs.unshift(...fresh); changed = true; }
      for (const m of d.messages) { const x = S.msgs.find((y) => y.id === m.id); if (x && (x.unread !== m.unread || x.flagged !== m.flagged)) { x.unread = m.unread; x.flagged = m.flagged; changed = true; } }
      let side = false;
      if (a.connected) for (const b of a.boxes) { const x = S.acc.boxes.find((y) => y.id === b.id); if (x && x.unread !== b.unread) { x.unread = b.unread; side = true; } }
      if (changed) renderList(); if (side) renderSide();
    } catch {}
  }
  addEventListener('gh:newmail', sync); addEventListener('gh:mailchanged', sync); addEventListener('gh:mailstate', sync);
  // pushed live by the server; the timed check is only a safety net (every 15 s without the live connection, 2 min with it)
  let lastSync = Date.now(); const syncT = sync; sync = async () => { lastSync = Date.now(); return syncT(); };
  setInterval(() => { if (!document.hidden && (!window.GHLive?.() || Date.now() - lastSync > 120000)) sync(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  // ---------- start (after everything above is defined) ----------
  await (async () => {
  // ---------- start ----------
  try { S.me = await GH.ready; } catch { return; }
  try { S.acc = await api('/api/w/mail/boxes'); } catch (e) { listCol.append(el('div', 'empty', e.message)); return; }
  if (!S.acc.connected) {
    // a new company: the server connects every mailbox by itself within a minute or two; check again until it is there
    wrap.replaceChildren(el('div', 'panel col', el('div', 'empty-big', el('div', null, ico('mail'), el('b', null, 'Setting up your mailbox'),
      el('div', null, 'We are connecting your mailbox. This takes a minute or two; this page opens your inbox by itself.'),
      (() => { const a = el('a', 'dim', 'Still waiting after 5 minutes? Open classic Mail'); a.href = S.me.links.classicMail; a.style.cssText = 'display:block;margin-top:12px;font-size:13px'; return a; })()))));
    const t0 = Date.now();
    const poll = setInterval(async () => { try { const a = await api('/api/w/mail/boxes'); if (a.connected) { clearInterval(poll); location.reload(); } } catch {}
      if (Date.now() - t0 > 15 * 60000) clearInterval(poll); }, 15000);
    return;
  }
  const params = new URLSearchParams(location.search);
  S.labels = await api('/api/w/mail/labels').catch(() => []);
  S.sig = await api('/api/w/mail/settings').catch(() => null);
  S.ooo = await api('/api/w/mail/ooo').catch(() => null);
  renderSide();
  const startBox = S.acc.boxes.find((b) => String(b.id) === params.get('box')) || S.acc.boxes.find((b) => b.role === 'inbox') || S.acc.boxes[0];
  await openBox(startBox);
  if (params.get('m')) openMsg(Number(params.get('m')));
  if (params.get('compose')) compose({ to: params.get('to') || '', subject: params.get('subject') || '', text: params.get('body') || '' });

  })();
})();
