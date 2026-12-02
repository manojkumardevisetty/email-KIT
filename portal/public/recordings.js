// Recordings: meetings you took part in, with the video, a clickable transcript, the assistant summary and "Ask about this meeting".
(async () => {
  const { el, ico, btn, api, toast, size, when, field } = GH;
  const page = GH.$('page');
  const wrap = el('div', 'app3 recs'); const listC = el('section', 'panel col rlist'); const view = el('section', 'panel col rview');
  wrap.append(listC, view); page.append(wrap);
  const list = el('div', 'scroll'); listC.append(el('div', 'toolbar', el('h2', null, 'Meeting recordings'), btn('iconbtn', 'refresh', null, () => load(), 'Refresh')), list);
  const empty = () => view.replaceChildren(el('div', 'empty-big', el('div', null, ico('rec'), el('b', null, 'Pick a recording'), el('div', 'small', 'Hosts can record any meeting. Everyone who joined with their email gets the recording, transcript and summary here.'))));
  empty();
  let items = [], cur = null;
  async function load() {
    list.replaceChildren(el('div', 'skel'), el('div', 'skel'));
    try { items = await api('/api/w/rec'); } catch (e) { list.replaceChildren(el('div', 'empty', e.message)); return; }
    render(items);
  }
  function render(arr) {
    if (!arr.length) { list.replaceChildren(el('div', 'empty', 'No recordings yet. Start one from the meeting controls (host only).')); return; }
    list.replaceChildren(...arr.map((r) => { const row = el('div', 'recrow' + (cur === r.file ? ' on' : ''), el('span', 'thumb', ico('play')),
      el('div', 'ell', el('b', null, r.title), el('div', 'small dim', `${when(r.at)} · ${size(r.size)} · ${r.people} people`), r.ready ? el('span', 'pill', 'Transcript ready') : el('span', 'pill', 'Transcribing…')));
      row.onclick = () => openRec(r.file); row.tabIndex = 0; return row; }));
  }
  async function openRec(file) {
    cur = file; render(items); wrap.classList.add('reading'); history.replaceState(null, '', `/recordings?r=${encodeURIComponent(file)}`);
    view.replaceChildren(el('div', 'skel'), el('div', 'skel'));
    let r; try { r = await api(`/api/w/rec/${encodeURIComponent(file)}`); } catch (e) { view.replaceChildren(el('div', 'empty', e.message)); return; }
    const vid = el('video'); vid.controls = true; vid.preload = 'metadata'; vid.src = `/api/w/rec/${encodeURIComponent(file)}/video`;
    const tb = el('div', 'toolbar', btn('iconbtn back-m', 'back', null, () => { wrap.classList.remove('reading'); cur = null; render(items); }, 'Back'), el('h2', null, r.title));
    const dl = el('a', 'btn', ico('download'), 'Download'); dl.href = vid.src; dl.download = file; tb.append(dl);
    // transcript lines from VTT (clickable) or plain text
    const cues = [];
    for (const m of String(r.vtt).matchAll(/(\d{2}):(\d{2}):(\d{2})\.(\d{3}) --> [^\n]+\n([\s\S]*?)(?=\n\n|$)/g)) cues.push({ t: (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000, text: m[5].trim() });
    const tr = el('div', 'tr'); const seg = el('div', 'seg'); const pane = el('div', 'scroll');
    const tabs = [['summary', 'Summary'], ['transcript', 'Transcript'], ['ask', 'Ask']];
    const show = (k) => { seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k)); pane.replaceChildren(...content[k]()); };
    for (const [k, l] of tabs) { const b = btn('', null, l, () => show(k)); b.dataset.k = k; seg.append(b); }
    const md = (s) => { const box = el('div', 'md'); let ul = null;
      for (const line of String(s).split('\n')) { const l = line.trim(); if (!l) { ul = null; continue; }
        if (/^#+\s/.test(l)) { box.append(el('h3', null, l.replace(/^#+\s*/, ''))); ul = null; }
        else if (/^[-*•]\s/.test(l)) { if (!ul) { ul = el('ul'); box.append(ul); } ul.append(el('li', null, l.replace(/^[-*•]\s*/, '').replace(/\*\*/g, ''))); }
        else { box.append(el('p', null, l.replace(/\*\*/g, ''))); ul = null; } } return box; };
    const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    const lines = cues.map((c) => { const d = el('div', 'tline', el('time', null, fmt(c.t)), el('span', null, c.text)); d.onclick = () => { vid.currentTime = c.t; vid.play(); }; return d; });
    vid.ontimeupdate = () => { let i = -1; for (let k = 0; k < cues.length; k++) if (cues[k].t <= vid.currentTime) i = k; lines.forEach((l, k) => l.classList.toggle('cur', k === i)); };
    const answer = el('div', 'answer small');
    const ask = el('input', 'inp'); ask.placeholder = 'e.g. What did we decide about pricing?';
    const go = btn('btn btn--pri', 'spark', 'Ask', async () => { if (!ask.value.trim()) return ask.focus(); go.disabled = true; answer.textContent = 'Thinking…';
      try { answer.textContent = (await api(`/api/w/rec/${encodeURIComponent(file)}/ask`, { method: 'POST', body: { q: ask.value } })).answer; } catch (e) { answer.textContent = e.message; } go.disabled = false; });
    ask.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
    const content = {
      summary: () => [r.summary ? md(r.summary) : el('div', 'empty', r.transcript ? 'No summary for this meeting. The transcript is ready.' : 'The transcript and summary appear here a few minutes after the meeting ends.')],
      transcript: () => lines.length ? lines : [r.transcript ? el('div', 'md', r.transcript) : el('div', 'empty', 'Not ready yet.')],
      ask: () => [el('div', 'empty small', 'Ask anything about this meeting. Answers come only from what was said.'), el('div', 'ask', ask, go), answer]
    };
    tr.append(seg, pane);
    const left = el('div', 'col', vid, el('div', 'small dim', `${r.emails.length} people received this recording.`)); left.style.gap = '8px';
    view.replaceChildren(tb, el('div', 'player', left, tr));
    show(r.summary ? 'summary' : 'transcript');
  }
  GH.search.onsubmit = (e) => { e.preventDefault(); const s = GH.q.value.trim().toLowerCase(); render(items.filter((r) => r.title.toLowerCase().includes(s))); };
  GH.q.oninput = () => { if (!GH.q.value) render(items); };
  void toast; void field;
  // ---------- start (after everything above is defined) ----------
  await (async () => {
  try { await GH.ready; } catch { return; }
  await load();
  const want = new URLSearchParams(location.search).get('r'); if (want) openRec(want);

  })();
})();
