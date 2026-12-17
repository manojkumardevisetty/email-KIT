// Recordings: meetings you took part in, with the video, a clickable transcript, the assistant summary and "Ask about this meeting".
const AI_LABEL = { none: 'No AI notes', preparing: 'Preparing transcript…', ready: 'Transcript and summary ready', nospeech: 'No speech found', failed: 'AI notes failed' };
const AI_EMPTY = { none: 'No AI notes for this recording. Turn on AI notes in the meeting to get a transcript and summary.', preparing: 'The transcript is being prepared.', nospeech: 'No speech was found in this recording.', failed: 'The AI notes could not be made for this recording.' };
(async () => {
  const { el, ico, btn, api, toast, size, when, field, modal } = GH;
  const page = GH.$('page');
  const wrap = el('div', 'app3 recs'); const listC = el('section', 'panel col rlist'); const view = el('section', 'panel col rview');
  wrap.append(listC, view); page.append(wrap);
  const list = el('div', 'scroll'); listC.append(el('div', 'toolbar', el('h2', null, 'Meeting recordings'), btn('iconbtn', 'refresh', null, () => load(), 'Refresh')), list);
  const empty = () => view.replaceChildren(el('div', 'empty-big', el('div', null, ico('rec'), el('b', null, 'Pick a recording'), el('div', 'small', 'Hosts can record any meeting. Everyone who joined with their email gets the recording, transcript and summary here for 7 days, then they are deleted automatically.'))));
  empty();
  let items = [], cur = null;
  const left = (exp) => Math.max(0, Math.ceil((exp - Date.now()) / 864e5));
  const day = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
  const short = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  async function load() {
    list.replaceChildren(el('div', 'skel'), el('div', 'skel'));
    try { items = await api('/api/w/rec'); } catch (e) { list.replaceChildren(el('div', 'empty', e.message)); return; }
    render(items);
  }
  function render(arr) {
    if (!arr.length) { list.replaceChildren(el('div', 'empty', 'No recordings yet. Start one from the meeting controls (host only).')); return; }
    list.replaceChildren(...arr.map((r) => { const row = el('div', 'recrow' + (cur === r.file ? ' on' : ''), el('span', 'thumb', ico('play')),
      el('div', 'ell', el('b', null, r.title), el('div', 'small dim', `${when(r.at)} · ${size(r.size)} · ${r.people} people`), el('div', 'small ' + (left(r.expires) <= 3 ? 'warn' : 'dim'), left(r.expires) <= 0 ? 'Deleted today' : `Deleted on ${short(r.expires)}`), el('span', 'pill', AI_LABEL[r.ai] || (r.ready ? 'Transcript ready' : 'Preparing transcript…'))));
      row.onclick = () => openRec(r.file); row.tabIndex = 0; return row; }));
  }
  async function openRec(file) {
    cur = file; render(items); wrap.classList.add('reading'); history.replaceState(null, '', `/recordings?r=${encodeURIComponent(file)}`);
    view.replaceChildren(el('div', 'skel'), el('div', 'skel'));
    let r; try { r = await api(`/api/w/rec/${encodeURIComponent(file)}`); } catch (e) { view.replaceChildren(el('div', 'empty', e.message)); return; }
    const vid = el('video'); vid.controls = true; vid.preload = 'metadata'; vid.src = `/api/w/rec/${encodeURIComponent(file)}/video`;
    const tb = el('div', 'toolbar', btn('iconbtn back-m', 'back', null, () => { wrap.classList.remove('reading'); cur = null; render(items); }, 'Back'), el('h2', null, r.title));
    const dl = el('a', 'btn', ico('download'), 'Download'); dl.href = `${vid.src}?download=1`; dl.download = file; tb.append(dl);
    tb.append(btn('btn', 'share', 'Share', () => shareRec(file, r.title)));
    tb.append(btn('btn btn--danger', 'trash', 'Delete', () => {
      const go = btn('btn btn--danger', null, 'Delete for everyone', async () => {
        go.disabled = true;
        try { await api(`/api/w/rec/${encodeURIComponent(file)}/delete`, { method: 'POST', body: {} }); close(); items = items.filter((x) => x.file !== file); cur = null; wrap.classList.remove('reading'); render(items); empty(); history.replaceState(null, '', '/recordings'); toast('Recording deleted'); }
        catch (e) { go.disabled = false; toast(e.message); }
      });
      const close = modal('Delete this recording?', el('p', null, `The video, transcript, summary and notes are deleted right away for all ${r.emails.length} people who received it, and its share link stops working. This cannot be undone.`), [btn('btn', null, 'Cancel', () => close()), go]);
    }));
    // the notes document (quick notes, summary notes, transcript): open/download, or save a copy to Files
    if (r.doc) {
      const doc = el('a', 'btn', ico('download'), 'Notes document'); doc.href = `/api/w/rec/${encodeURIComponent(file)}/doc`; tb.append(doc);
      tb.append(btn('btn', 'folder', 'Save to Files', async (e) => { const b = e.currentTarget; b.disabled = true;
        try { const x = await api(`/api/w/rec/${encodeURIComponent(file)}/save`, { method: 'POST', body: {} }); toast(`Saved to Files: ${x.path}`); }
        catch (err) { toast(err.message); } b.disabled = false; }));
    }
    // transcript lines from VTT (clickable) or plain text
    const cues = [];
    for (const m of String(r.vtt).matchAll(/(\d{2}):(\d{2}):(\d{2})\.(\d{3}) --> [^\n]+\n([\s\S]*?)(?=\n\n|$)/g)) cues.push({ t: (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000, text: m[5].trim() });
    const tr = el('div', 'tr'); const seg = el('div', 'seg'); const pane = el('div', 'scroll');
    const tabs = [['quick', 'Quick notes'], ['summary', 'Summary notes'], ['transcript', 'Transcript'], ['who', 'Attendance'], ['ask', 'Ask']];
    // attendance: who joined, when and for how long (from Meet, kept 90 days; only people in the meeting can see it)
    let att; const attOf = async () => { if (att !== undefined) return att; if (!r.room) return (att = null);
      try { att = await api(`/api/w/attendance?room=${encodeURIComponent(r.room)}&at=${r.at}`); } catch { att = null; } return att; };
    const hm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const attView = () => { const box = el('div', 'att'); box.append(el('div', 'skel'));
      attOf().then((a) => { if (!a) { box.replaceChildren(el('div', 'empty', 'No attendance report for this meeting. Reports are kept for meetings held after attendance tracking started, for 90 days.')); return; }
        const mins = Math.max(1, Math.round((a.end - a.start) / 60e3));
        box.replaceChildren(el('div', 'small dim', `${hm(a.start)} to ${hm(a.end)} · ${mins} min · ${a.people.length} ${a.people.length === 1 ? 'person' : 'people'}`),
          el('div', 'attlist', ...a.people.map((p) => el('div', 'attrow',
            el('span', 'av', (p.name || p.email || '?').trim().charAt(0).toUpperCase()),
            el('div', 'ell', el('b', null, p.name || p.email || 'Guest', p.host ? el('span', 'pill', 'Host') : ''), el('div', 'small dim', p.email || 'Guest without email')),
            el('div', 'attt', el('b', null, `${p.minutes} min`), el('div', 'small dim', `${hm(p.first)} – ${hm(p.last)}${p.joins > 1 ? ` · joined ${p.joins}×` : ''}`)))))); });
      return box; };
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
      who: () => [attView()],
      quick: () => { const n = r.notes || {}; const box = el('div', 'md');
        if (n.quick?.length) { box.append(el('h3', null, 'Quick notes')); const ul = el('ul'); n.quick.forEach((x) => ul.append(el('li', null, x))); box.append(ul); }
        if (n.next_steps?.length) { box.append(el('h3', null, 'Next steps')); const ul = el('ul'); n.next_steps.forEach((x) => ul.append(el('li', null, [x.owner && `${x.owner}: `, x.task, x.due && ` (by ${x.due})`].filter(Boolean).join('')))); box.append(ul); }
        return box.childNodes.length ? [box] : [r.summary ? md(r.summary) : el('div', 'empty', r.transcript ? 'No notes for this meeting. The transcript is ready.' : (r.ai && r.ai !== 'preparing' ? AI_EMPTY[r.ai] : 'Notes appear here a few minutes after the meeting ends.'))]; },
      summary: () => { const n = r.notes;
        if (n && (n.sections?.length || n.decisions?.length || n.open_questions?.length)) { const box = el('div', 'md');
          const list = (h, xs) => { if (!xs?.length) return; box.append(el('h3', null, h)); const ul = el('ul'); xs.forEach((x) => ul.append(el('li', null, x))); box.append(ul); };
          (n.sections || []).forEach((s) => list(s.heading, s.points)); list('Decisions', n.decisions); list('Open questions', n.open_questions); return [box]; }
        return [r.summary ? md(r.summary) : el('div', 'empty', r.transcript ? 'No summary for this meeting. The transcript is ready.' : (r.ai && r.ai !== 'preparing' ? AI_EMPTY[r.ai] : 'The transcript and summary appear here a few minutes after the meeting ends.'))]; },
      transcript: () => lines.length ? lines : [r.transcript ? el('div', 'md', r.transcript) : el('div', 'empty', AI_EMPTY[r.ai] || 'Not ready yet.')],
      ask: () => [el('div', 'empty small', 'Ask anything about this meeting. Answers come only from what was said.'), el('div', 'ask', ask, go), answer]
    };
    tr.append(seg, pane);
    const dl2 = el('a', 'btn btn--pri', ico('download'), `Download${r.size ? ` (${size(r.size)})` : ''}`); dl2.href = dl.href; dl2.download = file;
    const n = left(r.expires);
    const notice = el('div', 'expiry' + (n <= 3 ? ' expiry--soon' : ''), ico('clock'),
      el('div', null, el('b', null, `This recording will be deleted on ${day(r.expires)}${n <= 0 ? ' (today)' : ` (in ${n} day${n === 1 ? '' : 's'})`}.`),
        el('div', 'small', `Recordings, transcripts and summaries are kept for ${r.keepDays || 7} days after the meeting, then deleted automatically. This cannot be undone. Download the video to keep a copy.`)), dl2);
    const leftCol = el('div', 'col', vid, notice, el('div', 'small dim', `${r.emails.length} people received this recording.`)); leftCol.style.gap = '10px';
    view.replaceChildren(tb, el('div', 'player', leftCol, tr));
    show(r.notes?.quick?.length || r.summary ? 'quick' : 'transcript');
  }
  // ---------- public share link ----------
  async function shareRec(file, title) {
    const box = el('div', 'form'); const status = el('div', 'small dim', 'Loading…'); box.append(status);
    let close = modal('Share recording', box, [btn('btn', null, 'Done', () => close())]);
    const draw = (st) => {
      box.replaceChildren();
      const sw = el('input'); sw.type = 'checkbox'; sw.checked = st.on; sw.className = 'switch';
      const row = el('label', 'sharerow', el('div', null, el('b', null, 'Anyone with the link can watch and download'), el('div', 'small dim', 'People don\'t need to sign in. Turn this off at any time to stop the link working.')), sw);
      box.append(row);
      sw.onchange = async () => { sw.disabled = true; try { draw(await api(`/api/w/rec/${encodeURIComponent(file)}/share`, { method: 'POST', body: { on: sw.checked } })); toast(sw.checked ? 'Link created' : 'Sharing stopped. The old link no longer works.'); } catch (e) { toast(e.message); sw.checked = !sw.checked; sw.disabled = false; } };
      if (st.on && st.url) {
        const link = el('input', 'inp'); link.readOnly = true; link.value = st.url; link.onfocus = () => link.select();
        const copy = btn('btn btn--pri', 'copy', 'Copy link', async () => { try { await navigator.clipboard.writeText(st.url); toast('Link copied'); } catch { link.focus(); link.select(); toast('Press Ctrl+C to copy'); } });
        const acts = el('div', 'shareacts', copy);
        const mailTo = el('a', 'btn', ico('mail'), 'Email the link'); mailTo.href = `/mail?compose=1&subject=${encodeURIComponent(`Meeting recording: ${title}`)}&body=${encodeURIComponent(`Hi,\n\nHere is the recording of "${title}":\n${st.url}\n\nYou can watch or download it. The recording is deleted automatically ${r.keepDays || 7} days after the meeting.\n`)}`;
        acts.append(mailTo);
        if (navigator.share) acts.append(btn('btn', 'share', 'More…', () => navigator.share({ title: `Meeting recording: ${title}`, url: st.url }).catch(() => {})));
        box.append(link, acts);
      }
      box.append(el('div', 'small dim', `The link stops working automatically when the recording is deleted, ${r.keepDays || 7} days after the meeting.`));
    };
    try { draw(await api(`/api/w/rec/${encodeURIComponent(file)}/share`)); } catch (e) { status.textContent = e.message; }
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
