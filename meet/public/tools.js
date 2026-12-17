// GlobalHostia Meet: meeting tools on top of app.js (window.__ghMeet).
// Timer, polls and Q&A travel as data messages between everyone in the call (nothing stored on the server);
// the host's copy is the source of truth and is sent to people who join later.
// Host controls (mute everyone, lock, remove) go through the meet server. Also: layouts (Adjust view),
// the meeting-details bar, the ⋮ menu, and the signed-in home (week strip + meetings).
(() => {
  const M = window.__ghMeet; if (!M) return;
  const { S, $, el, svgUse, send, toast, chime, post, store, render, setPressed, openTab, initials, colorFor, hostOf } = M;
  const T = (S.tools = { timerEnd: 0, polls: [], qa: [], locked: false });
  const me = () => S.room?.localParticipant.identity || '';
  const uid = () => Math.random().toString(36).slice(2, 10);
  const btn = (cls, label, onclick, icon) => { const b = el('button', cls); b.type = 'button'; if (icon) b.appendChild(svgUse(icon)); if (label) b.append(label); b.onclick = onclick; return b; };
  const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // ---------- meeting details bar: time | code | (i) ----------
  const clock = () => { $('clockT').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  setInterval(clock, 15_000); clock();
  $('infoBtn').onclick = () => dialog('Meeting details', (b) => {
    const url = (window.GHMeetShare || ((c) => `${location.origin}/${c}`))(S.code);
    b.append(el('p', 'dlg__sub', 'Share this link with people you want in the meeting.'));
    const row = el('div', 'linkrow'); row.append(el('span', null, url.replace(/^https?:\/\//, '')), btn('iconbtn', '', () => M.copyLink(), 'i-copy')); b.appendChild(row);
    b.append(el('p', 'dlg__note', T.locked ? 'This meeting is locked: nobody new can join.' : 'Guests wait until the host lets them in.'));
  });

  // ---------- generic small dialog ----------
  function dialog(title, fill) {
    document.querySelector('.dlg')?.remove();
    const d = el('div', 'dlg'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
    const c = el('div', 'dlg__card'), h = el('div', 'dlg__h'); h.append(el('b', null, title), btn('iconbtn', '', () => d.remove(), 'i-x'));
    const body = el('div', 'dlg__b'); c.append(h, body); d.appendChild(c); fill(body, d);
    d.onclick = (e) => { if (e.target === d) d.remove(); }; document.body.appendChild(d);
    // Esc closes it too, and focus starts inside the dialog
    // the listener goes away however the dialog closes (×, outside click, Esc, a new dialog)
    const ac = new AbortController(), rm = d.remove.bind(d);
    d.remove = () => { ac.abort(); rm(); };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') d.remove(); }, { signal: ac.signal });
    c.querySelector('button')?.focus();
    return d;
  }

  // ---------- timer ----------
  function startTimer(min) { T.timerEnd = min ? Date.now() + min * 60_000 : 0; send('tool', { k: 'timer', end: T.timerEnd }); paintTimer(); }
  let cdT = 0;
  function paintTimer() {
    clearInterval(cdT); const chip = $('cdChip');
    if (!T.timerEnd) { chip.hidden = true; paintTools(); return; }
    chip.hidden = false;
    const tick = () => {
      const left = T.timerEnd - Date.now(); $('cdT').textContent = fmt(left); chip.classList.toggle('is-low', left < 30_000);
      if (left <= 0) { clearInterval(cdT); chime('hand'); toast("Time's up", 4000); setTimeout(() => { if (T.timerEnd && Date.now() >= T.timerEnd) { T.timerEnd = 0; chip.hidden = true; paintTools(); } }, 5000); }
    };
    tick(); cdT = setInterval(tick, 500); paintTools();
  }

  // ---------- polls ----------
  function votes(p) { const n = p.options.map(() => 0); for (const i of Object.values(p.votes)) if (n[i] != null) n[i]++; return n; }
  function newPoll() {
    dialog('New poll', (b, d) => {
      const q = el('input', 'fld'); q.placeholder = 'Ask a question'; q.maxLength = 200;
      const opts = el('div', 'opts'); const add = () => { if (opts.childElementCount >= 6) return; const o = el('input', 'fld'); o.placeholder = `Option ${opts.childElementCount + 1}`; o.maxLength = 80; opts.appendChild(o); };
      add(); add();
      const go = btn('btn btn--primary', 'Launch poll', () => {
        const options = [...opts.children].map((x) => x.value.trim()).filter(Boolean);
        if (!q.value.trim() || options.length < 2) return toast('Write a question and at least 2 options');
        const p = { id: uid(), q: q.value.trim(), options, votes: {}, open: true, by: S.room.localParticipant.name || 'Host' };
        T.polls.unshift(p); send('tool', { k: 'poll', p }); d.remove(); openTools(); paintTools();
      });
      b.append(q, opts, btn('linkbtn', '+ Add option', add), go); setTimeout(() => q.focus(), 50);
    });
  }
  function vote(p, i) { if (!p.open) return; p.votes[me()] = i; send('tool', { k: 'vote', id: p.id, i }); paintTools(); }
  function closePoll(p) { p.open = false; send('tool', { k: 'pollEnd', id: p.id, votes: p.votes }); paintTools(); }

  // ---------- Q&A ----------
  function ask() {
    dialog('Ask a question', (b, d) => {
      const q = el('textarea', 'fld'); q.placeholder = 'Your question for everyone'; q.maxLength = 300; q.rows = 3;
      b.append(q, btn('btn btn--primary', 'Post question', () => {
        const text = q.value.trim(); if (!text) return;
        const item = { id: uid(), q: text, by: S.room.localParticipant.name || 'Guest', up: { [me()]: 1 }, done: false, at: Date.now() };
        T.qa.push(item); send('tool', { k: 'ask', item }); d.remove(); openTools(); paintTools();
      })); setTimeout(() => q.focus(), 50);
    });
  }
  function upvote(a) { if (a.up[me()]) delete a.up[me()]; else a.up[me()] = 1; send('tool', { k: 'up', id: a.id, on: !!a.up[me()] }); paintTools(); }
  function answered(a) { a.done = !a.done; send('tool', { k: 'done', id: a.id, on: a.done }); paintTools(); }

  // ---------- host controls (meet server) ----------
  async function host(action, extra = {}) {
    const r = await post(`/api/host/${S.code}`, { hostKey: S.hostKey, action, me: me(), ...extra });
    if (!r.ok) { toast(r.error || 'That did not work. Try again.'); return null; } return r;
  }
  async function setLock(on) { const r = await host('lock', { locked: on }); if (!r) return; T.locked = !!r.locked; send('tool', { k: 'lock', on: T.locked }); paintLock(); toast(T.locked ? 'Meeting locked: nobody new can join' : 'Meeting unlocked', 2500); }
  async function muteAll() { if (await host('muteAll')) { send('tool', { k: 'muted' }); toast('Everyone else is muted. They can unmute themselves.', 3000); } }
  async function makeHostP(p) { if (!confirmBox(`Make ${p.name || 'this person'} a host? They can admit people, record and end the meeting.`)) return; if (await host('makeHost', { identity: p.identity })) toast(`${p.name || 'They'} is now a host. You can leave and the call carries on.`, 4000); }
  async function removeP(p) { if (!confirmBox(`Remove ${p.name || 'this person'} from the call?`)) return; if (await host('remove', { identity: p.identity })) toast(`${p.name || 'They'} left the call`, 2500); }
  // one person: turn off their mic, camera or screen share (they can turn it back on themselves)
  const OFF = { mic: ['muted', 'Muted'], cam: ['camera turned off', 'Camera off for'], share: ['screen share stopped', 'Stopped sharing for'] };
  async function offP(p, what) {
    send('tool', { k: 'off', to: p.identity, what });          // their app turns it off and tells them why
    if (await host('muteOne', { identity: p.identity, what })) toast(`${OFF[what][1]} ${p.name || 'them'}`, 2500);
  }
  const confirmBox = (q) => window.confirm(q);   // the browser's own confirm: clear and keyboard friendly
  function paintLock() { $('lockChip').hidden = !T.locked; paintTools(); }

  // ---------- data from others ----------
  function onData(topic, m, p) {
    if (topic !== 'tool' || !m || typeof m.k !== 'string') return;
    const from = p?.identity || '', fromHost = p ? hostOf(p) : false;
    const poll = (id) => T.polls.find((x) => x.id === id), item = (id) => T.qa.find((x) => x.id === id);
    if (m.k === 'timer' && fromHost) { T.timerEnd = Number(m.end) || 0; paintTimer(); if (T.timerEnd) toast(`Timer: ${fmt(T.timerEnd - Date.now())}`, 2500); }
    else if (m.k === 'poll' && m.p?.id && !poll(m.p.id)) { T.polls.unshift({ ...m.p, votes: m.p.votes || {} }); toast(`New poll: ${String(m.p.q).slice(0, 80)}`, 4000); chime('hand'); pulseTools(); }
    else if (m.k === 'vote' && poll(m.id)?.open) poll(m.id).votes[from] = Number(m.i);
    else if (m.k === 'pollEnd' && poll(m.id)) { const x = poll(m.id); x.open = false; if (m.votes) x.votes = m.votes; }
    else if (m.k === 'ask' && m.item?.id && !item(m.item.id)) { T.qa.push(m.item); pulseTools(); if (S.isHost) toast(`New question from ${m.item.by}`, 3000); }
    else if (m.k === 'up' && item(m.id)) { const a = item(m.id); if (m.on) a.up[from] = 1; else delete a.up[from]; }
    else if (m.k === 'done' && item(m.id) && fromHost) item(m.id).done = !!m.on;
    else if (m.k === 'lock' && fromHost) { T.locked = !!m.on; paintLock(); }
    else if (m.k === 'off' && fromHost && m.to === S.room?.localParticipant?.identity) {
      const lp = S.room.localParticipant;
      if (m.what === 'mic') { lp.setMicrophoneEnabled(false).catch(() => {}); S.micOn = false; setPressed('mic', false); }
      else if (m.what === 'cam') { lp.setCameraEnabled(false).catch(() => {}); S.camOn = false; setPressed('cam', false); }
      else if (m.what === 'share') { lp.setScreenShareEnabled(false).catch(() => {}); setPressed('share', false); }
      render(); toast(`The host ${m.what === 'mic' ? 'muted you' : m.what === 'cam' ? 'turned off your camera' : 'stopped your screen share'}. You can turn it back on.`, 4500);
    }
    else if (m.k === 'muted' && fromHost) { setPressed('mic', false); render(); toast('The host muted everyone. Unmute yourself to speak.', 4000); }
    else if (m.k === 'state' && fromHost) {   // someone who just joined gets the host's copy
      T.timerEnd = Number(m.timerEnd) || 0; T.locked = !!m.locked; T.polls = Array.isArray(m.polls) ? m.polls : []; T.qa = Array.isArray(m.qa) ? m.qa : [];
      paintTimer(); paintLock();
    }
    paintTools();
  }
  function shareWith(p) { if (S.isHost) send('tool', { k: 'state', timerEnd: T.timerEnd, locked: T.locked, polls: T.polls.slice(0, 20), qa: T.qa.slice(-100) }, [p.identity]); }
  const pulseTools = () => { const t = document.querySelector('.tab[data-tab="tools"]'); if (t && S.tab !== 'tools') t.classList.add('has-new'); };
  const openTools = () => { openTab('tools'); document.querySelector('.tab[data-tab="tools"]')?.classList.remove('has-new'); };
  document.querySelector('.tab[data-tab="tools"]').addEventListener('click', (e) => e.currentTarget.classList.remove('has-new'));

  // ---------- the Tools pane ----------
  function row(icon, title, sub, right, onclick) {
    const r = el(onclick ? 'button' : 'div', 'tool'); if (onclick) { r.type = 'button'; r.onclick = onclick; }
    const ic = el('span', 'tool__ic'); ic.appendChild(svgUse(icon)); const tx = el('span', 'tool__t'); tx.append(el('b', null, title), el('small', null, sub));
    r.append(ic, tx); if (right) r.appendChild(right); return r;
  }
  const pill = (txt, cls = '') => el('span', 'pill ' + cls, txt);
  const chev = () => { const s = svgUse('i-up'); s.classList.add('chev'); return s; };
  function paintTools() {
    const box = $('toolsPane'); if (!box) return; box.replaceChildren();
    if (S.isHost) box.appendChild(row('i-rec', 'Record the meeting', S.recording ? 'Recording the video · kept 7 days' : 'Video saved in Recordings · everyone sees REC', pill(S.recording ? 'ON' : 'OFF', S.recording ? 'on' : ''), () => $('rec').click()));
    if (S.isHost) box.appendChild(row('i-spark', 'AI notes', S.notesRun ? 'Transcript and summary emailed after the call' : 'Transcript, summary, decisions and action items', pill(S.notesRun ? 'ON' : 'OFF', S.notesRun ? 'on' : ''), () => $('notesBtn').click()));
    // timer
    const tr = row('i-timer', 'Timer', T.timerEnd ? `${fmt(T.timerEnd - Date.now())} left` : 'Show a countdown to everyone', T.timerEnd ? pill('ON', 'on') : chev(), S.isHost ? null : undefined);
    box.appendChild(tr);
    if (S.isHost) { const chips = el('div', 'chips'); [1, 3, 5, 10, 15].forEach((m) => chips.appendChild(btn('chipbtn', `${m} min`, () => startTimer(m)))); if (T.timerEnd) chips.appendChild(btn('chipbtn chipbtn--stop', 'Stop', () => startTimer(0))); box.appendChild(chips); }
    // polls
    box.appendChild(row('i-poll', 'Polls', T.polls.length ? `${T.polls.filter((p) => p.open).length} open · ${T.polls.length} total` : 'Ask a question, see results live', null, null));
    if (S.isHost) box.lastChild.appendChild(btn('btn btn--sm', 'New', newPoll));
    for (const p of T.polls.slice(0, 5)) {
      const c = el('div', 'card'); const n = votes(p), total = n.reduce((a, b) => a + b, 0), mine = p.votes[me()];
      c.append(el('b', null, p.q), el('small', null, `${p.open ? 'Open' : 'Closed'} · ${total} vote${total === 1 ? '' : 's'}`));
      p.options.forEach((o, i) => {
        const pct = total ? Math.round((n[i] / total) * 100) : 0;
        const b = btn('opt' + (mine === i ? ' is-mine' : ''), '', () => vote(p, i)); b.disabled = !p.open;
        const bar = el('i'); bar.style.width = `${(mine != null || !p.open || S.isHost) ? pct : 0}%`;
        b.append(bar, el('span', null, o), el('em', null, (mine != null || !p.open || S.isHost) ? `${pct}%` : '')); c.appendChild(b);
      });
      if (S.isHost && p.open) c.appendChild(btn('linkbtn', 'End poll and show results', () => closePoll(p)));
      box.appendChild(c);
    }
    // Q&A
    const open = T.qa.filter((a) => !a.done).length;
    box.appendChild(row('i-qa', 'Q&A', T.qa.length ? `${open} open · upvote the ones you want answered` : 'Ask a question for everyone', null));
    box.lastChild.appendChild(btn('btn btn--sm', 'Ask', ask));
    for (const a of T.qa.slice().sort((x, y) => (x.done - y.done) || (Object.keys(y.up).length - Object.keys(x.up).length) || x.at - y.at).slice(0, 30)) {
      const c = el('div', 'card qa' + (a.done ? ' is-done' : ''));
      const up = btn('upbtn' + (a.up[me()] ? ' is-on' : ''), String(Object.keys(a.up).length), () => upvote(a), 'i-up'); up.setAttribute('aria-label', 'Upvote');
      const tx = el('div', 'qa__t'); tx.append(el('span', null, a.q), el('small', null, `${a.by}${a.done ? ' · answered' : ''}`));
      c.append(up, tx); if (S.isHost) { const d = btn('iconbtn', '', () => answered(a), 'i-check'); d.setAttribute('aria-label', a.done ? 'Mark as open' : 'Mark as answered'); c.appendChild(d); }
      box.appendChild(c);
    }
    // layout for everyone
    box.appendChild(row('i-grid', 'Adjust view', LAYOUTS[V.mode], null, openView));
    // host controls
    if (S.isHost) {
      box.appendChild(el('p', 'tools__h', 'HOST CONTROLS'));
      box.appendChild(row('i-mute', 'Mute everyone', 'People can unmute themselves', null, muteAll));
      box.appendChild(row('i-lock', 'Lock meeting', T.locked ? 'Nobody new can join or ask to join' : 'Stop new people from joining', pill(T.locked ? 'ON' : 'OFF', T.locked ? 'on' : ''), () => setLock(!T.locked)));
      box.appendChild(row('i-shield', 'Let people join without waiting', $('openRoom').checked ? 'Anyone with the link joins straight away' : 'Guests wait for you to let them in', pill($('openRoom').checked ? 'ON' : 'OFF', $('openRoom').checked ? 'on' : ''), () => { $('openRoom').click(); setTimeout(paintTools, 600); }));
    }
  }

  // ---------- layouts (Adjust view) ----------
  const LAYOUTS = { auto: 'Auto (recommended)', side: 'Sidebar', strip: 'Filmstrip', tiled: 'Tiled', spot: 'Spotlight (one person)' };
  const LAYOUT_SUB = { auto: 'Grid of everyone; a shared screen or pinned person goes big with the others on the right', side: 'The speaker or shared screen big, everyone else on the right', strip: 'The speaker or shared screen big, everyone else in a row below', tiled: 'Everyone the same size', spot: 'Only the speaker or shared screen' };
  const TILE_STEPS = [4, 6, 9, 16, 25, 49];
  let V = { mode: 'auto', max: 9, hideNoVideo: false }; try { V = { ...V, ...JSON.parse(store.get('gh-meet-view') || '{}') }; } catch {}
  function openView() {
    dialog('Adjust view', (b) => {
      b.append(el('p', 'dlg__sub', 'Your choice is saved for future meetings'));
      for (const [k, label] of Object.entries(LAYOUTS)) {
        const l = el('label', 'radio'); const r = el('input'); r.type = 'radio'; r.name = 'lay'; r.checked = V.mode === k;
        r.onchange = () => { V.mode = k; saveView(); }; const pic = el('span', 'lay lay--' + k); for (let i = 0; i < (k === 'tiled' ? 8 : k === 'spot' ? 1 : k === 'side' || k === 'strip' ? 4 : 3); i++) pic.appendChild(el('i'));
        const tx = el('span', 'radio__t'); tx.append(el('span', null, label), el('small', null, LAYOUT_SUB[k]));
        l.append(r, tx, pic); b.appendChild(l);
      }
      b.append(el('b', 'dlg__h2', 'Tiles'), el('p', 'dlg__sub', 'Maximum tiles on screen, depending on window size'));
      const sl = el('input', 'slider'); sl.type = 'range'; sl.min = '0'; sl.max = String(TILE_STEPS.length - 1); sl.value = String(Math.max(0, TILE_STEPS.indexOf(V.max)));
      const val = el('span', 'slider__v', String(V.max)); sl.oninput = () => { V.max = TILE_STEPS[+sl.value]; val.textContent = String(V.max); saveView(); };
      const srow = el('div', 'sliderrow'); srow.append(svgUse('i-grid'), sl, val); b.appendChild(srow);
      const h = el('label', 'switchrow'); const c = el('input'); c.type = 'checkbox'; c.checked = V.hideNoVideo; c.onchange = () => { V.hideNoVideo = c.checked; saveView(); };
      h.append(el('span', null, 'Hide tiles without video'), c); b.appendChild(h);
    });
  }
  function saveView() { store.set('gh-meet-view', JSON.stringify(V)); render(); paintTools(); }
  // runs after every render in app.js: apply the layout, the tile limit and "hide without video"
  function afterRender(all) {
    const g = $('grid'); if (!g) return;
    const land = window.matchMedia('(orientation: landscape) and (max-height: 540px)').matches;
    // a phone on its side: the speaker or the shared screen fills the screen, the others shrink to a strip
    // someone shares a screen, or a tile is pinned: that goes big and everyone else moves to a strip (like Google Meet)
    const many = g.querySelectorAll('.tile').length > 1;
    const stage = many && (V.mode === 'side' || V.mode === 'strip' || ((g.dataset.screen === '1' || g.dataset.pinned === '1') && V.mode === 'auto'));
    const mode = land && V.mode !== 'tiled' ? 'spot-strip' : stage ? 'stage' : V.mode === 'side' || V.mode === 'strip' ? 'auto' : V.mode;
    g.dataset.layout = mode; g.dataset.dock = V.mode === 'strip' ? 'bottom' : 'right';
    if (V.sw) g.style.setProperty('--stripw', V.sw + 'px'); if (V.sh) g.style.setProperty('--striph', V.sh + 'px');
    splitter(g);
    const tiles = [...g.children].filter((c) => c.classList.contains('tile'));
    const main = g.querySelector('.is-main');
    const order = tiles.slice().sort((a, b) => (b === main) - (a === main) || b.classList.contains('is-screen') - a.classList.contains('is-screen') || b.classList.contains('is-speaking') - a.classList.contains('is-speaking'));
    let shown = 0, k = 0;
    // stage: as many side tiles as fit next to (or under) the big view; the rest go in a "+N more" tile
    let fit = 6;
    if (mode === 'stage') {
      if (matchMedia('(max-width:760px)').matches) fit = Math.max(1, Math.floor((g.clientWidth - 8) / (92 * 1.25 + 8)));
      else if (g.dataset.dock === 'bottom') { const sh = V.sh || 150; fit = Math.max(1, Math.floor((g.clientWidth - 14) / (sh * 1.6 + 10))); }
      else { const sw = V.sw || 240; fit = Math.max(1, Math.floor((g.clientHeight - 104 + 10) / (sw * 0.6 + 10))); }
      if (tiles.length - 1 > fit) fit -= 1;   // leave a slot for "+N more"
    }
    const limit = mode === 'spot' ? 1 : mode === 'spot-strip' ? 4 : mode === 'stage' ? 1 + fit : V.max;
    for (const t of order) {
      const noVid = !t.classList.contains('is-screen') && t.querySelector('video')?.hidden && !t.classList.contains('is-local');
      const hide = (V.hideNoVideo && noVid && t !== main) || shown >= limit;
      t.classList.toggle('is-hidden', hide); if (!hide) { shown++; if (t !== main) t.style.setProperty('--k', String(k++)); }
    }
    g.style.setProperty('--side', String(Math.max(1, shown - 1))); g.dataset.side = String(Math.max(1, shown - 1));
    let more = g.querySelector('.tile-more'); const extra = tiles.length - shown;
    if (extra > 0 && mode !== 'spot' && mode !== 'spot-strip') { if (!more) { more = el('div', 'tile tile-more'); more.onclick = () => openTab?.('people'); g.appendChild(more); } more.textContent = `+${extra} more`; more.style.setProperty('--k', String(k)); } else more?.remove();
    // people list: host can remove someone
    // people list (host): mute, camera off, stop sharing, make host, remove — each shown only when it applies
    if (S.isHost) [...$('people').children].forEach((r, i) => {
      const p = all[i]; if (!p || p === S.room.localParticipant) return;
      if (!r.querySelector('.rm')) {
        const mk = (cls, icon, label, fn) => { const b = btn(`iconbtn hc ${cls}`, '', fn, icon); b.setAttribute('aria-label', `${label} ${p.name || 'guest'}`); b.title = label; return b; };
        r.append(mk('hc-mic', 'i-mic', 'Mute', () => offP(p, 'mic')), mk('hc-cam', 'i-cam', 'Turn off camera', () => offP(p, 'cam')), mk('hc-share', 'i-share', 'Stop screen share', () => offP(p, 'share')));
        if (!hostOf(p)) r.append(mk('mh', 'i-shield', 'Make host', () => makeHostP(p)));
        r.append(mk('rm', 'i-x', 'Remove', () => removeP(p)));
      }
      r.querySelector('.hc-mic').hidden = !p.isMicrophoneEnabled; r.querySelector('.hc-cam').hidden = !p.isCameraEnabled; r.querySelector('.hc-share').hidden = !p.isScreenShareEnabled;
    });
    $('codeT').textContent = S.code;
    glide(g);
  }
  // the handle between the big view and the side panel: drag to resize, double-click to reset; saved for next time
  function splitter(g) {
    if (g.querySelector('.stage-split')) return;
    const h = el('div', 'stage-split stay'); h.id = 'stageSplit'; h.title = 'Drag to resize the panel · double-click to reset'; h.setAttribute('role', 'separator'); g.appendChild(h);
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('is-drag'); g.classList.add('is-resizing');
      const r = g.getBoundingClientRect(), bottom = g.dataset.dock === 'bottom';
      const move = (ev) => {
        if (bottom) { V.sh = Math.round(Math.min(Math.max(90, r.bottom - 92 - ev.clientY - 8), (r.height - 92) * 0.55)); g.style.setProperty('--striph', V.sh + 'px'); }
        else { V.sw = Math.round(Math.min(Math.max(140, r.right - ev.clientX - 22), r.width * 0.55)); g.style.setProperty('--stripw', V.sw + 'px'); }
      };
      const up = () => { h.removeEventListener('pointermove', move); h.classList.remove('is-drag'); g.classList.remove('is-resizing'); store.set('gh-meet-view', JSON.stringify(V)); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up, { once: true }); h.addEventListener('pointercancel', up, { once: true });
    });
    h.addEventListener('dblclick', () => { delete V.sw; delete V.sh; g.style.removeProperty('--stripw'); g.style.removeProperty('--striph'); store.set('gh-meet-view', JSON.stringify(V)); });
  }
  // FLIP: tiles slide and resize from where they were to where the new layout puts them
  function glide(g) {
    const before = S.rects; S.rects = null; if (!before || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const t of g.children) {
      if (t.classList.contains('is-hidden')) continue;
      const a = before.get(t.id), b = t.getBoundingClientRect(); if (!b.width) continue;
      if (!a || !a.width) { t.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' }); continue; }
      const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / b.width, sy = a.height / b.height;
      if (Math.abs(dx) < 3 && Math.abs(dy) < 3 && Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.02) continue;
      t.animate([{ transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: 'top left', transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  window.addEventListener('resize', () => S.room && render());
  window.addEventListener('orientationchange', () => setTimeout(() => S.room && render(), 300));

  // ---------- ⋮ menu (desktop popover, phone sheet): tools as app icons ----------
  function paintMoreGrid() {
    const g = $('moreGrid'); if (!g) return; g.replaceChildren();
    const add = (icon, label, fn) => { const b = btn('mg', '', () => { M.closeMore(); fn(); }); const s = el('span', 'mg__ic'); s.appendChild(svgUse(icon)); b.append(s, el('span', 'mg__l', label)); g.appendChild(b); };
    add('i-tools', 'Tools', openTools); add('i-timer', 'Timer', openTools); add('i-poll', 'Polls', S.isHost ? newPoll : openTools); add('i-qa', 'Q&A', ask);
    add('i-grid', 'Layout', openView); add('i-bg', 'Background', () => $('bg').click());
    if (S.isHost) { add('i-lock', T.locked ? 'Unlock' : 'Lock', () => setLock(!T.locked)); add('i-mute', 'Mute all', muteAll); }
    if (document.fullscreenEnabled) add('i-full', document.fullscreenElement ? 'Exit full screen' : 'Full screen', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}));
    add('i-flag', 'Report a problem', report);
  }
  $('moreBtn').addEventListener('click', paintMoreGrid, true);
  function report() {
    dialog('Report a problem', (b, d) => {
      const t = el('textarea', 'fld'); t.rows = 4; t.maxLength = 1000; t.placeholder = 'What went wrong? (sound, video, joining…)';
      b.append(t, btn('btn btn--primary', 'Send to support', async () => {
        await post('/api/clientlog', { where: `report ${S.code}`, msg: t.value.slice(0, 400) }).catch(() => {});
        d.remove(); toast("Thanks. We've logged your report for support.", 3000);
      }));
    });
  }

  // ---------- "Your meeting's ready" card: can be closed ----------
  $('aloneX').onclick = () => { $('alone').classList.add('is-closed'); };

  function joined() { $('codeT').textContent = S.code; paintTools(); if (S.isHost) post(`/api/host/${S.code}`, { hostKey: S.hostKey, action: 'list' }).then((r) => { T.locked = !!r?.locked; paintLock(); }); }
  // ---------- signed-in home: week strip + the day's online meetings + New menu ----------
  async function home() {
    for (let i = 0; i < 20 && !S.home; i++) await new Promise((r) => setTimeout(r, 100));
    if (!S.home || $('start').hidden) return;
    const base = S.home.replace(/\/$/, '');
    const dayMs = 864e5, startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
    let sel = startOfDay(Date.now()), weekStart = sel - new Date(sel).getDay() * dayMs, data = null;
    const load = async () => {
      try { const r = await fetch(`${base}/api/w/meet/home?from=${weekStart}&to=${weekStart + 7 * dayMs}`, { credentials: 'include' }); if (!r.ok) return null; return await r.json(); } catch { return null; }
    };
    data = await load(); if (!data) return;   // not signed in: keep the public start page
    const wrap = el('div', 'home2'); const st = $('start'); st.classList.add('is-home2'); [...st.children].forEach((c) => (c.hidden = true)); st.appendChild(wrap);
    // top row: code box + New menu
    const top = el('div', 'home2__top');
    const form = el('form', 'home2__code'); const inp = el('input'); inp.placeholder = 'Enter a code or link'; inp.setAttribute('aria-label', 'Meeting code'); form.append(svgUse('i-grid'), inp, btn('btn', 'Join', () => {}));
    form.onsubmit = (e) => { e.preventDefault(); const c = inp.value.trim().toLowerCase().replace(/^.*\//, ''); if (/^[a-z0-9][a-z0-9-]{2,62}$/.test(c)) M.openLobby(c); else toast('Enter a valid meeting code, like abc-defg-hij'); };
    const nb = btn('btn btn--primary', 'New', () => { menu.hidden = !menu.hidden; }, 'i-cam'); nb.setAttribute('aria-haspopup', 'menu');
    const menu = el('div', 'newmenu'); menu.hidden = true; menu.setAttribute('role', 'menu');
    const item = (icon, t, sub, fn) => { const b = btn('newmenu__i', '', () => { menu.hidden = true; fn(); }, icon); const tx = el('span'); tx.append(el('b', null, t), el('small', null, sub)); b.appendChild(tx); b.setAttribute('role', 'menuitem'); menu.appendChild(b); };
    item('i-link', 'Create a meeting for later', 'Get a link to share', later);
    item('i-cam', 'Start an instant meeting', 'Join now as host', () => $('new').click());
    item('i-clock', 'Schedule in Calendar', 'Invite people with a time', () => location.assign(`${base}/calendar?new=1`));
    if (data.personal?.room) item('i-link', 'Use my meeting link', data.personal.url.replace(/^https?:\/\//, ''), () => M.openLobby(data.personal.room));
    document.addEventListener('click', (e) => { if (!menu.contains(e.target) && !nb.contains(e.target)) menu.hidden = true; });
    const nw = el('div', 'newwrap'); nw.append(nb, menu); top.append(form, nw); wrap.appendChild(top);
    // day header + week strip
    const head = el('div', 'home2__head'), title = el('h1'), week = el('div', 'week');
    head.append(title, week); wrap.appendChild(head);
    const safe = el('div', 'safe'); safe.append(svgUse('i-shield')); const st2 = el('div'); st2.append(el('b', null, 'Your meetings are private'), el('span', null, 'No one can join unless invited or admitted by the host. Media is encrypted in transit.')); safe.appendChild(st2); wrap.appendChild(safe);
    const list = el('div', 'mlist'); wrap.appendChild(list);
    const fmtT = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const paint = () => {
      title.textContent = new Date(sel).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
      week.replaceChildren(btn('iconbtn', '', async () => { weekStart -= 7 * dayMs; sel = weekStart; data = (await load()) || data; paint(); }, 'i-up'));
      week.firstChild.classList.add('prev');
      for (let i = 0; i < 7; i++) {
        const d = weekStart + i * dayMs, has = (data.events || []).some((e) => startOfDay(e.start) === d);
        const b = btn('day' + (d === sel ? ' on' : '') + (d === startOfDay(Date.now()) ? ' today' : ''), '', () => { sel = d; paint(); });
        b.append(el('small', null, new Date(d).toLocaleDateString([], { weekday: 'short' }).toUpperCase()), el('b', null, String(new Date(d).getDate()))); if (has) b.appendChild(el('i')); week.appendChild(b);
      }
      const nx = btn('iconbtn next', '', async () => { weekStart += 7 * dayMs; sel = weekStart; data = (await load()) || data; paint(); }, 'i-up'); week.appendChild(nx);
      const day = (data.events || []).filter((e) => startOfDay(e.start) === sel && e.end > Date.now() - 6 * 36e5);
      list.replaceChildren();
      if (!day.length) { const em = el('div', 'mempty'); em.append(el('b', null, sel === startOfDay(Date.now()) ? 'No meetings scheduled for today' : 'No meetings this day'), el('span', null, 'Start one now, or schedule it in Calendar.'), btn('btn btn--primary', 'New meeting', () => $('new').click(), 'i-cam')); list.appendChild(em); return; }
      for (const e of day) {
        const mins = Math.round((e.start - Date.now()) / 6e4), soon = mins <= 30 && e.end > Date.now();
        const r = el('div', 'mrow'); const t = el('div', 'mrow__t'); t.append(el('b', null, fmtT(e.start)), el('small', null, `${Math.max(5, Math.round((e.end - e.start) / 6e4))} min`));
        const n = el('div', 'mrow__n'); const ttl = el('b', null, e.title); if (soon) ttl.appendChild(el('span', 'soon', mins <= 0 ? 'NOW' : `IN ${mins} MIN`));
        n.append(ttl, el('small', null, [...(e.who || []), (e.meet || '').replace(/^.*\//, '')].filter(Boolean).join(' · ')));
        const code = (e.meet || '').replace(/^.*\//, '').toLowerCase();
        r.append(t, el('i', 'mrow__bar'), n, btn('btn' + (soon ? ' btn--primary' : ''), 'Join', () => (/^[a-z0-9][a-z0-9-]{2,62}$/.test(code) && (e.meet.includes(location.host) || /\/meet\/[a-z0-9-]+/.test(e.meet)) ? M.openLobby(code) : location.assign((window.GHMeetVia || ((u) => u))(e.meet))), soon ? 'i-cam' : null));
        list.appendChild(r);
      }
    };
    paint();
    // "Create a meeting for later": a fresh link to copy, the person is its host
    async function later() {
      const tk = await M.ticketFor('*'); const r = tk ? await post('/api/room', { ticket: tk }) : {};
      if (!r.room) return toast(r.error || 'Could not create a meeting. Try again.');
      store.set(`gh-host-${r.room}`, r.hostKey);
      const url = `${location.origin}/${r.room}`;
      dialog("Here's your meeting link", (b) => {
        b.append(el('p', 'dlg__sub', 'Copy this link and send it to people you want to meet with. Save it so you can use it later, too.'));
        const row = el('div', 'linkrow'); row.append(el('span', null, url.replace(/^https?:\/\//, '')), btn('iconbtn', '', async () => { try { await navigator.clipboard.writeText(url); toast('Link copied', 1800); } catch { toast(url, 6000); } }, 'i-copy')); b.appendChild(row);
        b.append(el('p', 'dlg__note', 'Guests wait until you let them in.'));
      });
    }
  }
  home();

  // the signed-in Workspace account (if any): sent when joining so the recording also lands in their own Recordings
  let acct = null;
  function account() {
    if (!S.home) return Promise.resolve('');   // not a Workspace-linked Meet: nothing to look up, never delays joining
    if (acct) return acct;
    acct = fetch(`${S.home.replace(/\/$/, '')}/api/w/meet/me`, { credentials: 'include', signal: AbortSignal.timeout(2500) })
      .then((r) => (r.ok ? r.json() : {})).then((j) => String(j.acct || '')).catch(() => '');   // signed by the portal
    return acct;
  }
  window.__ghTools = { onData, shareWith, afterRender, joined, account, paint: () => paintTools() };
})();
