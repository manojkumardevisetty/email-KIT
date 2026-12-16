// Files: browse, upload (drag and drop), new folder, rename, delete, preview, share links and email shares, shared with me, storage.
(async () => {
  const { el, ico, btn, api, toast, size, when, modal, field } = GH;
  const page = GH.$('page');
  const EXT = { pdf: ['#fdeaf0', '#b4275c'], doc: ['#eaf1ff', '#2a5bd7'], docx: ['#eaf1ff', '#2a5bd7'], odt: ['#eaf1ff', '#2a5bd7'], txt: ['#f1f1f5', '#4b5060'], md: ['#f1f1f5', '#4b5060'],
    xls: ['#e6f6ec', '#1f7a3a'], xlsx: ['#e6f6ec', '#1f7a3a'], csv: ['#e6f6ec', '#1f7a3a'], ods: ['#e6f6ec', '#1f7a3a'], ppt: ['#fff2e5', '#a25410'], pptx: ['#fff2e5', '#a25410'],
    png: ['#f1edfd', '#5b34d0'], jpg: ['#f1edfd', '#5b34d0'], jpeg: ['#f1edfd', '#5b34d0'], gif: ['#f1edfd', '#5b34d0'], webp: ['#f1edfd', '#5b34d0'], svg: ['#f1edfd', '#5b34d0'],
    mp4: ['#e3f6f3', '#0b5f58'], mov: ['#e3f6f3', '#0b5f58'], mp3: ['#e3f6f3', '#0b5f58'], zip: ['#f1f1f5', '#4b5060'] };
  const PREV = /\.(png|jpe?g|gif|webp|pdf|mp4|mp3|txt)$/i;
  const S = { view: 'all', path: '/', items: [], sel: null, grid: false, sort: 'name', shares: null };
  try { const g = localStorage.getItem('gh-files-grid'); S.grid = g === null ? innerWidth > 900 : g === '1'; } catch {}   // 2.0: Grid by default on wide screens

  const wrap = el('div', 'app3 files'); const side = el('aside', 'panel col side2'); const mainC = el('section', 'panel col');
  wrap.append(side, mainC); page.append(wrap);
  const picker = el('input'); picker.type = 'file'; picker.multiple = true; picker.hidden = true; picker.onchange = () => { upload([...picker.files]); picker.value = ''; };
  document.body.append(picker);
  const store = el('div', 'store');
  const NAV = [['all', 'folder', 'All files'], ['recent', 'clock', 'Recent'], ['mine', 'link', 'Shared by me'], ['withme', 'people', 'Shared with me']];
  function renderSide() {
    side.replaceChildren(btn('btn btn--pri', 'upload', 'Upload', () => picker.click()), btn('btn', 'plus', 'New folder', newFolder));
    side.lastChild.style.cssText = 'justify-content:center;margin-bottom:8px';
    for (const [k, i, l] of NAV) side.append(btn('nav-i' + (S.view === k ? ' on' : ''), i, l, () => { S.view = k; if (k === 'all') S.path = '/'; load(); }));
    if ((S.me?.plan?.apps || ['rec']).includes('rec')) { const rec = el('a', 'nav-i', ico('rec'), 'Meeting recordings'); rec.href = '/recordings'; side.append(rec); }
    side.append(el('span', 'grow'), store);
  }
  const bar = el('div', 'toolbar'); const crumbs = el('div', 'crumbs');
  // Grid | List switch (remembered in this browser)
  const viewBtn = el('div', 'seg vseg'); const setView = (g) => { S.grid = g; try { localStorage.setItem('gh-files-grid', g ? '1' : '0'); } catch {} viewBtn.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 0) === g)); render(); };
  viewBtn.append(btn(S.grid ? 'on' : '', null, 'Grid', () => setView(true)), btn(S.grid ? '' : 'on', null, 'List', () => setView(false)));
  bar.append(crumbs, el('span', 'grow'), viewBtn, btn('btn nf', 'plus', 'New folder', () => newFolder()), btn('iconbtn hide-lg', 'upload', null, () => picker.click(), 'Upload'), btn('iconbtn', 'refresh', null, () => load(), 'Refresh'));
  const body = el('div', 'scroll'); mainC.append(bar, body);
  mainC.ondragover = (e) => { if ([...e.dataTransfer.types].includes('Files') && S.view === 'all') { e.preventDefault(); mainC.classList.add('dropzone'); } };
  mainC.ondragleave = (e) => { if (!mainC.contains(e.relatedTarget)) mainC.classList.remove('dropzone'); };
  mainC.ondrop = (e) => { e.preventDefault(); mainC.classList.remove('dropzone'); if (e.dataTransfer.files.length) upload([...e.dataTransfer.files]); };

  async function loadStore() {
    try { const s = await api('/api/w/files/storage'); const mine = s.personal ?? s.used; const pct = s.total ? Math.min(100, (mine / s.total) * 100) : 0;
      const b = el('div', 'bar', el('span')); store.replaceChildren(el('div', 'small', el('b', null, size(mine)), s.total ? ` of ${size(s.total)} used` : ' used'), b);
      for (const f of s.folders || []) store.append(el('div', 'small dim', `${f.name}: ${size(f.size)} (shared company folder)`));
      b.style.margin = '6px 0'; requestAnimationFrame(() => (b.firstChild.style.width = `${pct.toFixed(1)}%`));
      if (pct > 90) store.append(el('small', null, 'Almost full. Ask your company admin for more space.')); } catch {}
  }
  const join = (a, b) => (a.replace(/\/$/, '') + '/' + b).replace(/\/+/g, '/');
  async function load() {
    renderSide(); renderCrumbs(); body.replaceChildren(...[1, 2, 3, 4, 5].map(() => el('div', 'skel')));
    try {
      if (S.view === 'all') { const d = await api(`/api/w/files/list?path=${encodeURIComponent(S.path)}`); S.items = d.items; history.replaceState(null, '', `/files${S.path !== '/' ? '?path=' + encodeURIComponent(S.path) : ''}`); }
      else if (S.view === 'recent') S.items = (await api('/api/w/files/recent')).map((f) => ({ ...f, dir: false }));
      else { const s = await api('/api/w/files/shares'); S.shares = s; S.items = (S.view === 'mine' ? s.mine : s.withMe).map((x) => ({ path: x.path, name: x.name, dir: x.dir, share: x, modified: 0, size: 0 })); }
    } catch (e) { body.replaceChildren(el('div', 'empty', e.message)); return; }
    render();
  }
  function renderCrumbs() {
    if (S.view !== 'all') { crumbs.replaceChildren(el('button', null, NAV.find((n) => n[0] === S.view)[2])); return; }
    const parts = S.path.split('/').filter(Boolean); const out = [btn('', null, 'All files', () => go('/'))];
    parts.forEach((x, i) => { out.push(ico('next')); out.push(btn('', null, x, () => go('/' + parts.slice(0, i + 1).join('/')))); });
    crumbs.replaceChildren(...out);
  }
  const go = (path) => { S.view = 'all'; S.path = path; load(); };
  const icon = (f) => { if (f.dir) return el('span', 'fic fic--dir', ico('folder'));
    const ext = (f.name.split('.').pop() || '').toLowerCase(); const c = EXT[ext] || ['#f1f1f5', '#4b5060']; const x = el('span', 'fic', ext.slice(0, 4).toUpperCase() || 'FILE');
    x.style.background = c[0]; x.style.color = c[1]; return x; };
  function open(f) { if (f.dir) return go(f.path); if (PREV.test(f.name)) preview(f); else location.href = dl(f); }
  const dl = (f, inline) => `/api/w/files/download?path=${encodeURIComponent(f.path)}${inline ? '&inline=1' : ''}`;
  function actions(f) {
    const a = el('span', 'top__r');
    if (!f.dir) { const d = el('a', 'iconbtn', ico('download')); d.href = dl(f); d.title = 'Download'; d.setAttribute('aria-label', 'Download'); d.onclick = (e) => e.stopPropagation(); a.append(d); }
    if (S.view !== 'withme') a.append(btn('iconbtn', 'share', null, (e) => { e.stopPropagation(); shareDlg(f); }, 'Share'));
    if (S.view === 'all') a.append(btn('iconbtn', 'edit', null, (e) => { e.stopPropagation(); renameDlg(f); }, 'Rename'), btn('iconbtn', 'trash', null, (e) => { e.stopPropagation(); delDlg(f); }, 'Delete'));
    return a;
  }
  function sorted() { const it = [...S.items]; const k = S.sort;
    it.sort((a, b) => (b.dir - a.dir) || (k === 'size' ? b.size - a.size : k === 'modified' ? b.modified - a.modified : a.name.localeCompare(b.name, undefined, { numeric: true }))); return it; }
  function render() {
    const it = sorted();
    if (!it.length) { body.replaceChildren(el('div', 'empty-big', el('div', null, ico(S.view === 'all' ? 'upload' : 'share'),
      el('b', null, S.view === 'all' ? 'This folder is empty' : 'Nothing here yet'), el('div', 'small', S.view === 'all' ? 'Drop files here or press Upload.' : 'Shared files will show here.')))); return; }
    if (S.grid) { const g = el('div', 'ficons');
      for (const f of it) { const t = el('div', 'ftile' + (f.dir ? ' ftile--dir' : ''), el('div', 'fart', icon(f)), el('b', null, f.name), el('small', null, f.dir ? 'Folder' : `${size(f.size)} · ${f.modified ? when(f.modified) : ''}`)); t.onclick = () => open(f); t.tabIndex = 0; g.append(t); }
      body.replaceChildren(g); return; }
    const th = (k, l, cls) => { const h = el('th', cls, l); if (k) { h.style.cursor = 'pointer'; h.onclick = () => { S.sort = k; render(); }; if (S.sort === k) h.append(' ↓'); } return h; };
    const t = el('table', 'ftable'); const head = el('tr', null, th('name', 'Name'), th('size', 'Size', 'hide-sm'), th('modified', S.view === 'mine' || S.view === 'withme' ? 'Shared' : 'Changed', 'hide-sm'), th(null, ''));
    const tb = el('tbody');
    for (const f of it) {
      const extra = f.share ? el('span', 'small dim', f.share.type === 3 ? ' · link' : f.share.with ? ` · ${f.share.with}` : '', f.share.by && S.view === 'withme' ? ` · from ${f.share.by}` : '') : f.shared ? el('span', 'pill', 'Shared') : '';
      const r = el('tr', null, el('td', null, el('div', 'fname', icon(f), el('span', null, f.name), extra)), el('td', 'hide-sm dim', f.dir ? '—' : size(f.size)),
        el('td', 'hide-sm dim', f.modified ? when(f.modified) : f.share?.expires ? `until ${new Date(f.share.expires).toLocaleDateString()}` : ''), el('td', null, actions(f)));
      r.onclick = () => open(f); r.tabIndex = 0; r.onkeydown = (e) => { if (e.key === 'Enter') open(f); };
      tb.append(r);
    }
    t.append(el('thead', null, head), tb); body.replaceChildren(t);
  }

  // ---------- dialogs ----------
  function preview(f) {
    const box = el('div', 'preview'); const u = dl(f, true);
    if (/\.(png|jpe?g|gif|webp)$/i.test(f.name)) { const i = el('img'); i.src = u; i.alt = f.name; box.append(i); }
    else if (/\.(mp4)$/i.test(f.name)) { const v = el('video'); v.src = u; v.controls = true; box.append(v); }
    else if (/\.(mp3)$/i.test(f.name)) { const v = el('audio'); v.src = u; v.controls = true; box.append(v); }
    else { const fr = el('iframe'); fr.src = u; fr.title = f.name; fr.setAttribute('sandbox', ''); box.append(fr); }
    const d = el('a', 'btn btn--pri', ico('download'), 'Download'); d.href = dl(f);
    let close; close = modal(f.name, box, [btn('btn', 'share', 'Share', () => { close(); shareDlg(f); }), d], true);
  }
  function newFolder() {
    const i = el('input'); i.placeholder = 'Folder name'; let close;
    const ok = btn('btn btn--pri', 'check', 'Create', async () => { const n = i.value.trim().replace(/[\/\\]/g, ''); if (!n) return i.focus();
      try { await api('/api/w/files/mkdir', { method: 'POST', body: { path: join(S.view === 'all' ? S.path : '/', n) } }); close(); toast('Folder created'); S.view = 'all'; load(); } catch (e) { toast(e.message); } });
    i.onkeydown = (e) => { if (e.key === 'Enter') ok.click(); };
    close = modal('New folder', el('div', 'form', field('Name', i)), [btn('btn', null, 'Cancel', () => close()), ok]);
  }
  function renameDlg(f) {
    const i = el('input'); i.value = f.name; let close;
    const ok = btn('btn btn--pri', 'check', 'Rename', async () => { const n = i.value.trim().replace(/[\/\\]/g, ''); if (!n || n === f.name) return close();
      try { await api('/api/w/files/rename', { method: 'POST', body: { from: f.path, to: join(f.path.replace(/\/[^/]*$/, '') || '/', n) } }); close(); load(); } catch (e) { toast(e.message); } });
    i.onkeydown = (e) => { if (e.key === 'Enter') ok.click(); };
    close = modal('Rename', el('div', 'form', field('New name', i)), [btn('btn', null, 'Cancel', () => close()), ok]);
    setTimeout(() => { const dot = f.dir ? -1 : f.name.lastIndexOf('.'); i.setSelectionRange(0, dot > 0 ? dot : f.name.length); }, 40);
  }
  function delDlg(f) {
    let close;
    close = modal(`Delete ${f.dir ? 'folder' : 'file'}?`, el('p', null, `"${f.name}" moves to Deleted files. You can restore it from the classic Files view for 30 days.`),
      [btn('btn', null, 'Cancel', () => close()), btn('btn btn--pri', 'trash', 'Delete', async () => { try { await api('/api/w/files/delete', { method: 'POST', body: { path: f.path } }); close(); toast('Deleted'); load(); loadStore(); } catch (e) { toast(e.message); } })]);
  }
  async function shareDlg(f) {
    const box = el('div', 'share'); let close;
    const existing = el('div', 'share');
    const copy = (u) => { navigator.clipboard?.writeText(u).then(() => toast('Link copied'), () => toast('Select the link and copy it')); };
    const showExisting = async () => {
      try { const s = await api('/api/w/files/shares'); const mine = s.mine.filter((x) => x.path === f.path);
        existing.replaceChildren(...mine.map((x) => { const code = el('span', 'code', x.type === 3 ? x.url : x.with);
          const r = el('div', 'lrow', ico(x.type === 3 ? 'link' : 'mail'), code, x.password ? el('span', 'pill', 'password') : '', x.expires ? el('span', 'pill', `until ${new Date(x.expires).toLocaleDateString()}`) : '',
            x.canEdit ? el('span', 'pill', 'can edit') : '');
          if (x.type === 3) r.append(btn('iconbtn', 'copy', null, () => copy(x.url), 'Copy link'));
          r.append(btn('iconbtn', 'x', null, async () => { await api('/api/w/files/unshare', { method: 'POST', body: { id: x.id } }).catch((e) => toast(e.message)); showExisting(); }, 'Stop sharing'));
          return r; }));
        if (!mine.length) existing.replaceChildren(el('div', 'small dim', 'Not shared yet.'));
      } catch (e) { existing.replaceChildren(el('div', 'small dim', e.message)); }
    };
    const email = el('input'); email.type = 'email'; email.placeholder = 'name@company.com (or leave empty for a link)';
    const edit = el('input'); edit.type = 'checkbox';
    const pw = el('input'); pw.type = 'password'; pw.placeholder = 'Optional'; pw.autocomplete = 'new-password';
    const exp = el('input'); exp.type = 'date'; const d7 = new Date(Date.now() + 14 * 864e5); exp.value = d7.toISOString().slice(0, 10);
    const make = btn('btn btn--pri', 'link', 'Create', async () => {
      make.disabled = true;
      try { const r = await api('/api/w/files/share', { method: 'POST', body: { path: f.path, email: email.value.trim(), edit: edit.checked, password: pw.value, expires: exp.value, dir: f.dir } });
        if (r.url) copy(r.url); else toast(`Shared with ${r.with}. They get an email.`); email.value = ''; pw.value = ''; showExisting(); }
      catch (e) { toast(e.message); }
      make.disabled = false;
    });
    box.append(el('div', 'sec', 'Who has access'), existing, el('div', 'sec', 'Share'), field('Send to (email)', email), el('div', 'row2', field('Password', pw), field('Expires', exp)),
      el('label', 'check', edit, f.dir ? 'Allow upload and changes' : 'Allow changes'));
    close = modal(`Share "${f.name}"`, box, [btn('btn', null, 'Done', () => close()), make]);
    showExisting();
  }

  // ---------- upload ----------
  async function upload(files) {
    if (S.view !== 'all') { S.view = 'all'; await load(); }
    const q = el('div', 'panel upq'); document.body.append(q);
    let done = 0;
    for (const f of files) {
      const b = el('div', 'bar', el('span')); const row = el('div', null, el('div', 'small ell', el('b', null, f.name), ` · ${size(f.size)}`), b); q.append(row);
      try {
        await new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('PUT', `/api/w/files/upload?path=${encodeURIComponent(join(S.path, f.name))}`); x.setRequestHeader('x-gh', '1');
          x.upload.onprogress = (e) => { if (e.lengthComputable) b.firstChild.style.width = `${(e.loaded / e.total) * 100}%`; };
          x.onload = () => (x.status < 300 ? res() : rej(new Error((JSON.parse(x.responseText || '{}').error) || (x.status === 413 ? 'Too large' : 'Upload failed'))));
          x.onerror = () => rej(new Error('Connection lost')); x.send(f); });
        b.firstChild.style.width = '100%'; done++;
      } catch (e) { row.append(el('small', 'dim', e.message)); b.firstChild.style.background = '#e8475d'; }
    }
    toast(`${done} of ${files.length} uploaded`); setTimeout(() => q.remove(), 2500); load(); loadStore();
  }

  // ---------- search ----------
  GH.search.onsubmit = async (e) => { e.preventDefault(); const s = GH.q.value.trim(); if (!s) return load();
    body.replaceChildren(el('div', 'skel'), el('div', 'skel'));
    try { S.items = (await api(`/api/w/files/search?q=${encodeURIComponent(s)}`)).items; S.view = 'search'; crumbs.replaceChildren(el('button', null, `Results for "${s}"`)); render(); } catch (x) { toast(x.message); } };
  GH.q.oninput = () => { if (!GH.q.value && S.view === 'search') { S.view = 'all'; load(); } };
  // ---------- start (after everything above is defined) ----------
  await (async () => {
  try { S.me = await GH.ready; } catch { return; }
  const p = new URLSearchParams(location.search); if (p.get('path')) S.path = p.get('path');
  renderSide(); load(); loadStore();

  })();
})();
